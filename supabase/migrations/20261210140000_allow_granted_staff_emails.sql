-- Allow any email domain (including @gmail.com) in profiles for Dean-approved staff role_grants;
-- student @paruluniversity.ac.in enforcement is handled at auth/role-grant entry points.
BEGIN;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_email_domain;
COMMIT;
