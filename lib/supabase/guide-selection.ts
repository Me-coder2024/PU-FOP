import type { createServiceClient } from './server';

type Admin = ReturnType<typeof createServiceClient>;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function guideName(email: string) {
  return email.split('@')[0].replace(/[0-9]+$/, '').replace(/[._-]+/g, ' ').trim()
    .replace(/\b[a-z]/g, letter => letter.toUpperCase()) || email;
}

// Only provision on a student's explicit save. Never accept an email from the client.
export async function resolveGuide(admin: Admin, choice: unknown, institute: string, department: string, allowCreate = true) {
  if (typeof choice !== 'string') return null;
  const pending = choice.startsWith('grant:');
  let id = pending ? choice.slice(6) : choice;
  if (!uuid.test(id)) return null;
  if (pending) {
    const {data: grant, error} = await admin.from('role_grants').select('email, department_id')
      .eq('id', id).eq('role', 'guide').eq('institute_id', institute).maybeSingle();
    if (error) throw new Error('Unable to verify the guide grant.');
    if (!grant || (grant.department_id && grant.department_id !== department)) return null;
    const email = grant.email.trim().toLowerCase();
    const lookup = async () => {
      const result = await admin.from('profiles').select('id').eq('email', email).maybeSingle();
      if (result.error) throw new Error('Unable to check guide profile.');
      return result.data;
    };
    let profile = await lookup();
    if (!profile && !allowCreate) return null;
    if (!profile) {
      // The existing auth.users trigger creates the profile using the faculty grants.
      // No password, invitation, or confirmed identity until verified Google login.
      await admin.auth.admin.createUser({email, email_confirm: false, user_metadata: {full_name: guideName(email)}});
      // A concurrent save or first login may have created the same profile.
      profile = await lookup();
      if (!profile) throw new Error('Unable to prepare the guide profile. Please retry.');
    }
    id = profile.id;
  }
  const {data, error} = await admin.rpc('is_assigned_guide', {
    p_guide: id, p_institute: institute, p_department: department,
  });
  if (error) throw new Error('Unable to verify guide eligibility.');
  return data ? id : null;
}
