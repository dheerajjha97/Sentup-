import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  writeBatch,
  DocumentReference,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  AdmitCardRecord,
  ClerkAssignment,
  ExamType,
  InterSentUpMarks,
  MatricSentUpMarks,
  TeacherAssignment,
} from './types/admitCard';
import { getEffectiveInterSentUp, getEffectiveMatricSentUp } from './utils/marksAndFormat';
import {
  computeAssignedClerkEmailsForStudent,
  computeAssignedTeacherEmailsForStudent,
  normalizeSchoolCode,
} from './utils/teacherSubjectMatcher';
import {
  DEFAULT_PROFILE_10TH,
  DEFAULT_PROFILE_12TH,
  SavedLetterProfile,
} from './utils/letterPadProfile';
import { SchoolCodePair, SchoolCodeRule } from './utils/schoolCodeGuard';
import {
  BatchStateDoc,
  CompactStudentMapEntry,
  UpsertBatchInputItem,
  planDeleteFromBatches,
  planUpsertIntoBatches,
  recomputeBatchAggregates,
  sanitizeBatchKey,
} from './utils/studentBatchPacker';

const app = initializeApp(firebaseConfig);

function createFirestoreWithOfflineCache() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreWithOfflineCache();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Phase 1 Quota Optimization: Track known-existing doc paths & TTL caches to eliminate pre-write getDoc reads
const knownExistingDocPaths = new Set<string>();
const CONFIG_CACHE_TTL_MS = 5 * 60 * 1000;

function isNotFoundOrPreconditionError(error: unknown): boolean {
  const code = (error as { code?: string })?.code || '';
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code === 'not-found' ||
    code === 'permission-denied' ||
    /No document to update|NOT_FOUND/i.test(msg)
  );
}

/**
 * Saves a document WITHOUT an extra pre-write `getDoc` read:
 * - If `forceCreate` is true -> direct `setDoc` (0 reads, 1 write).
 * - If doc is known to exist -> direct `updateDoc` (0 reads, 1 write).
 * - Otherwise tries `updateDoc` first and falls back to `setDoc` on not-found (0 reads, 1 write).
 */
async function upsertWithoutPreRead(
  docRef: DocumentReference,
  path: string,
  updateFields: Record<string, unknown>,
  createFields: Record<string, unknown>,
  options?: { forceCreate?: boolean; silent?: boolean }
): Promise<void> {
  const silent = Boolean(options?.silent);
  if (options?.forceCreate && !knownExistingDocPaths.has(path)) {
    try {
      await setDoc(docRef, createFields);
      knownExistingDocPaths.add(path);
      return;
    } catch (error) {
      if (!silent) handleFirestoreError(error, OperationType.CREATE, path);
      return;
    }
  }

  try {
    await updateDoc(docRef, updateFields);
    knownExistingDocPaths.add(path);
    return;
  } catch (updateErr) {
    if (!isNotFoundOrPreconditionError(updateErr)) {
      if (!silent) handleFirestoreError(updateErr, OperationType.UPDATE, path);
      return;
    }
    try {
      await setDoc(docRef, createFields);
      knownExistingDocPaths.add(path);
    } catch (createErr) {
      if (!silent) handleFirestoreError(createErr, OperationType.CREATE, path);
    }
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}



const clampStr = (val: unknown, maxLen: number, fallback = ''): string => {
  const s = typeof val === 'string' ? val.trim() : val != null ? String(val).trim() : fallback;
  return s.slice(0, maxLen);
};

export function sanitizeDocId(rawId: string): string {
  const cleaned = (rawId || 'stu_1').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || 'stu_1';
}

export function sanitizeInterSentUpForFirestore(record: AdmitCardRecord): InterSentUpMarks {
  const eff = getEffectiveInterSentUp(record);
  return {
    lang1Subject: clampStr(eff.lang1Subject, 64, '306-Hindi'),
    lang1Marks: clampStr(eff.lang1Marks, 16, ''),
    lang2Subject: clampStr(eff.lang2Subject, 64, '305-English'),
    lang2Marks: clampStr(eff.lang2Marks, 16, ''),
    elective1Subject: clampStr(eff.elective1Subject, 64, '117-PHYSICS'),
    elective1Theory: clampStr(eff.elective1Theory, 16, ''),
    elective1Practical: clampStr(eff.elective1Practical, 16, '0'),
    elective2Subject: clampStr(eff.elective2Subject, 64, '118-CHEMISTRY'),
    elective2Theory: clampStr(eff.elective2Theory, 16, ''),
    elective2Practical: clampStr(eff.elective2Practical, 16, '0'),
    elective3Subject: clampStr(eff.elective3Subject, 64, '119-BIOLOGY'),
    elective3Theory: clampStr(eff.elective3Theory, 16, ''),
    elective3Practical: clampStr(eff.elective3Practical, 16, '0'),
    additionalSubject: clampStr(eff.additionalSubject, 64, '---'),
    additionalTheory: clampStr(eff.additionalTheory, 16, '---'),
    additionalPractical: clampStr(eff.additionalPractical, 16, '---'),
    vocationalSubject: clampStr(eff.vocationalSubject, 64, '---'),
    vocationalTheory: clampStr(eff.vocationalTheory, 16, '---'),
    vocationalPractical: clampStr(eff.vocationalPractical, 16, '---'),
    resultStatus: clampStr(eff.resultStatus, 32, 'SENT-UP'),
  };
}

export function sanitizeMatricSentUpForFirestore(record: AdmitCardRecord): MatricSentUpMarks {
  const eff = getEffectiveMatricSentUp(record);
  return {
    milTheory: clampStr(eff.milTheory, 16, ''),
    silTheory: clampStr(eff.silTheory, 16, ''),
    matTheory: clampStr(eff.matTheory, 16, ''),
    sciTheory: clampStr(eff.sciTheory, 16, ''),
    sscTheory: clampStr(eff.sscTheory, 16, ''),
    engTheory: clampStr(eff.engTheory, 16, ''),
    optTheory: clampStr(eff.optTheory, 16, '---'),
    vocTheory: clampStr(eff.vocTheory, 16, '---'),
    sciPractical: clampStr(eff.sciPractical, 16, ''),
    sscLitAct: clampStr(eff.sscLitAct, 16, ''),
    sscPrWork: clampStr(eff.sscPrWork, 16, ''),
    optPractical: clampStr(eff.optPractical, 16, '---'),
    vocPractical: clampStr(eff.vocPractical, 16, '---'),
  };
}

export function buildStudentFirestorePayload(
  record: AdmitCardRecord,
  ownerId: string,
  assignedTeacherEmails?: string[],
  assignedClerkEmails?: string[]
) {
  const validExamType: ExamType =
    record.examType === 'MATRIC (10th)' ? 'MATRIC (10th)' : 'INTERMEDIATE (+2)';
  const validFaculty = ['SECONDARY', 'ARTS', 'SCIENCE', 'COMMERCE', 'VOCATIONAL'].includes(
    record.faculty
  )
    ? record.faculty
    : 'SCIENCE';
  const validGender = ['MALE', 'FEMALE', 'OTHER'].includes(record.gender)
    ? record.gender
    : 'FEMALE';

  const sanitizedEmails = Array.from(
    new Set(
      (assignedTeacherEmails ?? record.assignedTeacherEmails ?? [])
        .map((e) => clampStr(e, 160).toLowerCase())
        .filter((e) => e.length >= 3)
    )
  ).slice(0, 30);

  const sanitizedClerkEmails = Array.from(
    new Set(
      (assignedClerkEmails ?? record.assignedClerkEmails ?? [])
        .map((e) => clampStr(e, 160).toLowerCase())
        .filter((e) => e.length >= 3)
    )
  ).slice(0, 30);

  const sanitizedTeacherSlots = Array.from(
    new Set(
      (record.teacherEnteredSlots ?? [])
        .map((s) => clampStr(s, 40).toLowerCase())
        .filter((s) => s.length >= 1)
    )
  ).slice(0, 25);

  return {
    ownerId: clampStr(ownerId, 128),
    serialNo: Math.max(0, Math.min(100000, Number(record.serialNo) || 1)),
    examType: validExamType,
    examYear: clampStr(record.examYear || '2026', 16),
    faculty: validFaculty,
    bsebUniqueId: clampStr(record.bsebUniqueId, 64),
    schoolCode: clampStr(record.schoolCode, 32),
    schoolName: clampStr(record.schoolName, 200),
    studentName: clampStr(record.studentName, 120),
    motherName: clampStr(record.motherName, 120),
    fatherName: clampStr(record.fatherName, 120),
    dob: clampStr(record.dob, 32),
    gender: validGender,
    maritalStatus: clampStr(record.maritalStatus || 'UNMARRIED', 32),
    aadhaarNo: clampStr(record.aadhaarNo, 32),
    studentCategory: clampStr((record.studentCategory || 'REGULAR').replace(/[\u0900-\u097F]/g, '').trim(), 32),
    casteCategory: clampStr(record.casteCategory || 'GENERAL', 32),
    differentlyAbled: clampStr(record.differentlyAbled || 'NO', 32),
    registrationNo: clampStr((record.registrationNo || '').replace(/\s*\/\s*20\d{2}.*/, '').replace(/[\u0900-\u097F]/g, '').trim(), 64),
    rollCode: clampStr((record.rollCode || '').replace(/[\u0900-\u097F]/g, '').trim(), 32),
    rollNumber: clampStr(record.rollNumber, 32),
    examCenter: clampStr(record.examCenter, 200),
    langSubject1: clampStr(record.langSubject1, 80),
    langSubject2: clampStr(record.langSubject2, 80),
    compulsorySubject1: clampStr(record.compulsorySubject1, 80),
    compulsorySubject2: clampStr(record.compulsorySubject2, 80),
    compulsorySubject3: clampStr(record.compulsorySubject3, 80),
    compulsorySubject4: clampStr(record.compulsorySubject4, 80),
    additionalSubject: clampStr(record.additionalSubject, 80),
    allSubjectsSummary: clampStr(record.allSubjectsSummary, 500),
    sourceFileName: clampStr(record.sourceFileName || 'Manual Entry', 200),
    sourcePageNumber: Math.max(0, Math.min(10000, Number(record.sourcePageNumber) || 1)),
    extractionMethod: clampStr(record.extractionMethod || 'PDF_TEXT_LAYER', 32),
    interSentUp: sanitizeInterSentUpForFirestore(record),
    matricSentUp: sanitizeMatricSentUpForFirestore(record),
    assignedTeacherEmails: sanitizedEmails,
    assignedClerkEmails: sanitizedClerkEmails,
    teacherEnteredSlots: sanitizedTeacherSlots,
  };
}

// ============================================================================
// Phase 2: Chunked Student Batch Storage (/studentBatches) — 95%+ Read/Write Cut
// ============================================================================

let ownerBatchesUid: string | null = null;
let ownerBatchesLoaded = false;
let ownerBatchesMap = new Map<string, BatchStateDoc>();
const ownerLegacyDocIdByStudentKey = new Map<string, string>();
let ownerMigrationInFlightUid: string | null = null;

function getMigrationStorageKey(uid: string): string {
  return `bseb_student_batches_migrated_v1_${uid}`;
}

function isLegacyMigrationMarkedDone(uid: string): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(getMigrationStorageKey(uid)) === '1';
  } catch {
    return false;
  }
}

function markLegacyMigrationDone(uid: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(getMigrationStorageKey(uid), '1');
    }
  } catch {
    // ignore storage limits
  }
}

