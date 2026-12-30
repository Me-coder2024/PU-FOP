/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const ExcelJS = require('exceljs');
const { PGlite } = require('@electric-sql/pglite');

const moduleCache = new Map();
function loadTs(file) {
  const full = path.resolve(__dirname, '..', file);
  if (moduleCache.has(full)) return moduleCache.get(full);
  const m = { exports: {} };
  moduleCache.set(full, m.exports);
  const compiled = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const localRequire = (id) =>
    id.startsWith('@/') ? loadTs(`${id.slice(2)}.ts`) : require(id);
  vm.runInThisContext(`(function(require,module,exports){${compiled}\n})`)(localRequire, m, m.exports);
  return m.exports;
}

const { buildStudentRosterWorkbook, parseStudentRosterWorkbook } = loadTs('lib/utils/student-roster-excel.ts');

test('student_roster migration backfills registered students, locks profile edits, and enforces institute-only guide scope', async () => {
  const db = new PGlite();
  try {
    const runFile = async (rel) => db.exec(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'));
    await runFile('tests/fixtures/research-baseline.sql');
    await db.exec('create table if not exists role_grants(id uuid primary key default gen_random_uuid(), email text, role app_role, institute_id uuid, department_id uuid);');
    for (const name of [
      'student_research_tracking',
      'research_progress',
      'title_workflow',
      'workflow_mail_outbox',
      'pg_research_requests',
      'research_director_access',
      'rpms',
    ]) {
      await runFile(`database/migration_${name}.sql`);
    }
    await runFile('supabase/migrations/20261124043858_faculty_wide_research_access.sql');
    await runFile('supabase/migrations/20261124051146_assignment_audiences_and_finalized_ppt.sql');

    const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
    const inst1 = (await one("insert into institutes(name) values('PIP') returning id")).id;
    const inst2 = (await one("insert into institutes(name) values('PIPR') returning id")).id;
    const deptA = (await one("insert into departments(name,institute_id) values('Pharmaceutics',$1) returning id", [inst1])).id;
    const deptB = (await one("insert into departments(name,institute_id) values('Pharmacology',$1) returning id", [inst1])).id;
    const deptOther = (await one("insert into departments(name,institute_id) values('Pharmaceutics',$1) returning id", [inst2])).id;

    // Guide in inst1/deptB, Student in inst1/deptA (different dept, same institute)
    const guideSameInstOtherDept = (
      await one(
        "insert into profiles(role,institute_id,department_id,email,full_name) values('guide',$1,$2,'guideb@paruluniversity.ac.in','Guide B') returning id",
        [inst1, deptB]
      )
    ).id;
    const guideOtherInst = (
      await one(
        "insert into profiles(role,institute_id,department_id,email,full_name) values('guide',$1,$2,'guide2@paruluniversity.ac.in','Guide Other') returning id",
        [inst2, deptOther]
      )
    ).id;

    // Legacy registered students: one submitted, one not submitted, one incomplete without university_id
    const stuSubmitted = (
      await one(
        "insert into profiles(role,institute_id,department_id,guide_id,email,full_name,university_id) values('student',$1,$2,$3,'2403051050001@paruluniversity.ac.in','Student One','2403051050001') returning id",
        [inst1, deptA, guideSameInstOtherDept]
      )
    ).id;
    await one(
      "insert into profiles(role,institute_id,department_id,email,full_name,university_id) values('student',$1,$2,'2403051050002@paruluniversity.ac.in','Student Two','2403051050002') returning id",
      [inst1, deptA]
    );
    await one(
      "insert into profiles(role,email) values('student','2403051050003@paruluniversity.ac.in') returning id"
    );

    // Apply new migration
    await runFile('supabase/migrations/20261210120000_student_roster_and_institute_guide_scope.sql');

    // Backfill check: all 3 registered students exist in student_roster
    const rosterCount = (await one('select count(*)::int n from student_roster')).n;
    assert.equal(rosterCount, 3);
    const incompleteBackfill = await one("select enrollment_number from student_roster where email='2403051050003@paruluniversity.ac.in'");
    assert.equal(incompleteBackfill.enrollment_number, '2403051050003');

    // Institute-only guide scope check
    assert.equal(
      (await one('select is_assigned_guide($1,$2,$3) ok', [guideSameInstOtherDept, inst1, deptA])).ok,
      true,
      'guide in same institute but different department must be allowed'
    );
    assert.equal(
      (await one('select is_assigned_guide($1,$2,$3) ok', [guideOtherInst, inst1, deptA])).ok,
      false,
      'guide in different institute must still be rejected'
    );

    // Title submission & guide review across different departments in same institute
    const subId = (
      await one("select title_action($1,'student_submit',null,$2,$3,$4::jsonb) id", [
        stuSubmitted,
        'Cross-department institute guide test title',
        'Detailed novelty statement for cross-department guide test',
        JSON.stringify({ drugName: 'Metformin', dosageForm: 'Tablet', primarySubject: 'Pharmaceutics', coreDomain: 'NDDS' }),
      ])
    ).id;
    assert.equal((await one('select research_scope($1,$2) ok', [guideSameInstOtherDept, subId])).ok, true);
    assert.equal((await one('select research_scope($1,$2) ok', [guideOtherInst, subId])).ok, false);
    assert.equal((await one('select student_research_scope($1,$2) ok', [guideSameInstOtherDept, stuSubmitted])).ok, true);

    // Protect student university_id & full_name from authenticated self-edits
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [stuSubmitted]);
    await db.exec('set role authenticated');
    await assert.rejects(
      db.query("update profiles set university_id='HACKED' where id=$1", [stuSubmitted])
    );
    await assert.rejects(
      db.query("update profiles set full_name='Hacked Name' where id=$1", [stuSubmitted])
    );
    await db.exec('reset role');

    // Verify duplicate/removed department cleanup migration
    const deptTech = (await one("insert into departments(name,institute_id) values('Techno - Technology',$1) returning id", [inst1])).id;
    const deptPharmTech = (await one("insert into departments(name,institute_id) values('Pharmaceutical Technology',$1) returning id", [inst1])).id;
    const deptInd = (await one("insert into departments(name,institute_id) values('Industrial Pharmacy',$1) returning id", [inst1])).id;
    await one(
      "insert into student_roster(enrollment_number,email,full_name,institute_id,department_id) values('2403051050055','2403051050055@paruluniversity.ac.in','Tech Student',$1,$2) returning id",
      [inst1, deptTech]
    );
    await one(
      "insert into student_roster(enrollment_number,email,full_name,institute_id,department_id) values('2403051050056','2403051050056@paruluniversity.ac.in','Ind Student',$1,$2) returning id",
      [inst1, deptInd]
    );
    await runFile('supabase/migrations/20261210130000_cleanup_duplicate_departments.sql');
    assert.equal((await one('select count(*)::int n from departments where id in ($1,$2)', [deptTech, deptInd])).n, 0);
    assert.equal(
      (await one("select department_id from student_roster where enrollment_number='2403051050055'")).department_id,
      deptPharmTech
    );
    assert.equal(
      (await one("select department_id from student_roster where enrollment_number='2403051050056'")).department_id,
      null
    );

    // Verify canonical department names migration
    await one("insert into departments(name,institute_id) values('Chemistry',$1) returning id", [inst1]);
    await one("insert into departments(name,institute_id) values('PHYTOPHARMACY AND PHYTOMEDICINE',$1) returning id", [inst1]);
    await one("insert into departments(name,institute_id) values('PHARMACEUTICAL ANALYSIS',$1) returning id", [inst1]);
    await runFile('supabase/migrations/20261211120000_canonical_department_names.sql');
    const deptNames = (await db.query('select name from departments where institute_id=$1 order by name', [inst1])).rows.map((r) => r.name);
    assert.ok(deptNames.includes('Pharmaceutical Chemistry'));
    assert.ok(deptNames.includes('Phytopharmacy&medicine'));
    assert.ok(deptNames.includes('Pharmaceutical Analysis'));
    assert.ok(deptNames.includes('Pharmaceutical Technology'));
    assert.ok(!deptNames.includes('Chemistry'));

    // Verify restore PIPR Industrial Pharmacy migration
    const piprId = (await one("insert into institutes(name) values('Parul Institute of Pharmacy and Research') returning id")).id;
    await one(
      "insert into student_roster(enrollment_number,email,full_name,institute_id,department_id) values('2508232190001','2508232190001@paruluniversity.ac.in','Ind Student PIPR',$1,null)",
      [piprId]
    );
    await runFile('supabase/migrations/20261212100000_restore_pipr_industrial_pharmacy.sql');
    const piprIndDept = await one("select id,name from departments where institute_id=$1 and name='Industrial Pharmacy'", [piprId]);
    assert.ok(piprIndDept);
    assert.equal(
      (await one("select department_id from student_roster where enrollment_number='2508232190001'")).department_id,
      piprIndDept.id
    );

    // Verify adding Pharmaceutical Chemistry to PIPR migration (idempotent)
    await runFile('supabase/migrations/20261212103000_add_pipr_pharmaceutical_chemistry.sql');
    await runFile('supabase/migrations/20261212103000_add_pipr_pharmaceutical_chemistry.sql');
    assert.equal(
      (await one("select count(*)::int n from departments where institute_id=$1 and name='Pharmaceutical Chemistry'", [piprId])).n,
      1
    );

    // Verify pg_director_delete_students (individual & delete all) preserves staff and cleans up FK child rows
    const pgDirector = (
      await one(
        "insert into profiles(role,institute_id,email,full_name) values('pg_director',$1,'pg@paruluniversity.ac.in','PG Dir') returning id",
        [inst1]
      )
    ).id;
    await runFile('supabase/migrations/20261211130000_pg_director_delete_students.sql');

    // Individual delete of submitted student + their submission & research_projects (staff untouched)
    await db.query('select pg_director_delete_students($1,$2,$3)', [pgDirector, null, [stuSubmitted]]);
    assert.equal((await one('select count(*)::int n from profiles where id=$1', [stuSubmitted])).n, 0);
    assert.equal((await one('select count(*)::int n from submissions where id=$1', [subId])).n, 0);
    assert.equal((await one('select count(*)::int n from research_projects where student_id=$1', [stuSubmitted])).n, 0);
    assert.equal((await one('select count(*)::int n from profiles where id in ($1,$2)', [pgDirector, guideSameInstOtherDept])).n, 2);
  } finally {
    await db.close();
  }
});

