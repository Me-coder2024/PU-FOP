BEGIN;
CREATE OR REPLACE FUNCTION public.is_assigned_guide(p_guide uuid,p_institute uuid,p_department uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM profiles g WHERE g.id=p_guide AND (
 (g.role='guide' AND g.institute_id=p_institute AND (g.department_id IS NULL OR g.department_id=p_department)) OR
 EXISTS(SELECT 1 FROM role_grants r WHERE lower(r.email)=lower(g.email) AND r.role='guide'
 AND r.institute_id=p_institute AND (r.department_id IS NULL OR r.department_id=p_department))))
$$;
REVOKE ALL ON FUNCTION public.is_assigned_guide(uuid,uuid,uuid) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.is_assigned_guide(uuid,uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
