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
      const created = await admin.auth.admin.createUser({email, email_confirm: false, user_metadata: {full_name: guideName(email)}});
      // A concurrent save or first login may have created the same profile.
      profile = await lookup();
      if (!profile) {
        // Some installations have no auth-to-profile trigger. Recover partial
        // registrations by exact email, without modifying existing accounts.
        let account = created.data.user;
        if (!account && ['email_exists', 'user_already_exists'].includes(created.error?.code || '')) {
          for (let page = 1; ; page++) {
            const result = await admin.auth.admin.listUsers({page, perPage: 200});
            if (result.error) break;
            account = result.data.users.find(u => u.email?.toLowerCase() === email) ?? null;
            if (account || !result.data.nextPage) break;
          }
        }
        if (account && account.email?.toLowerCase() === email) {
          const current = await admin.from('role_grants').select('id, department_id').eq('id', id)
            .eq('role','guide').eq('email',email).eq('institute_id',institute).maybeSingle();
          if (!current.data || current.data.department_id !== grant.department_id) return null;
          const saved = await admin.from('profiles').insert({
            id: account.id, email, full_name: guideName(email), role: 'guide',
            institute_id: institute, department_id: grant.department_id,
          });
          if (saved.error && saved.error.code !== '23505') console.error('Guide profile insert failed', saved.error.code);
          profile = await lookup();
        }
      }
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
