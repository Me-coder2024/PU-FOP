import { resolveGuide } from '@/lib/supabase/guide-selection';
import { after } from 'next/server';
import { deliverWorkflowMail } from '@/lib/progress/mail';
import { createServerClient, createServiceClient } from '@/lib/supabase/server';
import { resolveDepartment, isPilotDepartment } from '@/lib/config/departments';
import { isLegacyFormDepartment } from '@/lib/config/scoring-criteria';
import { validateDepartmentFields } from '@/lib/config/department-schemas';
import { POST as validateTitle } from '@/app/api/validate-title/route';

export async function POST(request: Request) {
  let stage = 'session';
  try {
    const session = await createServerClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user) return Response.json({ error: 'Sign in again.' }, { status: 401 });
    if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) return Response.json({ error: 'Invalid origin.' }, { status: 403 });
    const body = await request.json();
    const admin = createServiceClient();
    const { data: profile } = await admin.from('profiles').select('*').eq('id',user.id).single();
    if (!profile) return Response.json({ error: 'Profile required.' }, { status: 403 });
    let details: Record<string, unknown> = {};
    if (body.action === 'student_submit') {
      if (profile.role !== 'student') return Response.json({ error: 'Student role required.' }, { status: 403 });
      if (!profile.institute_id || !profile.department_id) {
        return Response.json({ error: 'Your institute and department are not assigned yet. Contact the PG Director.' }, { status: 400 });
      }
      stage = 'guide selection';
      const { data: priorSub } = await admin
        .from('submissions')
        .select('id, guide_id')
        .eq('student_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const lockedGuideId = profile.guide_id || priorSub?.guide_id || null;
      const requestedGuideId = typeof body.guideId === 'string' ? body.guideId.trim() : '';

      if (lockedGuideId) {
        if (requestedGuideId && requestedGuideId !== lockedGuideId &&
            !(requestedGuideId.startsWith('grant:') && await resolveGuide(admin, requestedGuideId, profile.institute_id, profile.department_id, false) === lockedGuideId)) {
          return Response.json({ error: 'Guide selection cannot be changed after submission.' }, { status: 403 });
        }
        if (!profile.guide_id) {
          await admin.from('profiles').update({ guide_id: lockedGuideId }).eq('id', user.id);
        }
      } else {
        if (!requestedGuideId) {
          return Response.json({ error: 'Please select a research guide from your institute before submitting.' }, { status: 400 });
        }
        const validGuide = await resolveGuide(admin, requestedGuideId, profile.institute_id, profile.department_id);
        if (!validGuide) {
          return Response.json({ error: 'Selected guide does not belong to your institute.' }, { status: 400 });
        }
        const { error: guideUpdateErr } = await admin
          .from('profiles')
          .update({ guide_id: validGuide })
          .eq('id', user.id);
        if (guideUpdateErr) {
          return Response.json({ error: 'Unable to save selected guide.' }, { status: 500 });
        }
      }

      stage = 'department validation';
      const { data: department } = await admin.from('departments').select('name').eq('id',profile.department_id || '').single();
      const key = resolveDepartment(department?.name);
      if (!key) return Response.json({ error: 'Department is not enabled.' }, { status: 403 });
      if (isPilotDepartment(key) && !(process.env.APP_ENV === 'staging' && process.env.NEXT_PUBLIC_APP_ENV === 'staging' && process.env.NEXT_PUBLIC_ENABLE_PILOT_DEPARTMENTS === 'true')) return Response.json({ error: 'Official rubric pending. This department is enabled only in staging.' }, { status: 403 });
      if (typeof body.title !== 'string' || typeof body.description !== 'string' || !body.criteria_details || typeof body.criteria_details !== 'object' || Array.isArray(body.criteria_details)) return Response.json({ error: 'Invalid submission fields.' }, { status: 400 });
      details = { ...body.criteria_details, title: body.title, novelty: body.description };
      if (!isLegacyFormDepartment(key)) {
        details = { ...details, schema_version: 2, department: department!.name };
        const errors = validateDepartmentFields(key,details);
        if (errors.length) return Response.json({ error: errors.join(' ') }, { status: 400 });
      } else {
        delete details.schema_version;
        for (const field of ['drugName','dosageForm','primarySubject','coreDomain']) if (!String(details[field] || '').trim()) return Response.json({ error: `${field} is required.` }, { status: 400 });
      }
      if (isLegacyFormDepartment(key) || key === 'QUALITY ASSURANCE') {
        const validation = await validateTitle(new Request(new URL('/api/validate-title',request.url), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...details, title: body.title, novelty: body.description, department: department!.name, excludeSubmissionId: body.submissionId }) }));
        const result = await validation.json();
        if (!validation.ok || !result.canSubmit) return Response.json({ error: 'Title validation did not pass. Review the validation results before submitting.' }, { status: 400 });
      }
    }
    if (body.remarks != null && (typeof body.remarks !== 'string' || body.remarks.length > 4000)) return Response.json({ error: 'Invalid remarks.' }, { status: 400 });
    stage = 'database save';
    const { data, error } = await admin.rpc('title_action', {
      p_actor: user.id, p_action: body.action, p_submission: body.submissionId,
      p_title: body.title, p_description: body.description, p_details: details,
      p_remarks: body.remarks, p_unlocked: body.unlocked,
    });
    if (error) return Response.json({ error: error.message }, { status: 409 });
    after(() => deliverWorkflowMail(user.id,data));
    return Response.json({ success: true, submissionId: data });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const guideError = ['Unable to verify the guide grant.', 'Unable to check guide profile.',
      'Unable to prepare the guide profile. Please retry.', 'Unable to verify guide eligibility.'].includes(message);
    console.error('Title action failed', stage, guideError ? message : error instanceof Error ? error.name : 'Unknown error');
    return Response.json({ error: guideError ? message : 'Unable to save title. Please retry without closing this page.' }, { status: 503 });
  }
}
