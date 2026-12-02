import { ExamType, InterSentUpMarks, MatricSentUpMarks } from '../types/admitCard';

export const MAX_STUDENTS_PER_BATCH = 100;
export const MAX_BATCH_APPROX_BYTES = 450_000;

export interface CompactStudentMapEntry {
  id: string;
  serialNo: number;
  examType: ExamType;
  examYear: string;
  faculty: string;
  bsebUniqueId: string;
  schoolCode: string;
  schoolName: string;
  studentName: string;
  motherName: string;
  fatherName: string;
  dob: string;
  gender: string;
  maritalStatus: string;
  aadhaarNo: string;
  studentCategory: string;
  casteCategory: string;
  differentlyAbled: string;
  registrationNo: string;
  rollCode: string;
  rollNumber: string;
  examCenter: string;
  langSubject1: string;
  langSubject2: string;
  compulsorySubject1: string;
  compulsorySubject2: string;
  compulsorySubject3: string;
  compulsorySubject4: string;
  additionalSubject: string;
  allSubjectsSummary: string;
  sourceFileName: string;
  sourcePageNumber: number;
  extractionMethod: string;
  interSentUp: InterSentUpMarks;
  matricSentUp: MatricSentUpMarks;
  assignedTeacherEmails: string[];
  assignedClerkEmails: string[];
  teacherEnteredSlots: string[];
}

export interface BatchStateDoc {
  batchDocId: string;
  ownerId: string;
  schoolCode: string;
  examType: ExamType;
  chunkIndex: number;
  students: Record<string, CompactStudentMapEntry>;
  assignedTeacherEmails: string[];
  assignedClerkEmails: string[];
  existsInCloud: boolean;
}

export function sanitizeBatchKey(rawId: string): string {
  const cleaned = (rawId || 'stu_1').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || 'stu_1';
}

