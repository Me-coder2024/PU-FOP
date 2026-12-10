-- Student roster allowlist, legacy student backfill, strict student profile field protection,
-- and institute-wide guide assignment/review scope (independent of department).
BEGIN;

CREATE TABLE IF NOT EXISTS public.student_roster (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_number text UNIQUE NOT NULL,
  email text UNIQUE NOT NULL,
  full_name text NOT NULL,
  institute_id uuid REFERENCES public.institutes(id) ON DELETE SET NULL,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS student_roster_institute_idx ON public.student_roster(institute_id);
CREATE INDEX IF NOT EXISTS student_roster_department_idx ON public.student_roster(department_id);

ALTER TABLE public.student_roster ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_roster FROM public, anon, authenticated;
GRANT ALL ON public.student_roster TO service_role;

-- One-time backfill of all already-registered student profiles (submitted or not).
INSERT INTO public.student_roster (enrollment_number, email, full_name, institute_id, department_id)
SELECT DISTINCT ON (lower(trim(email)))
  coalesce(nullif(trim(university_id), ''), split_part(lower(trim(email)), '@', 1)) AS enrollment_number,
  lower(trim(email)) AS email,
  coalesce(nullif(trim(full_name), ''), split_part(lower(trim(email)), '@', 1)) AS full_name,
  institute_id,
  department_id
FROM public.profiles
WHERE role = 'student'
  AND email IS NOT NULL
  AND trim(email) <> ''
ORDER BY lower(trim(email)), id ASC
ON CONFLICT DO NOTHING;

-- Prevent students from modifying university_id or full_name directly from the browser.
CREATE OR REPLACE FUNCTION public.protect_profile_scope()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user = 'authenticated' AND (
    NEW.role IS DISTINCT FROM OLD.role OR
    NEW.id IS DISTINCT FROM OLD.id OR
    NEW.email IS DISTINCT FROM OLD.email OR
    NEW.institute_id IS DISTINCT FROM OLD.institute_id OR
    NEW.department_id IS DISTINCT FROM OLD.department_id OR
    NEW.guide_id IS DISTINCT FROM OLD.guide_id OR
    NEW.university_id IS DISTINCT FROM OLD.university_id OR
    (OLD.role = 'student' AND NEW.full_name IS DISTINCT FROM OLD.full_name)
  ) THEN
    RAISE EXCEPTION 'Profile role and assignment require an authorized server workflow';
  END IF;
  RETURN NEW;
END;
$$;

-- Guide scope now depends strictly on institute_id (department does not matter for guides).
CREATE OR REPLACE FUNCTION public.is_assigned_guide(p_guide uuid, p_institute uuid, p_department uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS(
    SELECT 1 FROM profiles g
    WHERE g.id = p_guide
      AND p_institute IS NOT NULL
      AND (
        (g.role = 'guide' AND g.institute_id = p_institute)
        OR EXISTS (
          SELECT 1 FROM role_grants r
          WHERE lower(r.email) = lower(g.email)
            AND r.role = 'guide'
            AND r.institute_id = p_institute
        )
      )
  )
$$;
REVOKE ALL ON FUNCTION public.is_assigned_guide(uuid, uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_assigned_guide(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.research_scope(p_actor uuid, p_submission uuid, p_roles text[] DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS(
    SELECT 1
    FROM submissions s
    JOIN profiles student ON student.id = s.student_id
    JOIN profiles actor ON actor.id = p_actor
    WHERE s.id = p_submission
      AND (
        (p_roles IS NULL AND actor.id = s.student_id)
        OR (
          (p_roles IS NULL OR actor.role::text = ANY(p_roles))
          AND (
            actor.role IN ('super_admin', 'pg_director', 'dean')
            OR (
              actor.institute_id = student.institute_id
              AND (
                (actor.role = 'guide' AND s.guide_id = actor.id)
                OR (actor.role = 'hod' AND actor.department_id = student.department_id)
              )
            )
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.student_research_scope(p_actor uuid, p_student uuid, p_manage boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS(
    SELECT 1
    FROM profiles a
    JOIN profiles s ON s.id = p_student AND s.role = 'student'
    WHERE a.id = p_actor
      AND (
        a.role IN ('super_admin', 'pg_director')
        OR (
          NOT p_manage
          AND (
            a.role = 'dean'
            OR a.id = s.id
            OR (
              a.institute_id = s.institute_id
              AND (
                (a.role = 'hod' AND a.department_id = s.department_id)
                OR (a.role = 'guide' AND s.guide_id = a.id)
              )
            )
          )
        )
      )
  )
$$;
REVOKE ALL ON FUNCTION public.student_research_scope(uuid, uuid, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.student_research_scope(uuid, uuid, boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
