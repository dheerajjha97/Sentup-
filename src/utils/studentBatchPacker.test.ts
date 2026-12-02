import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BatchStateDoc,
  CompactStudentMapEntry,
  buildStudentBatchDocId,
  planDeleteFromBatches,
  planUpsertIntoBatches,
} from './studentBatchPacker';

function makeEntry(
  id: string,
  schoolCode: string,
  examType: 'MATRIC (10th)' | 'INTERMEDIATE (+2)',
  teachers: string[] = [],
  clerks: string[] = []
): CompactStudentMapEntry {
  return {
    id,
    serialNo: 1,
    examType,
    examYear: '2026',
    faculty: examType === 'MATRIC (10th)' ? 'SECONDARY' : 'ARTS',
    bsebUniqueId: '2251233060001',
    schoolCode,
    schoolName: `${schoolCode} - TEST HIGH SCHOOL`,
    studentName: `STUDENT ${id}`,
    motherName: 'MOTHER',
    fatherName: 'FATHER',
    dob: '01/01/2009',
    gender: 'MALE',
    maritalStatus: 'UNMARRIED',
    aadhaarNo: '',
    studentCategory: 'REGULAR',
    casteCategory: 'GENERAL',
    differentlyAbled: 'NO',
    registrationNo: 'R-23306-0001-25',
    rollCode: schoolCode,
    rollNumber: 'XXXXXXXX',
    examCenter: 'XXXXXXXX',
    langSubject1: '306 - Hindi',
    langSubject2: '305 - English',
    compulsorySubject1: '321 - History',
    compulsorySubject2: '322 - Political Science',
    compulsorySubject3: '323 - Geography',
    compulsorySubject4: '',
    additionalSubject: '',
    allSubjectsSummary: '306 - Hindi, 305 - English',
    sourceFileName: 'test.pdf',
    sourcePageNumber: 1,
    extractionMethod: 'HYBRID_OCR',
    interSentUp: {
      lang1Subject: '306-Hindi',
      lang1Marks: '',
      lang2Subject: '305-English',
      lang2Marks: '',
      elective1Subject: '321-History',
      elective1Theory: '',
      elective1Practical: '0',
      elective2Subject: '322-Pol.Sc.',
      elective2Theory: '',
      elective2Practical: '0',
      elective3Subject: '323-Geography',
      elective3Theory: '',
      elective3Practical: '0',
      additionalSubject: '---',
      additionalTheory: '---',
      additionalPractical: '---',
      vocationalSubject: '---',
      vocationalTheory: '---',
      vocationalPractical: '---',
      resultStatus: 'SENT-UP',
    },
    matricSentUp: {
      milTheory: '',
      silTheory: '',
      matTheory: '',
      sciTheory: '',
      sscTheory: '',
      engTheory: '',
      optTheory: '',
      vocTheory: '',
      sciPractical: '',
      sscLitAct: '',
      sscPrWork: '',
      optPractical: '',
      vocPractical: '',
    },
    assignedTeacherEmails: teachers,
    assignedClerkEmails: clerks,
    teacherEnteredSlots: [],
  };
}

test('planUpsertIntoBatches packs 250 students into 3 chunk docs (100, 100, 50) per School+Class', () => {
  const empty = new Map<string, BatchStateDoc>();
  const items = Array.from({ length: 250 }, (_, idx) => {
    const id = `stu_${idx + 1}`;
    return {
      studentKey: id,
      schoolCode: '23306',
      examType: 'INTERMEDIATE (+2)' as const,
      entry: makeEntry(
        id,
        '23306',
        'INTERMEDIATE (+2)',
        idx % 2 === 0 ? ['t1@gmail.com'] : ['t2@gmail.com'],
        ['clerk1@gmail.com']
      ),
    };
  });

  const res = planUpsertIntoBatches(empty, 'ownerUid123', items, 100, 450_000);
  assert.equal(res.dirtyBatchIds.length, 3);
  assert.equal(res.deletedBatchIds.length, 0);
  assert.equal(res.nextBatches.size, 3);

  const counts = Array.from(res.nextBatches.values())
    .sort((a, b) => a.chunkIndex - b.chunkIndex)
    .map((b) => Object.keys(b.students).length);
  assert.deepEqual(counts, [100, 100, 50]);

  const firstBatch = res.nextBatches.get(
    buildStudentBatchDocId('ownerUid123', '23306', 'INTERMEDIATE (+2)', 0)
  );
  assert.ok(firstBatch);
  assert.deepEqual(firstBatch.assignedTeacherEmails, ['t1@gmail.com', 't2@gmail.com']);
  assert.deepEqual(firstBatch.assignedClerkEmails, ['clerk1@gmail.com']);
});