test('exceljs student roster workbook is free-to-type without dropdowns and parses 13-digit enrollments cleanly', async () => {
  const institutes = [
    { id: 'inst-1', name: 'Parul Institute of Pharmacy' },
    { id: 'inst-2', name: 'Parul Institute of Pharmacy & Research' },
  ];
  const departments = [
    { id: 'dept-1', name: 'Pharmaceutics', institute_id: 'inst-1' },
    { id: 'dept-2', name: 'Pharmacology', institute_id: 'inst-1' },
    { id: 'dept-3', name: 'Pharmaceutics', institute_id: 'inst-2' },
    { id: 'dept-4', name: 'Pharmaceutical Technology', institute_id: 'inst-1' },
    { id: 'dept-5', name: 'Pharmaceutical Chemistry', institute_id: 'inst-1' },
    { id: 'dept-6', name: 'Phytopharmacy&medicine', institute_id: 'inst-1' },
    { id: 'dept-7', name: 'Industrial Pharmacy', institute_id: 'inst-2' },
  ];

  const buffer = await buildStudentRosterWorkbook({
    rows: [
      {
        enrollmentNumber: '2403051050025',
        fullName: 'Aarav Patel',
        instituteName: 'Parul Institute of Pharmacy',
        departmentName: 'Chemistry',
      },
    ],
    institutes,
    departments,
  });

  // Verify free-to-type (no Lists sheet and no dataValidation dropdowns) and canonicalized export name
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(buffer));
  const ws = wb.getWorksheet('Students');
  assert.ok(ws);
  assert.equal(wb.getWorksheet('Lists'), undefined);
  assert.equal(ws.getCell('C2').dataValidation, undefined);
  assert.equal(ws.getCell('D2').dataValidation, undefined);
  assert.equal(ws.getCell('D2').value, 'Pharmaceutical Chemistry');

  ws.addRow([2403051050099, 'Priya Shah', 'Parul Institute of Pharmacy & Research', 'Pharmaceutics']);
  ws.addRow(['2508232190001', 'Kasim Gulamaliwala', 'Parul Institute of Pharmacy & Research', 'Industrial Pharmacy']);
  const edited = await wb.xlsx.writeBuffer();

  const parsed = await parseStudentRosterWorkbook({
    buffer: new Uint8Array(edited),
    institutes,
    departments,
    allowedDomain: 'paruluniversity.ac.in',
  });

  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.entries.length, 3);
  assert.deepEqual(parsed.entries[0], {
    enrollmentNumber: '2403051050025',
    email: '2403051050025@paruluniversity.ac.in',
    fullName: 'Aarav Patel',
    instituteId: 'inst-1',
    departmentId: 'dept-5',
  });
  assert.deepEqual(parsed.entries[1], {
    enrollmentNumber: '2403051050099',
    email: '2403051050099@paruluniversity.ac.in',
    fullName: 'Priya Shah',
    instituteId: 'inst-2',
    departmentId: 'dept-3',
  });
  assert.deepEqual(parsed.entries[2], {
    enrollmentNumber: '2508232190001',
    email: '2508232190001@paruluniversity.ac.in',
    fullName: 'Kasim Gulamaliwala',
    instituteId: 'inst-2',
    departmentId: 'dept-7',
  });

  // Invalid department for institute-2 (Pharmacology only exists under inst-1 in this fixture)
  ws.addRow(['2403051050100', 'Bad Dept', 'Parul Institute of Pharmacy & Research', 'Pharmacology']);
  const badBuffer = await wb.xlsx.writeBuffer();
  const invalid = await parseStudentRosterWorkbook({
    buffer: new Uint8Array(badBuffer),
    institutes,
    departments,
    allowedDomain: 'paruluniversity.ac.in',
  });
  assert.equal(invalid.errors.length, 1);
  assert.match(invalid.errors[0], /was not found under institute/i);

  // Also verify parsing when Sheet1 is blank and the data is on Sheet2
  const multiWb = new ExcelJS.Workbook();
  multiWb.addWorksheet('Sheet1');
  const dataSheet = multiWb.addWorksheet('Sheet2');
  dataSheet.addRow(['Enrollment Number', 'Name of Student', 'Institute', 'Department']);
  dataSheet.addRow(['2508212110001', 'AMAN MISHRA', 'Parul Institute of Pharmacy', 'Pharmaceutics']);
  const multiBuf = await multiWb.xlsx.writeBuffer();
  const multiParsed = await parseStudentRosterWorkbook({
    buffer: new Uint8Array(multiBuf),
    institutes,
    departments,
    allowedDomain: 'paruluniversity.ac.in',
  });
  assert.equal(multiParsed.errors.length, 0);
  assert.equal(multiParsed.entries.length, 1);
  assert.equal(multiParsed.entries[0].enrollmentNumber, '2508212110001');

  // Verify empty Download Template has exact 4 headers, text numFmt on Enrollment, and zero data rows
  const templateBuf = await buildStudentRosterWorkbook({ rows: [] });
  const tplWb = new ExcelJS.Workbook();
  await tplWb.xlsx.load(Buffer.from(templateBuf));
  const tplWs = tplWb.getWorksheet('Students');
  assert.ok(tplWs);
  assert.equal(tplWs.rowCount, 1);
  assert.deepEqual(
    [1, 2, 3, 4].map((c) => tplWs.getRow(1).getCell(c).value),
    ['Enrollment Number', 'Name of Student', 'Institute', 'Department']
  );
  assert.equal(tplWs.getColumn(1).numFmt, '@');
});