function resetOwnerBatchState(uid: string): void {
  ownerBatchesUid = uid;
  ownerBatchesLoaded = false;
  ownerBatchesMap = new Map<string, BatchStateDoc>();
  ownerLegacyDocIdByStudentKey.clear();
}

function buildCompactStudentEntry(
  record: AdmitCardRecord,
  ownerId: string,
  assignedTeacherEmails?: string[],
  assignedClerkEmails?: string[]
): { studentKey: string; entry: CompactStudentMapEntry } {
  const base = buildStudentFirestorePayload(
    record,
    ownerId,
    assignedTeacherEmails,
    assignedClerkEmails
  );
  const { ownerId: _omitOwner, ...rest } = base;
  const studentKey = sanitizeBatchKey(record.id);
  return {
    studentKey,
    entry: {
      id: studentKey,
      ...rest,
    },
  };
}

function parseBatchDocSnapshot(docId: string, data: Record<string, unknown>): BatchStateDoc {
  const rawStudents =
    data.students && typeof data.students === 'object' && !Array.isArray(data.students)
      ? (data.students as Record<string, Record<string, unknown>>)
      : {};
  const students: Record<string, CompactStudentMapEntry> = {};

  for (const [rawKey, rawVal] of Object.entries(rawStudents)) {
    if (!rawVal || typeof rawVal !== 'object') continue;
    const key = sanitizeBatchKey(String(rawVal.id || rawKey));
    const rec = mapFirestoreDocToAdmitCardRecord(key, {
      ...rawVal,
      ownerId: data.ownerId,
    });
    const built = buildCompactStudentEntry(
      rec,
      String(data.ownerId || ''),
      rec.assignedTeacherEmails,
      rec.assignedClerkEmails
    );
    students[key] = built.entry;
  }

  return {
    batchDocId: docId,
    ownerId: String(data.ownerId || ''),
    schoolCode: String(data.schoolCode || ''),
    examType: data.examType === 'MATRIC (10th)' ? 'MATRIC (10th)' : 'INTERMEDIATE (+2)',
    chunkIndex: Number(data.chunkIndex) || 0,
    students,
    assignedTeacherEmails: Array.isArray(data.assignedTeacherEmails)
      ? data.assignedTeacherEmails.map((e) => String(e).toLowerCase())
      : [],
    assignedClerkEmails: Array.isArray(data.assignedClerkEmails)
      ? data.assignedClerkEmails.map((e) => String(e).toLowerCase())
      : [],
    existsInCloud: true,
  };
}

function mapCompactEntryToAdmitCardRecord(
  studentKey: string,
  entry: CompactStudentMapEntry,
  ownerId: string,
  batchDocId: string,
  useCompositeDocId = false
): AdmitCardRecord {
  const base = mapFirestoreDocToAdmitCardRecord(
    studentKey,
    {
      ...entry,
      ownerId,
    } as Record<string, unknown>
  );
  return {
    ...base,
    id: studentKey,
    ownerId,
    batchDocId,
    firestoreDocId: useCompositeDocId ? `${batchDocId}__${studentKey}` : studentKey,
  };
}

async function ensureOwnerBatchesHydrated(ownerId: string): Promise<void> {
  if (ownerBatchesUid !== ownerId) {
    resetOwnerBatchState(ownerId);
  }
  if (ownerBatchesLoaded) return;

  try {
    const q = query(collection(db, 'studentBatches'), where('ownerId', '==', ownerId));
    const snap = await getDocs(q);
    snap.docs.forEach((d) => {
      const parsed = parseBatchDocSnapshot(d.id, d.data() as Record<string, unknown>);
      ownerBatchesMap.set(d.id, parsed);
      knownExistingDocPaths.add(`studentBatches/${d.id}`);
    });
    ownerBatchesLoaded = true;
  } catch (err) {
    console.warn('Initial studentBatches hydration warning:', err);
  }
}

async function commitBatchPlanToFirestore(
  ownerId: string,
  nextBatches: Map<string, BatchStateDoc>,
  dirtyBatchIds: string[],
  deletedBatchIds: string[]
): Promise<void> {
  ownerBatchesMap = nextBatches;
  ownerBatchesUid = ownerId;
  ownerBatchesLoaded = true;

  if (dirtyBatchIds.length === 0 && deletedBatchIds.length === 0) return;

  interface BatchOp {
    kind: 'update' | 'create' | 'delete';
    docId: string;
    mutableFields?: Record<string, unknown>;
    createFields?: Record<string, unknown>;
  }

  const ops: BatchOp[] = [];

  for (const docId of dirtyBatchIds) {
    const batch = nextBatches.get(docId);
    if (!batch) continue;
    const agg = recomputeBatchAggregates(batch);
    batch.assignedTeacherEmails = agg.assignedTeacherEmails;
    batch.assignedClerkEmails = agg.assignedClerkEmails;

    const mutableFields: Record<string, unknown> = {
      schoolCode: clampStr(batch.schoolCode, 32),
      examType: batch.examType === 'MATRIC (10th)' ? 'MATRIC (10th)' : 'INTERMEDIATE (+2)',
      chunkIndex: Math.max(0, Math.min(1000, Math.floor(batch.chunkIndex))),
      studentCount: agg.studentCount,
      assignedTeacherEmails: agg.assignedTeacherEmails,
      assignedClerkEmails: agg.assignedClerkEmails,
      students: batch.students,
      updatedAt: serverTimestamp(),
    };

    const createFields: Record<string, unknown> = {
      ownerId: clampStr(ownerId, 128),
      ...mutableFields,
      createdAt: serverTimestamp(),
    };

    const exists = batch.existsInCloud || knownExistingDocPaths.has(`studentBatches/${docId}`);
    ops.push({
      kind: exists ? 'update' : 'create',
      docId,
      mutableFields,
      createFields,
    });
  }

  for (const docId of deletedBatchIds) {
    ops.push({ kind: 'delete', docId });
  }

  const CHUNK_OPS = 250;
  for (let i = 0; i < ops.length; i += CHUNK_OPS) {
    const slice = ops.slice(i, i + CHUNK_OPS);
    const wb = writeBatch(db);
    for (const op of slice) {
      const ref = doc(db, 'studentBatches', op.docId);
      if (op.kind === 'delete') {
        wb.delete(ref);
      } else if (op.kind === 'update' && op.mutableFields) {
        wb.update(ref, op.mutableFields);
      } else if (op.createFields) {
        wb.set(ref, op.createFields);
      }
    }

    try {
      await wb.commit();
      for (const op of slice) {
        const path = `studentBatches/${op.docId}`;
        if (op.kind === 'delete') {
          knownExistingDocPaths.delete(path);
        } else {
          knownExistingDocPaths.add(path);
          const b = ownerBatchesMap.get(op.docId);
          if (b) b.existsInCloud = true;
        }
      }
    } catch {
      // Safe fallback per chunk doc (handles rare create-vs-update mismatch cleanly with 0 pre-reads)
      for (const op of slice) {
        const ref = doc(db, 'studentBatches', op.docId);
        const path = `studentBatches/${op.docId}`;
        if (op.kind === 'delete') {
          try {
            await deleteDoc(ref);
            knownExistingDocPaths.delete(path);
          } catch (delErr) {
            if (!isNotFoundOrPreconditionError(delErr)) {
              handleFirestoreError(delErr, OperationType.DELETE, path);
            }
          }
        } else if (op.mutableFields && op.createFields) {
          await upsertWithoutPreRead(ref, path, op.mutableFields, op.createFields);
          const b = ownerBatchesMap.get(op.docId);
          if (b) b.existsInCloud = true;
        }
      }
    }
  }
}

export async function upsertStudentInFirestore(
  record: AdmitCardRecord,
  activeAssignments?: TeacherAssignment[],
  activeClerkAssignments?: ClerkAssignment[]
): Promise<void> {
  await syncAllStudentsToFirestore([record], activeAssignments, activeClerkAssignments);
}

/**
 * Phase 2 Ultra-Low-Write Batch Sync:
 * Packs changed students into School+Class chunk documents (up to 100 students / 450KB per doc).
 * Uploading 200 students = 2 writes (instead of 200 writes + 200 reads).
 */
export async function syncAllStudentsToFirestore(
  records: AdmitCardRecord[],
  activeAssignments?: TeacherAssignment[],
  activeClerkAssignments?: ClerkAssignment[]
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || records.length === 0) return;

  await ensureOwnerBatchesHydrated(currentUser.uid);

  const deduped = new Map<string, UpsertBatchInputItem>();
  for (const rec of records) {
    const computedEmails = activeAssignments
      ? computeAssignedTeacherEmailsForStudent(rec, activeAssignments)
      : rec.assignedTeacherEmails;
    const computedClerkEmails = activeClerkAssignments
      ? computeAssignedClerkEmailsForStudent(rec, activeClerkAssignments)
      : rec.assignedClerkEmails;
    const { studentKey, entry } = buildCompactStudentEntry(
      rec,
      currentUser.uid,
      computedEmails,
      computedClerkEmails
    );
    deduped.set(studentKey, {
      studentKey,
      schoolCode: entry.schoolCode || entry.rollCode || '',
      examType: entry.examType,
      entry,
    });
  }

  const plan = planUpsertIntoBatches(
    ownerBatchesMap,
    currentUser.uid,
    Array.from(deduped.values())
  );

  await commitBatchPlanToFirestore(
    currentUser.uid,
    plan.nextBatches,
    plan.dirtyBatchIds,
    plan.deletedBatchIds
  );
}

export async function deleteStudentFromFirestore(recordId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;

  await ensureOwnerBatchesHydrated(currentUser.uid);

  const key = sanitizeBatchKey(recordId);
  const plan = planDeleteFromBatches(ownerBatchesMap, [key]);
  await commitBatchPlanToFirestore(
    currentUser.uid,
    plan.nextBatches,
    plan.dirtyBatchIds,
    plan.deletedBatchIds
  );

  // Also clean up legacy /students doc if still present before background migration completed
  const legacyDocId = ownerLegacyDocIdByStudentKey.get(key);
  if (legacyDocId) {
    try {
      await deleteDoc(doc(db, 'students', legacyDocId));
      ownerLegacyDocIdByStudentKey.delete(key);
    } catch (error) {
      if (!isNotFoundOrPreconditionError(error)) {
        handleFirestoreError(error, OperationType.DELETE, `students/${legacyDocId}`);
      }
    }
  }
}

export async function clearAllUserStudentsFromFirestore(records: AdmitCardRecord[]): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || records.length === 0) return;

  await ensureOwnerBatchesHydrated(currentUser.uid);

  const keys = records.map((r) => sanitizeBatchKey(r.id));
  const plan = planDeleteFromBatches(ownerBatchesMap, keys);
  await commitBatchPlanToFirestore(
    currentUser.uid,
    plan.nextBatches,
    plan.dirtyBatchIds,
    plan.deletedBatchIds
  );

  // Clean up any unmigrated legacy /students docs in chunks of 300
  const legacyIdsToDelete: string[] = [];
  for (const key of keys) {
    const legId = ownerLegacyDocIdByStudentKey.get(key);
    if (legId) {
      legacyIdsToDelete.push(legId);
      ownerLegacyDocIdByStudentKey.delete(key);
    }
  }
  for (let i = 0; i < legacyIdsToDelete.length; i += 300) {
    const slice = legacyIdsToDelete.slice(i, i + 300);
    const wb = writeBatch(db);
    slice.forEach((docId) => wb.delete(doc(db, 'students', docId)));
    try {
      await wb.commit();
    } catch (error) {
      console.warn('Legacy student cleanup warning:', error);
    }
  }
}

