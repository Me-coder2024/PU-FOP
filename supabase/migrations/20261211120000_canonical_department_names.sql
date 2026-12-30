-- Standardize all department names in public.departments to the exact permanent spelling & capitalization,
-- consolidate Techno - Technology into Pharmaceutical Technology, and remove Industrial Pharmacy.
BEGIN;

DO $$
DECLARE
  rec RECORD;
  target_id uuid;
  has_roster boolean := to_regclass('public.student_roster') IS NOT NULL;
  has_grants boolean := to_regclass('public.role_grants') IS NOT NULL;
BEGIN
  -- 1. Merge "Techno - technology" / "Techno Pharmacy" / "Techno" into "Pharmaceutical Technology" per institute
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
      UPDATE public.departments
      SET name = 'Pharmaceutical Technology'
      WHERE id = rec.id;
    ELSE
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

  -- 2. Remove "Industrial Pharmacy" / "Industrial Pharmaceutics"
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

  -- 3. Canonicalize spelling & capitalization of all 9 permanent departments
  UPDATE public.departments SET name = 'Pharmaceutics'
    WHERE lower(trim(name)) = 'pharmaceutics' AND name IS DISTINCT FROM 'Pharmaceutics';

  UPDATE public.departments SET name = 'Pharmaceutical Chemistry'
    WHERE lower(trim(name)) IN ('chemistry', 'pharmaceutical chemistry')
      AND name IS DISTINCT FROM 'Pharmaceutical Chemistry';

  UPDATE public.departments SET name = 'Pharmacology'
    WHERE lower(trim(name)) = 'pharmacology' AND name IS DISTINCT FROM 'Pharmacology';

  UPDATE public.departments SET name = 'Pharmaceutical Analysis'
    WHERE lower(trim(name)) = 'pharmaceutical analysis' AND name IS DISTINCT FROM 'Pharmaceutical Analysis';

  UPDATE public.departments SET name = 'Pharmacy Practice'
    WHERE lower(trim(name)) = 'pharmacy practice' AND name IS DISTINCT FROM 'Pharmacy Practice';

  UPDATE public.departments SET name = 'Pharmaceutical Technology'
    WHERE lower(trim(name)) = 'pharmaceutical technology' AND name IS DISTINCT FROM 'Pharmaceutical Technology';

  UPDATE public.departments SET name = 'Regulatory Affairs'
    WHERE lower(trim(name)) = 'regulatory affairs' AND name IS DISTINCT FROM 'Regulatory Affairs';

  UPDATE public.departments SET name = 'Quality Assurance'
    WHERE lower(trim(name)) = 'quality assurance' AND name IS DISTINCT FROM 'Quality Assurance';

  UPDATE public.departments SET name = 'Phytopharmacy&medicine'
    WHERE lower(trim(name)) IN ('phytopharmacy and phytomedicine', 'phytopharmacy & phytomedicine', 'phytopharmacy&medicine')
      AND name IS DISTINCT FROM 'Phytopharmacy&medicine';
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
