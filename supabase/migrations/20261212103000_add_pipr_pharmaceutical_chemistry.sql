-- Add "Pharmaceutical Chemistry" department under "Parul Institute of Pharmacy and Research" (PIPR).
BEGIN;

DO $$
DECLARE
  pipr_id uuid;
BEGIN
  SELECT id INTO pipr_id
  FROM public.institutes
  WHERE lower(trim(name)) = 'parul institute of pharmacy and research'
  LIMIT 1;

  IF pipr_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.departments
      WHERE institute_id = pipr_id
        AND lower(trim(name)) = 'pharmaceutical chemistry'
    ) THEN
      INSERT INTO public.departments (name, institute_id)
      VALUES ('Pharmaceutical Chemistry', pipr_id);
    END IF;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