function mapFirestoreDocToAdmitCardRecord(
  docId: string,
  data: Record<string, unknown>,
  stripPrefix?: string
): AdmitCardRecord {
  const rawId = stripPrefix && docId.startsWith(stripPrefix) ? docId.slice(stripPrefix.length) : docId;
  return {
    id: rawId,
    firestoreDocId: docId,
    ownerId: String(data.ownerId || ''),
    assignedTeacherEmails: Array.isArray(data.assignedTeacherEmails)
      ? data.assignedTeacherEmails.map((e) => String(e).toLowerCase())
      : [],
    assignedClerkEmails: Array.isArray(data.assignedClerkEmails)
      ? data.assignedClerkEmails.map((e) => String(e).toLowerCase())
      : [],
    teacherEnteredSlots: Array.isArray(data.teacherEnteredSlots)
      ? data.teacherEnteredSlots.map((s) => String(s).toLowerCase()).filter(Boolean)
      : [],
    serialNo: Number(data.serialNo) || 1,
    examType: data.examType === 'MATRIC (10th)' ? 'MATRIC (10th)' : 'INTERMEDIATE (+2)',
    examYear: String(data.examYear || '2026'),
    faculty: (data.faculty || 'SCIENCE') as AdmitCardRecord['faculty'],
    bsebUniqueId: String(data.bsebUniqueId || ''),
    schoolCode: String(data.schoolCode || ''),
    schoolName: String(data.schoolName || ''),
    studentName: String(data.studentName || ''),
    motherName: String(data.motherName || ''),
    fatherName: String(data.fatherName || ''),
    dob: String(data.dob || ''),
    gender: (data.gender || 'FEMALE') as AdmitCardRecord['gender'],
    maritalStatus: String(data.maritalStatus || 'UNMARRIED'),
    aadhaarNo: String(data.aadhaarNo || ''),
    studentCategory:
      String(data.studentCategory || 'REGULAR')
        .replace(/[\u0900-\u097F]/g, '')
        .trim() || 'REGULAR',
    casteCategory: String(data.casteCategory || 'GENERAL'),
    differentlyAbled: String(data.differentlyAbled || 'NO'),
    registrationNo: String(data.registrationNo || '')
      .replace(/\s*\/\s*20\d{2}.*/, '')
      .replace(/[\u0900-\u097F]/g, '')
      .trim(),
    rollCode: String(data.rollCode || '')
      .replace(/[\u0900-\u097F]/g, '')
      .trim(),
    rollNumber: String(data.rollNumber || ''),
    examCenter: String(data.examCenter || ''),
    langSubject1: String(data.langSubject1 || ''),
    langSubject2: String(data.langSubject2 || ''),
    compulsorySubject1: String(data.compulsorySubject1 || ''),
    compulsorySubject2: String(data.compulsorySubject2 || ''),
    compulsorySubject3: String(data.compulsorySubject3 || ''),
    compulsorySubject4: String(data.compulsorySubject4 || ''),
    additionalSubject: String(data.additionalSubject || ''),
    allSubjectsSummary: String(data.allSubjectsSummary || ''),
    sourceFileName: String(data.sourceFileName || 'Firestore Cloud'),
    sourcePageNumber: Number(data.sourcePageNumber) || 1,
    extractionMethod: (data.extractionMethod ||
      'PDF_TEXT_LAYER') as AdmitCardRecord['extractionMethod'],
    interSentUp: data.interSentUp as InterSentUpMarks | undefined,
    matricSentUp: data.matricSentUp as MatricSentUpMarks | undefined,
  };
}

/**
 * Admin: Subscribes to chunked /studentBatches (1 read per 100 students, backed by IndexedDB cache)
 * AND automatically migrates any legacy /students docs on first load with zero downtime or data loss.
 */
export function subscribeToUserStudents(
  user: User,
  onData: (records: AdmitCardRecord[]) => void
): () => void {
  if (ownerBatchesUid !== user.uid) {
    resetOwnerBatchState(user.uid);
  }

  let active = true;
  let initialBatchSnapshotSeen = false;
  const batchStudentsByKey = new Map<string, AdmitCardRecord>();
  const legacyStudentsByKey = new Map<string, AdmitCardRecord>();

  const emitMerged = () => {
    if (!active) return;
    const merged = new Map<string, AdmitCardRecord>();
    for (const [k, v] of legacyStudentsByKey.entries()) {
      merged.set(k, v);
    }
    for (const [k, v] of batchStudentsByKey.entries()) {
      merged.set(k, v);
    }
    const loaded = Array.from(merged.values());
    loaded.sort((a, b) => a.serialNo - b.serialNo);
    onData(loaded.map((r, i) => ({ ...r, serialNo: i + 1 })));
  };

  const runLegacyMigrationIfNeeded = async () => {
    if (!active || isLegacyMigrationMarkedDone(user.uid) || ownerMigrationInFlightUid === user.uid) {
      return;
    }
    ownerMigrationInFlightUid = user.uid;
    try {
      const legacyQuery = query(collection(db, 'students'), where('ownerId', '==', user.uid));
      const snap = await getDocs(legacyQuery);
      if (!active) return;

      if (snap.empty) {
        markLegacyMigrationDone(user.uid);
        return;
      }

      const prefix = `${user.uid}_`;
      const legacyDocsToMigrate: AdmitCardRecord[] = [];
      const legacyDocIdsToDelete: string[] = [];

      snap.docs.forEach((d) => {
        const rec = mapFirestoreDocToAdmitCardRecord(
          d.id,
          d.data() as Record<string, unknown>,
          prefix
        );
        const key = sanitizeBatchKey(rec.id);
        legacyStudentsByKey.set(key, { ...rec, id: key });
        ownerLegacyDocIdByStudentKey.set(key, d.id);
        legacyDocIdsToDelete.push(d.id);
        if (!batchStudentsByKey.has(key)) {
          legacyDocsToMigrate.push({ ...rec, id: key });
        }
      });

      // Immediately display all legacy students so user never sees a gap during migration
      emitMerged();

      // Pack & commit legacy students into /studentBatches (e.g., 500 legacy docs -> 5 batch writes!)
      if (legacyDocsToMigrate.length > 0) {
        await syncAllStudentsToFirestore(legacyDocsToMigrate);
      }

      if (!active) return;

      // Only delete legacy /students docs AFTER /studentBatches writes succeeded 100%
      for (let i = 0; i < legacyDocIdsToDelete.length; i += 300) {
        const slice = legacyDocIdsToDelete.slice(i, i + 300);
        const wb = writeBatch(db);
        slice.forEach((docId) => wb.delete(doc(db, 'students', docId)));
        await wb.commit();
      }

      legacyStudentsByKey.clear();
      ownerLegacyDocIdByStudentKey.clear();
      markLegacyMigrationDone(user.uid);
      emitMerged();
    } catch (err) {
      console.warn('Background legacy student migration deferred:', err);
    } finally {
      if (ownerMigrationInFlightUid === user.uid) {
        ownerMigrationInFlightUid = null;
      }
    }
  };

  const q = query(collection(db, 'studentBatches'), where('ownerId', '==', user.uid));
  const unsubscribe = onSnapshot(
    q,
    (snapshot) => {
      if (!active) return;
      const nextMap = new Map<string, BatchStateDoc>();
      batchStudentsByKey.clear();

      snapshot.docs.forEach((d) => {
        const parsed = parseBatchDocSnapshot(d.id, d.data() as Record<string, unknown>);
        nextMap.set(d.id, parsed);
        knownExistingDocPaths.add(`studentBatches/${d.id}`);
        for (const [sKey, entry] of Object.entries(parsed.students)) {
          batchStudentsByKey.set(
            sKey,
            mapCompactEntryToAdmitCardRecord(sKey, entry, user.uid, d.id, false)
          );
        }
      });

      ownerBatchesMap = nextMap;
      ownerBatchesUid = user.uid;
      ownerBatchesLoaded = true;
      emitMerged();

      if (!initialBatchSnapshotSeen) {
        initialBatchSnapshotSeen = true;
        void runLegacyMigrationIfNeeded();
      }
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'studentBatches');
    }
  );

  return () => {
    active = false;
    unsubscribe();
  };
}

/**
 * Maps a Firestore document snapshot into a TeacherAssignment.
 */
function mapDocToTeacherAssignment(docId: string, data: Record<string, unknown>): TeacherAssignment {
  const rawClasses = Array.isArray(data.assignedClasses) ? data.assignedClasses : [];
  const validClasses: ExamType[] = rawClasses
    .map((c) => String(c))
    .filter((c): c is ExamType => c === 'MATRIC (10th)' || c === 'INTERMEDIATE (+2)');

  const rawSubjects = Array.isArray(data.assignedSubjects)
    ? data.assignedSubjects.map((s) => String(s).trim()).filter(Boolean)
    : [];

  return {
    id: docId,
    ownerId: String(data.ownerId || ''),
    ownerEmail: String(data.ownerEmail || ''),
    teacherName: String(data.teacherName || ''),
    teacherEmail: String(data.teacherEmail || '').toLowerCase(),
    schoolCode: String(data.schoolCode || ''),
    schoolName: String(data.schoolName || ''),
    assignedClasses: validClasses,
    assignedSubjects: rawSubjects,
    active: Boolean(data.active),
  };
}

/**
 * Admin: Creates or updates a School-Code -> Teacher Email -> Multi-Class & Multi-Subject assignment.
 */
export async function saveTeacherAssignmentInFirestore(
  input: Omit<TeacherAssignment, 'ownerId' | 'ownerEmail'>
): Promise<TeacherAssignment> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Please sign in with Google first to assign teachers.');
  }

  const docId = sanitizeDocId(input.id || `ta_${currentUser.uid.slice(0, 8)}_${Date.now()}`);
  const path = `teacherAssignments/${docId}`;
  const docRef = doc(db, 'teacherAssignments', docId);

  const cleanClasses = Array.from(
    new Set(
      input.assignedClasses.filter(
        (c): c is ExamType => c === 'MATRIC (10th)' || c === 'INTERMEDIATE (+2)'
      )
    )
  ).slice(0, 2);

  const cleanSubjects = Array.from(
    new Set(input.assignedSubjects.map((s) => clampStr(s, 120)).filter(Boolean))
  ).slice(0, 25);

  if (cleanClasses.length === 0) {
    throw new Error('Select at least one class (10th or 12th).');
  }
  if (cleanSubjects.length === 0) {
    throw new Error('Select at least one subject.');
  }

  const cleanSchoolCode = normalizeSchoolCode(input.schoolCode) || clampStr(input.schoolCode.trim(), 32);

  const payload = {
    ownerId: clampStr(currentUser.uid, 128),
    ownerEmail: clampStr((currentUser.email || 'admin@school.local').toLowerCase(), 160),
    teacherName: clampStr(input.teacherName || 'Subject Teacher', 120),
    teacherEmail: clampStr(input.teacherEmail.trim().toLowerCase(), 160),
    schoolCode: clampStr(cleanSchoolCode, 32),
    schoolName: clampStr(input.schoolName.trim(), 200),
    assignedClasses: cleanClasses,
    assignedSubjects: cleanSubjects,
    active: Boolean(input.active),
  };

  const { ownerId: _omitOwner, ...updateFields } = payload;
  await upsertWithoutPreRead(
    docRef,
    path,
    {
      ...updateFields,
      updatedAt: serverTimestamp(),
    },
    {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { forceCreate: !input.id }
  );

  return { id: docId, ...payload };
}

