-- Consolidate "Techno - Technology" (and legacy Techno aliases) into "Pharmaceutical Technology"
-- per institute, and remove "Industrial Pharmacy" from public.departments.
BEGIN;

DO $$
DECLARE
  rec RECORD;
  target_id uuid;
  has_roster boolean := to_regclass('public.student_roster') IS NOT NULL;
  has_grants boolean := to_regclass('public.role_grants') IS NOT NULL;
BEGIN
  -- 1. Merge "Techno - Technology" / "Techno Pharmacy" / "Techno" into "Pharmaceutical Technology" per institute
  FOR rec IN
    SELECT id, institute_id
    FROM public.departments
    WHERE lower(trim(name)) IN ('techno - technology', 'techno pharmacy', 'techno')
  LOOP
    SELECT id INTO target_id
    FROM public.departments
    WHERE institute_id IS NOT DISTINCT FROM rec.institute_id
      AND lower(trim(name)) = 'pharmaceutical technology'
      AND id <> rec.id
    LIMIT 1;

    IF target_id IS NULL THEN
      -- Rename in place if this institute doesn't already have "Pharmaceutical Technology"
      UPDATE public.departments
      SET name = 'Pharmaceutical Technology'
      WHERE id = rec.id;
    ELSE
      -- Reassign any references to the existing "Pharmaceutical Technology" row in the same institute
      UPDATE public.profiles SET department_id = target_id WHERE department_id = rec.id;
      UPDATE public.submissions SET department_id = target_id WHERE department_id = rec.id;
      IF has_grants THEN
        UPDATE public.role_grants SET department_id = target_id WHERE department_id = rec.id;
      END IF;
      IF has_roster THEN
        UPDATE public.student_roster SET department_id = target_id WHERE department_id = rec.id;
      END IF;
      DELETE FROM public.departments WHERE id = rec.id;
    END IF;
  END LOOP;

  -- 2. Remove "Industrial Pharmacy" / "Industrial Pharmaceutics" cleanly
  FOR rec IN
    SELECT id
    FROM public.departments
    WHERE lower(trim(name)) IN ('industrial pharmacy', 'industrial pharmaceutics')
  LOOP
    UPDATE public.profiles SET department_id = NULL WHERE department_id = rec.id;
    UPDATE public.submissions SET department_id = NULL WHERE department_id = rec.id;
    IF has_grants THEN
      UPDATE public.role_grants SET department_id = NULL WHERE department_id = rec.id;
    END IF;
    IF has_roster THEN
      UPDATE public.student_roster SET department_id = NULL WHERE department_id = rec.id;
    END IF;
    DELETE FROM public.departments WHERE id = rec.id;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
