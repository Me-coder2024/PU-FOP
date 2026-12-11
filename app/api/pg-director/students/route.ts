import { NextResponse } from 'next/server';
import type { ProfileRow } from '@/lib/supabase/types';
import { requireRole } from '@/lib/utils/require-role';
import { createServiceClient } from '@/lib/supabase/server';
import {
  ENROLLMENT_PATTERN,
  getAllowedEmailDomain,
  loadMergedStudentRoster,
} from '@/lib/utils/pg-director-roster';
import { deleteStudentsFallback, isMissingRpcError } from '@/lib/utils/pg-director-delete';

export async function GET(req: Request) {
  try {
    const access = await requireRole(req, ['pg_director', 'super_admin']);
    if (access.response) return access.response;

    const admin = createServiceClient();
    const { entries, institutes, departments, rosterReady } = await loadMergedStudentRoster(admin);
    return NextResponse.json(
      { entries, institutes, departments, rosterReady },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to load student roster.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const access = await requireRole(req, ['pg_director', 'super_admin']);
    if (access.response) return access.response;
    if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) {
      return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 });
    }

    const body = await req.json();
    const rosterId = typeof body.rosterId === 'string' ? body.rosterId : null;
    const profileId = typeof body.profileId === 'string' ? body.profileId : null;
    const enrollmentNumber = typeof body.enrollmentNumber === 'string' ? body.enrollmentNumber.trim() : '';
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim().replace(/\s+/g, ' ') : '';
    const instituteId = typeof body.instituteId === 'string' ? body.instituteId.trim() : '';
    const departmentId = typeof body.departmentId === 'string' ? body.departmentId.trim() : '';

    if (!rosterId && !profileId) {
      return NextResponse.json({ error: 'Student identifier is required.' }, { status: 400 });
    }
    if (!ENROLLMENT_PATTERN.test(enrollmentNumber)) {
      return NextResponse.json(
        { error: 'Enrollment number must be 3-40 alphanumeric characters with no spaces.' },
        { status: 400 }
      );
    }
    if (!fullName) {
      return NextResponse.json({ error: 'Student name is required.' }, { status: 400 });
    }
    if (!instituteId || !departmentId) {
      return NextResponse.json({ error: 'Institute and department are required.' }, { status: 400 });
    }

    const admin = createServiceClient();
    const { data: dept } = await admin
      .from('departments')
      .select('id')
      .eq('id', departmentId)
      .eq('institute_id', instituteId)
      .maybeSingle();

    if (!dept) {
      return NextResponse.json({ error: 'Selected department does not belong to the selected institute.' }, { status: 400 });
    }

    const newEmail = `${enrollmentNumber.toLowerCase()}@${getAllowedEmailDomain()}`;
    const escapedEnrollment = enrollmentNumber.replace(/[\\%_]/g, '\\$&');
    const escapedEmail = newEmail.replace(/[\\%_]/g, '\\$&');

    // Check for duplicate enrollment/email in student_roster
    const { data: rosterConflicts } = await admin
      .from('student_roster')
      .select('id')
      .or(`enrollment_number.ilike.${escapedEnrollment},email.ilike.${escapedEmail}`);

    if ((rosterConflicts || []).some((row) => row.id !== rosterId)) {
      return NextResponse.json(
        { error: `Enrollment number "${enrollmentNumber}" already exists in the roster.` },
        { status: 409 }
      );
    }

    // Check for duplicate email/university_id in profiles
    const { data: profileConflicts } = await admin
      .from('profiles')
      .select('id')
      .or(`email.ilike.${escapedEmail},university_id.ilike.${escapedEnrollment}`);

    if ((profileConflicts || []).some((row) => row.id !== profileId)) {
      return NextResponse.json(
        { error: `Another registered user already uses "${enrollmentNumber}".` },
        { status: 409 }
      );
    }

    let clearGuideId = false;
    if (profileId) {
      const { data: existingProfile } = await admin
        .from('profiles')
        .select('id, email, role, institute_id, guide_id')
        .eq('id', profileId)
        .single();

      if (!existingProfile || existingProfile.role !== 'student') {
        return NextResponse.json({ error: 'Student profile not found.' }, { status: 404 });
      }

      if (existingProfile.guide_id && existingProfile.institute_id !== instituteId) {
        const { data: guideValid } = await admin.rpc('is_assigned_guide', {
          p_guide: existingProfile.guide_id,
          p_institute: instituteId,
          p_department: departmentId,
        });
        if (!guideValid) {
          const { count: subCount } = await admin
            .from('submissions')
            .select('id', { count: 'exact', head: true })
            .eq('student_id', profileId);

          if ((subCount || 0) > 0) {
            return NextResponse.json(
              {
                error:
                  'This student already has a submission with a guide in another institute. Reassign their guide before moving institutes.',
              },
              { status: 409 }
            );
          }
          clearGuideId = true;
        }
      }

      if (existingProfile.email.toLowerCase() !== newEmail) {
        const { error: authErr } = await admin.auth.admin.updateUserById(profileId, { email: newEmail });
        if (authErr) {
          return NextResponse.json({ error: `Could not update login email: ${authErr.message}` }, { status: 409 });
        }
      }

      const profileUpdate: Partial<ProfileRow> = {
        full_name: fullName,
        university_id: enrollmentNumber,
        email: newEmail,
        institute_id: instituteId,
        department_id: departmentId,
        updated_at: new Date().toISOString(),
      };
      if (clearGuideId) profileUpdate.guide_id = null;

      const { error: profileErr } = await admin.from('profiles').update(profileUpdate).eq('id', profileId);
      if (profileErr) {
        return NextResponse.json({ error: profileErr.message }, { status: 500 });
      }
    }

    if (rosterId) {
      const { error: rosterErr } = await admin
        .from('student_roster')
        .update({
          enrollment_number: enrollmentNumber,
          email: newEmail,
          full_name: fullName,
          institute_id: instituteId,
          department_id: departmentId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', rosterId);
      if (rosterErr) {
        return NextResponse.json({ error: rosterErr.message }, { status: 500 });
      }
    } else {
      const { error: insertErr } = await admin.from('student_roster').upsert(
        {
          enrollment_number: enrollmentNumber,
          email: newEmail,
          full_name: fullName,
          institute_id: instituteId,
          department_id: departmentId,
          uploaded_by: access.user.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'enrollment_number' }
      );
      if (insertErr) {
        return NextResponse.json({ error: insertErr.message }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to update student record.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const access = await requireRole(req, ['pg_director', 'super_admin']);
    if (access.response) return access.response;
    if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) {
      return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const deleteAll = body.deleteAll === true;
    const rosterId = typeof body.rosterId === 'string' && body.rosterId ? body.rosterId : null;
    const profileId = typeof body.profileId === 'string' && body.profileId ? body.profileId : null;

    if (!deleteAll && !rosterId && !profileId) {
      return NextResponse.json({ error: 'Specify a student entry or deleteAll.' }, { status: 400 });
    }

    const admin = createServiceClient();
    let deletedProfileIds: string[] = [];

    const { data: rpcDeleted, error: rpcErr } = await admin.rpc('pg_director_delete_students', {
      p_actor: access.user.id,
      p_roster_ids: rosterId ? [rosterId] : null,
      p_profile_ids: profileId ? [profileId] : null,
      p_delete_all: deleteAll,
    });

    if (rpcErr) {
      if (!isMissingRpcError(rpcErr.message)) {
        return NextResponse.json({ error: rpcErr.message }, { status: 500 });
      }
      deletedProfileIds = await deleteStudentsFallback({
        admin,
        actorId: access.user.id,
        rosterId,
        profileId,
        deleteAll,
      });
    } else {
      deletedProfileIds = rpcDeleted || [];
    }

    // Remove Supabase Auth users for deleted student profiles so they can re-register cleanly if re-uploaded later.
    for (const uid of deletedProfileIds) {
      try {
        await admin.auth.admin.deleteUser(uid);
      } catch (authDelErr) {
        console.warn(`[PG Director Delete] Auth cleanup warning for ${uid}:`, authDelErr);
      }
    }

    return NextResponse.json({
      success: true,
      deletedProfiles: deletedProfileIds.length,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to delete student data.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