/**
 * Admin: Deletes a TeacherAssignment document from Firestore.
 */
export async function deleteTeacherAssignmentFromFirestore(assignmentId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;

  const docId = sanitizeDocId(assignmentId);
  const path = `teacherAssignments/${docId}`;
  try {
    await deleteDoc(doc(db, 'teacherAssignments', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Admin (Phase 2): Synchronizes `assignedTeacherEmails` and `assignedClerkEmails` directly
 * inside chunked `/studentBatches` documents — ZERO Firestore reads and only dirty chunks written!
 */
export async function syncTeacherAccessToOwnerStudents(
  records: AdmitCardRecord[],
  assignments: TeacherAssignment[],
  clerkAssignments?: ClerkAssignment[]
): Promise<number> {
  const currentUser = auth.currentUser;
  if (!currentUser || records.length === 0) return 0;

  await ensureOwnerBatchesHydrated(currentUser.uid);

  const changedItems: UpsertBatchInputItem[] = [];
  const seenKeys = new Set<string>();

  for (const rec of records) {
    const studentKey = sanitizeBatchKey(rec.id);
    if (seenKeys.has(studentKey)) continue;
    seenKeys.add(studentKey);

    const targetEmails = computeAssignedTeacherEmailsForStudent(rec, assignments);
    const targetClerkEmails = clerkAssignments
      ? computeAssignedClerkEmailsForStudent(rec, clerkAssignments)
      : rec.assignedClerkEmails || [];

    // Locate existing student inside ownerBatchesMap to check whether permissions actually changed
    let existingEntry: CompactStudentMapEntry | null = null;
    for (const batch of ownerBatchesMap.values()) {
      if (batch.students[studentKey]) {
        existingEntry = batch.students[studentKey];
        break;
      }
    }

    const currentEmailsSorted = (existingEntry?.assignedTeacherEmails || rec.assignedTeacherEmails || [])
      .slice()
      .sort()
      .join(',');
    const nextEmailsSorted = targetEmails.slice().sort().join(',');
    const currentClerkSorted = (existingEntry?.assignedClerkEmails || rec.assignedClerkEmails || [])
      .slice()
      .sort()
      .join(',');
    const nextClerkSorted = targetClerkEmails.slice().sort().join(',');

    if (
      existingEntry &&
      currentEmailsSorted === nextEmailsSorted &&
      currentClerkSorted === nextClerkSorted
    ) {
      continue;
    }

    const built = buildCompactStudentEntry(rec, currentUser.uid, targetEmails, targetClerkEmails);
    changedItems.push({
      studentKey: built.studentKey,
      schoolCode: built.entry.schoolCode || built.entry.rollCode || '',
      examType: built.entry.examType,
      entry: built.entry,
    });
  }

  if (changedItems.length === 0) return 0;

  const plan = planUpsertIntoBatches(ownerBatchesMap, currentUser.uid, changedItems);
  await commitBatchPlanToFirestore(
    currentUser.uid,
    plan.nextBatches,
    plan.dirtyBatchIds,
    plan.deletedBatchIds
  );

  return changedItems.length;
}

/**
 * Admin: Real-time subscription to all teacher assignments created by the logged-in school admin.
 */
export function subscribeToOwnerTeacherAssignments(
  user: User,
  onData: (assignments: TeacherAssignment[]) => void
): () => void {
  const q = query(collection(db, 'teacherAssignments'), where('ownerId', '==', user.uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapDocToTeacherAssignment(d.id, d.data() as Record<string, unknown>)
      );
      list.sort((a, b) => a.schoolCode.localeCompare(b.schoolCode) || a.teacherName.localeCompare(b.teacherName));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'teacherAssignments');
    }
  );
}

/**
 * Teacher: Real-time subscription to assignments matching the logged-in user's Google Email.
 */
export function subscribeToMyTeacherAssignments(
  user: User,
  onData: (assignments: TeacherAssignment[]) => void,
  onError?: (message: string) => void
): () => void {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    onData([]);
    return () => {};
  }

  const q = query(collection(db, 'teacherAssignments'), where('teacherEmail', '==', email));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapDocToTeacherAssignment(d.id, d.data() as Record<string, unknown>))
        .filter((a) => a.active);
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      handleFirestoreError(error, OperationType.LIST, 'teacherAssignments');
    }
  );
}

/**
 * Teacher (Phase 2): Real-time subscription to chunked `/studentBatches` (1–3 reads for hundreds of students!)
 * with seamless one-time dual-read fallback on legacy `/students` if an Admin hasn't migrated yet.
 */
export function subscribeToTeacherAssignedStudents(
  user: User,
  onData: (records: AdmitCardRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    onData([]);
    return () => {};
  }

  let active = true;
  const fromBatches = new Map<string, AdmitCardRecord>();
  const fromLegacy = new Map<string, AdmitCardRecord>();

  const emitMerged = () => {
    if (!active) return;
    const merged = new Map<string, AdmitCardRecord>();
    for (const [k, v] of fromLegacy.entries()) {
      merged.set(k, v);
    }
    for (const [k, v] of fromBatches.entries()) {
      merged.set(k, v);
    }
    const loaded = Array.from(merged.values());
    loaded.sort((a, b) => a.serialNo - b.serialNo);
    onData(loaded);
  };

  // One-time legacy fallback read (returns 0 docs once Admin has logged in and migrated)
  void getDocs(
    query(collection(db, 'students'), where('assignedTeacherEmails', 'array-contains', email))
  )
    .then((snap) => {
      if (!active || snap.empty) return;
      snap.docs.forEach((d) => {
        const rec = mapFirestoreDocToAdmitCardRecord(d.id, d.data() as Record<string, unknown>);
        const dedupeKey = `${rec.ownerId || ''}:${sanitizeBatchKey(
          rec.ownerId && d.id.startsWith(`${rec.ownerId}_`) ? d.id.slice(rec.ownerId.length + 1) : rec.id
        )}`;
        fromLegacy.set(dedupeKey, rec);
      });
      emitMerged();
    })
    .catch(() => {
      // Legacy fallback is best-effort
    });

  const q = query(
    collection(db, 'studentBatches'),
    where('assignedTeacherEmails', 'array-contains', email)
  );
  const unsubscribe = onSnapshot(
    q,
    (snapshot) => {
      if (!active) return;
      fromBatches.clear();
      snapshot.docs.forEach((d) => {
        const parsed = parseBatchDocSnapshot(d.id, d.data() as Record<string, unknown>);
        for (const [sKey, entry] of Object.entries(parsed.students)) {
          if (!entry.assignedTeacherEmails.includes(email)) continue;
          const rec = mapCompactEntryToAdmitCardRecord(sKey, entry, parsed.ownerId, d.id, true);
          const dedupeKey = `${parsed.ownerId}:${sKey}`;
          fromBatches.set(dedupeKey, rec);
        }
      });
      emitMerged();
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      handleFirestoreError(error, OperationType.LIST, 'studentBatches');
    }
  );

  return () => {
    active = false;
    unsubscribe();
  };
}

/**
 * Teacher (Tier-2, Phase 2): Batches marks updates for 1 or N students into ONE dot-notation `updateDoc`
 * per `/studentBatches` document (so saving 50 students = 1 write, with zero concurrent overwrite conflict!).
 * Automatically supports legacy `/students` docs via `writeBatch` if `batchDocId` is not present.
 */
export async function batchUpdateStudentMarksAsTeacher(
  updates: Array<{ record: AdmitCardRecord; teacherEnteredSlots?: string[] }>
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Please sign in with Google to save marks.');
  }
  if (updates.length === 0) return;

  const byBatchId = new Map<
    string,
    Array<{
      studentKey: string;
      interSentUp: InterSentUpMarks;
      matricSentUp: MatricSentUpMarks;
      teacherEnteredSlots: string[];
    }>
  >();
  const legacyUpdates: Array<{
    docId: string;
    interSentUp: InterSentUpMarks;
    matricSentUp: MatricSentUpMarks;
    teacherEnteredSlots: string[];
  }> = [];

  for (const item of updates) {
    const rec = item.record;
    const sanitizedSlots = Array.from(
      new Set(
        (item.teacherEnteredSlots ?? rec.teacherEnteredSlots ?? [])
          .map((s) => clampStr(s, 40).toLowerCase())
          .filter((s) => s.length >= 1)
      )
    ).slice(0, 25);

    const interSentUp = sanitizeInterSentUpForFirestore(rec);
    const matricSentUp = sanitizeMatricSentUpForFirestore(rec);

    if (rec.batchDocId) {
      const studentKey = sanitizeBatchKey(rec.id);
      const bucket = byBatchId.get(rec.batchDocId) || [];
      bucket.push({
        studentKey,
        interSentUp,
        matricSentUp,
        teacherEnteredSlots: sanitizedSlots,
      });
      byBatchId.set(rec.batchDocId, bucket);
    } else if (rec.firestoreDocId) {
      legacyUpdates.push({
        docId: rec.firestoreDocId,
        interSentUp,
        matricSentUp,
        teacherEnteredSlots: sanitizedSlots,
      });
    } else {
      throw new Error('Student cloud document reference is missing.');
    }
  }

  // Commit chunked batch dot-notation updates (1 write per chunk doc!)
  for (const [batchDocId, items] of byBatchId.entries()) {
    const path = `studentBatches/${batchDocId}`;
    const docRef = doc(db, 'studentBatches', batchDocId);
    const updatePayload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    for (const item of items) {
      updatePayload[`students.${item.studentKey}.interSentUp`] = item.interSentUp;
      updatePayload[`students.${item.studentKey}.matricSentUp`] = item.matricSentUp;
      updatePayload[`students.${item.studentKey}.teacherEnteredSlots`] = item.teacherEnteredSlots;
    }
    try {
      await updateDoc(docRef, updatePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  // Commit any legacy /students updates in batches
  for (let i = 0; i < legacyUpdates.length; i += 300) {
    const slice = legacyUpdates.slice(i, i + 300);
    const wb = writeBatch(db);
    for (const item of slice) {
      wb.update(doc(db, 'students', item.docId), {
        interSentUp: item.interSentUp,
        matricSentUp: item.matricSentUp,
        teacherEnteredSlots: item.teacherEnteredSlots,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await wb.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'students');
    }
  }
}

/**
 * Teacher (Tier-2): Updates ONLY the student's marks (`interSentUp`, `matricSentUp`, `teacherEnteredSlots`, `updatedAt`)
 * strictly complying with Firestore Security Rules Tier-2 allowlist.
 */
export async function updateStudentMarksAsTeacher(
  record: AdmitCardRecord,
  teacherEnteredSlots?: string[]
): Promise<void> {
  await batchUpdateStudentMarksAsTeacher([{ record, teacherEnteredSlots }]);
}

/**
 * Maps a Firestore document snapshot into a ClerkAssignment.
 */
function mapDocToClerkAssignment(docId: string, data: Record<string, unknown>): ClerkAssignment {
  const rawClasses = Array.isArray(data.assignedClasses) ? data.assignedClasses : [];
  const validClasses: ExamType[] = rawClasses
    .map((c) => String(c))
    .filter((c): c is ExamType => c === 'MATRIC (10th)' || c === 'INTERMEDIATE (+2)');

  return {
    id: docId,
    ownerId: String(data.ownerId || ''),
    ownerEmail: String(data.ownerEmail || ''),
    clerkName: String(data.clerkName || ''),
    clerkEmail: String(data.clerkEmail || '').toLowerCase(),
    schoolCode: String(data.schoolCode || ''),
    schoolName: String(data.schoolName || ''),
    assignedClasses: validClasses,
    active: Boolean(data.active),
  };
}

/**
 * Admin: Creates or updates a Read-Only Print Clerk assignment for a School Code & Classes.
 */
export async function saveClerkAssignmentInFirestore(
  input: Omit<ClerkAssignment, 'ownerId' | 'ownerEmail'>
): Promise<ClerkAssignment> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Please sign in with Google first to assign clerks.');
  }

  const docId = sanitizeDocId(input.id || `ca_${currentUser.uid.slice(0, 8)}_${Date.now()}`);
  const path = `clerkAssignments/${docId}`;
  const docRef = doc(db, 'clerkAssignments', docId);

  const cleanClasses = Array.from(
    new Set(
      input.assignedClasses.filter(
        (c): c is ExamType => c === 'MATRIC (10th)' || c === 'INTERMEDIATE (+2)'
      )
    )
  ).slice(0, 2);

  if (cleanClasses.length === 0) {
    throw new Error('Select at least one class (10th or 12th).');
  }

  const cleanSchoolCode = normalizeSchoolCode(input.schoolCode) || clampStr(input.schoolCode.trim(), 32);

  const payload = {
    ownerId: clampStr(currentUser.uid, 128),
    ownerEmail: clampStr((currentUser.email || 'admin@school.local').toLowerCase(), 160),
    clerkName: clampStr(input.clerkName || 'Office Clerk', 120),
    clerkEmail: clampStr(input.clerkEmail.trim().toLowerCase(), 160),
    schoolCode: clampStr(cleanSchoolCode, 32),
    schoolName: clampStr(input.schoolName.trim(), 200),
    assignedClasses: cleanClasses,
    active: Boolean(input.active),
  };

  const { ownerId: _omitOwner, ...updateFields } = payload;
  await upsertWithoutPreRead(
    docRef,
    path,
    {
      ...updateFields,
      updatedAt: serverTimestamp(),
    },
    {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { forceCreate: !input.id }
  );

  return { id: docId, ...payload };
}

/**
 * Admin: Deletes a ClerkAssignment document from Firestore.
 */
export async function deleteClerkAssignmentFromFirestore(assignmentId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;

  const docId = sanitizeDocId(assignmentId);
  const path = `clerkAssignments/${docId}`;
  try {
    await deleteDoc(doc(db, 'clerkAssignments', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Admin: Real-time subscription to all Print Clerk assignments created by the logged-in school admin.
 */
export function subscribeToOwnerClerkAssignments(
  user: User,
  onData: (assignments: ClerkAssignment[]) => void
): () => void {
  const q = query(collection(db, 'clerkAssignments'), where('ownerId', '==', user.uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapDocToClerkAssignment(d.id, d.data() as Record<string, unknown>)
      );
      list.sort(
        (a, b) => a.schoolCode.localeCompare(b.schoolCode) || a.clerkName.localeCompare(b.clerkName)
      );
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'clerkAssignments');
    }
  );
}

/**
 * Clerk (Read-Only): Real-time subscription to active Print Clerk assignments matching logged-in email.
 */
export function subscribeToMyClerkAssignments(
  user: User,
  onData: (assignments: ClerkAssignment[]) => void,
  onError?: (message: string) => void
): () => void {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    onData([]);
    return () => {};
  }

  const q = query(collection(db, 'clerkAssignments'), where('clerkEmail', '==', email));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapDocToClerkAssignment(d.id, d.data() as Record<string, unknown>))
        .filter((a) => a.active);
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      handleFirestoreError(error, OperationType.LIST, 'clerkAssignments');
    }
  );
}