export function normalizeBatchSchoolKey(rawSchoolCode: string): string {
  const cleaned = (rawSchoolCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
  return cleaned || 'UNASSIGNED';
}

export function buildStudentBatchDocId(
  ownerId: string,
  schoolCode: string,
  examType: ExamType,
  chunkIndex: number
): string {
  const ownerSlice = sanitizeBatchKey(ownerId).slice(0, 28);
  const schoolKey = normalizeBatchSchoolKey(schoolCode);
  const classKey = examType === 'MATRIC (10th)' ? '10' : '12';
  const idx = Math.max(0, Math.min(1000, Math.floor(chunkIndex)));
  return sanitizeBatchKey(`sb_${ownerSlice}_${schoolKey}_${classKey}_${idx}`);
}

export function estimateBatchMapBytes(students: Record<string, CompactStudentMapEntry>): number {
  try {
    return JSON.stringify(students).length;
  } catch {
    return Object.keys(students).length * 2000;
  }
}

export function recomputeBatchAggregates(batch: BatchStateDoc): {
  studentCount: number;
  assignedTeacherEmails: string[];
  assignedClerkEmails: string[];
} {
  const entries = Object.values(batch.students);
  const teacherSet = new Set<string>();
  const clerkSet = new Set<string>();

  for (const entry of entries) {
    for (const email of entry.assignedTeacherEmails || []) {
      const clean = String(email || '').trim().toLowerCase();
      if (clean) teacherSet.add(clean);
    }
    for (const email of entry.assignedClerkEmails || []) {
      const clean = String(email || '').trim().toLowerCase();
      if (clean) clerkSet.add(clean);
    }
  }

  return {
    studentCount: entries.length,
    assignedTeacherEmails: Array.from(teacherSet).sort().slice(0, 30),
    assignedClerkEmails: Array.from(clerkSet).sort().slice(0, 30),
  };
}

export interface UpsertBatchInputItem {
  studentKey: string;
  schoolCode: string;
  examType: ExamType;
  entry: CompactStudentMapEntry;
}

export function planUpsertIntoBatches(
  existingBatches: Map<string, BatchStateDoc>,
  ownerId: string,
  items: UpsertBatchInputItem[],
  maxPerBatch = MAX_STUDENTS_PER_BATCH,
  maxApproxBytes = MAX_BATCH_APPROX_BYTES
): {
  nextBatches: Map<string, BatchStateDoc>;
  dirtyBatchIds: string[];
  deletedBatchIds: string[];
} {
  const nextBatches = new Map<string, BatchStateDoc>();
  const studentLocation = new Map<string, string>();

  for (const [docId, batch] of existingBatches.entries()) {
    const clonedStudents = { ...batch.students };
    nextBatches.set(docId, {
      ...batch,
      students: clonedStudents,
      assignedTeacherEmails: [...batch.assignedTeacherEmails],
      assignedClerkEmails: [...batch.assignedClerkEmails],
    });
    for (const sKey of Object.keys(clonedStudents)) {
      studentLocation.set(sKey, docId);
    }
  }

  const dirtySet = new Set<string>();
  const deletedSet = new Set<string>();
  const approxBytesByBatch = new Map<string, number>();

  const getBatchBytes = (batch: BatchStateDoc): number => {
    const cached = approxBytesByBatch.get(batch.batchDocId);
    if (cached !== undefined) return cached;
    const computed = estimateBatchMapBytes(batch.students);
    approxBytesByBatch.set(batch.batchDocId, computed);
    return computed;
  };

  for (const item of items) {
    const key = sanitizeBatchKey(item.studentKey);
    const targetSchoolKey = normalizeBatchSchoolKey(item.schoolCode);
    const targetExamType: ExamType =
      item.examType === 'MATRIC (10th)' ? 'MATRIC (10th)' : 'INTERMEDIATE (+2)';
    const entryBytes = estimateBatchMapBytes({ [key]: item.entry });

    const currentBatchId = studentLocation.get(key);
    if (currentBatchId) {
      const currentBatch = nextBatches.get(currentBatchId);
      if (currentBatch) {
        const sameBucket =
          normalizeBatchSchoolKey(currentBatch.schoolCode) === targetSchoolKey &&
          currentBatch.examType === targetExamType;

        if (sameBucket) {
          const prevEntryBytes = estimateBatchMapBytes({ [key]: currentBatch.students[key] });
          const nextBytes = getBatchBytes(currentBatch) - prevEntryBytes + entryBytes;
          if (nextBytes <= maxApproxBytes) {
            currentBatch.students[key] = item.entry;
            approxBytesByBatch.set(currentBatch.batchDocId, nextBytes);
            dirtySet.add(currentBatch.batchDocId);
            continue;
          }
        }

        // Bucket changed or byte limit exceeded: remove from old batch first
        delete currentBatch.students[key];
        approxBytesByBatch.delete(currentBatch.batchDocId);
        studentLocation.delete(key);
        if (Object.keys(currentBatch.students).length === 0) {
          nextBatches.delete(currentBatch.batchDocId);
          dirtySet.delete(currentBatch.batchDocId);
          if (currentBatch.existsInCloud) {
            deletedSet.add(currentBatch.batchDocId);
          }
        } else {
          dirtySet.add(currentBatch.batchDocId);
        }
      }
    }

    // Find an existing batch in the target (schoolCode, examType) bucket with space
    const matchingBatches = Array.from(nextBatches.values())
      .filter(
        (b) =>
          normalizeBatchSchoolKey(b.schoolCode) === targetSchoolKey &&
          b.examType === targetExamType
      )
      .sort((a, b) => a.chunkIndex - b.chunkIndex);

    let placedBatch: BatchStateDoc | null = null;
    for (const candidate of matchingBatches) {
      const count = Object.keys(candidate.students).length;
      const bytes = getBatchBytes(candidate);
      if (count < maxPerBatch && bytes + entryBytes <= maxApproxBytes) {
        placedBatch = candidate;
        break;
      }
    }

    if (!placedBatch) {
      // Allocate the lowest unused chunkIndex for this (schoolCode, examType)
      const usedIndices = new Set(matchingBatches.map((b) => b.chunkIndex));
      let nextIdx = 0;
      while (usedIndices.has(nextIdx)) nextIdx++;
      const newDocId = buildStudentBatchDocId(ownerId, targetSchoolKey, targetExamType, nextIdx);
      placedBatch = {
        batchDocId: newDocId,
        ownerId,
        schoolCode: targetSchoolKey === 'UNASSIGNED' ? '' : targetSchoolKey,
        examType: targetExamType,
        chunkIndex: nextIdx,
        students: {},
        assignedTeacherEmails: [],
        assignedClerkEmails: [],
        existsInCloud: deletedSet.has(newDocId),
      };
      deletedSet.delete(newDocId);
      nextBatches.set(newDocId, placedBatch);
      approxBytesByBatch.set(newDocId, 2);
    }

    placedBatch.students[key] = item.entry;
    approxBytesByBatch.set(placedBatch.batchDocId, getBatchBytes(placedBatch) + entryBytes);
    studentLocation.set(key, placedBatch.batchDocId);
    dirtySet.add(placedBatch.batchDocId);
  }

  // Recompute aggregates for all dirty batches
  for (const docId of dirtySet) {
    const batch = nextBatches.get(docId);
    if (!batch) continue;
    const agg = recomputeBatchAggregates(batch);
    batch.assignedTeacherEmails = agg.assignedTeacherEmails;
    batch.assignedClerkEmails = agg.assignedClerkEmails;
  }

  return {
    nextBatches,
    dirtyBatchIds: Array.from(dirtySet),
    deletedBatchIds: Array.from(deletedSet),
  };
}

export function planDeleteFromBatches(
  existingBatches: Map<string, BatchStateDoc>,
  rawStudentKeys: string[]
): {
  nextBatches: Map<string, BatchStateDoc>;
  dirtyBatchIds: string[];
  deletedBatchIds: string[];
  notFoundKeys: string[];
} {
  const nextBatches = new Map<string, BatchStateDoc>();
  const studentLocation = new Map<string, string>();

  for (const [docId, batch] of existingBatches.entries()) {
    const clonedStudents = { ...batch.students };
    nextBatches.set(docId, {
      ...batch,
      students: clonedStudents,
      assignedTeacherEmails: [...batch.assignedTeacherEmails],
      assignedClerkEmails: [...batch.assignedClerkEmails],
    });
    for (const sKey of Object.keys(clonedStudents)) {
      studentLocation.set(sKey, docId);
    }
  }

  const dirtySet = new Set<string>();
  const deletedSet = new Set<string>();
  const notFoundKeys: string[] = [];

  for (const rawKey of rawStudentKeys) {
    const key = sanitizeBatchKey(rawKey);
    const batchId = studentLocation.get(key);
    if (!batchId) {
      notFoundKeys.push(key);
      continue;
    }
    const batch = nextBatches.get(batchId);
    if (!batch || !batch.students[key]) {
      notFoundKeys.push(key);
      continue;
    }
    delete batch.students[key];
    studentLocation.delete(key);

    if (Object.keys(batch.students).length === 0) {
      nextBatches.delete(batchId);
      dirtySet.delete(batchId);
      if (batch.existsInCloud) {
        deletedSet.add(batchId);
      }
    } else {
      dirtySet.add(batchId);
    }
  }

  for (const docId of dirtySet) {
    const batch = nextBatches.get(docId);
    if (!batch) continue;
    const agg = recomputeBatchAggregates(batch);
    batch.assignedTeacherEmails = agg.assignedTeacherEmails;
    batch.assignedClerkEmails = agg.assignedClerkEmails;
  }

  return {
    nextBatches,
    dirtyBatchIds: Array.from(dirtySet),
    deletedBatchIds: Array.from(deletedSet),
    notFoundKeys,
  };
}
