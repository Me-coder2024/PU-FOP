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

export function normalizeExportDepartmentName(name: string | null | undefined): string {
  const normalized = (name || '').trim().replace(/\s+/g, ' ');
  const key = normalized.toLowerCase();
  if (key === 'techno - technology' || key === 'techno pharmacy' || key === 'techno') {
    return 'Pharmaceutical Technology';
  }
  if (key === 'industrial pharmacy' || key === 'industrial pharmaceutics') {
    return '';
  }
  return normalized;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function extractCellString(value: ExcelJS.CellValue): { text: string; error?: string } {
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
      return extractCellString(value.result as ExcelJS.CellValue);
    }
    if ('text' in value && typeof value.text === 'string') {
      return { text: normalizeText(value.text) };
    }
  }
  return { text: normalizeText(String(value)) };
}

/**
 * Generates an .xlsx workbook pre-populated with existing roster students and
 * cross-sheet Data Validation dropdowns for Institutes and Departments.
 */
export async function buildStudentRosterWorkbook({
  rows,
  institutes,
  departments,
}: {
  rows: RosterWorkbookRow[];
  institutes: RosterInstitute[];
  departments: RosterDepartment[];
}): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'PU-FOP Portal';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Students');
  sheet.columns = [
    { header: 'Enrollment Number', key: 'enrollment', width: 24, style: { numFmt: '@' } },
    { header: 'Name of Student', key: 'name', width: 32 },
    { header: 'Institute', key: 'institute', width: 38 },
    { header: 'Department', key: 'department', width: 32 },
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

  // Put dropdown options in a dedicated reference sheet so names >255 chars never corrupt Excel.
  const listsSheet = workbook.addWorksheet('Lists', { state: 'hidden' });
  const uniqueInstitutes = [...new Set(institutes.map((i) => normalizeText(i.name)).filter(Boolean))].sort();
  const uniqueDepartments = [
    ...new Set(
      departments
        .map((d) => normalizeText(d.name))
        .filter((name) => Boolean(name) && !isRemovedDepartmentName(name))
    ),
  ].sort();

  listsSheet.getCell('A1').value = 'Institutes';
  listsSheet.getCell('B1').value = 'Departments';
  uniqueInstitutes.forEach((name, idx) => {
    listsSheet.getCell(idx + 2, 1).value = name;
  });
  uniqueDepartments.forEach((name, idx) => {
    listsSheet.getCell(idx + 2, 2).value = name;
  });

  const maxDataRow = Math.max(rows.length + 500, 1000);
  for (let r = 2; r <= maxDataRow; r++) {
    sheet.getCell(r, 1).numFmt = '@';
    if (uniqueInstitutes.length > 0) {
      sheet.getCell(r, 3).dataValidation = {
        type: 'list',
        allowBlank: false,
        showErrorMessage: true,
        errorTitle: 'Invalid Institute',
        error: 'Please select one of the listed institutes from the dropdown.',
        formulae: [`Lists!$A$2:$A$${uniqueInstitutes.length + 1}`],
      };
    }
    if (uniqueDepartments.length > 0) {
      sheet.getCell(r, 4).dataValidation = {
        type: 'list',
        allowBlank: false,
        showErrorMessage: true,
        errorTitle: 'Invalid Department',
        error: 'Please select one of the listed departments from the dropdown.',
        formulae: [`Lists!$B$2:$B$${uniqueDepartments.length + 1}`],
      };
    }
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

  const sheet = workbook.getWorksheet('Students') || workbook.worksheets[0];
  if (!sheet) {
    return { entries: [], errors: ['No worksheet found in the uploaded Excel file.'] };
  }

  const headerRow = sheet.getRow(1);
  const headers = [1, 2, 3, 4].map((col) => extractCellString(headerRow.getCell(col).value).text.toLowerCase());
  const looksValid =
    headers[0].includes('enrollment') &&
    headers[1].includes('name') &&
    headers[2].includes('institute') &&
    headers[3].includes('department');

  if (!looksValid) {
    return {
      entries: [],
      errors: [
        'Invalid columns in row 1. Expected: Enrollment Number, Name of Student, Institute, Department.',
      ],
    };
  }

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
    if (rowNumber === 1) return;

    const col1 = extractCellString(row.getCell(1).value);
    const col2 = extractCellString(row.getCell(2).value);
    const col3 = extractCellString(row.getCell(3).value);
    const col4 = extractCellString(row.getCell(4).value);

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
      errors.push(`Row ${rowNumber}: Unknown Institute "${instituteName}". Select a valid institute from the dropdown.`);
      return;
    }

    const deptLower = departmentName.toLowerCase();
    if (isRemovedDepartmentName(departmentName)) {
      errors.push(
        deptLower.includes('industrial')
          ? `Row ${rowNumber}: "Industrial Pharmacy" is removed. Select a valid department from the dropdown.`
          : `Row ${rowNumber}: "${departmentName}" is merged into "Pharmaceutical Technology". Select "Pharmaceutical Technology" from the dropdown.`
      );
      return;
    }

    const dept = deptByInstitute.get(inst.id)?.get(deptLower);
    if (!dept) {
      errors.push(
        `Row ${rowNumber}: Department "${departmentName}" does not exist under institute "${inst.name}".`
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