/**
 * Clerk (Read-Only, Phase 2): Real-time subscription to chunked `/studentBatches` (1–3 reads for hundreds of students!)
 * with seamless one-time dual-read fallback on legacy `/students` if an Admin hasn't migrated yet.
 */
export function subscribeToClerkAssignedStudents(
  user: User,
  onData: (records: AdmitCardRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    onData([]);
    return () => {};
  }

  let active = true;
  const fromBatches = new Map<string, AdmitCardRecord>();
  const fromLegacy = new Map<string, AdmitCardRecord>();

  const emitMerged = () => {
    if (!active) return;
    const merged = new Map<string, AdmitCardRecord>();
    for (const [k, v] of fromLegacy.entries()) {
      merged.set(k, v);
    }
    for (const [k, v] of fromBatches.entries()) {
      merged.set(k, v);
    }
    const loaded = Array.from(merged.values());
    loaded.sort((a, b) => a.serialNo - b.serialNo);
    onData(loaded);
  };

  void getDocs(
    query(collection(db, 'students'), where('assignedClerkEmails', 'array-contains', email))
  )
    .then((snap) => {
      if (!active || snap.empty) return;
      snap.docs.forEach((d) => {
        const rec = mapFirestoreDocToAdmitCardRecord(d.id, d.data() as Record<string, unknown>);
        const dedupeKey = `${rec.ownerId || ''}:${sanitizeBatchKey(
          rec.ownerId && d.id.startsWith(`${rec.ownerId}_`) ? d.id.slice(rec.ownerId.length + 1) : rec.id
        )}`;
        fromLegacy.set(dedupeKey, rec);
      });
      emitMerged();
    })
    .catch(() => {
      // Legacy fallback is best-effort
    });

  const q = query(
    collection(db, 'studentBatches'),
    where('assignedClerkEmails', 'array-contains', email)
  );
  const unsubscribe = onSnapshot(
    q,
    (snapshot) => {
      if (!active) return;
      fromBatches.clear();
      snapshot.docs.forEach((d) => {
        const parsed = parseBatchDocSnapshot(d.id, d.data() as Record<string, unknown>);
        for (const [sKey, entry] of Object.entries(parsed.students)) {
          if (!entry.assignedClerkEmails.includes(email)) continue;
          const rec = mapCompactEntryToAdmitCardRecord(sKey, entry, parsed.ownerId, d.id, true);
          const dedupeKey = `${parsed.ownerId}:${sKey}`;
          fromBatches.set(dedupeKey, rec);
        }
      });
      emitMerged();
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      handleFirestoreError(error, OperationType.LIST, 'studentBatches');
    }
  );

  return () => {
    active = false;
    unsubscribe();
  };
}

export const SUPER_ADMIN_EMAIL = 'nehajha.gyanora@gmail.com';

export function isSuperAdminUserEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export interface AdminFeatureFlags {
  randomMarksGenerator: boolean;
  excelDownload: boolean;
  pdfDownload: boolean;
  completeZipDownload: boolean;
  letterPadAndLifafa: boolean;
  attendanceSheet: boolean;
  teacherClerkManagement: boolean;
  bulkDeleteData: boolean;
}

export const DEFAULT_ADMIN_FEATURE_FLAGS: AdminFeatureFlags = {
  randomMarksGenerator: true,
  excelDownload: true,
  pdfDownload: true,
  completeZipDownload: true,
  letterPadAndLifafa: true,
  attendanceSheet: true,
  teacherClerkManagement: true,
  bulkDeleteData: true,
};

export interface AdminFeatureOverrideRecord extends AdminFeatureFlags {
  id: string;
  adminEmail: string;
  note: string;
  updatedAt?: string;
}

export interface AdminAccountRecord {
  uid: string;
  email: string;
  displayName: string;
  createdAt?: string;
  lastLoginAt?: string;
  lastLoginMs?: number;
}

export function emailToOverrideDocId(rawEmail: string): string {
  const normalized = rawEmail.trim().toLowerCase().slice(0, 120);
  let hex = '';
  for (let i = 0; i < normalized.length; i++) {
    hex += normalized.charCodeAt(i).toString(16).padStart(2, '0');
  }
  return `ov_${hex}`.slice(0, 250);
}

function parseFeatureFlagsData(data?: Record<string, unknown> | null): AdminFeatureFlags {
  if (!data) return { ...DEFAULT_ADMIN_FEATURE_FLAGS };
  return {
    randomMarksGenerator:
      typeof data.randomMarksGenerator === 'boolean' ? data.randomMarksGenerator : true,
    excelDownload: typeof data.excelDownload === 'boolean' ? data.excelDownload : true,
    pdfDownload: typeof data.pdfDownload === 'boolean' ? data.pdfDownload : true,
    completeZipDownload:
      typeof data.completeZipDownload === 'boolean' ? data.completeZipDownload : true,
    letterPadAndLifafa:
      typeof data.letterPadAndLifafa === 'boolean' ? data.letterPadAndLifafa : true,
    attendanceSheet: typeof data.attendanceSheet === 'boolean' ? data.attendanceSheet : true,
    teacherClerkManagement:
      typeof data.teacherClerkManagement === 'boolean' ? data.teacherClerkManagement : true,
    bulkDeleteData: typeof data.bulkDeleteData === 'boolean' ? data.bulkDeleteData : true,
  };
}

function formatFirestoreTimestamp(ts: unknown): string | undefined {
  if (ts instanceof Timestamp) {
    return ts.toDate().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return undefined;
}

let globalFlagsCache: {
  flags: AdminFeatureFlags;
  updatedAt?: string;
  fetchedAt: number;
} | null = null;

const myAdminOverrideCache = new Map<
  string,
  { data: AdminFeatureOverrideRecord | null; fetchedAt: number }
>();

export function subscribeToGlobalFeatureFlags(
  onData: (flags: AdminFeatureFlags, updatedAt?: string) => void,
  onError?: (message: string) => void
): () => void {
  const docRef = doc(db, 'appFeatureConfig', 'global');

  // Keep live snapshot only for Super Admin; Admin & Clerk use 5-minute TTL cached getDoc (1 read/session)
  if (isSuperAdminUserEmail(auth.currentUser?.email)) {
    return onSnapshot(
      docRef,
      (snap) => {
        if (!snap.exists()) {
          globalFlagsCache = { flags: { ...DEFAULT_ADMIN_FEATURE_FLAGS }, fetchedAt: Date.now() };
          onData({ ...DEFAULT_ADMIN_FEATURE_FLAGS }, undefined);
          return;
        }
        knownExistingDocPaths.add('appFeatureConfig/global');
        const data = snap.data() as Record<string, unknown>;
        const parsed = parseFeatureFlagsData(data);
        const updatedAt = formatFirestoreTimestamp(data.updatedAt);
        globalFlagsCache = { flags: parsed, updatedAt, fetchedAt: Date.now() };
        onData(parsed, updatedAt);
      },
      (error) => {
        const msg = error instanceof Error ? error.message : String(error);
        if (onError) onError(msg);
        if (auth.currentUser) {
          handleFirestoreError(error, OperationType.GET, 'appFeatureConfig/global');
        }
      }
    );
  }

  let active = true;
  if (globalFlagsCache && Date.now() - globalFlagsCache.fetchedAt < CONFIG_CACHE_TTL_MS) {
    onData({ ...globalFlagsCache.flags }, globalFlagsCache.updatedAt);
    return () => {
      active = false;
    };
  }

  void getDoc(docRef)
    .then((snap) => {
      if (!active) return;
      if (!snap.exists()) {
        globalFlagsCache = { flags: { ...DEFAULT_ADMIN_FEATURE_FLAGS }, fetchedAt: Date.now() };
        onData({ ...DEFAULT_ADMIN_FEATURE_FLAGS }, undefined);
        return;
      }
      knownExistingDocPaths.add('appFeatureConfig/global');
      const data = snap.data() as Record<string, unknown>;
      const parsed = parseFeatureFlagsData(data);
      const updatedAt = formatFirestoreTimestamp(data.updatedAt);
      globalFlagsCache = { flags: parsed, updatedAt, fetchedAt: Date.now() };
      onData(parsed, updatedAt);
    })
    .catch((error) => {
      if (!active) return;
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      if (auth.currentUser) {
        console.warn('Global feature flags fetch warning:', msg);
      }
    });

  return () => {
    active = false;
  };
}

export async function saveGlobalFeatureFlags(flags: AdminFeatureFlags): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isSuperAdminUserEmail(currentUser.email)) {
    throw new Error('Unauthorized: Only Super Admin can update feature controls.');
  }

  const path = 'appFeatureConfig/global';
  const docRef = doc(db, 'appFeatureConfig', 'global');
  const payload = {
    randomMarksGenerator: Boolean(flags.randomMarksGenerator),
    excelDownload: Boolean(flags.excelDownload),
    pdfDownload: Boolean(flags.pdfDownload),
    completeZipDownload: Boolean(flags.completeZipDownload),
    letterPadAndLifafa: Boolean(flags.letterPadAndLifafa),
    attendanceSheet: Boolean(flags.attendanceSheet),
    teacherClerkManagement: Boolean(flags.teacherClerkManagement),
    bulkDeleteData: Boolean(flags.bulkDeleteData),
    updatedByUid: clampStr(currentUser.uid, 128),
    updatedAt: serverTimestamp(),
  };

  await upsertWithoutPreRead(docRef, path, payload, payload);
  globalFlagsCache = { flags: { ...flags }, fetchedAt: Date.now() };
}

