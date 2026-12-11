import { fetchAllRows, type AdminClient } from '@/lib/utils/pg-director-roster';

const CHUNK_SIZE = 100;

export function isMissingRpcError(message: string): boolean {
  return /pg_director_delete_students/i.test(message) && (/schema cache/i.test(message) || /could not find the function/i.test(message));
}

function isMissingTableError(message: string): boolean {
  return /schema cache/i.test(message) || /does not exist/i.test(message);
}

async function runInChunks(
  ids: string[],
  fn: (chunk: string[]) => PromiseLike<{ error: { message: string } | null }>
): Promise<void> {
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const { error } = await fn(chunk);
    if (error && !isMissingTableError(error.message)) {
      throw new Error(error.message);
    }
  }
}

async function collectIdsInChunks<T extends { id: string }>(
  ids: string[],
  fn: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<string[]> {
  const result: string[] = [];
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const { data, error } = await fn(chunk);
    if (error) {
      if (isMissingTableError(error.message)) return [];
      throw new Error(error.message);
    }
    if (data) result.push(...data.map((r) => r.id));
  }
  return result;
}

/**
 * Fallback ordered deletion when public.pg_director_delete_students RPC is not yet in Supabase schema cache.
 */
export async function deleteStudentsFallback({
  admin,
  actorId,
  rosterId,
  profileId,
  deleteAll,
}: {
  admin: AdminClient;
  actorId: string;
  rosterId: string | null;
  profileId: string | null;
  deleteAll: boolean;
}): Promise<string[]> {
  let targetRosterIds: string[] = [];
  let targetProfileIds: string[] = [];

  const [allRoster, allStudentProfiles] = await Promise.all([
    fetchAllRows<{ id: string; email: string; enrollment_number: string }>((from, to) =>
      admin.from('student_roster').select('id, email, enrollment_number').range(from, to)
    ).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : '';
      if (isMissingTableError(msg)) return [];
      throw err;
    }),
    fetchAllRows<{ id: string; email: string; university_id: string | null }>((from, to) =>
      admin.from('profiles').select('id, email, university_id').eq('role', 'student').range(from, to)
    ),
  ]);

  if (deleteAll) {
    targetRosterIds = allRoster.map((r) => r.id);
    targetProfileIds = allStudentProfiles.filter((p) => p.id !== actorId).map((p) => p.id);
  } else {
    const rosterSet = new Set<string>();
    const profileSet = new Set<string>();
    const emailKeys = new Set<string>();
    const enrollKeys = new Set<string>();

    if (rosterId) {
      const matchedRoster = allRoster.find((r) => r.id === rosterId);
      if (matchedRoster) {
        rosterSet.add(matchedRoster.id);
        emailKeys.add(matchedRoster.email.trim().toLowerCase());
        enrollKeys.add(matchedRoster.enrollment_number.trim().toLowerCase());
      }
    }

    if (profileId) {
      const matchedProfile = allStudentProfiles.find((p) => p.id === profileId && p.id !== actorId);
      if (matchedProfile) {
        profileSet.add(matchedProfile.id);
        if (matchedProfile.email) emailKeys.add(matchedProfile.email.trim().toLowerCase());
        if (matchedProfile.university_id) enrollKeys.add(matchedProfile.university_id.trim().toLowerCase());
      }
    }

    for (const p of allStudentProfiles) {
      if (p.id === actorId) continue;
      const pEmail = p.email?.trim().toLowerCase() || '';
      const pEnroll = p.university_id?.trim().toLowerCase() || '';
      if ((pEmail && emailKeys.has(pEmail)) || (pEnroll && enrollKeys.has(pEnroll))) {
        profileSet.add(p.id);
      }
    }

    for (const r of allRoster) {
      const rEmail = r.email.trim().toLowerCase();
      const rEnroll = r.enrollment_number.trim().toLowerCase();
      if (emailKeys.has(rEmail) || enrollKeys.has(rEnroll)) {
        rosterSet.add(r.id);
      }
    }

    targetRosterIds = [...rosterSet];
    targetProfileIds = [...profileSet];
  }

  if (targetProfileIds.length > 0) {
    const submissionIds = await collectIdsInChunks(targetProfileIds, (chunk) =>
      admin.from('submissions').select('id').in('student_id', chunk)
    );

    const milestoneIds = submissionIds.length
      ? await collectIdsInChunks(submissionIds, (chunk) =>
          admin.from('research_milestones').select('id').in('submission_id', chunk)
        )
      : [];

    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('research_events').delete().in('actor_id', chunk)
    );
    if (milestoneIds.length) {
      await runInChunks(milestoneIds, (chunk) =>
        admin.from('research_events').delete().in('milestone_id', chunk)
      );
    }

    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('research_updates').delete().in('student_id', chunk)
    );
    if (milestoneIds.length) {
      await runInChunks(milestoneIds, (chunk) =>
        admin.from('research_updates').delete().in('milestone_id', chunk)
      );
    }

    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('research_files').delete().in('uploaded_by', chunk)
    );
    if (milestoneIds.length) {
      await runInChunks(milestoneIds, (chunk) =>
        admin.from('research_files').delete().in('milestone_id', chunk)
      );
    }

    if (milestoneIds.length) {
      await runInChunks(milestoneIds, (chunk) =>
        admin.from('research_milestones').delete().in('id', chunk)
      );
    }

    if (submissionIds.length) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const untypedAdmin = admin as any;
      await runInChunks(submissionIds, (chunk) =>
        untypedAdmin
          .from('research_milestone_definitions')
          .update({ target_submission_id: null })
          .in('target_submission_id', chunk)
      );

      await runInChunks(submissionIds, (chunk) =>
        admin.from('workflow_mail_outbox').delete().in('submission_id', chunk)
      );
      await runInChunks(submissionIds, (chunk) =>
        admin.from('title_review_events').delete().in('submission_id', chunk)
      );
    }

    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('workflow_mail_outbox').delete().in('actor_id', chunk)
    );
    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('workflow_mail_outbox').delete().in('recipient_id', chunk)
    );
    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('title_review_events').delete().in('actor_id', chunk)
    );

    if (submissionIds.length) {
      await runInChunks(submissionIds, (chunk) =>
        admin.from('submissions').delete().in('id', chunk)
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const untyped = admin as any;
    const assignmentIds = await collectIdsInChunks(targetProfileIds, (chunk) =>
      untyped.from('student_research_assignments').select('id').in('student_id', chunk)
    );
    await runInChunks(targetProfileIds, (chunk) =>
      untyped.from('student_research_history').delete().in('actor_id', chunk)
    );
    if (assignmentIds.length) {
      await runInChunks(assignmentIds, (chunk) =>
        untyped.from('student_research_history').delete().in('assignment_id', chunk)
      );
      await runInChunks(assignmentIds, (chunk) =>
        untyped.from('student_research_responses').delete().in('assignment_id', chunk)
      );
      await runInChunks(assignmentIds, (chunk) =>
        untyped.from('student_research_assignments').delete().in('id', chunk)
      );
    }

    const projectIds = await collectIdsInChunks(targetProfileIds, (chunk) =>
      untyped.from('research_projects').select('id').in('student_id', chunk)
    );
    const taskIds = projectIds.length
      ? await collectIdsInChunks(projectIds, (chunk) =>
          untyped.from('research_project_tasks').select('id').in('project_id', chunk)
        )
      : [];

    await runInChunks(targetProfileIds, (chunk) =>
      untyped.from('research_activity_logs').delete().in('actor_id', chunk)
    );
    if (projectIds.length) {
      await runInChunks(projectIds, (chunk) =>
        untyped.from('research_activity_logs').delete().in('project_id', chunk)
      );
      await runInChunks(projectIds, (chunk) =>
        untyped.from('research_job_events').delete().in('project_id', chunk)
      );
    }
    await runInChunks(targetProfileIds, (chunk) =>
      untyped.from('research_project_files').delete().in('uploaded_by', chunk)
    );
    if (taskIds.length) {
      await runInChunks(taskIds, (chunk) =>
        untyped.from('research_activity_logs').delete().in('task_id', chunk)
      );
      await runInChunks(taskIds, (chunk) =>
        untyped.from('research_project_files').delete().in('task_id', chunk)
      );
      await runInChunks(taskIds, (chunk) =>
        untyped.from('research_task_responses').delete().in('task_id', chunk)
      );
      await runInChunks(taskIds, (chunk) =>
        untyped.from('research_assessment_attempts').delete().in('task_id', chunk)
      );
      await runInChunks(taskIds, (chunk) =>
        untyped.from('research_project_tasks').delete().in('id', chunk)
      );
    }
    if (projectIds.length) {
      await runInChunks(projectIds, (chunk) =>
        untyped.from('research_projects').delete().in('id', chunk)
      );
    }

    await runInChunks(targetProfileIds, (chunk) =>
      untyped.from('research_action_keys').delete().in('actor_id', chunk)
    );
    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('drug_requests').delete().in('requested_by', chunk)
    );
    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('notifications').delete().in('user_id', chunk)
    );
    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('feedback').delete().in('user_id', chunk)
    );
    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('audit_logs').update({ user_id: null }).in('user_id', chunk)
    );
    await runInChunks(targetProfileIds, (chunk) =>
      admin.from('profiles').delete().in('id', chunk).eq('role', 'student')
    );
  }

  if (targetRosterIds.length > 0) {
    await runInChunks(targetRosterIds, (chunk) =>
      admin.from('student_roster').delete().in('id', chunk)
    );
  }

  return targetProfileIds;
}
