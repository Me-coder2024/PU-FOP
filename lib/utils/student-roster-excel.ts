import ExcelJS from 'exceljs';
import { isRemovedDepartmentName } from '@/lib/config/departments';

export interface RosterInstitute {
  id: string;
  name: string;
}

export interface RosterDepartment {
  id: string;
  name: string;
  institute_id: string | null;
}

export interface RosterWorkbookRow {
  enrollmentNumber: string;
  fullName: string;
  instituteName: string;
  departmentName: string;
}

export interface ParsedRosterEntry {
  enrollmentNumber: string;
  email: string;
  fullName: string;
  instituteId: string;
  departmentId: string;
}

const MAX_ROWS = 5000;
const ENROLLMENT_REGEX = /^[a-zA-Z0-9_-]{3,40}$/;

const CANONICAL_DEPARTMENT_BY_KEY: Record<string, string> = {
  pharmaceutics: 'Pharmaceutics',
  'pharmaceutical chemistry': 'Pharmaceutical Chemistry',
  chemistry: 'Pharmaceutical Chemistry',
  pharmacology: 'Pharmacology',
  'pharmaceutical analysis': 'Pharmaceutical Analysis',
  'pharmacy practice': 'Pharmacy Practice',
  'pharmaceutical technology': 'Pharmaceutical Technology',
  'techno - technology': 'Pharmaceutical Technology',
  'techno pharmacy': 'Pharmaceutical Technology',
  techno: 'Pharmaceutical Technology',
  'regulatory affairs': 'Regulatory Affairs',
  'quality assurance': 'Quality Assurance',
  'phytopharmacy&medicine': 'Phytopharmacy&medicine',
  'phytopharmacy & phytomedicine': 'Phytopharmacy&medicine',
  'phytopharmacy and phytomedicine': 'Phytopharmacy&medicine',
};

export function normalizeExportDepartmentName(name: string | null | undefined): string {
  const normalized = (name || '').trim().replace(/\s+/g, ' ');
  const key = normalized.toLowerCase();
  if (key === 'industrial pharmacy' || key === 'industrial pharmaceutics') {
    return '';
  }
  return CANONICAL_DEPARTMENT_BY_KEY[key] ?? normalized;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function extractCellString(cell: ExcelJS.Cell): { text: string; error?: string } {
  const value = cell.value;
  if (value == null) return { text: '' };
  if (typeof value === 'string') return { text: normalizeText(value) };
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value) || !Number.isSafeInteger(value)) {
      return { text: '', error: 'Numeric enrollment value is not a safe integer. Format the cell as Text.' };
    }
    return { text: String(value) };
  }
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE' };
  if (value instanceof Date) return { text: value.toISOString().slice(0, 10) };
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return { text: normalizeText(value.richText.map((part) => part.text).join('')) };
    }
    if ('result' in value) {
      const res = value.result;
      if (typeof res === 'number') {
        if (!Number.isFinite(res) || !Number.isInteger(res) || !Number.isSafeInteger(res)) {
          return { text: '', error: 'Numeric enrollment value is not a safe integer. Format the cell as Text.' };
        }
        return { text: String(res) };
      }
      if (res != null) return { text: normalizeText(String(res)) };
    }
    if ('text' in value && typeof value.text === 'string') {
      return { text: normalizeText(value.text) };
    }
  }
  return { text: normalizeText(cell.text || '') };
}

/**
 * Generates an .xlsx workbook pre-populated with existing roster students.
 * All columns are free-to-type (no Excel dropdown data validations).
 */