export function subscribeToMyAdminFeatureOverride(
  user: User,
  onData: (override: AdminFeatureOverrideRecord | null) => void
): () => void {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    onData(null);
    return () => {};
  }

  let active = true;
  const cached = myAdminOverrideCache.get(email);
  if (cached && Date.now() - cached.fetchedAt < CONFIG_CACHE_TTL_MS) {
    onData(cached.data);
    return () => {
      active = false;
    };
  }

  const docId = emailToOverrideDocId(email);
  const docRef = doc(db, 'adminFeatureOverrides', docId);
  void getDoc(docRef)
    .then((snap) => {
      if (!active) return;
      if (!snap.exists()) {
        myAdminOverrideCache.set(email, { data: null, fetchedAt: Date.now() });
        onData(null);
        return;
      }
      knownExistingDocPaths.add(`adminFeatureOverrides/${snap.id}`);
      const data = snap.data() as Record<string, unknown>;
      const record: AdminFeatureOverrideRecord = {
        id: snap.id,
        adminEmail: String(data.adminEmail || email).toLowerCase(),
        note: String(data.note || ''),
        ...parseFeatureFlagsData(data),
        updatedAt: formatFirestoreTimestamp(data.updatedAt),
      };
      myAdminOverrideCache.set(email, { data: record, fetchedAt: Date.now() });
      onData(record);
    })
    .catch((error) => {
      if (!active) return;
      console.warn('Admin feature override fetch warning:', error);
    });

  return () => {
    active = false;
  };
}

export function subscribeToAllAdminFeatureOverrides(
  onData: (overrides: AdminFeatureOverrideRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  return onSnapshot(
    collection(db, 'adminFeatureOverrides'),
    (snapshot) => {
      const list: AdminFeatureOverrideRecord[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          adminEmail: String(data.adminEmail || '').toLowerCase(),
          note: String(data.note || ''),
          ...parseFeatureFlagsData(data),
          updatedAt: formatFirestoreTimestamp(data.updatedAt),
        };
      });
      list.sort((a, b) => a.adminEmail.localeCompare(b.adminEmail));
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'adminFeatureOverrides');
      }
    }
  );
}

export async function saveAdminFeatureOverride(
  rawAdminEmail: string,
  flags: AdminFeatureFlags,
  note = ''
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isSuperAdminUserEmail(currentUser.email)) {
    throw new Error('Unauthorized: Only Super Admin can manage per-admin controls.');
  }

  const cleanEmail = clampStr(rawAdminEmail, 160).toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter a valid Admin Gmail address.');
  }

  const docId = emailToOverrideDocId(cleanEmail);
  const path = `adminFeatureOverrides/${docId}`;
  const docRef = doc(db, 'adminFeatureOverrides', docId);

  const mutableFields = {
    note: clampStr(note, 200),
    randomMarksGenerator: Boolean(flags.randomMarksGenerator),
    excelDownload: Boolean(flags.excelDownload),
    pdfDownload: Boolean(flags.pdfDownload),
    completeZipDownload: Boolean(flags.completeZipDownload),
    letterPadAndLifafa: Boolean(flags.letterPadAndLifafa),
    attendanceSheet: Boolean(flags.attendanceSheet),
    teacherClerkManagement: Boolean(flags.teacherClerkManagement),
    bulkDeleteData: Boolean(flags.bulkDeleteData),
    updatedAt: serverTimestamp(),
  };

  await upsertWithoutPreRead(docRef, path, mutableFields, {
    adminEmail: cleanEmail,
    ...mutableFields,
    createdAt: serverTimestamp(),
  });
  myAdminOverrideCache.delete(cleanEmail);
}

export async function deleteAdminFeatureOverride(overrideDocId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isSuperAdminUserEmail(currentUser.email)) {
    throw new Error('Unauthorized: Only Super Admin can delete per-admin overrides.');
  }
  const cleanId = sanitizeDocId(overrideDocId);
  const path = `adminFeatureOverrides/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'adminFeatureOverrides', cleanId));
    knownExistingDocPaths.delete(path);
    myAdminOverrideCache.clear();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function registerAdminAccountLogin(user: User): Promise<void> {
  const cleanEmail = clampStr(user.email || '', 160).toLowerCase();
  if (!cleanEmail || !user.uid) return;

  // Phase 1 Quota Guard: Only sync admin login timestamp once per browser session (0 reads/writes on refresh)
  const sessionKey = `bseb_admin_login_synced_${user.uid}`;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage.getItem(sessionKey) === '1') {
      return;
    }
  } catch {
    // ignore storage errors
  }

  const docId = sanitizeDocId(user.uid);
  const path = `adminAccounts/${docId}`;
  const docRef = doc(db, 'adminAccounts', docId);
  const displayName = clampStr(user.displayName || cleanEmail.split('@')[0] || 'School Admin', 120);

  await upsertWithoutPreRead(
    docRef,
    path,
    {
      email: cleanEmail,
      displayName,
      lastLoginAt: serverTimestamp(),
    },
    {
      uid: clampStr(user.uid, 128),
      email: cleanEmail,
      displayName,
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    },
    { silent: true }
  );

  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(sessionKey, '1');
    }
  } catch {
    // ignore storage errors
  }
}

export function subscribeToAllAdminAccounts(
  onData: (accounts: AdminAccountRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  return onSnapshot(
    collection(db, 'adminAccounts'),
    (snapshot) => {
      const list: AdminAccountRecord[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawTs = data.lastLoginAt instanceof Timestamp ? data.lastLoginAt.toMillis() : 0;
        return {
          uid: String(data.uid || d.id),
          email: String(data.email || '').toLowerCase(),
          displayName: String(data.displayName || ''),
          createdAt: formatFirestoreTimestamp(data.createdAt),
          lastLoginAt: formatFirestoreTimestamp(data.lastLoginAt),
          lastLoginMs: rawTs,
        };
      });
      list.sort((a, b) => (b.lastLoginMs || 0) - (a.lastLoginMs || 0));
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'adminAccounts');
      }
    }
  );
}

export async function deleteAdminAccountRecord(accountUid: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isSuperAdminUserEmail(currentUser.email)) {
    throw new Error('Unauthorized: Only Super Admin can remove admin login records.');
  }
  const cleanId = sanitizeDocId(accountUid);
  const path = `adminAccounts/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'adminAccounts', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function setStaffAssignmentActiveAsSuperAdmin(
  role: 'TEACHER' | 'CLERK',
  assignmentId: string,
  active: boolean
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isSuperAdminUserEmail(currentUser.email)) {
    throw new Error('Unauthorized: Only Super Admin can update staff assignment status.');
  }
  const colName = role === 'TEACHER' ? 'teacherAssignments' : 'clerkAssignments';
  const cleanId = sanitizeDocId(assignmentId);
  const path = `${colName}/${cleanId}`;
  try {
    await updateDoc(doc(db, colName, cleanId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface SchoolFeaturePolicyRecord extends AdminFeatureFlags {
  id: string;
  schoolCode: string;
  schoolName: string;
  note: string;
  updatedAt?: string;
}

export interface SchoolRegistryEntry {
  id: string;
  schoolCode: string;
  schoolName: string;
  adminUid: string;
  adminEmail: string;
  adminName: string;
  studentCount: number;
  teacherCount: number;
  clerkCount: number;
  classes: ExamType[];
  updatedAt?: string;
}

export function normalizePolicySchoolCode(rawCode: string): string {
  const normalized = normalizeSchoolCode(rawCode || '');
  const clean = (normalized || (rawCode || '').trim())
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  return clean;
}

export async function upsertAdminSchoolRegistryEntries(
  user: User,
  records: AdmitCardRecord[],
  teacherAssignments: TeacherAssignment[],
  clerkAssignments: ClerkAssignment[]
): Promise<void> {
  const cleanEmail = clampStr(user.email || '', 160).toLowerCase();
  if (!user.uid || !cleanEmail) return;

  const adminName = clampStr(user.displayName || cleanEmail.split('@')[0] || 'School Admin', 120);

  const byCode = new Map<
    string,
    {
      schoolName: string;
      studentCount: number;
      teacherEmails: Set<string>;
      clerkEmails: Set<string>;
      classes: Set<ExamType>;
    }
  >();

  const ensureBucket = (rawCode: string, rawName?: string) => {
    const code = normalizePolicySchoolCode(rawCode);
    if (!code) return null;
    let bucket = byCode.get(code);
    if (!bucket) {
      bucket = {
        schoolName: clampStr(rawName || '', 200),
        studentCount: 0,
        teacherEmails: new Set<string>(),
        clerkEmails: new Set<string>(),
        classes: new Set<ExamType>(),
      };
      byCode.set(code, bucket);
    } else if (!bucket.schoolName && rawName) {
      bucket.schoolName = clampStr(rawName, 200);
    }
    return bucket;
  };

  for (const r of records) {
    const bucket = ensureBucket(r.schoolCode, r.schoolName);
    if (!bucket) continue;
    bucket.studentCount += 1;
    if (r.examType === 'MATRIC (10th)' || r.examType === 'INTERMEDIATE (+2)') {
      bucket.classes.add(r.examType);
    }
  }

  for (const t of teacherAssignments) {
    const bucket = ensureBucket(t.schoolCode, t.schoolName);
    if (!bucket) continue;
    if (t.active && t.teacherEmail) {
      bucket.teacherEmails.add(t.teacherEmail.trim().toLowerCase());
    }
    for (const c of t.assignedClasses || []) {
      if (c === 'MATRIC (10th)' || c === 'INTERMEDIATE (+2)') {
        bucket.classes.add(c);
      }
    }
  }

  for (const c of clerkAssignments) {
    const bucket = ensureBucket(c.schoolCode, c.schoolName);
    if (!bucket) continue;
    if (c.active && c.clerkEmail) {
      bucket.clerkEmails.add(c.clerkEmail.trim().toLowerCase());
    }
    for (const cls of c.assignedClasses || []) {
      if (cls === 'MATRIC (10th)' || cls === 'INTERMEDIATE (+2)') {
        bucket.classes.add(cls);
      }
    }
  }

  for (const [code, bucket] of byCode.entries()) {
    const docId = sanitizeDocId(code);
    const path = `schoolRegistry/${docId}`;
    const docRef = doc(db, 'schoolRegistry', docId);
    const classesList = Array.from(bucket.classes).sort().slice(0, 2);

    // Phase 1 Quota Guard: Skip write entirely if school counts/name haven't changed in this browser session
    const codeFp = `${bucket.schoolName}|${bucket.studentCount}|${bucket.teacherEmails.size}|${bucket.clerkEmails.size}|${classesList.join(',')}`;
    const fpSessionKey = `bseb_school_reg_fp_${docId}`;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage.getItem(fpSessionKey) === codeFp) {
        continue;
      }
    } catch {
      // ignore storage errors
    }

    const mutableFields = {
      schoolName: clampStr(bucket.schoolName, 200),
      adminEmail: cleanEmail,
      adminName,
      studentCount: Math.max(0, Math.min(100000, bucket.studentCount)),
      teacherCount: Math.max(0, Math.min(1000, bucket.teacherEmails.size)),
      clerkCount: Math.max(0, Math.min(1000, bucket.clerkEmails.size)),
      classes: classesList,
      updatedAt: serverTimestamp(),
    };

    try {
      await upsertWithoutPreRead(
        docRef,
        path,
        mutableFields,
        {
          schoolCode: code,
          adminUid: clampStr(user.uid, 128),
          ...mutableFields,
          createdAt: serverTimestamp(),
        },
        { silent: true }
      );
      try {
        if (typeof window !== 'undefined') {
          window.sessionStorage.setItem(fpSessionKey, codeFp);
        }
      } catch {
        // ignore storage errors
      }
    } catch (error) {
      console.warn(`School registry sync skipped for ${code}:`, error);
    }
  }
}

export function subscribeToAllSchoolRegistryEntries(
  onData: (entries: SchoolRegistryEntry[]) => void,
  onError?: (message: string) => void
): () => void {
  return onSnapshot(
    collection(db, 'schoolRegistry'),
    (snapshot) => {
      const byCodeMap = new Map<string, SchoolRegistryEntry>();
      for (const d of snapshot.docs) {
        const data = d.data() as Record<string, unknown>;
        const rawClasses = Array.isArray(data.classes) ? data.classes : [];
        const validClasses: ExamType[] = rawClasses
          .map((c) => String(c))
          .filter((c): c is ExamType => c === 'MATRIC (10th)' || c === 'INTERMEDIATE (+2)');

        const entry: SchoolRegistryEntry = {
          id: d.id,
          schoolCode: normalizePolicySchoolCode(String(data.schoolCode || d.id || '')),
          schoolName: String(data.schoolName || ''),
          adminUid: String(data.adminUid || ''),
          adminEmail: String(data.adminEmail || '').toLowerCase(),
          adminName: String(data.adminName || ''),
          studentCount: Number(data.studentCount) || 0,
          teacherCount: Number(data.teacherCount) || 0,
          clerkCount: Number(data.clerkCount) || 0,
          classes: validClasses,
          updatedAt: formatFirestoreTimestamp(data.updatedAt),
        };
        if (!entry.schoolCode) continue;

        const existing = byCodeMap.get(entry.schoolCode);
        if (!existing || entry.studentCount >= existing.studentCount) {
          byCodeMap.set(entry.schoolCode, entry);
        }
      }
      const list = Array.from(byCodeMap.values());
      list.sort((a, b) => a.schoolCode.localeCompare(b.schoolCode));
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'schoolRegistry');
      }
    }
  );
}

