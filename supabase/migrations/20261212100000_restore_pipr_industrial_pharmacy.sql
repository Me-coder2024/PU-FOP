-- Restore "Industrial Pharmacy" department under "Parul Institute of Pharmacy and Research"
-- and re-link any unmapped Industrial Pharmacy student records (enrollment prefix 250823219%) in that institute.
BEGIN;

DO $$
DECLARE
  pipr_id uuid;
  ind_dept_id uuid;
  has_roster boolean := to_regclass('public.student_roster') IS NOT NULL;
BEGIN
  SELECT id INTO pipr_id
  FROM public.institutes
  WHERE lower(trim(name)) = 'parul institute of pharmacy and research'
  LIMIT 1;

  IF pipr_id IS NOT NULL THEN
    -- Standardize casing if an Industrial Pharmacy row already exists
    UPDATE public.departments
    SET name = 'Industrial Pharmacy'
    WHERE institute_id = pipr_id
      AND lower(trim(name)) IN ('industrial pharmacy', 'industrial pharmaceutics')
      AND name IS DISTINCT FROM 'Industrial Pharmacy';

    SELECT id INTO ind_dept_id
    FROM public.departments
    WHERE institute_id = pipr_id
      AND lower(trim(name)) = 'industrial pharmacy'
    LIMIT 1;

    IF ind_dept_id IS NULL THEN
      INSERT INTO public.departments (name, institute_id)
      VALUES ('Industrial Pharmacy', pipr_id)
      RETURNING id INTO ind_dept_id;
    END IF;

    IF has_roster THEN
      UPDATE public.student_roster
      SET department_id = ind_dept_id
      WHERE institute_id = pipr_id
        AND department_id IS NULL
        AND enrollment_number LIKE '250823219%';
    END IF;

    UPDATE public.profiles
    SET department_id = ind_dept_id
    WHERE institute_id = pipr_id
      AND role = 'student'
      AND department_id IS NULL
      AND (university_id LIKE '250823219%' OR email LIKE '250823219%@%');
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