export async function buildStudentRosterWorkbook({
  rows,
}: {
  rows: RosterWorkbookRow[];
  institutes?: RosterInstitute[];
  departments?: RosterDepartment[];
}): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'PU-FOP Portal';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Students');
  sheet.columns = [
    { header: 'Enrollment Number', key: 'enrollment', width: 24, style: { numFmt: '@' } },
    { header: 'Name of Student', key: 'name', width: 32 },
    { header: 'Institute', key: 'institute', width: 48 },
    { header: 'Department', key: 'department', width: 34 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, size: 11 };
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFEFF3FF' },
    };
  });

  for (const row of rows) {
    const added = sheet.addRow({
      enrollment: row.enrollmentNumber,
      name: row.fullName,
      institute: row.instituteName,
      department: normalizeExportDepartmentName(row.departmentName),
    });
    added.getCell(1).numFmt = '@';
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer as ArrayBuffer);
}

/**
 * Parses and validates an uploaded student roster .xlsx buffer against live institutes & departments.
 */
export async function parseStudentRosterWorkbook({
  buffer,
  institutes,
  departments,
  allowedDomain,
}: {
  buffer: ArrayBuffer | Uint8Array;
  institutes: RosterInstitute[];
  departments: RosterDepartment[];
  allowedDomain: string;
}): Promise<{ entries: ParsedRosterEntry[]; errors: string[] }> {
  const workbook = new ExcelJS.Workbook();
  const nodeBuffer = Buffer.from(buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer);
  await workbook.xlsx.load(nodeBuffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);

  if (workbook.worksheets.length === 0) {
    return { entries: [], errors: ['No worksheet found in the uploaded Excel file.'] };
  }

  // Locate the worksheet and header row containing Enrollment Number, Name of Student, Institute, and Department.
  const orderedSheets = [
    ...(workbook.getWorksheet('Students') ? [workbook.getWorksheet('Students')!] : []),
    ...workbook.worksheets.filter((ws) => ws.name !== 'Students' && ws.state !== 'hidden' && ws.state !== 'veryHidden'),
    ...workbook.worksheets.filter((ws) => ws.name !== 'Students' && (ws.state === 'hidden' || ws.state === 'veryHidden')),
  ];

  let matchedSheet: ExcelJS.Worksheet | null = null;
  let headerRowNumber = 1;
  let colMap = { enrollment: 1, name: 2, institute: 3, department: 4 };

  for (const candidate of orderedSheets) {
    const maxScanRow = Math.min(candidate.rowCount || 1, 10);
    for (let r = 1; r <= maxScanRow; r++) {
      const row = candidate.getRow(r);
      const maxCol = Math.min(Math.max(row.cellCount, candidate.columnCount, 4), 20);
      let enrollmentCol = 0;
      let nameCol = 0;
      let instituteCol = 0;
      let departmentCol = 0;

      for (let c = 1; c <= maxCol; c++) {
        const text = extractCellString(row.getCell(c)).text.toLowerCase();
        if (!text) continue;
        if (!enrollmentCol && (text.includes('enrollment') || text === 'id' || text.includes('enrolment'))) enrollmentCol = c;
        else if (!nameCol && text.includes('name')) nameCol = c;
        else if (!instituteCol && text.includes('institute')) instituteCol = c;
        else if (!departmentCol && text.includes('department')) departmentCol = c;
      }

      if (enrollmentCol && nameCol && instituteCol && departmentCol) {
        matchedSheet = candidate;
        headerRowNumber = r;
        colMap = { enrollment: enrollmentCol, name: nameCol, institute: instituteCol, department: departmentCol };
        break;
      }
    }
    if (matchedSheet) break;
  }

  if (!matchedSheet) {
    const firstSheet = orderedSheets[0];
    const firstRowPreview = [1, 2, 3, 4]
      .map((c) => extractCellString(firstSheet.getRow(1).getCell(c)).text || '(empty)')
      .join(', ');
    return {
      entries: [],
      errors: [
        `Invalid columns in row 1 of sheet "${firstSheet.name}" (Found: ${firstRowPreview}). Expected: Enrollment Number, Name of Student, Institute, Department.`,
      ],
    };
  }

  const sheet = matchedSheet;

  const instituteMap = new Map<string, RosterInstitute>();
  for (const inst of institutes) {
    instituteMap.set(normalizeText(inst.name).toLowerCase(), inst);
  }

  const deptByInstitute = new Map<string, Map<string, RosterDepartment>>();
  for (const dept of departments) {
    if (!dept.institute_id) continue;
    if (isRemovedDepartmentName(dept.name)) continue;
    const deptKey = normalizeText(dept.name).toLowerCase();
    let map = deptByInstitute.get(dept.institute_id);
    if (!map) {
      map = new Map<string, RosterDepartment>();
      deptByInstitute.set(dept.institute_id, map);
    }
    map.set(deptKey, dept);
  }

  const entries: ParsedRosterEntry[] = [];
  const errors: string[] = [];
  const seenEnrollments = new Set<string>();
  const normalizedDomain = allowedDomain.trim().toLowerCase();

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRowNumber) return;

    const col1 = extractCellString(row.getCell(colMap.enrollment));
    const col2 = extractCellString(row.getCell(colMap.name));
    const col3 = extractCellString(row.getCell(colMap.institute));
    const col4 = extractCellString(row.getCell(colMap.department));

    if (!col1.text && !col2.text && !col3.text && !col4.text && !col1.error) {
      return;
    }

    if (entries.length >= MAX_ROWS) {
      if (errors.length < 25) {
        errors.push(`Row ${rowNumber}: Exceeds maximum limit of ${MAX_ROWS} rows per upload.`);
      }
      return;
    }

    if (col1.error) {
      errors.push(`Row ${rowNumber}: ${col1.error}`);
      return;
    }

    const enrollment = col1.text;
    const fullName = col2.text;
    const instituteName = col3.text;
    const departmentName = col4.text;

    if (!enrollment) {
      errors.push(`Row ${rowNumber}: Enrollment Number is required.`);
      return;
    }
    if (/e\+/i.test(enrollment) || !ENROLLMENT_REGEX.test(enrollment)) {
      errors.push(
        `Row ${rowNumber}: Invalid Enrollment Number "${enrollment}". Use 3-40 alphanumeric characters with no scientific notation or spaces.`
      );
      return;
    }
    const enrollmentKey = enrollment.toLowerCase();
    if (seenEnrollments.has(enrollmentKey)) {
      errors.push(`Row ${rowNumber}: Duplicate Enrollment Number "${enrollment}" in the uploaded sheet.`);
      return;
    }
    seenEnrollments.add(enrollmentKey);

    if (!fullName) {
      errors.push(`Row ${rowNumber}: Student Name is required for enrollment "${enrollment}".`);
      return;
    }
    if (!instituteName) {
      errors.push(`Row ${rowNumber}: Institute is required for enrollment "${enrollment}".`);
      return;
    }
    if (!departmentName) {
      errors.push(`Row ${rowNumber}: Department is required for enrollment "${enrollment}".`);
      return;
    }

    const inst = instituteMap.get(instituteName.toLowerCase());
    if (!inst) {
      errors.push(`Row ${rowNumber}: Unknown Institute "${instituteName}". Check the exact spelling in the database.`);
      return;
    }

    const deptLower = departmentName.toLowerCase();
    if (isRemovedDepartmentName(departmentName)) {
      errors.push(
        deptLower.includes('industrial')
          ? `Row ${rowNumber}: "Industrial Pharmacy" is removed. Enter a valid department name.`
          : `Row ${rowNumber}: "${departmentName}" is merged into "Pharmaceutical Technology". Enter "Pharmaceutical Technology".`
      );
      return;
    }

    const dept = deptByInstitute.get(inst.id)?.get(deptLower);
    if (!dept) {
      errors.push(
        `Row ${rowNumber}: Department "${departmentName}" was not found under institute "${inst.name}". Check the exact spelling.`
      );
      return;
    }

    entries.push({
      enrollmentNumber: enrollment,
      email: `${enrollmentKey}@${normalizedDomain}`,
      fullName,
      instituteId: inst.id,
      departmentId: dept.id,
    });
  });

  return { entries, errors };
}