export function subscribeToAllTeacherAssignmentsForSuperAdmin(
  onData: (assignments: TeacherAssignment[]) => void,
  onError?: (message: string) => void
): () => void {
  return onSnapshot(
    collection(db, 'teacherAssignments'),
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapDocToTeacherAssignment(d.id, d.data() as Record<string, unknown>)
      );
      list.sort(
        (a, b) => a.schoolCode.localeCompare(b.schoolCode) || a.teacherEmail.localeCompare(b.teacherEmail)
      );
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'teacherAssignments');
      }
    }
  );
}

export function subscribeToAllClerkAssignmentsForSuperAdmin(
  onData: (assignments: ClerkAssignment[]) => void,
  onError?: (message: string) => void
): () => void {
  return onSnapshot(
    collection(db, 'clerkAssignments'),
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapDocToClerkAssignment(d.id, d.data() as Record<string, unknown>)
      );
      list.sort(
        (a, b) => a.schoolCode.localeCompare(b.schoolCode) || a.clerkEmail.localeCompare(b.clerkEmail)
      );
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'clerkAssignments');
      }
    }
  );
}

export function subscribeToAllSchoolFeaturePolicies(
  onData: (policies: SchoolFeaturePolicyRecord[]) => void,
  onError?: (message: string) => void
): () => void {
  return onSnapshot(
    collection(db, 'schoolFeaturePolicies'),
    (snapshot) => {
      const list: SchoolFeaturePolicyRecord[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          schoolCode: normalizePolicySchoolCode(String(data.schoolCode || d.id)),
          schoolName: String(data.schoolName || ''),
          note: String(data.note || ''),
          ...parseFeatureFlagsData(data),
          updatedAt: formatFirestoreTimestamp(data.updatedAt),
        };
      });
      list.sort((a, b) => a.schoolCode.localeCompare(b.schoolCode));
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'schoolFeaturePolicies');
      }
    }
  );
}

export async function saveSchoolFeaturePolicy(
  rawSchoolCode: string,
  flags: AdminFeatureFlags,
  schoolName = '',
  note = ''
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isSuperAdminUserEmail(currentUser.email)) {
    throw new Error('Unauthorized: Only Super Admin can manage School Code feature policies.');
  }

  const code = normalizePolicySchoolCode(rawSchoolCode);
  if (!code) {
    throw new Error('Valid School Code enter karein (e.g. 51803 ya 31337).');
  }

  const path = `schoolFeaturePolicies/${code}`;
  const docRef = doc(db, 'schoolFeaturePolicies', code);

  const mutableFields = {
    schoolName: clampStr(schoolName, 200),
    note: clampStr(note, 200),
    randomMarksGenerator: Boolean(flags.randomMarksGenerator),
    excelDownload: Boolean(flags.excelDownload),
    pdfDownload: Boolean(flags.pdfDownload),
    completeZipDownload: Boolean(flags.completeZipDownload),
    letterPadAndLifafa: Boolean(flags.letterPadAndLifafa),
    attendanceSheet: Boolean(flags.attendanceSheet),
    teacherClerkManagement: Boolean(flags.teacherClerkManagement),
    bulkDeleteData: Boolean(flags.bulkDeleteData),
    updatedByUid: clampStr(currentUser.uid, 128),
    updatedAt: serverTimestamp(),
  };

  await upsertWithoutPreRead(docRef, path, mutableFields, {
    schoolCode: code,
    ...mutableFields,
    createdAt: serverTimestamp(),
  });
  schoolPolicyCache.delete(code);
}

