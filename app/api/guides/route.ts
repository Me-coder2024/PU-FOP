import { guideName } from '@/lib/supabase/guide-selection';
import { requireRole } from '@/lib/utils/require-role';
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';

/** Reading the directory must never provision accounts or change active roles. */
export async function GET(req: Request) {
  try {
    const access = await requireRole(req);
    if (access.response) return access.response;
    const instituteId = new URL(req.url).searchParams.get('institute_id');
    const departmentId = new URL(req.url).searchParams.get('department_id');
    if (departmentId && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(departmentId))
      return NextResponse.json({error:'Invalid department.'},{status:400});
    const studentList = access.profile.role === 'student';
    const admin = createServiceClient();
    let grantsQuery = admin.from('role_grants').select('id, email, department_id').eq('role', 'guide');
    let profilesQuery = admin.from('profiles').select('id, full_name, email').eq('role', 'guide');
    if (instituteId) {
      grantsQuery = grantsQuery.eq('institute_id', instituteId);
      profilesQuery = profilesQuery.eq('institute_id', instituteId);
    }
    if (departmentId) {
      grantsQuery = grantsQuery.or(`department_id.eq.${departmentId},department_id.is.null`);
      profilesQuery = profilesQuery.or(`department_id.eq.${departmentId},department_id.is.null`);
    } else if (studentList && instituteId) {
      grantsQuery = grantsQuery.is('department_id', null);
      profilesQuery = profilesQuery.is('department_id', null);
    }
    const [grants, profiles] = await Promise.all([grantsQuery, profilesQuery.order('full_name')]);
    if (grants.error || profiles.error) throw new Error('Unable to load guides. Please retry.');
    const emails = (grants.data || []).map(grant => grant.email.toLowerCase());
    const granted = emails.length
      ? await admin.from('profiles').select('id, full_name, email').in('email', emails)
      : {data: [], error: null};
    if (granted.error) throw new Error('Unable to load guides. Please retry.');
    const directory = new Map((profiles.data || []).map(p => [p.id, p]));
    const byEmail = new Map((granted.data || []).map(p => [p.email.toLowerCase(), p]));
    for (const grant of grants.data || []) {
      const email = grant.email.toLowerCase();
      const profile = byEmail.get(email);
      if (profile) {
        directory.set(profile.id, profile);
      } else if (studentList && instituteId && !directory.has(email)) {
        directory.set(email, {id: 'grant:' + grant.id, full_name: guideName(email), email});
      }
    }
    const guides = [...directory.values()].map(guide => ({
      ...guide, full_name: guide.full_name?.trim() || guideName(guide.email),
    }));
    guides.sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''));
    return NextResponse.json({guides}, {headers: {'Cache-Control': 'private, no-store'}});
  } catch (err) {
    return NextResponse.json({error: err instanceof Error ? err.message : 'Unable to load guides.'}, {status: 503});
  }
}
