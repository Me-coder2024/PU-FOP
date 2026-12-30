import { createServiceClient } from '@/lib/supabase/server';
import type { ProfileRow, StudentRosterRow, SubmissionRow } from '@/lib/supabase/types';

export type AdminClient = ReturnType<typeof createServiceClient>;

export const ENROLLMENT_PATTERN = /^[a-zA-Z0-9_-]{3,40}$/;

export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

export interface MergedTitleBrowserEntry {
  key: string;
  rosterId: string | null;
  profileId: string | null;
  submissionId: string | null;
  enrollmentNumber: string;
  studentName: string;
  email: string;
  instituteId: string | null;
  instituteName: string;
  departmentId: string | null;
  departmentName: string;
  guideId: string | null;
  guideName: string;
  guideEmail: string | null;
  title: string;
  recordStatus: string;
  editUnlocked: boolean;
  createdAt: string | null;
  registered: boolean;
  submission: SubmissionRow | null;
}

export function getAllowedEmailDomain(): string {
  return (process.env.NEXT_PUBLIC_ALLOWED_EMAIL_DOMAIN || 'paruluniversity.ac.in').trim().toLowerCase();
}

export function isMissingRosterTableError(message: string): boolean {
  return /student_roster/i.test(message) && (/schema cache/i.test(message) || /does not exist/i.test(message));
}

export async function loadMergedStudentRoster(admin: AdminClient) {
  let rosterReady = true;
  const rosterPromise = fetchAllRows<StudentRosterRow>((from, to) =>
    admin.from('student_roster').select('*').order('created_at', { ascending: false }).range(from, to)
  ).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : '';
    if (isMissingRosterTableError(msg)) {
      rosterReady = false;
      return [] as StudentRosterRow[];
    }
    throw err;
  });

  const [rosterRows, studentProfiles, allProfiles, submissions, institutes, departments] = await Promise.all([
    rosterPromise,
    fetchAllRows<ProfileRow>((from, to) =>
      admin.from('profiles').select('*').eq('role', 'student').range(from, to)
    ),
    fetchAllRows<Pick<ProfileRow, 'id' | 'full_name' | 'email'>>((from, to) =>
      admin.from('profiles').select('id, full_name, email').neq('role', 'student').range(from, to)
    ),
    fetchAllRows<SubmissionRow>((from, to) =>
      admin.from('submissions').select('*').order('created_at', { ascending: false }).range(from, to)
    ),
    fetchAllRows<{ id: string; name: string }>((from, to) =>
      admin.from('institutes').select('id, name').order('name', { ascending: true }).range(from, to)
    ),
    fetchAllRows<{ id: string; name: string; institute_id: string | null }>((from, to) =>
      admin.from('departments').select('id, name, institute_id').order('name', { ascending: true }).range(from, to)
    ),
  ]);

  const instMap = new Map(institutes.map((i) => [i.id, i.name]));
  const deptMap = new Map(departments.map((d) => [d.id, d]));
  const guideMap = new Map(allProfiles.map((g) => [g.id, g]));

  const profileByEmail = new Map<string, ProfileRow>();
  const profileByEnrollment = new Map<string, ProfileRow>();
  for (const p of studentProfiles) {
    if (p.email) profileByEmail.set(p.email.trim().toLowerCase(), p);
    if (p.university_id) profileByEnrollment.set(p.university_id.trim().toLowerCase(), p);
  }

  // Prefer the active (non-rejected) submission; fall back to the most recent submission.
  const subByStudentId = new Map<string, SubmissionRow>();
  for (const sub of submissions) {
    const existing = subByStudentId.get(sub.student_id);
    if (!existing) {
      subByStudentId.set(sub.student_id, sub);
      continue;
    }
    const existingRejected = existing.status === 'guide_rejected' || existing.status === 'hod_rejected';
    const currentRejected = sub.status === 'guide_rejected' || sub.status === 'hod_rejected';
    if (existingRejected && !currentRejected) {
      subByStudentId.set(sub.student_id, sub);
    }
  }

  const seenProfileIds = new Set<string>();
  const entries: MergedTitleBrowserEntry[] = [];

  const buildEntry = (roster: StudentRosterRow | null, profile: ProfileRow | null): MergedTitleBrowserEntry => {
    if (profile) seenProfileIds.add(profile.id);
    const sub = profile ? subByStudentId.get(profile.id) || null : null;
    const instituteId = profile?.institute_id || roster?.institute_id || null;
    const departmentId = profile?.department_id || roster?.department_id || null;
    const guideId = sub?.guide_id || profile?.guide_id || null;
    const guide = guideId ? guideMap.get(guideId) || null : null;
    const enrollmentNumber =
      roster?.enrollment_number ||
      profile?.university_id ||
      (profile?.email ? profile.email.split('@')[0] : '');

    return {
      key: roster?.id || profile!.id,
      rosterId: roster?.id || null,
      profileId: profile?.id || null,
      submissionId: sub?.id || null,
      enrollmentNumber,
      studentName: profile?.full_name || roster?.full_name || enrollmentNumber,
      email: (roster?.email || profile?.email || '').toLowerCase(),
      instituteId,
      instituteName: (instituteId && instMap.get(instituteId)) || '',
      departmentId,
      departmentName: (departmentId && deptMap.get(departmentId)?.name) || '',
      guideId,
      guideName: guide?.full_name || '',
      guideEmail: guide?.email || null,
      title: sub?.title || '',
      recordStatus: !profile ? 'not_registered' : !sub ? 'not_submitted' : sub.status,
      editUnlocked: Boolean(sub?.edit_unlocked),
      createdAt: sub?.created_at || roster?.created_at || profile?.created_at || null,
      registered: Boolean(profile),
      submission: sub,
    };
  };

  for (const roster of rosterRows) {
    const matchedProfile =
      profileByEmail.get(roster.email.trim().toLowerCase()) ||
      profileByEnrollment.get(roster.enrollment_number.trim().toLowerCase()) ||
      null;
    entries.push(buildEntry(roster, matchedProfile));
  }

  // Safety net: include any student profile that hasn't been added to student_roster yet.
  for (const profile of studentProfiles) {
    if (!seenProfileIds.has(profile.id)) {
      entries.push(buildEntry(null, profile));
    }
  }

  return { entries, institutes, departments, rosterRows, studentProfiles, submissions, rosterReady };
}