export async function deleteSchoolFeaturePolicy(rawSchoolCode: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isSuperAdminUserEmail(currentUser.email)) {
    throw new Error('Unauthorized: Only Super Admin can reset School Code feature policies.');
  }

  const code = normalizePolicySchoolCode(rawSchoolCode);
  if (!code) return;

  const path = `schoolFeaturePolicies/${code}`;
  try {
    await deleteDoc(doc(db, 'schoolFeaturePolicies', code));
    knownExistingDocPaths.delete(path);
    schoolPolicyCache.delete(code);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const schoolPolicyCache = new Map<
  string,
  { data: SchoolFeaturePolicyRecord | null; fetchedAt: number }
>();

/**
 * Admin & Clerk (Phase 1): One-time TTL-cached single-doc reads per active School Code
 * (eliminates N permanent live onSnapshot listeners and avoids re-reading when switching tabs/filters).
 */
export function subscribeToSchoolFeaturePoliciesByCodes(
  schoolCodes: string[],
  onData: (policiesByCode: Record<string, SchoolFeaturePolicyRecord>) => void
): () => void {
  const uniqueCodes = Array.from(
    new Set(schoolCodes.map((c) => normalizePolicySchoolCode(c)).filter(Boolean))
  );

  if (uniqueCodes.length === 0) {
    onData({});
    return () => {};
  }

  let active = true;
  const now = Date.now();
  const state: Record<string, SchoolFeaturePolicyRecord> = {};
  const codesToFetch: string[] = [];

  for (const code of uniqueCodes) {
    const cached = schoolPolicyCache.get(code);
    if (cached && now - cached.fetchedAt < CONFIG_CACHE_TTL_MS) {
      if (cached.data) state[code] = cached.data;
    } else {
      codesToFetch.push(code);
    }
  }

  // Emit cached entries immediately
  if (codesToFetch.length === 0) {
    onData({ ...state });
    return () => {
      active = false;
    };
  }

  void Promise.all(
    codesToFetch.map(async (code) => {
      try {
        const snap = await getDoc(doc(db, 'schoolFeaturePolicies', code));
        if (snap.exists()) {
          knownExistingDocPaths.add(`schoolFeaturePolicies/${code}`);
          const data = snap.data() as Record<string, unknown>;
          const policy: SchoolFeaturePolicyRecord = {
            id: snap.id,
            schoolCode: code,
            schoolName: String(data.schoolName || ''),
            note: String(data.note || ''),
            ...parseFeatureFlagsData(data),
            updatedAt: formatFirestoreTimestamp(data.updatedAt),
          };
          schoolPolicyCache.set(code, { data: policy, fetchedAt: Date.now() });
          state[code] = policy;
        } else {
          schoolPolicyCache.set(code, { data: null, fetchedAt: Date.now() });
        }
      } catch (error) {
        if (auth.currentUser) {
          console.warn(`School feature policy fetch skipped for ${code}:`, error);
        }
      }
    })
  ).then(() => {
    if (active) onData({ ...state });
  });

  return () => {
    active = false;
  };
}

// ============================================================================
// User Workspace Settings Cloud Sync (Letter Pad 10th/12th + School Code Locks)
// ============================================================================

export interface CloudWorkspaceSettings {
  letterPad12th: SavedLetterProfile;
  letterPad10th: SavedLetterProfile;
  schoolCodeRules: Record<string, SchoolCodeRule>;
  schoolCodePairs: SchoolCodePair[];
}

function sanitizeLetterProfileForFirestore(
  raw: Partial<SavedLetterProfile> | undefined,
  defaults: SavedLetterProfile
): SavedLetterProfile {
  const merged = { ...defaults, ...(raw || {}) };
  const safeLogo =
    typeof merged.headerLogoDataUrl === 'string' && merged.headerLogoDataUrl.length <= 58000
      ? merged.headerLogoDataUrl
      : '';
  return {
    designation: clampStr(merged.designation, 120, defaults.designation),
    signatureDesignation: clampStr(merged.signatureDesignation, 120, defaults.signatureDesignation),
    schoolNameHindi: clampStr(merged.schoolNameHindi, 240, defaults.schoolNameHindi),
    blockDistrictHindi: clampStr(merged.blockDistrictHindi, 240, defaults.blockDistrictHindi),
    recipientTitle: clampStr(merged.recipientTitle, 160, defaults.recipientTitle),
    recipientDistrict: clampStr(merged.recipientDistrict, 120, defaults.recipientDistrict),
    annualYear: clampStr(merged.annualYear, 16, defaults.annualYear),
    sentUpYear: clampStr(merged.sentUpYear, 16, defaults.sentUpYear),
    examStartDate: clampStr(merged.examStartDate, 32, defaults.examStartDate),
    examEndDate: clampStr(merged.examEndDate, 32, defaults.examEndDate),
    topMarginMm: Math.max(0, Math.min(95, Number(merged.topMarginMm) || defaults.topMarginMm)),
    sideMarginMm: Math.max(6, Math.min(30, Number(merged.sideMarginMm) || defaults.sideMarginMm)),
    paperMode: merged.paperMode === 'PREPRINTED_PAD' ? 'PREPRINTED_PAD' : 'PLAIN_A4',
    envelopeCopiesPerPage: merged.envelopeCopiesPerPage === 2 ? 2 : 1,
    envelopeBoxStyle: merged.envelopeBoxStyle === 'WHITE' ? 'WHITE' : 'CREAM',
    envelopeShowCutBorder: Boolean(merged.envelopeShowCutBorder),
    envelopeShowSchoolFooter: Boolean(merged.envelopeShowSchoolFooter),
    headerDeptLine: clampStr(merged.headerDeptLine, 160, defaults.headerDeptLine),
    headerOfficeLine: clampStr(merged.headerOfficeLine, 160, defaults.headerOfficeLine),
    headerSchoolCode: clampStr(merged.headerSchoolCode, 32, ''),
    headerUdiseCode: clampStr(merged.headerUdiseCode, 32, ''),
    headerEstYear: clampStr(merged.headerEstYear, 16, ''),
    headerPhone: clampStr(merged.headerPhone, 32, ''),
    headerEmail: clampStr(merged.headerEmail, 120, ''),
    headerTheme: merged.headerTheme === 'CLASSIC_BW' ? 'CLASSIC_BW' : 'OFFICIAL_COLOR',
    headerShowEmblem: Boolean(merged.headerShowEmblem),
    headerLogoDataUrl: safeLogo,
  };
}

const workspaceSettingsCache = new Map<
  string,
  { data: CloudWorkspaceSettings | null; fetchedAt: number }
>();

export function subscribeToUserWorkspaceSettings(
  user: User,
  onData: (settings: CloudWorkspaceSettings | null) => void
): () => void {
  const docId = sanitizeDocId(user.uid);
  const path = `userWorkspaceSettings/${docId}`;
  const docRef = doc(db, 'userWorkspaceSettings', docId);

  let active = true;
  const cached = workspaceSettingsCache.get(docId);
  if (cached && Date.now() - cached.fetchedAt < CONFIG_CACHE_TTL_MS) {
    onData(cached.data);
    return () => {
      active = false;
    };
  }

  void getDoc(docRef)
    .then((snap) => {
      if (!active) return;
      if (!snap.exists()) {
        workspaceSettingsCache.set(docId, { data: null, fetchedAt: Date.now() });
        onData(null);
        return;
      }
      knownExistingDocPaths.add(path);
      const data = snap.data() as Record<string, unknown>;
      const rawRules = Array.isArray(data.schoolCodeRules) ? data.schoolCodeRules : [];
      const rulesMap: Record<string, SchoolCodeRule> = {};
      rawRules.forEach((item) => {
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const code = clampStr(rec.code, 32).toUpperCase();
          const lock =
            rec.lock === '10TH_ONLY' || rec.lock === '12TH_ONLY' || rec.lock === 'BOTH'
              ? rec.lock
              : 'BOTH';
          if (code) {
            rulesMap[code] = {
              code,
              lock,
              updatedAt: clampStr(rec.updatedAt, 48) || new Date().toISOString(),
            };
          }
        }
      });

      const rawPairs = Array.isArray(data.schoolCodePairs) ? data.schoolCodePairs : [];
      const pairsList: SchoolCodePair[] = rawPairs
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p, idx) => ({
          id: clampStr(p.id, 64) || `pair_${idx + 1}`,
          schoolName: clampStr(p.schoolName, 200),
          matricCode: clampStr(p.matricCode, 32),
          interCode: clampStr(p.interCode, 32),
        }))
        .filter((p) => Boolean(p.matricCode || p.interCode));

      const parsed: CloudWorkspaceSettings = {
        letterPad12th: sanitizeLetterProfileForFirestore(
          data.letterPad12th as Partial<SavedLetterProfile> | undefined,
          DEFAULT_PROFILE_12TH
        ),
        letterPad10th: sanitizeLetterProfileForFirestore(
          data.letterPad10th as Partial<SavedLetterProfile> | undefined,
          DEFAULT_PROFILE_10TH
        ),
        schoolCodeRules: rulesMap,
        schoolCodePairs: pairsList,
      };
      workspaceSettingsCache.set(docId, { data: parsed, fetchedAt: Date.now() });
      onData(parsed);
    })
    .catch((error) => {
      console.warn('Workspace settings fetch skipped:', error);
    });

  return () => {
    active = false;
  };
}

export async function saveUserWorkspaceSettings(
  settings: CloudWorkspaceSettings
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;

  const docId = sanitizeDocId(currentUser.uid);
  const path = `userWorkspaceSettings/${docId}`;
  const docRef = doc(db, 'userWorkspaceSettings', docId);

  const rulesList = Object.values(settings.schoolCodeRules || {})
    .slice(0, 100)
    .map((r) => ({
      code: clampStr(r.code, 32).toUpperCase(),
      lock:
        r.lock === '10TH_ONLY' || r.lock === '12TH_ONLY' || r.lock === 'BOTH' ? r.lock : 'BOTH',
      updatedAt: clampStr(r.updatedAt, 48) || new Date().toISOString(),
    }));

  const pairsList = (settings.schoolCodePairs || []).slice(0, 100).map((p, idx) => ({
    id: clampStr(p.id, 64) || `pair_${idx + 1}`,
    schoolName: clampStr(p.schoolName, 200),
    matricCode: clampStr(p.matricCode, 32),
    interCode: clampStr(p.interCode, 32),
  }));

  const mutableFields = {
    letterPad12th: sanitizeLetterProfileForFirestore(settings.letterPad12th, DEFAULT_PROFILE_12TH),
    letterPad10th: sanitizeLetterProfileForFirestore(settings.letterPad10th, DEFAULT_PROFILE_10TH),
    schoolCodeRules: rulesList,
    schoolCodePairs: pairsList,
    updatedAt: serverTimestamp(),
  };

  try {
    await upsertWithoutPreRead(
      docRef,
      path,
      mutableFields,
      {
        uid: clampStr(currentUser.uid, 128),
        ...mutableFields,
        createdAt: serverTimestamp(),
      },
      { silent: true }
    );
    workspaceSettingsCache.set(docId, { data: settings, fetchedAt: Date.now() });
  } catch (error) {
    console.warn(`Workspace settings cloud sync failed at ${path}:`, error);
  }
}

// ============================================================================
// Append-Only Cloud Activity / Audit Logs (Super Admin + Per-Actor Audit Trail)
// ============================================================================

export type ActivityActorRole = 'ADMIN' | 'TEACHER' | 'CLERK' | 'SUPER_ADMIN';

export type ActivityActionType =
  | 'LOGIN'
  | 'PDF_UPLOAD'
  | 'STUDENT_ADD'
  | 'STUDENT_EDIT'
  | 'STUDENT_DELETE'
  | 'BULK_DELETE'
  | 'MARKS_EDIT'
  | 'TEACHER_MARKS_SAVE'
  | 'RANDOM_MARKS_RUN'
  | 'EXCEL_DOWNLOAD'
  | 'PDF_DOWNLOAD'
  | 'ZIP_DOWNLOAD'
  | 'STAFF_ASSIGN'
  | 'SETTINGS_SAVE'
  | 'FEATURE_POLICY_UPDATE';

export interface ActivityLogRecord {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  actorRole: ActivityActorRole;
  action: ActivityActionType;
  schoolCode: string;
  examType: string;
  details: string;
  count: number;
  createdAt?: string;
  createdAtMs: number;
}

export async function logAppActivity(input: {
  actorRole: ActivityActorRole;
  action: ActivityActionType;
  schoolCode?: string;
  examType?: string;
  details: string;
  count?: number;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) return;

  const cleanEmail = clampStr(currentUser.email, 160).toLowerCase();
  const displayName = clampStr(
    currentUser.displayName || cleanEmail.split('@')[0] || 'User',
    120
  );
  const randSuffix = Math.random().toString(36).slice(2, 8);
  const docId = sanitizeDocId(`act_${Date.now()}_${currentUser.uid.slice(0, 8)}_${randSuffix}`);

  try {
    await setDoc(doc(db, 'activityLogs', docId), {
      actorUid: clampStr(currentUser.uid, 128),
      actorEmail: cleanEmail,
      actorName: displayName,
      actorRole: input.actorRole,
      action: input.action,
      schoolCode: clampStr(input.schoolCode || '', 32).toUpperCase(),
      examType: clampStr(input.examType || '', 32),
      details: clampStr(input.details || input.action, 300),
      count: Math.max(0, Math.min(100000, Math.round(Number(input.count) || 0))),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    // Non-blocking audit log: never disrupt primary user workflow
    console.warn('Activity log write skipped:', error);
  }
}

export function subscribeToAllActivityLogs(
  onData: (logs: ActivityLogRecord[]) => void,
  onError?: (message: string) => void,
  maxItems = 250
): () => void {
  const q = query(
    collection(db, 'activityLogs'),
    orderBy('createdAt', 'desc'),
    limit(maxItems)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: ActivityLogRecord[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawTs = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : 0;
        return {
          id: d.id,
          actorUid: String(data.actorUid || ''),
          actorEmail: String(data.actorEmail || '').toLowerCase(),
          actorName: String(data.actorName || ''),
          actorRole: (data.actorRole || 'ADMIN') as ActivityActorRole,
          action: (data.action || 'LOGIN') as ActivityActionType,
          schoolCode: String(data.schoolCode || ''),
          examType: String(data.examType || ''),
          details: String(data.details || ''),
          count: Number(data.count) || 0,
          createdAt: formatFirestoreTimestamp(data.createdAt),
          createdAtMs: rawTs,
        };
      });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (onError) onError(msg);
      if (auth.currentUser) {
        handleFirestoreError(error, OperationType.LIST, 'activityLogs');
      }
    }
  );
}

export async function deleteActivityLogEntry(logId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isSuperAdminUserEmail(currentUser.email)) {
    throw new Error('Unauthorized: Only Super Admin can delete activity logs.');
  }
  const cleanId = sanitizeDocId(logId);
  const path = `activityLogs/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'activityLogs', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function signInWithGooglePopup(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFromFirebase(): Promise<void> {
  ownerBatchesUid = null;
  ownerBatchesLoaded = false;
  ownerBatchesMap.clear();
  ownerLegacyDocIdByStudentKey.clear();
  ownerMigrationInFlightUid = null;
  knownExistingDocPaths.clear();
  globalFlagsCache = null;
  myAdminOverrideCache.clear();
  schoolPolicyCache.clear();
  workspaceSettingsCache.clear();
  await signOut(auth);
}

export { onAuthStateChanged };
export type { User };




