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
  } finally {
    await db.close();
  }
});

test('exceljs student roster workbook builds pre-filled dropdowns and parses 13-digit enrollments cleanly', async () => {
  const institutes = [
    { id: 'inst-1', name: 'Parul Institute of Pharmacy' },
    { id: 'inst-2', name: 'Parul Institute of Pharmacy & Research' },
  ];
  const departments = [
    { id: 'dept-1', name: 'Pharmaceutics', institute_id: 'inst-1' },
    { id: 'dept-2', name: 'Pharmacology', institute_id: 'inst-1' },
    { id: 'dept-3', name: 'Pharmaceutics', institute_id: 'inst-2' },
    { id: 'dept-4', name: 'Pharmaceutical Technology', institute_id: 'inst-1' },
    { id: 'dept-5', name: 'Industrial Pharmacy', institute_id: 'inst-1' },
    { id: 'dept-6', name: 'Techno - Technology', institute_id: 'inst-1' },
  ];

  const buffer = await buildStudentRosterWorkbook({
    rows: [
      {
        enrollmentNumber: '2403051050025',
        fullName: 'Aarav Patel',
        instituteName: 'Parul Institute of Pharmacy',
        departmentName: 'Pharmaceutics',
      },
    ],
    institutes,
    departments,
  });

  // Add a numeric 13-digit enrollment row and verify cross-sheet validation exists without removed departments
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(buffer));
  const ws = wb.getWorksheet('Students');
  const listsWs = wb.getWorksheet('Lists');
  assert.ok(ws);
  assert.ok(listsWs);
  const deptDropdownValues = [];
  listsWs.getColumn(2).eachCell((cell, rowNum) => {
    if (rowNum > 1) deptDropdownValues.push(cell.value);
  });
  assert.deepEqual(deptDropdownValues, ['Pharmaceutical Technology', 'Pharmaceutics', 'Pharmacology']);
  assert.deepEqual(ws.getCell('C2').dataValidation.formulae, ['Lists!$A$2:$A$3']);
  assert.deepEqual(ws.getCell('D2').dataValidation.formulae, ['Lists!$B$2:$B$4']);

  ws.addRow([2403051050099, 'Priya Shah', 'Parul Institute of Pharmacy & Research', 'Pharmaceutics']);
  const edited = await wb.xlsx.writeBuffer();

  const parsed = await parseStudentRosterWorkbook({
    buffer: new Uint8Array(edited),
    institutes,
    departments,
    allowedDomain: 'paruluniversity.ac.in',
  });

  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.entries.length, 2);
  assert.deepEqual(parsed.entries[0], {
    enrollmentNumber: '2403051050025',
    email: '2403051050025@paruluniversity.ac.in',
    fullName: 'Aarav Patel',
    instituteId: 'inst-1',
    departmentId: 'dept-1',
  });
  assert.deepEqual(parsed.entries[1], {
    enrollmentNumber: '2403051050099',
    email: '2403051050099@paruluniversity.ac.in',
    fullName: 'Priya Shah',
    instituteId: 'inst-2',
    departmentId: 'dept-3',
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
  assert.match(invalid.errors[0], /does not exist under institute/i);
});
