import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/utils/require-role';
import { createServiceClient } from '@/lib/supabase/server';
import { fetchAllRows, isMissingRosterTableError } from '@/lib/utils/pg-director-roster';
import { buildStudentRosterWorkbook } from '@/lib/utils/student-roster-excel';
import type { StudentRosterRow } from '@/lib/supabase/types';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  try {
    const access = await requireRole(req, ['pg_director', 'super_admin']);
    if (access.response) return access.response;

    const isTemplate = new URL(req.url).searchParams.get('template') === '1';

    if (isTemplate) {
      const buffer = await buildStudentRosterWorkbook({ rows: [] });
      const copy = new Uint8Array(buffer.byteLength);
      copy.set(buffer);

      return new Response(copy.buffer, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="student-roster-template.xlsx"',
          'Cache-Control': 'private, no-store',
        },
      });
    }

    const admin = createServiceClient();
    const [rosterRows, institutes, departments] = await Promise.all([
      fetchAllRows<StudentRosterRow>((from, to) =>
        admin.from('student_roster').select('*').order('enrollment_number', { ascending: true }).range(from, to)
      ).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : '';
        if (isMissingRosterTableError(msg)) {
          throw new Error('Student roster table is missing. Please run the 20261210120000 migration SQL in Supabase first.');
        }
        throw err;
      }),
      fetchAllRows<{ id: string; name: string }>((from, to) =>
        admin.from('institutes').select('id, name').order('name', { ascending: true }).range(from, to)
      ),
      fetchAllRows<{ id: string; name: string; institute_id: string | null }>((from, to) =>
        admin.from('departments').select('id, name, institute_id').order('name', { ascending: true }).range(from, to)
      ),
    ]);

    const instMap = new Map(institutes.map((i) => [i.id, i.name]));
    const deptMap = new Map(departments.map((d) => [d.id, d.name]));

    const buffer = await buildStudentRosterWorkbook({
      rows: rosterRows.map((r) => ({
        enrollmentNumber: r.enrollment_number,
        fullName: r.full_name,
        instituteName: (r.institute_id && instMap.get(r.institute_id)) || '',
        departmentName: (r.department_id && deptMap.get(r.department_id)) || '',
      })),
      institutes,
      departments,
    });

    const copy = new Uint8Array(buffer.byteLength);
    copy.set(buffer);
    const filename = `student-roster-${new Date().toISOString().slice(0, 10)}.xlsx`;

    return new Response(copy.buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to generate student roster Excel sheet.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