test('filtered Excel export shows only for institute/status filters (not department) and exports Enrollment Number + Name of Student only', async () => {
  const {
    shouldShowFilteredRosterExport,
    buildFilteredRosterExportRows,
    buildXlsxBytes,
  } = loadTs('lib/utils/xlsx-export.ts');

  assert.equal(
    shouldShowFilteredRosterExport({ instFilter: 'all', deptFilter: 'all', statusFilter: 'all' }),
    false
  );
  assert.equal(
    shouldShowFilteredRosterExport({ instFilter: 'inst-1', deptFilter: 'all', statusFilter: 'all' }),
    true
  );
  assert.equal(
    shouldShowFilteredRosterExport({ instFilter: 'all', deptFilter: 'all', statusFilter: 'not_submitted' }),
    true
  );
  assert.equal(
    shouldShowFilteredRosterExport({ instFilter: 'inst-1', deptFilter: 'all', statusFilter: 'finalized' }),
    true
  );
  assert.equal(
    shouldShowFilteredRosterExport({ instFilter: 'inst-1', deptFilter: 'dept-1', statusFilter: 'all' }),
    false
  );
  assert.equal(
    shouldShowFilteredRosterExport({ instFilter: 'inst-1', deptFilter: 'dept-1', statusFilter: 'submitted' }),
    false
  );

  const { headers, rows } = buildFilteredRosterExportRows([
    { enrollmentNumber: '2508212110001', studentName: 'AMAN MISHRA' },
    { enrollmentNumber: '2508212110002', studentName: 'ANUSHKA HALDAR' },
  ]);
  assert.deepEqual(headers, ['Enrollment Number', 'Name of Student']);
  assert.deepEqual(rows, [
    ['2508212110001', 'AMAN MISHRA'],
    ['2508212110002', 'ANUSHKA HALDAR'],
  ]);

  const bytes = buildXlsxBytes({ sheetName: 'Filtered Students', headers, rows });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(bytes));
  const ws = wb.getWorksheet('Filtered Students');
  assert.ok(ws);
  assert.equal(ws.rowCount, 3);
  assert.deepEqual(
    [1, 2, 3].map((c) => ws.getRow(1).getCell(c).value ?? null),
    ['Enrollment Number', 'Name of Student', null]
  );
  assert.equal(ws.getRow(2).getCell(1).value, '2508212110001');
  assert.equal(ws.getRow(2).getCell(2).value, 'AMAN MISHRA');
  assert.equal(ws.getRow(3).getCell(1).value, '2508212110002');
  assert.equal(ws.getRow(3).getCell(2).value, 'ANUSHKA HALDAR');
});