test('planUpsertIntoBatches updates student in-place with 1 dirty batch and moves cleanly when schoolCode changes', () => {
  const empty = new Map<string, BatchStateDoc>();
  const initial = planUpsertIntoBatches(empty, 'ownerUid123', [
    {
      studentKey: 'stu_1',
      schoolCode: '51803',
      examType: 'MATRIC (10th)',
      entry: makeEntry('stu_1', '51803', 'MATRIC (10th)', ['a@gmail.com']),
    },
  ]);

  // Simulate cloud save
  for (const b of initial.nextBatches.values()) b.existsInCloud = true;

  // Move stu_1 to schoolCode 31337
  const moved = planUpsertIntoBatches(initial.nextBatches, 'ownerUid123', [
    {
      studentKey: 'stu_1',
      schoolCode: '31337',
      examType: 'MATRIC (10th)',
      entry: makeEntry('stu_1', '31337', 'MATRIC (10th)', ['b@gmail.com']),
    },
  ]);

  assert.equal(moved.deletedBatchIds.length, 1);
  assert.equal(moved.dirtyBatchIds.length, 1);
  assert.equal(moved.nextBatches.size, 1);
  const newBatch = moved.nextBatches.get(moved.dirtyBatchIds[0])!;
  assert.equal(newBatch.schoolCode, '31337');
  assert.deepEqual(newBatch.assignedTeacherEmails, ['b@gmail.com']);
});

test('planDeleteFromBatches deletes entire batch doc when emptied and recomputes emails when partially emptied', () => {
  const empty = new Map<string, BatchStateDoc>();
  const initial = planUpsertIntoBatches(empty, 'ownerUid123', [
    {
      studentKey: 'stu_1',
      schoolCode: '23306',
      examType: 'INTERMEDIATE (+2)',
      entry: makeEntry('stu_1', '23306', 'INTERMEDIATE (+2)', ['t1@gmail.com']),
    },
    {
      studentKey: 'stu_2',
      schoolCode: '23306',
      examType: 'INTERMEDIATE (+2)',
      entry: makeEntry('stu_2', '23306', 'INTERMEDIATE (+2)', ['t2@gmail.com']),
    },
  ]);
  for (const b of initial.nextBatches.values()) b.existsInCloud = true;

  // Partial delete: removes stu_1 -> 1 dirty batch, t1 removed from union
  const partial = planDeleteFromBatches(initial.nextBatches, ['stu_1', 'missing_key']);
  assert.equal(partial.dirtyBatchIds.length, 1);
  assert.equal(partial.deletedBatchIds.length, 0);
  assert.deepEqual(partial.notFoundKeys, ['missing_key']);
  const remainingBatch = partial.nextBatches.get(partial.dirtyBatchIds[0])!;
  assert.deepEqual(remainingBatch.assignedTeacherEmails, ['t2@gmail.com']);

  // Final delete: removes stu_2 -> batch doc deleted!
  const emptied = planDeleteFromBatches(partial.nextBatches, ['stu_2']);
  assert.equal(emptied.dirtyBatchIds.length, 0);
  assert.equal(emptied.deletedBatchIds.length, 1);
  assert.equal(emptied.nextBatches.size, 0);
});
