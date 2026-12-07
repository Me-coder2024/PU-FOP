-- Synced from the applied Supabase migration 20261124165405.
BEGIN;
ALTER FUNCTION public.assign_guide(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.log_audit(uuid,text,text,uuid,jsonb,jsonb) SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION public.assign_guide(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_audit(uuid,text,text,uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_guide(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.log_audit(uuid,text,text,uuid,jsonb,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

