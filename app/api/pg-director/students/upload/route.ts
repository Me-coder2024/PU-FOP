import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/utils/require-role';
import { createServiceClient } from '@/lib/supabase/server';
import { fetchAllRows, getAllowedEmailDomain } from '@/lib/utils/pg-director-roster';
import { parseStudentRosterWorkbook } from '@/lib/utils/student-roster-excel';
import type { ProfileRow, StudentRosterRow } from '@/lib/supabase/types';

export const runtime = 'nodejs';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  try {
    const access = await requireRole(req, ['pg_director', 'super_admin']);
    if (access.response) return access.response;
    if (req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) {
      return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 });
    }

    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Please select an .xlsx Excel file to upload.' }, { status: 400 });
    }
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      return NextResponse.json({ error: 'Only .xlsx Excel workbooks are supported.' }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'Excel file must be non-empty and at most 5 MB.' }, { status: 400 });
    }

    const admin = createServiceClient();
    const [institutes, departments, existingRoster, studentProfiles, submissions] = await Promise.all([
      fetchAllRows<{ id: string; name: string }>((from, to) =>
        admin.from('institutes').select('id, name').order('name', { ascending: true }).range(from, to)
      ),
      fetchAllRows<{ id: string; name: string; institute_id: string | null }>((from, to) =>
        admin.from('departments').select('id, name, institute_id').order('name', { ascending: true }).range(from, to)
      ),
      fetchAllRows<Pick<StudentRosterRow, 'enrollment_number'>>((from, to) =>
        admin.from('student_roster').select('enrollment_number').range(from, to)
      ),
      fetchAllRows<Pick<ProfileRow, 'id' | 'email' | 'university_id' | 'full_name' | 'institute_id' | 'department_id' | 'guide_id'>>(
        (from, to) =>
          admin
            .from('profiles')
            .select('id, email, university_id, full_name, institute_id, department_id, guide_id')
            .eq('role', 'student')
            .range(from, to)
      ),
      fetchAllRows<{ student_id: string }>((from, to) =>
        admin.from('submissions').select('student_id').range(from, to)
      ),
    ]);

    const buffer = await file.arrayBuffer();
    const { entries, errors } = await parseStudentRosterWorkbook({
      buffer,
      institutes,
      departments,
      allowedDomain: getAllowedEmailDomain(),
    });

    if (errors.length > 0) {
      return NextResponse.json({ error: errors[0], errors }, { status: 400 });
    }
    if (entries.length === 0) {
      return NextResponse.json({ error: 'The uploaded Excel sheet contains no student rows.' }, { status: 400 });
    }

    const profileByEmail = new Map<string, (typeof studentProfiles)[number]>();
    const profileByEnrollment = new Map<string, (typeof studentProfiles)[number]>();
    for (const p of studentProfiles) {
      if (p.email) profileByEmail.set(p.email.trim().toLowerCase(), p);
      if (p.university_id) profileByEnrollment.set(p.university_id.trim().toLowerCase(), p);
    }
    const studentsWithSubmissions = new Set(submissions.map((s) => s.student_id));

    // Validate institute changes for already-registered students before writing anything.
    const guideClearIds: string[] = [];
    const profileSyncUpdates: {
      id: string;
      full_name: string;
      university_id: string;
      institute_id: string;
      department_id: string;
      clearGuide: boolean;
    }[] = [];

    for (const entry of entries) {
      const existingProfile =
        profileByEmail.get(entry.email) || profileByEnrollment.get(entry.enrollmentNumber.toLowerCase());
      if (!existingProfile) continue;

      let clearGuide = false;
      if (existingProfile.guide_id && existingProfile.institute_id !== entry.instituteId) {
        const { data: guideValid } = await admin.rpc('is_assigned_guide', {
          p_guide: existingProfile.guide_id,
          p_institute: entry.instituteId,
          p_department: entry.departmentId,
        });
        if (!guideValid) {
          if (studentsWithSubmissions.has(existingProfile.id)) {
            return NextResponse.json(
              {
                error: `Enrollment "${entry.enrollmentNumber}" already has a submission under a guide in another institute. Reassign their guide before moving institutes.`,
              },
              { status: 409 }
            );
          }
          clearGuide = true;
          guideClearIds.push(existingProfile.id);
        }
      }

      if (
        existingProfile.full_name !== entry.fullName ||
        existingProfile.university_id !== entry.enrollmentNumber ||
        existingProfile.institute_id !== entry.instituteId ||
        existingProfile.department_id !== entry.departmentId ||
        clearGuide
      ) {
        profileSyncUpdates.push({
          id: existingProfile.id,
          full_name: entry.fullName,
          university_id: entry.enrollmentNumber,
          institute_id: entry.instituteId,
          department_id: entry.departmentId,
          clearGuide,
        });
      }
    }

    const existingKeys = new Set(existingRoster.map((r) => r.enrollment_number.trim().toLowerCase()));
    let createdCount = 0;
    let updatedCount = 0;
    const now = new Date().toISOString();

    const payload = entries.map((e) => {
      if (existingKeys.has(e.enrollmentNumber.toLowerCase())) updatedCount++;
      else createdCount++;
      return {
        enrollment_number: e.enrollmentNumber,
        email: e.email,
        full_name: e.fullName,
        institute_id: e.instituteId,
        department_id: e.departmentId,
        uploaded_by: access.user.id,
        updated_at: now,
      };
    });

    for (let i = 0; i < payload.length; i += 500) {
      const chunk = payload.slice(i, i + 500);
      const { error: upsertErr } = await admin
        .from('student_roster')
        .upsert(chunk, { onConflict: 'enrollment_number' });
      if (upsertErr) {
        return NextResponse.json({ error: upsertErr.message }, { status: 500 });
      }
    }

    // Sync updated academic metadata onto already-registered student profiles.
    for (const upd of profileSyncUpdates) {
      const patch: Partial<ProfileRow> = {
        full_name: upd.full_name,
        university_id: upd.university_id,
        institute_id: upd.institute_id,
        department_id: upd.department_id,
        updated_at: now,
      };
      if (upd.clearGuide) patch.guide_id = null;
      await admin.from('profiles').update(patch).eq('id', upd.id);
    }

    return NextResponse.json({
      success: true,
      totalRows: entries.length,
      createdCount,
      updatedCount,
      syncedProfiles: profileSyncUpdates.length,
      clearedGuides: guideClearIds.length,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to process uploaded Excel sheet.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
