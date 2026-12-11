-- Atomic student deletion RPC for PG Director / Super Admin (individual or full roster reset).
-- Cleans up student submissions, research milestones, early research requests, RPMS projects,
-- drug requests, notifications, student_roster rows, and student profiles without touching staff.
BEGIN;

CREATE OR REPLACE FUNCTION public.pg_director_delete_students(
  p_actor uuid,
  p_roster_ids uuid[] DEFAULT NULL,
  p_profile_ids uuid[] DEFAULT NULL,
  p_delete_all boolean DEFAULT false
)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_role text;
  target_profiles uuid[] := ARRAY[]::uuid[];
  target_roster uuid[] := ARRAY[]::uuid[];
  target_submissions uuid[] := ARRAY[]::uuid[];
  target_milestones uuid[] := ARRAY[]::uuid[];
  target_projects uuid[] := ARRAY[]::uuid[];
  target_tasks uuid[] := ARRAY[]::uuid[];
  target_assignments uuid[] := ARRAY[]::uuid[];
BEGIN
  SELECT role::text INTO actor_role FROM public.profiles WHERE id = p_actor;
  IF actor_role NOT IN ('pg_director', 'super_admin') THEN
    RAISE EXCEPTION 'PG Director or Super Admin access required';
  END IF;

  IF p_delete_all THEN
    SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_roster FROM public.student_roster;
    SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_profiles
    FROM public.profiles
    WHERE role = 'student' AND id <> p_actor;
  ELSE
    IF p_roster_ids IS NOT NULL AND cardinality(p_roster_ids) > 0 THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_roster
      FROM public.student_roster
      WHERE id = ANY(p_roster_ids);
    END IF;

    IF p_profile_ids IS NOT NULL AND cardinality(p_profile_ids) > 0 THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_profiles
      FROM public.profiles
      WHERE id = ANY(p_profile_ids) AND role = 'student' AND id <> p_actor;
    END IF;

    -- Also catch matching student profiles by email/university_id from any targeted roster rows
    IF cardinality(target_roster) > 0 THEN
      SELECT coalesce(array_agg(DISTINCT id), ARRAY[]::uuid[]) INTO target_profiles
      FROM (
        SELECT unnest(target_profiles) AS id
        UNION
        SELECT p.id
        FROM public.profiles p
        JOIN public.student_roster r ON r.id = ANY(target_roster)
        WHERE p.role = 'student'
          AND p.id <> p_actor
          AND (
            lower(trim(p.email)) = lower(trim(r.email))
            OR (p.university_id IS NOT NULL AND lower(trim(p.university_id)) = lower(trim(r.enrollment_number)))
          )
      ) merged;
    END IF;

    -- Also catch matching roster rows by email/university_id from any targeted profiles
    IF cardinality(target_profiles) > 0 THEN
      SELECT coalesce(array_agg(DISTINCT id), ARRAY[]::uuid[]) INTO target_roster
      FROM (
        SELECT unnest(target_roster) AS id
        UNION
        SELECT r.id
        FROM public.student_roster r
        JOIN public.profiles p ON p.id = ANY(target_profiles)
        WHERE lower(trim(r.email)) = lower(trim(p.email))
           OR (p.university_id IS NOT NULL AND lower(trim(r.enrollment_number)) = lower(trim(p.university_id)))
      ) merged_roster;
    END IF;
  END IF;

  IF cardinality(target_profiles) > 0 THEN
    SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_submissions
    FROM public.submissions
    WHERE student_id = ANY(target_profiles);

    IF to_regclass('public.research_milestones') IS NOT NULL AND cardinality(target_submissions) > 0 THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_milestones
      FROM public.research_milestones
      WHERE submission_id = ANY(target_submissions);
    END IF;

    IF to_regclass('public.research_events') IS NOT NULL THEN
      DELETE FROM public.research_events
      WHERE actor_id = ANY(target_profiles)
         OR (cardinality(target_milestones) > 0 AND milestone_id = ANY(target_milestones));
    END IF;

    IF to_regclass('public.research_updates') IS NOT NULL THEN
      DELETE FROM public.research_updates
      WHERE student_id = ANY(target_profiles)
         OR (cardinality(target_milestones) > 0 AND milestone_id = ANY(target_milestones));
    END IF;

    IF to_regclass('public.research_files') IS NOT NULL THEN
      DELETE FROM public.research_files
      WHERE uploaded_by = ANY(target_profiles)
         OR (cardinality(target_milestones) > 0 AND milestone_id = ANY(target_milestones));
    END IF;

    IF to_regclass('public.research_milestones') IS NOT NULL AND cardinality(target_milestones) > 0 THEN
      DELETE FROM public.research_milestones WHERE id = ANY(target_milestones);
    END IF;

    IF to_regclass('public.research_milestone_definitions') IS NOT NULL AND cardinality(target_submissions) > 0 THEN
      BEGIN
        UPDATE public.research_milestone_definitions
        SET target_submission_id = NULL
        WHERE target_submission_id = ANY(target_submissions);
      EXCEPTION WHEN undefined_column THEN
        NULL;
      END;
    END IF;

    IF to_regclass('public.workflow_mail_outbox') IS NOT NULL THEN
      DELETE FROM public.workflow_mail_outbox
      WHERE actor_id = ANY(target_profiles)
         OR recipient_id = ANY(target_profiles)
         OR (cardinality(target_submissions) > 0 AND submission_id = ANY(target_submissions));
    END IF;

    IF to_regclass('public.title_review_events') IS NOT NULL THEN
      DELETE FROM public.title_review_events
      WHERE actor_id = ANY(target_profiles)
         OR (cardinality(target_submissions) > 0 AND submission_id = ANY(target_submissions));
    END IF;

    IF cardinality(target_submissions) > 0 THEN
      DELETE FROM public.submissions WHERE id = ANY(target_submissions);
    END IF;

    IF to_regclass('public.student_research_assignments') IS NOT NULL THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_assignments
      FROM public.student_research_assignments
      WHERE student_id = ANY(target_profiles);

      IF to_regclass('public.student_research_history') IS NOT NULL THEN
        DELETE FROM public.student_research_history
        WHERE actor_id = ANY(target_profiles)
           OR (cardinality(target_assignments) > 0 AND assignment_id = ANY(target_assignments));
      END IF;

      IF to_regclass('public.student_research_responses') IS NOT NULL AND cardinality(target_assignments) > 0 THEN
        DELETE FROM public.student_research_responses WHERE assignment_id = ANY(target_assignments);
      END IF;

      IF cardinality(target_assignments) > 0 THEN
        DELETE FROM public.student_research_assignments WHERE id = ANY(target_assignments);
      END IF;
    END IF;

    IF to_regclass('public.research_projects') IS NOT NULL THEN
      SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_projects
      FROM public.research_projects
      WHERE student_id = ANY(target_profiles);

      IF to_regclass('public.research_project_tasks') IS NOT NULL AND cardinality(target_projects) > 0 THEN
        SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO target_tasks
        FROM public.research_project_tasks
        WHERE project_id = ANY(target_projects);
      END IF;

      IF to_regclass('public.research_activity_logs') IS NOT NULL THEN
        DELETE FROM public.research_activity_logs
        WHERE actor_id = ANY(target_profiles)
           OR (cardinality(target_projects) > 0 AND project_id = ANY(target_projects))
           OR (cardinality(target_tasks) > 0 AND task_id = ANY(target_tasks));
      END IF;

      IF to_regclass('public.research_job_events') IS NOT NULL AND cardinality(target_projects) > 0 THEN
        DELETE FROM public.research_job_events WHERE project_id = ANY(target_projects);
      END IF;

      IF to_regclass('public.research_project_files') IS NOT NULL THEN
        DELETE FROM public.research_project_files
        WHERE uploaded_by = ANY(target_profiles)
           OR (cardinality(target_tasks) > 0 AND task_id = ANY(target_tasks));
      END IF;

      IF to_regclass('public.research_task_responses') IS NOT NULL AND cardinality(target_tasks) > 0 THEN
        DELETE FROM public.research_task_responses WHERE task_id = ANY(target_tasks);
      END IF;

      IF to_regclass('public.research_assessment_attempts') IS NOT NULL AND cardinality(target_tasks) > 0 THEN
        DELETE FROM public.research_assessment_attempts WHERE task_id = ANY(target_tasks);
      END IF;

      IF to_regclass('public.research_project_tasks') IS NOT NULL AND cardinality(target_tasks) > 0 THEN
        DELETE FROM public.research_project_tasks WHERE id = ANY(target_tasks);
      END IF;

      IF cardinality(target_projects) > 0 THEN
        DELETE FROM public.research_projects WHERE id = ANY(target_projects);
      END IF;
    END IF;

    IF to_regclass('public.research_action_keys') IS NOT NULL THEN
      DELETE FROM public.research_action_keys WHERE actor_id = ANY(target_profiles);
    END IF;

    IF to_regclass('public.drug_requests') IS NOT NULL THEN
      DELETE FROM public.drug_requests WHERE requested_by = ANY(target_profiles);
    END IF;

    IF to_regclass('public.notifications') IS NOT NULL THEN
      DELETE FROM public.notifications WHERE user_id = ANY(target_profiles);
    END IF;

    IF to_regclass('public.feedback') IS NOT NULL THEN
      DELETE FROM public.feedback WHERE user_id = ANY(target_profiles);
    END IF;

    IF to_regclass('public.audit_logs') IS NOT NULL THEN
      UPDATE public.audit_logs SET user_id = NULL WHERE user_id = ANY(target_profiles);
    END IF;

    DELETE FROM public.profiles WHERE id = ANY(target_profiles) AND role = 'student';
  END IF;

  IF cardinality(target_roster) > 0 THEN
    DELETE FROM public.student_roster WHERE id = ANY(target_roster);
  END IF;

  RETURN target_profiles;
END;
$$;

REVOKE ALL ON FUNCTION public.pg_director_delete_students(uuid, uuid[], uuid[], boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pg_director_delete_students(uuid, uuid[], uuid[], boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
