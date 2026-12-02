import React, { useState, useRef, useMemo, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  Upload,
  FileSpreadsheet,
  FileText,
  Search,
  Trash2,
  Edit3,
  Plus,
  Square,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Download,
  AlertCircle,
  Check,
  BookOpen,
  Menu,
  X,
  Cloud,
  LogOut,
  BarChart3,
  SlidersHorizontal,
  GraduationCap,
  School,
  Settings,
  Building2,
  ClipboardCheck,
  Users,
  Loader2,
  Printer,
  FolderArchive,
  AlertTriangle,
  Lock,
  ArrowRightLeft,
} from 'lucide-react';
import {
  AdmitCardRecord,
  ClerkAssignment,
  CustomExcelFormatConfig,
  ExamType,
  ExportFormatMode,
  ExtractionProgress,
  FacultyType,
  FilterState,
  TeacherAssignment,
} from './types/admitCard';
import { computeSummaryStats, isRecognizedAdmitCardRecord } from './utils/bsebParser';
import { extractFromUploadedFile } from './utils/pdfExtractor';
import {
  exportToExcel,
  exportSentUp12thPdf,
  exportSentUp10thPdf,
  exportAbsent12thPdf,
  exportAbsent12thExcel,
  exportVocational12thPdf,
  exportVocational12thExcel,
  exportAbsent10thPdf,
  exportAbsent10thExcel,
  exportVisuallyImpairedSentUp10thPdf,
  exportVisuallyImpairedSentUp10thExcel,
  exportVisuallyImpairedAbsent10thPdf,
  exportVisuallyImpairedAbsent10thExcel,
} from './utils/exportReports';
import {
  calculateStudentMarksSummary,
  getSubjectMark,
  parseUploadedExcelTemplateAndMarks,
} from './utils/marksAndFormat';
import {
  auth,
  onAuthStateChanged,
  signInWithGooglePopup,
  signOutFromFirebase,
  subscribeToUserStudents,
  upsertStudentInFirestore,
  syncAllStudentsToFirestore,
  deleteStudentFromFirestore,
  clearAllUserStudentsFromFirestore,
  saveTeacherAssignmentInFirestore,
  deleteTeacherAssignmentFromFirestore,
  syncTeacherAccessToOwnerStudents,
  subscribeToOwnerTeacherAssignments,
  subscribeToMyTeacherAssignments,
  subscribeToTeacherAssignedStudents,
  saveClerkAssignmentInFirestore,
  deleteClerkAssignmentFromFirestore,
  subscribeToOwnerClerkAssignments,
  subscribeToMyClerkAssignments,
  subscribeToClerkAssignedStudents,
  AdminFeatureFlags,
  AdminFeatureOverrideRecord,
  CloudWorkspaceSettings,
  DEFAULT_ADMIN_FEATURE_FLAGS,
  SchoolFeaturePolicyRecord,
  isSuperAdminUserEmail,
  logAppActivity,
  normalizePolicySchoolCode,
  registerAdminAccountLogin,
  saveUserWorkspaceSettings,
  subscribeToGlobalFeatureFlags,
  subscribeToMyAdminFeatureOverride,
  subscribeToSchoolFeaturePoliciesByCodes,
  subscribeToUserWorkspaceSettings,
  upsertAdminSchoolRegistryEntries,
  User,
} from './firebase';
import {
  LetterClassMode,
  STORAGE_KEY_10TH,
  STORAGE_KEY_12TH,
  SavedLetterProfile,
  loadSavedProfile,
} from './utils/letterPadProfile';
import { StudentDetailModal } from './components/StudentDetailModal';
import { SummaryAnalyticsView } from './components/SummaryAnalyticsView';
import { ManualEntryModal } from './components/ManualEntryModal';
import { SubjectMarksAndFormatView } from './components/SubjectMarksAndFormatView';
import { SettingsModal } from './components/SettingsModal';
import { SchoolUniversalDashboard } from './components/SchoolUniversalDashboard';
import { AttendanceSheetView } from './components/AttendanceSheetView';
import { TeacherManagementView } from './components/TeacherManagementView';
import { TeacherMarksPortal } from './components/TeacherMarksPortal';
import { ClerkPrintDesk } from './components/ClerkPrintDesk';
import { IntermediateLetterPadView } from './components/IntermediateLetterPadView';
import { LoginPage, PortalRole } from './components/LoginPage';
import { SuperAdminPortal } from './components/SuperAdminPortal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PdfPreviewModal } from './components/PdfPreviewModal';
import { downloadCompleteClassPackZip } from './utils/completePackExporter';
import {
  computeAssignedClerkEmailsForStudent,
  computeAssignedTeacherEmailsForStudent,
} from './utils/teacherSubjectMatcher';
import {
  SchoolCodeClassLock,
  SchoolCodePair,
  SchoolCodeRule,
  UploadBatchAnalysis,
  analyzeUploadBatchMismatch,
  loadSchoolCodePairs,
  loadSchoolCodeRules,
  normalizeSchoolCode,
  saveSchoolCodePairs,
  saveSchoolCodeRules,
  validateCodeForExamType,
} from './utils/schoolCodeGuard';

export type SchoolModule = 'INTERMEDIATE' | 'MATRIC';

const getSavedPortalRole = (uid: string): PortalRole | null => {
  try {
    const val = window.localStorage.getItem(`bseb_portal_role_${uid}`);
    if (val === 'ADMIN' || val === 'TEACHER' || val === 'CLERK') return val;
  } catch {
    // ignore storage restrictions
  }
  return null;
};

const savePortalRole = (uid: string, role: PortalRole) => {
  try {
    window.localStorage.setItem(`bseb_portal_role_${uid}`, role);
  } catch {
    // ignore storage restrictions
  }
};

const clearSavedPortalRole = (uid: string) => {
  try {
    window.localStorage.removeItem(`bseb_portal_role_${uid}`);
  } catch {
    // ignore storage restrictions
  }
};

const checkIsSuperAdminRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  const cleanPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const cleanHash = window.location.hash.replace(/^#\/?/, '').replace(/\/+$/, '').toLowerCase();
  return cleanPath === '/supadm' || cleanHash === 'supadm';
};

export default function App() {
  const [isSuperAdminRoute, setIsSuperAdminRoute] = useState<boolean>(() =>
    checkIsSuperAdminRoute()
  );
  const [globalFeatureFlags, setGlobalFeatureFlags] = useState<AdminFeatureFlags>({
    ...DEFAULT_ADMIN_FEATURE_FLAGS,
  });
  const [myAdminFeatureOverride, setMyAdminFeatureOverride] =
    useState<AdminFeatureOverrideRecord | null>(null);
  const [schoolFeaturePolicies, setSchoolFeaturePolicies] = useState<
    Record<string, SchoolFeaturePolicyRecord>
  >({});
  const lastSchoolRegistryFingerprintRef = useRef<string>('');
  const [records, setRecordsState] = useState<AdmitCardRecord[]>([]);
  const [activeModule, setActiveModule] = useState<SchoolModule>('INTERMEDIATE');
  const [activeTab, setActiveTab] = useState<
    'register' | 'marks' | 'analytics' | 'dashboard' | 'attendance' | 'teachers' | 'letterpad'
  >('dashboard');
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [activePortalRole, setActivePortalRole] = useState<PortalRole | null>(null);
  const [loginLoadingRole, setLoginLoadingRole] = useState<PortalRole | null>(null);
  const [ownerAssignments, setOwnerAssignments] = useState<TeacherAssignment[]>([]);
  const [ownerClerkAssignments, setOwnerClerkAssignments] = useState<ClerkAssignment[]>([]);
  const [myTeacherAssignments, setMyTeacherAssignments] = useState<TeacherAssignment[]>([]);
  const [teacherAssignmentsLoading, setTeacherAssignmentsLoading] = useState<boolean>(false);
  const [teacherAssignedStudents, setTeacherAssignedStudents] = useState<AdmitCardRecord[]>([]);
  const [teacherStudentsLoading, setTeacherStudentsLoading] = useState<boolean>(false);
  const [teacherStudentsError, setTeacherStudentsError] = useState<string>('');
  const [myClerkAssignments, setMyClerkAssignments] = useState<ClerkAssignment[]>([]);
  const [clerkAssignmentsLoading, setClerkAssignmentsLoading] = useState<boolean>(false);
  const [clerkAssignedStudents, setClerkAssignedStudents] = useState<AdmitCardRecord[]>([]);
  const [clerkStudentsLoading, setClerkStudentsLoading] = useState<boolean>(false);
  const [clerkStudentsError, setClerkStudentsError] = useState<string>('');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isDrawerReportsOpen, setIsDrawerReportsOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<AdmitCardRecord | null>(null);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  // Firebase Auth & Cloud Sync state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudStatus, setCloudStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [authError, setAuthError] = useState<string>('');

  // Custom Excel Format & Export Mode state
  const [customFormat, setCustomFormat] = useState<CustomExcelFormatConfig | null>(null);
  const [exportMode, setExportMode] = useState<ExportFormatMode>('BSEB_12TH_SENTUP');
  const [formatBannerNotice, setFormatBannerNotice] = useState<string>('');
  const [zipPackStatus, setZipPackStatus] = useState<string>('');

  const [progress, setProgress] = useState<ExtractionProgress>({
    isExtracting: false,
    totalFiles: 0,
    currentFileIndex: 0,
    currentFileName: '',
    totalPagesInFile: 0,
    currentPage: 0,
    extractedCount: 0,
    statusMessage: '',
    errors: [],
  });

  const [filters, setFilters] = useState<FilterState>({
    searchQuery: '',
    examType: 'ALL',
    faculty: 'ALL',
    gender: 'ALL',
    studentCategory: 'ALL',
    casteCategory: 'ALL',
    sourceFile: 'ALL',
    schoolCode: 'ALL',
  });

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 25;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const excelFormatInputRef = useRef<HTMLInputElement | null>(null);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const cancelExtractionRef = useRef(false);
  const recordsRef = useRef<AdmitCardRecord[]>(records);
  recordsRef.current = records;
  const ownerAssignmentsRef = useRef<TeacherAssignment[]>(ownerAssignments);
  ownerAssignmentsRef.current = ownerAssignments;
  const ownerClerkAssignmentsRef = useRef<ClerkAssignment[]>(ownerClerkAssignments);
  ownerClerkAssignmentsRef.current = ownerClerkAssignments;
  const pendingRoleRef = useRef<PortalRole | null>(null);
  const lastAutoSyncKeyRef = useRef<string>('');
  const pendingSyncMapRef = useRef<Map<string, AdmitCardRecord>>(new Map());
  const syncTimerRef = useRef<number | null>(null);
  const marksActivityCountRef = useRef<number>(0);
  const marksActivityTimerRef = useRef<number | null>(null);
  const workspaceSaveTimerRef = useRef<number | null>(null);
  const activePortalRoleRef = useRef<PortalRole | null>(activePortalRole);
  activePortalRoleRef.current = activePortalRole;
  const activeModuleRef = useRef<SchoolModule>(activeModule);
  activeModuleRef.current = activeModule;
  const schoolFilterRef = useRef<string>(filters.schoolCode);
  schoolFilterRef.current = filters.schoolCode;

  const [schoolCodeRules, setSchoolCodeRules] = useState<Record<string, SchoolCodeRule>>(() =>
    loadSchoolCodeRules()
  );
  const [schoolCodePairs, setSchoolCodePairs] = useState<SchoolCodePair[]>(() =>
    loadSchoolCodePairs()
  );
  const [cloudLetterPad12th, setCloudLetterPad12th] = useState<SavedLetterProfile>(() =>
    loadSavedProfile('INTERMEDIATE')
  );
  const [cloudLetterPad10th, setCloudLetterPad10th] = useState<SavedLetterProfile>(() =>
    loadSavedProfile('MATRIC')
  );

  const schoolCodeRulesRef = useRef<Record<string, SchoolCodeRule>>(schoolCodeRules);
  schoolCodeRulesRef.current = schoolCodeRules;
  const schoolCodePairsRef = useRef<SchoolCodePair[]>(schoolCodePairs);
  schoolCodePairsRef.current = schoolCodePairs;
  const cloudLetterPad12thRef = useRef<SavedLetterProfile>(cloudLetterPad12th);
  cloudLetterPad12thRef.current = cloudLetterPad12th;
  const cloudLetterPad10thRef = useRef<SavedLetterProfile>(cloudLetterPad10th);
  cloudLetterPad10thRef.current = cloudLetterPad10th;

  const [pendingUploadReview, setPendingUploadReview] = useState<{
    batchRecords: AdmitCardRecord[];
    analysis: UploadBatchAnalysis;
    fileNames: string[];
  } | null>(null);

  const persistWorkspaceSettingsToCloud = (
    overrides?: Partial<CloudWorkspaceSettings>,
    immediate = false
  ) => {
    if (!auth.currentUser || activePortalRoleRef.current !== 'ADMIN') return;
    const payload: CloudWorkspaceSettings = {
      letterPad12th: overrides?.letterPad12th || cloudLetterPad12thRef.current,
      letterPad10th: overrides?.letterPad10th || cloudLetterPad10thRef.current,
      schoolCodeRules: overrides?.schoolCodeRules || schoolCodeRulesRef.current,
      schoolCodePairs: overrides?.schoolCodePairs || schoolCodePairsRef.current,
    };

    if (workspaceSaveTimerRef.current !== null) {
      window.clearTimeout(workspaceSaveTimerRef.current);
      workspaceSaveTimerRef.current = null;
    }

    if (immediate) {
      saveUserWorkspaceSettings(payload).catch((err) => {
        console.warn('Workspace cloud save warning:', err);
      });
    } else {
      workspaceSaveTimerRef.current = window.setTimeout(() => {
        workspaceSaveTimerRef.current = null;
        saveUserWorkspaceSettings(payload).catch((err) => {
          console.warn('Workspace cloud save warning:', err);
        });
      }, 700);
    }
  };

  const handleCloudLetterPadChange = (mode: LetterClassMode, profile: SavedLetterProfile) => {
    if (mode === 'INTERMEDIATE') {
      cloudLetterPad12thRef.current = profile;
      setCloudLetterPad12th(profile);
      persistWorkspaceSettingsToCloud({ letterPad12th: profile }, false);
    } else {
      cloudLetterPad10thRef.current = profile;
      setCloudLetterPad10th(profile);
      persistWorkspaceSettingsToCloud({ letterPad10th: profile }, false);
    }
  };

  const handleUpdateSchoolCodeRule = (code: string, lock: SchoolCodeClassLock) => {
    const norm = normalizeSchoolCode(code);
    if (!norm) return;
    setSchoolCodeRules((prev) => {
      const next: Record<string, SchoolCodeRule> = {
        ...prev,
        [norm]: {
          code: norm,
          lock,
          updatedAt: new Date().toISOString(),
        },
      };
      schoolCodeRulesRef.current = next;
      saveSchoolCodeRules(next);
      persistWorkspaceSettingsToCloud({ schoolCodeRules: next }, true);
      void logAppActivity({
        actorRole: 'ADMIN',
        action: 'SETTINGS_SAVE',
        schoolCode: norm,
        details: `Updated School Code ${norm} class lock to ${lock}`,
      });
      return next;
    });
  };

  const handleSaveSchoolCodePairs = (pairs: SchoolCodePair[]) => {
    schoolCodePairsRef.current = pairs;
    setSchoolCodePairs(pairs);
    saveSchoolCodePairs(pairs);
    persistWorkspaceSettingsToCloud({ schoolCodePairs: pairs }, true);
    void logAppActivity({
      actorRole: 'ADMIN',
      action: 'SETTINGS_SAVE',
      details: `Updated 10th/12th School Code Pairs (${pairs.length} pairs)`,
      count: pairs.length,
    });
  };

  const flushPendingStudentSync = () => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    if (!auth.currentUser || activePortalRoleRef.current !== 'ADMIN') {
      pendingSyncMapRef.current.clear();
      return;
    }
    const batch = Array.from(pendingSyncMapRef.current.values());
    if (batch.length === 0) return;
    pendingSyncMapRef.current.clear();

    setCloudStatus('syncing');
    syncAllStudentsToFirestore(
      batch,
      ownerAssignmentsRef.current,
      ownerClerkAssignmentsRef.current
    )
      .then(() => setCloudStatus('synced'))
      .catch(() => setCloudStatus('error'));
  };

  const queueChangedStudentsForSync = (changedList: AdmitCardRecord[], isMarksEdit = false) => {
    if (changedList.length === 0 || !auth.currentUser || activePortalRoleRef.current !== 'ADMIN') {
      return;
    }
    for (const rec of changedList) {
      pendingSyncMapRef.current.set(rec.id, rec);
    }
    setCloudStatus('syncing');

    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      flushPendingStudentSync();
    }, 1200);

    if (isMarksEdit) {
      marksActivityCountRef.current += changedList.length;
      if (marksActivityTimerRef.current !== null) {
        window.clearTimeout(marksActivityTimerRef.current);
      }
      const sampleSchool = changedList[0]?.schoolCode || changedList[0]?.rollCode || '';
      const sampleExam =
        changedList[0]?.examType ||
        (activeModuleRef.current === 'INTERMEDIATE' ? 'INTERMEDIATE (+2)' : 'MATRIC (10th)');
      marksActivityTimerRef.current = window.setTimeout(() => {
        const editedTotal = marksActivityCountRef.current;
        marksActivityCountRef.current = 0;
        marksActivityTimerRef.current = null;
        if (editedTotal > 0) {
          void logAppActivity({
            actorRole: 'ADMIN',
            action: 'MARKS_EDIT',
            schoolCode: sampleSchool,
            examType: sampleExam,
            details: `Updated marks/records in ${sampleExam} (${editedTotal} save ops)`,
            count: editedTotal,
          });
        }
      }, 4000);
    }
  };

  const handleSwitchTab = (
    tab: 'register' | 'marks' | 'analytics' | 'dashboard' | 'attendance' | 'teachers' | 'letterpad'
  ) => {
    setActiveTab(tab);
    setIsDrawerOpen(false);
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleDownloadAdminCompletePack = async () => {
    const targetExamType = activeModule === 'INTERMEDIATE' ? 'INTERMEDIATE (+2)' : 'MATRIC (10th)';
    const scoped = records.filter((r) => {
      if (r.examType !== targetExamType) return false;
      if (filters.schoolCode !== 'ALL') {
        const sc = (r.schoolCode || r.rollCode || '').trim();
        return sc === filters.schoolCode;
      }
      return true;
    });
    if (scoped.length === 0 || zipPackStatus) return;
    try {
      setZipPackStatus('Bundling ZIP...');
      await downloadCompleteClassPackZip({
        classMode: activeModule,
        records: scoped,
        schoolCode: filters.schoolCode !== 'ALL' ? filters.schoolCode : undefined,
        schoolName: scoped[0]?.schoolName,
        onProgress: (msg) => setZipPackStatus(msg),
      });
      setFormatBannerNotice(
        `Complete ${activeModule === 'INTERMEDIATE' ? '12th Intermediate' : '10th Matric'} ZIP Folder Pack downloaded (${scoped.length} students — PDFs, Excels, Attendance, Letter Pad & Lifafa included).`
      );
    } catch (err) {
      console.error('Admin ZIP pack error:', err);
    } finally {
      setZipPackStatus('');
    }
  };

  // Listen to browser navigation changes for /supadm route
  useEffect(() => {
    const syncRoute = () => setIsSuperAdminRoute(checkIsSuperAdminRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  // Flush pending debounced student sync before tab hide/unload & log all Excel/PDF/ZIP downloads
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingStudentSync();
      }
    };
    const handleBeforeUnload = () => {
      flushPendingStudentSync();
    };
    const handleReportDownload = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        kind?: 'EXCEL' | 'PDF' | 'ZIP';
        filename?: string;
        title?: string;
        schoolCode?: string;
        examType?: string;
        count?: number;
      }>).detail;
      if (!detail || !auth.currentUser) return;
      const role = activePortalRoleRef.current;
      const actorRole = role === 'CLERK' ? 'CLERK' : role === 'TEACHER' ? 'TEACHER' : 'ADMIN';
      const action =
        detail.kind === 'ZIP'
          ? 'ZIP_DOWNLOAD'
          : detail.kind === 'PDF'
          ? 'PDF_DOWNLOAD'
          : 'EXCEL_DOWNLOAD';
      const inferredExam =
        detail.examType ||
        (/10th|matric/i.test(detail.filename || '')
          ? 'MATRIC (10th)'
          : /12th|inter/i.test(detail.filename || '')
          ? 'INTERMEDIATE (+2)'
          : activeModuleRef.current === 'INTERMEDIATE'
          ? 'INTERMEDIATE (+2)'
          : 'MATRIC (10th)');
      const inferredSchool =
        detail.schoolCode ||
        (schoolFilterRef.current && schoolFilterRef.current !== 'ALL' ? schoolFilterRef.current : '');
      void logAppActivity({
        actorRole,
        action,
        schoolCode: inferredSchool,
        examType: inferredExam,
        details: `Downloaded ${detail.kind || 'REPORT'}: ${detail.filename || detail.title || 'Report'}`,
        count: detail.count || 0,
      });
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('bseb-report-download', handleReportDownload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('bseb-report-download', handleReportDownload);
    };
  }, []);

  const handleExitSuperAdminRoute = () => {
    try {
      window.history.pushState({}, '', '/');
    } catch {
      window.location.hash = '';
    }
    setIsSuperAdminRoute(false);
  };

  // 1. Listen strictly to Firebase Auth state and resolve separate ADMIN vs TEACHER role cleanly
  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (user) {
        const chosenRole = pendingRoleRef.current || getSavedPortalRole(user.uid);
        pendingRoleRef.current = null;
        if (chosenRole) {
          savePortalRole(user.uid, chosenRole);
          setActivePortalRole(chosenRole);
        } else {
          setActivePortalRole(null);
        }
      } else {
        pendingRoleRef.current = null;
        setActivePortalRole(null);
        setCloudStatus('idle');
        recordsRef.current = [];
        setRecordsState([]);
        setSelectedRecord(null);
        setOwnerAssignments([]);
        setOwnerClerkAssignments([]);
        setMyTeacherAssignments([]);
        setTeacherAssignedStudents([]);
        setTeacherAssignmentsLoading(false);
        setTeacherStudentsLoading(false);
        setTeacherStudentsError('');
        setMyClerkAssignments([]);
        setClerkAssignedStudents([]);
        setClerkAssignmentsLoading(false);
        setClerkStudentsLoading(false);
        setClerkStudentsError('');
        setIsDrawerOpen(false);
        lastAutoSyncKeyRef.current = '';
      }
      setAuthReady(true);
    });

    return () => {
      unsubscribeAuth();
    };
  }, []);

  // 2. Role-isolated Firestore subscriptions (ADMIN, TEACHER, and CLERK never mix queries)
  useEffect(() => {
    if (isSuperAdminRoute || !firebaseUser || !activePortalRole) return;

    if (activePortalRole === 'ADMIN') {
      let unsubscribeStudents: (() => void) | null = null;
      let unsubscribeOwnerAssignments: (() => void) | null = null;
      let unsubscribeOwnerClerks: (() => void) | null = null;

      setCloudStatus('syncing');
      setMyTeacherAssignments([]);
      setTeacherAssignedStudents([]);
      setTeacherAssignmentsLoading(false);
      setTeacherStudentsLoading(false);
      setTeacherStudentsError('');
      setMyClerkAssignments([]);
      setClerkAssignedStudents([]);
      setClerkAssignmentsLoading(false);
      setClerkStudentsLoading(false);
      setClerkStudentsError('');

      // Clear any foreign records before subscribing
      const unsavedOfflineRecords = recordsRef.current.filter(
        (r) => !r.ownerId && !r.firestoreDocId
      );
      if (recordsRef.current.some((r) => r.ownerId && r.ownerId !== firebaseUser.uid)) {
        recordsRef.current = unsavedOfflineRecords;
        setRecordsState(unsavedOfflineRecords);
      }

      if (unsavedOfflineRecords.length > 0) {
        syncAllStudentsToFirestore(
          unsavedOfflineRecords,
          ownerAssignmentsRef.current,
          ownerClerkAssignmentsRef.current
        ).catch((err) => {
          console.error('Initial Firestore sync error:', err);
        });
      }

      unsubscribeStudents = subscribeToUserStudents(firebaseUser, (cloudRecords) => {
        setRecordsState((prev) => {
          const normalizeId = (id: string) => (id || '').replace(/[^a-zA-Z0-9_-]/g, '_');

          const recordMap = new Map<string, AdmitCardRecord>();
          for (const cr of cloudRecords) {
            const normKey = normalizeId(cr.id);
            recordMap.set(normKey, {
              ...cr,
              id: normKey,
            });
          }

          for (const pr of prev) {
            if (pr.ownerId || pr.firestoreDocId) continue;
            const normKey = normalizeId(pr.id);
            if (!recordMap.has(normKey)) {
              recordMap.set(normKey, {
                ...pr,
                id: normKey,
              });
            }
          }

          const uniqueRecords = Array.from(recordMap.values());
          uniqueRecords.sort((a, b) => a.serialNo - b.serialNo);
          return uniqueRecords.map((r, i) => ({ ...r, serialNo: i + 1 }));
        });
        setCloudStatus('synced');
      });

      unsubscribeOwnerAssignments = subscribeToOwnerTeacherAssignments(firebaseUser, (list) => {
        setOwnerAssignments(list);
      });

      unsubscribeOwnerClerks = subscribeToOwnerClerkAssignments(firebaseUser, (list) => {
        setOwnerClerkAssignments(list);
      });

      // Register admin account login for Super Admin visibility & subscribe to live feature flags
      registerAdminAccountLogin(firebaseUser).catch((err) => {
        console.warn('Admin account directory sync warning:', err);
      });

      const unsubscribeWorkspaceSettings = subscribeToUserWorkspaceSettings(
        firebaseUser,
        (cloudSettings) => {
          if (cloudSettings) {
            schoolCodeRulesRef.current = cloudSettings.schoolCodeRules;
            setSchoolCodeRules(cloudSettings.schoolCodeRules);
            saveSchoolCodeRules(cloudSettings.schoolCodeRules);

            schoolCodePairsRef.current = cloudSettings.schoolCodePairs;
            setSchoolCodePairs(cloudSettings.schoolCodePairs);
            saveSchoolCodePairs(cloudSettings.schoolCodePairs);

            cloudLetterPad12thRef.current = cloudSettings.letterPad12th;
            setCloudLetterPad12th(cloudSettings.letterPad12th);
            try {
              window.localStorage.setItem(
                STORAGE_KEY_12TH,
                JSON.stringify(cloudSettings.letterPad12th)
              );
            } catch {
              // ignore storage limits
            }

            cloudLetterPad10thRef.current = cloudSettings.letterPad10th;
            setCloudLetterPad10th(cloudSettings.letterPad10th);
            try {
              window.localStorage.setItem(
                STORAGE_KEY_10TH,
                JSON.stringify(cloudSettings.letterPad10th)
              );
            } catch {
              // ignore storage limits
            }
          } else {
            // Seed initial cloud workspace settings from current local profiles & rules
            saveUserWorkspaceSettings({
              letterPad12th: cloudLetterPad12thRef.current,
              letterPad10th: cloudLetterPad10thRef.current,
              schoolCodeRules: schoolCodeRulesRef.current,
              schoolCodePairs: schoolCodePairsRef.current,
            }).catch((err) => {
              console.warn('Initial workspace settings seed warning:', err);
            });
          }
        }
      );

      const unsubscribeGlobalFlags = subscribeToGlobalFeatureFlags((flags) => {
        setGlobalFeatureFlags(flags);
      });

      const unsubscribeMyOverride = subscribeToMyAdminFeatureOverride(firebaseUser, (ov) => {
        setMyAdminFeatureOverride(ov);
      });

      return () => {
        if (unsubscribeStudents) unsubscribeStudents();
        if (unsubscribeOwnerAssignments) unsubscribeOwnerAssignments();
        if (unsubscribeOwnerClerks) unsubscribeOwnerClerks();
        unsubscribeWorkspaceSettings();
        unsubscribeGlobalFlags();
        unsubscribeMyOverride();
      };
    }

    if (activePortalRole === 'CLERK') {
      // CLERK MODULE (READ-ONLY PRINT DESK): Strictly isolated read-only subscriptions
      recordsRef.current = [];
      setRecordsState([]);
      setOwnerAssignments([]);
      setOwnerClerkAssignments([]);
      setMyTeacherAssignments([]);
      setTeacherAssignedStudents([]);
      setClerkAssignmentsLoading(true);
      setClerkStudentsLoading(true);
      setClerkStudentsError('');

      const unsubscribeMyClerks = subscribeToMyClerkAssignments(
        firebaseUser,
        (list) => {
          setMyClerkAssignments(list);
          setClerkAssignmentsLoading(false);
        },
        (errMsg) => {
          setClerkAssignmentsLoading(false);
          setClerkStudentsError(errMsg);
        }
      );

      const unsubscribeClerkStudents = subscribeToClerkAssignedStudents(
        firebaseUser,
        (list) => {
          setClerkAssignedStudents(list);
          setClerkStudentsLoading(false);
          setClerkStudentsError('');
        },
        (errMsg) => {
          setClerkStudentsLoading(false);
          setClerkStudentsError(errMsg);
        }
      );

      const unsubscribeGlobalFlagsForClerk = subscribeToGlobalFeatureFlags((flags) => {
        setGlobalFeatureFlags(flags);
      });

      return () => {
        unsubscribeMyClerks();
        unsubscribeClerkStudents();
        unsubscribeGlobalFlagsForClerk();
      };
    }

    // TEACHER MODULE: Strictly isolated subscriptions for assigned schools & students only
    recordsRef.current = [];
    setRecordsState([]);
    setOwnerAssignments([]);
    setOwnerClerkAssignments([]);
    setMyClerkAssignments([]);
    setClerkAssignedStudents([]);
    setTeacherAssignmentsLoading(true);
    setTeacherStudentsLoading(true);
    setTeacherStudentsError('');

    const unsubscribeMyAssignments = subscribeToMyTeacherAssignments(
      firebaseUser,
      (list) => {
        setMyTeacherAssignments(list);
        setTeacherAssignmentsLoading(false);
      },
      (errMsg) => {
        setTeacherAssignmentsLoading(false);
        setTeacherStudentsError(errMsg);
      }
    );

    const unsubscribeTeacherStudents = subscribeToTeacherAssignedStudents(
      firebaseUser,
      (list) => {
        setTeacherAssignedStudents(list);
        setTeacherStudentsLoading(false);
        setTeacherStudentsError('');
      },
      (errMsg) => {
        setTeacherStudentsLoading(false);
        setTeacherStudentsError(errMsg);
      }
    );

    return () => {
      unsubscribeMyAssignments();
      unsubscribeTeacherStudents();
    };
  }, [isSuperAdminRoute, firebaseUser, activePortalRole]);

  // Collect all unique School Codes relevant to the current Admin or Clerk for live Super Admin policy watching
  const watchedSchoolCodesKey = useMemo(() => {
    if (isSuperAdminRoute || !firebaseUser) return '';
    const codes = new Set<string>();

    if (activePortalRole === 'ADMIN') {
      records.forEach((r) => {
        const c = normalizePolicySchoolCode(r.schoolCode || r.rollCode || '');
        if (c) codes.add(c);
      });
      ownerAssignments.forEach((t) => {
        const c = normalizePolicySchoolCode(t.schoolCode);
        if (c) codes.add(c);
      });
      ownerClerkAssignments.forEach((cl) => {
        const c = normalizePolicySchoolCode(cl.schoolCode);
        if (c) codes.add(c);
      });
      if (filters.schoolCode && filters.schoolCode !== 'ALL') {
        const c = normalizePolicySchoolCode(filters.schoolCode);
        if (c) codes.add(c);
      }
    } else if (activePortalRole === 'CLERK') {
      myClerkAssignments.forEach((cl) => {
        const c = normalizePolicySchoolCode(cl.schoolCode);
        if (c) codes.add(c);
      });
      clerkAssignedStudents.forEach((r) => {
        const c = normalizePolicySchoolCode(r.schoolCode || r.rollCode || '');
        if (c) codes.add(c);
      });
    }

    return Array.from(codes).sort().join(',');
  }, [
    isSuperAdminRoute,
    firebaseUser,
    activePortalRole,
    records,
    ownerAssignments,
    ownerClerkAssignments,
    filters.schoolCode,
    myClerkAssignments,
    clerkAssignedStudents,
  ]);

  useEffect(() => {
    if (isSuperAdminRoute || !firebaseUser || !watchedSchoolCodesKey) {
      setSchoolFeaturePolicies({});
      return;
    }
    const codes = watchedSchoolCodesKey.split(',').filter(Boolean);
    const unsub = subscribeToSchoolFeaturePoliciesByCodes(codes, (policiesMap) => {
      setSchoolFeaturePolicies(policiesMap);
    });
    return () => unsub();
  }, [isSuperAdminRoute, firebaseUser, watchedSchoolCodesKey]);

  // Admin-only: sync active School Codes & counts into /schoolRegistry so /supadm sees all schools automatically
  useEffect(() => {
    if (isSuperAdminRoute || activePortalRole !== 'ADMIN' || !firebaseUser) return;
    if (records.length === 0 && ownerAssignments.length === 0 && ownerClerkAssignments.length === 0) {
      return;
    }

    const codeSummaryMap = new Map<string, string>();
    const schoolBuckets = new Map<
      string,
      { students: number; teachers: Set<string>; clerks: Set<string>; classes: Set<string>; name: string }
    >();

    const getBucket = (rawCode: string, rawName?: string) => {
      const code = normalizePolicySchoolCode(rawCode);
      if (!code) return null;
      let b = schoolBuckets.get(code);
      if (!b) {
        b = { students: 0, teachers: new Set(), clerks: new Set(), classes: new Set(), name: rawName || '' };
        schoolBuckets.set(code, b);
      } else if (!b.name && rawName) {
        b.name = rawName;
      }
      return b;
    };

    records.forEach((r) => {
      const b = getBucket(r.schoolCode, r.schoolName);
      if (!b) return;
      b.students += 1;
      b.classes.add(r.examType);
    });
    ownerAssignments.forEach((t) => {
      const b = getBucket(t.schoolCode, t.schoolName);
      if (!b) return;
      if (t.active && t.teacherEmail) b.teachers.add(t.teacherEmail.toLowerCase());
      t.assignedClasses.forEach((c) => b.classes.add(c));
    });
    ownerClerkAssignments.forEach((cl) => {
      const b = getBucket(cl.schoolCode, cl.schoolName);
      if (!b) return;
      if (cl.active && cl.clerkEmail) b.clerks.add(cl.clerkEmail.toLowerCase());
      cl.assignedClasses.forEach((c) => b.classes.add(c));
    });

    schoolBuckets.forEach((b, code) => {
      codeSummaryMap.set(
        code,
        `${code}:${b.students}:${b.teachers.size}:${b.clerks.size}:${Array.from(b.classes).sort().join('/')}:${b.name}`
      );
    });

    const fingerprint = `${firebaseUser.uid}|${Array.from(codeSummaryMap.values()).sort().join('|')}`;
    if (fingerprint === lastSchoolRegistryFingerprintRef.current) return;
    lastSchoolRegistryFingerprintRef.current = fingerprint;

    upsertAdminSchoolRegistryEntries(
      firebaseUser,
      records,
      ownerAssignments,
      ownerClerkAssignments
    ).catch((err) => {
      console.warn('School registry sync warning:', err);
    });
  }, [isSuperAdminRoute, activePortalRole, firebaseUser, records, ownerAssignments, ownerClerkAssignments]);

  // Effective live feature flags for the logged-in Admin
  // Priority: 1) Active School Code Policy -> 2) Admin Gmail Override -> 3) Global Default
  // Super Admin account (nehajha.gyanora@gmail.com) is never restricted.
  const effectiveAdminFeatures: AdminFeatureFlags = useMemo(() => {
    if (firebaseUser && isSuperAdminUserEmail(firebaseUser.email)) {
      return { ...DEFAULT_ADMIN_FEATURE_FLAGS };
    }

    const baseFlags: AdminFeatureFlags = myAdminFeatureOverride
      ? {
          randomMarksGenerator: myAdminFeatureOverride.randomMarksGenerator,
          excelDownload: myAdminFeatureOverride.excelDownload,
          pdfDownload: myAdminFeatureOverride.pdfDownload,
          completeZipDownload: myAdminFeatureOverride.completeZipDownload,
          letterPadAndLifafa: myAdminFeatureOverride.letterPadAndLifafa,
          attendanceSheet: myAdminFeatureOverride.attendanceSheet,
          teacherClerkManagement: myAdminFeatureOverride.teacherClerkManagement,
          bulkDeleteData: myAdminFeatureOverride.bulkDeleteData,
        }
      : globalFeatureFlags;

    // Determine active School Code(s) in Admin's current workspace
    const activeCodesSet = new Set<string>();
    if (filters.schoolCode && filters.schoolCode !== 'ALL') {
      const c = normalizePolicySchoolCode(filters.schoolCode);
      if (c) activeCodesSet.add(c);
    } else {
      const targetExamType: ExamType =
        activeModule === 'INTERMEDIATE' ? 'INTERMEDIATE (+2)' : 'MATRIC (10th)';
      records.forEach((r) => {
        if (r.examType !== targetExamType) return;
        const c = normalizePolicySchoolCode(r.schoolCode || r.rollCode || '');
        if (c) activeCodesSet.add(c);
      });
      if (activeCodesSet.size === 0) {
        records.forEach((r) => {
          const c = normalizePolicySchoolCode(r.schoolCode || r.rollCode || '');
          if (c) activeCodesSet.add(c);
        });
        ownerAssignments.forEach((t) => {
          const c = normalizePolicySchoolCode(t.schoolCode);
          if (c) activeCodesSet.add(c);
        });
        ownerClerkAssignments.forEach((cl) => {
          const c = normalizePolicySchoolCode(cl.schoolCode);
          if (c) activeCodesSet.add(c);
        });
      }
    }

    const activeCodes = Array.from(activeCodesSet);
    const hasAnySchoolPolicy = activeCodes.some((c) => Boolean(schoolFeaturePolicies[c]));
    if (!hasAnySchoolPolicy) {
      return baseFlags;
    }

    // Resolve each flag strictly across all active school codes in scope (prevents bypassing a restricted code via ALL view)
    const resolveFlag = (key: keyof AdminFeatureFlags): boolean =>
      activeCodes.every((code) => {
        const pol = schoolFeaturePolicies[code];
        return pol ? pol[key] : baseFlags[key];
      });

    return {
      randomMarksGenerator: resolveFlag('randomMarksGenerator'),
      excelDownload: resolveFlag('excelDownload'),
      pdfDownload: resolveFlag('pdfDownload'),
      completeZipDownload: resolveFlag('completeZipDownload'),
      letterPadAndLifafa: resolveFlag('letterPadAndLifafa'),
      attendanceSheet: resolveFlag('attendanceSheet'),
      teacherClerkManagement: resolveFlag('teacherClerkManagement'),
      bulkDeleteData: resolveFlag('bulkDeleteData'),
    };
  }, [
    firebaseUser,
    myAdminFeatureOverride,
    globalFeatureFlags,
    schoolFeaturePolicies,
    filters.schoolCode,
    activeModule,
    records,
    ownerAssignments,
    ownerClerkAssignments,
  ]);

  // Redirect away from any tab if Super Admin disables it in real time
  useEffect(() => {
    if (activePortalRole !== 'ADMIN') return;
    if (activeTab === 'letterpad' && !effectiveAdminFeatures.letterPadAndLifafa) {
      setActiveTab('dashboard');
    } else if (activeTab === 'attendance' && !effectiveAdminFeatures.attendanceSheet) {
      setActiveTab('dashboard');
    } else if (activeTab === 'teachers' && !effectiveAdminFeatures.teacherClerkManagement) {
      setActiveTab('dashboard');
    }
  }, [activePortalRole, activeTab, effectiveAdminFeatures]);

  // Admin-only: automatically sync assignedTeacherEmails & assignedClerkEmails on owner student documents whenever out of sync
  useEffect(() => {
    if (
      activePortalRole !== 'ADMIN' ||
      !firebaseUser ||
      records.length === 0 ||
      (ownerAssignments.length === 0 && ownerClerkAssignments.length === 0)
    ) {
      return;
    }

    const staleCount = records.filter((rec) => {
      const currentEmails = (rec.assignedTeacherEmails || []).slice().sort().join(',');
      const expectedEmails = computeAssignedTeacherEmailsForStudent(rec, ownerAssignments)
        .slice()
        .sort()
        .join(',');
      const currentClerks = (rec.assignedClerkEmails || []).slice().sort().join(',');
      const expectedClerks = computeAssignedClerkEmailsForStudent(rec, ownerClerkAssignments)
        .slice()
        .sort()
        .join(',');
      return currentEmails !== expectedEmails || currentClerks !== expectedClerks;
    }).length;

    if (staleCount === 0) return;

    const syncFingerprint = `${firebaseUser.uid}|${records.length}|t:${ownerAssignments
      .map(
        (a) =>
          `${a.id}:${a.active}:${a.schoolCode}:${a.assignedClasses.join(',')}:${a.assignedSubjects.join(',')}`
      )
      .join(';')}|c:${ownerClerkAssignments
      .map((c) => `${c.id}:${c.active}:${c.schoolCode}:${c.assignedClasses.join(',')}`)
      .join(';')}|stale:${staleCount}`;

    if (lastAutoSyncKeyRef.current === syncFingerprint) return;
    lastAutoSyncKeyRef.current = syncFingerprint;

    syncTeacherAccessToOwnerStudents(records, ownerAssignments, ownerClerkAssignments).catch(
      (err) => {
        console.error('Auto-sync staff permissions warning:', err);
      }
    );
  }, [activePortalRole, firebaseUser, records, ownerAssignments, ownerClerkAssignments]);

  // Wrapper that updates local state and persists ONLY changed student records to Firestore (debounced batch)
  const setRecords = (
    updater: AdmitCardRecord[] | ((prev: AdmitCardRecord[]) => AdmitCardRecord[])
  ) => {
    setRecordsState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (auth.currentUser && activePortalRoleRef.current === 'ADMIN') {
        const prevById = new Map(prev.map((r) => [r.id, r]));
        const changed = next.filter((rec) => prevById.get(rec.id) !== rec);
        if (changed.length > 0) {
          queueChangedStudentsForSync(changed, true);
        }
      }
      return next;
    });
  };

  const handleSaveTeacherAssignment = async (
    input: Omit<TeacherAssignment, 'ownerId' | 'ownerEmail'>
  ) => {
    const saved = await saveTeacherAssignmentInFirestore(input);
    const nextAssignments = ownerAssignmentsRef.current.some((a) => a.id === saved.id)
      ? ownerAssignmentsRef.current.map((a) => (a.id === saved.id ? saved : a))
      : [...ownerAssignmentsRef.current, saved];
    ownerAssignmentsRef.current = nextAssignments;
    setOwnerAssignments(nextAssignments);
    await syncTeacherAccessToOwnerStudents(
      recordsRef.current,
      nextAssignments,
      ownerClerkAssignmentsRef.current
    );
    void logAppActivity({
      actorRole: 'ADMIN',
      action: 'STAFF_ASSIGN',
      schoolCode: saved.schoolCode,
      examType: saved.assignedClasses.join(', '),
      details: `Saved Teacher ${saved.teacherName} (${saved.teacherEmail}) for ${saved.assignedSubjects.join(', ')}`,
      count: 1,
    });
  };

  const handleSaveMultipleTeacherAssignments = async (
    inputs: Array<Omit<TeacherAssignment, 'ownerId' | 'ownerEmail'>>
  ): Promise<number> => {
    let nextAssignments = [...ownerAssignmentsRef.current];
    for (const input of inputs) {
      const saved = await saveTeacherAssignmentInFirestore(input);
      nextAssignments = nextAssignments.some((a) => a.id === saved.id)
        ? nextAssignments.map((a) => (a.id === saved.id ? saved : a))
        : [...nextAssignments, saved];
    }
    ownerAssignmentsRef.current = nextAssignments;
    setOwnerAssignments(nextAssignments);
    const updatedCount = await syncTeacherAccessToOwnerStudents(
      recordsRef.current,
      nextAssignments,
      ownerClerkAssignmentsRef.current
    );
    void logAppActivity({
      actorRole: 'ADMIN',
      action: 'STAFF_ASSIGN',
      schoolCode: inputs[0]?.schoolCode || '',
      details: `Saved ${inputs.length} Teacher assignment(s)`,
      count: inputs.length,
    });
    return updatedCount;
  };

  const handleDeleteTeacherAssignment = async (assignmentId: string) => {
    const target = ownerAssignmentsRef.current.find((a) => a.id === assignmentId);
    await deleteTeacherAssignmentFromFirestore(assignmentId);
    const nextAssignments = ownerAssignmentsRef.current.filter((a) => a.id !== assignmentId);
    ownerAssignmentsRef.current = nextAssignments;
    setOwnerAssignments(nextAssignments);
    await syncTeacherAccessToOwnerStudents(
      recordsRef.current,
      nextAssignments,
      ownerClerkAssignmentsRef.current
    );
    void logAppActivity({
      actorRole: 'ADMIN',
      action: 'STAFF_ASSIGN',
      schoolCode: target?.schoolCode || '',
      details: `Removed Teacher assignment: ${target?.teacherEmail || assignmentId}`,
      count: 1,
    });
  };

  const handleSaveClerkAssignment = async (
    input: Omit<ClerkAssignment, 'ownerId' | 'ownerEmail'>
  ) => {
    const saved = await saveClerkAssignmentInFirestore(input);
    const nextClerks = ownerClerkAssignmentsRef.current.some((c) => c.id === saved.id)
      ? ownerClerkAssignmentsRef.current.map((c) => (c.id === saved.id ? saved : c))
      : [...ownerClerkAssignmentsRef.current, saved];
    ownerClerkAssignmentsRef.current = nextClerks;
    setOwnerClerkAssignments(nextClerks);
    await syncTeacherAccessToOwnerStudents(
      recordsRef.current,
      ownerAssignmentsRef.current,
      nextClerks
    );
    void logAppActivity({
      actorRole: 'ADMIN',
      action: 'STAFF_ASSIGN',
      schoolCode: saved.schoolCode,
      examType: saved.assignedClasses.join(', '),
      details: `Saved Print Clerk ${saved.clerkName} (${saved.clerkEmail})`,
      count: 1,
    });
  };

  const handleSaveMultipleClerkAssignments = async (
    inputs: Array<Omit<ClerkAssignment, 'ownerId' | 'ownerEmail'>>
  ): Promise<number> => {
    let nextClerks = [...ownerClerkAssignmentsRef.current];
    for (const input of inputs) {
      const saved = await saveClerkAssignmentInFirestore(input);
      nextClerks = nextClerks.some((c) => c.id === saved.id)
        ? nextClerks.map((c) => (c.id === saved.id ? saved : c))
        : [...nextClerks, saved];
    }
    ownerClerkAssignmentsRef.current = nextClerks;
    setOwnerClerkAssignments(nextClerks);
    const updatedCount = await syncTeacherAccessToOwnerStudents(
      recordsRef.current,
      ownerAssignmentsRef.current,
      nextClerks
    );
    void logAppActivity({
      actorRole: 'ADMIN',
      action: 'STAFF_ASSIGN',
      schoolCode: inputs[0]?.schoolCode || '',
      details: `Saved ${inputs.length} Print Clerk assignment(s)`,
      count: inputs.length,
    });
    return updatedCount;
  };

  const handleDeleteClerkAssignment = async (assignmentId: string) => {
    const target = ownerClerkAssignmentsRef.current.find((c) => c.id === assignmentId);
    await deleteClerkAssignmentFromFirestore(assignmentId);
    const nextClerks = ownerClerkAssignmentsRef.current.filter((c) => c.id !== assignmentId);
    ownerClerkAssignmentsRef.current = nextClerks;
    setOwnerClerkAssignments(nextClerks);
    await syncTeacherAccessToOwnerStudents(
      recordsRef.current,
      ownerAssignmentsRef.current,
      nextClerks
    );
    void logAppActivity({
      actorRole: 'ADMIN',
      action: 'STAFF_ASSIGN',
      schoolCode: target?.schoolCode || '',
      details: `Removed Print Clerk assignment: ${target?.clerkEmail || assignmentId}`,
      count: 1,
    });
  };

  const handleResyncAllTeacherAccess = async (): Promise<number> => {
    return syncTeacherAccessToOwnerStudents(
      recordsRef.current,
      ownerAssignmentsRef.current,
      ownerClerkAssignmentsRef.current
    );
  };

  const handleRoleLogin = async (role: PortalRole) => {
    setAuthError('');
    setLoginLoadingRole(role);
    pendingRoleRef.current = role;
    try {
      const signedInUser = await signInWithGooglePopup();
      savePortalRole(signedInUser.uid, role);
      setActivePortalRole(role);
      if (role === 'ADMIN') {
        setActiveTab('dashboard');
      }
      void logAppActivity({
        actorRole: role,
        action: 'LOGIN',
        details: `Signed in as ${role} (${signedInUser.email || ''})`,
      });
    } catch (err: unknown) {
      pendingRoleRef.current = null;
      const rawMsg = err instanceof Error ? err.message : 'Sign-in failed';
      if (rawMsg.includes('popup-closed-by-user')) {
        setAuthError('Google sign-in window was closed before completing login.');
      } else {
        setAuthError(rawMsg);
      }
    } finally {
      setLoginLoadingRole(null);
    }
  };

  const handleFirebaseSignIn = async () => {
    await handleRoleLogin('ADMIN');
  };

  const handleFirebaseSignOut = async () => {
    flushPendingStudentSync();
    if (firebaseUser) {
      clearSavedPortalRole(firebaseUser.uid);
    }
    setActivePortalRole(null);
    setIsDrawerOpen(false);
    await signOutFromFirebase();
  };

  const commitExtractedBatch = (
    recordsToSave: AdmitCardRecord[],
    autoSwitchModule = true
  ) => {
    if (recordsToSave.length === 0) return;

    setRecordsState((prev) => {
      const next = [...prev];
      for (const rec of recordsToSave) {
        const existingIdx = next.findIndex((r) => r.id === rec.id);
        if (existingIdx !== -1) {
          next[existingIdx] = rec;
        } else {
          next.push(rec);
        }
      }
      return next;
    });

    if (auth.currentUser) {
      setCloudStatus('syncing');
      syncAllStudentsToFirestore(
        recordsToSave,
        ownerAssignmentsRef.current,
        ownerClerkAssignmentsRef.current
      )
        .then(() => setCloudStatus('synced'))
        .catch((err) => {
          console.error('Batch upload Firestore sync error:', err);
          setCloudStatus('error');
        });

      const sampleSchool = recordsToSave[0]?.schoolCode || recordsToSave[0]?.rollCode || '';
      const sampleExam = recordsToSave[0]?.examType || '';
      const sampleFile = recordsToSave[0]?.sourceFileName || 'Admit Card PDF';
      void logAppActivity({
        actorRole: 'ADMIN',
        action: 'PDF_UPLOAD',
        schoolCode: sampleSchool,
        examType: sampleExam,
        details: `Uploaded & saved ${recordsToSave.length} student admit cards from ${sampleFile}`,
        count: recordsToSave.length,
      });
    }

    if (autoSwitchModule) {
      const matricCount = recordsToSave.filter((r) => r.examType === 'MATRIC (10th)').length;
      const interCount = recordsToSave.filter((r) => r.examType === 'INTERMEDIATE (+2)').length;
      if (matricCount > 0 && interCount === 0) {
        setActiveModule('MATRIC');
        setExportMode('BSEB_10TH_SENTUP');
      } else if (interCount > 0 && matricCount === 0) {
        setActiveModule('INTERMEDIATE');
        setExportMode('BSEB_12TH_SENTUP');
      }
    }
  };

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const allFiles = Array.from(fileList);
    const excelFiles = allFiles.filter((f) => /\.(xlsx|xls|csv)$/i.test(f.name));
    const pdfOrImgFiles = allFiles.filter(
      (f) =>
        f.type === 'application/pdf' ||
        f.name.toLowerCase().endsWith('.pdf') ||
        f.type.startsWith('image/') ||
        /\.(jpe?g|png|webp)$/i.test(f.name)
    );

    if (excelFiles.length > 0) {
      await handleCustomExcelUploaded(excelFiles[0]);
    }

    if (pdfOrImgFiles.length === 0) {
      if (excelFiles.length === 0) {
        setProgress((prev) => ({
          ...prev,
          errors: ['Select valid PDF (.pdf), Image (.jpg/.png), or Excel (.xlsx) files.'],
        }));
      }
      return;
    }

    cancelExtractionRef.current = false;
    let runningSerialNo = records.length + 1;
    let totalExtractedInBatch = 0;
    const batchErrors: string[] = [];

    setCurrentPage(1);

    setProgress({
      isExtracting: true,
      totalFiles: pdfOrImgFiles.length,
      currentFileIndex: 1,
      currentFileName: pdfOrImgFiles[0].name,
      totalPagesInFile: 1,
      currentPage: 1,
      extractedCount: 0,
      statusMessage: `Reading ${pdfOrImgFiles[0].name}...`,
      errors: [],
    });

    const batchRecords: AdmitCardRecord[] = [];

    for (let fIdx = 0; fIdx < pdfOrImgFiles.length; fIdx++) {
      if (cancelExtractionRef.current) break;
      const file = pdfOrImgFiles[fIdx];
      let skippedInvalidPages = 0;

      try {
        await extractFromUploadedFile(
          file,
          runningSerialNo,
          (pageNum, totalPages, latestRecord) => {
            if (latestRecord) {
              if (!isRecognizedAdmitCardRecord(latestRecord)) {
                skippedInvalidPages++;
                return;
              }
              totalExtractedInBatch++;
              runningSerialNo++;
              batchRecords.push(latestRecord);
            }
            setProgress((prev) => ({
              ...prev,
              currentFileIndex: fIdx + 1,
              currentFileName: file.name,
              totalPagesInFile: totalPages,
              currentPage: pageNum,
              extractedCount: totalExtractedInBatch,
              statusMessage: `${file.name} · Page ${pageNum}/${totalPages}`,
            }));
          },
          () => cancelExtractionRef.current
        );

        if (skippedInvalidPages > 0) {
          batchErrors.push(
            `${file.name}: ${skippedInvalidPages} page(s) skip kiye gaye — valid BSEB Admit Card format nahi mila.`
          );
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to parse file';
        batchErrors.push(`${file.name}: ${msg}`);
      }
    }

    let statusSummary =
      totalExtractedInBatch > 0
        ? `${totalExtractedInBatch} admit cards extracted.`
        : batchErrors.length > 0
        ? 'Valid BSEB Admit Card format nahi mila.'
        : '';

    if (batchRecords.length > 0) {
      const analysis = analyzeUploadBatchMismatch(
        batchRecords,
        activeModule,
        activeTab,
        recordsRef.current,
        schoolCodeRules,
        schoolCodePairs
      );

      if (analysis.needsConfirmation) {
        // Pause saving until user explicitly resolves code/class mismatch
        setPendingUploadReview({
          batchRecords,
          analysis,
          fileNames: pdfOrImgFiles.map((f) => f.name),
        });
        statusSummary = `Upload paused (${batchRecords.length} records) — Class/Code verification required.`;
      } else {
        commitExtractedBatch(batchRecords, true);
      }
    }

    setProgress((prev) => ({
      ...prev,
      isExtracting: false,
      statusMessage: statusSummary,
      errors: batchErrors,
    }));

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleCustomExcelUploaded = async (file: File) => {
    try {
      const arrayBuffer = await file.arrayBuffer();
      const wb = XLSX.read(arrayBuffer, { type: 'array' });
      const firstSheetName = wb.SheetNames[0];
      if (!firstSheetName) return;
      const ws = wb.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json<Array<string | number | null | undefined>>(ws, {
        header: 1,
        defval: '',
      });

      const {
        formatConfig,
        updatedRecords,
        matchedStudentCount,
        importedMarksCount,
      } = parseUploadedExcelTemplateAndMarks(rawRows, records, file.name, firstSheetName);

      setCustomFormat(formatConfig);
      setExportMode('CUSTOM_UPLOADED');

      if (importedMarksCount > 0) {
        setRecords(updatedRecords);
        setFormatBannerNotice(
          `Format "${file.name}" applied (${importedMarksCount} marks imported for ${matchedStudentCount} students).`
        );
      } else {
        setFormatBannerNotice(
          `Format "${file.name}" (${formatConfig.headers.length} columns) saved.`
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invalid Excel file';
      setProgress((prev) => ({
        ...prev,
        errors: [`Excel Error: ${msg}`],
      }));
    }
  };

  const handleStopExtraction = () => {
    cancelExtractionRef.current = true;
  };

  const handleSwitchModule = (mod: SchoolModule) => {
    setActiveModule(mod);
    setCurrentPage(1);
    if (mod === 'INTERMEDIATE') {
      setExportMode('BSEB_12TH_SENTUP');
    } else {
      setExportMode('BSEB_10TH_SENTUP');
    }
  };

  const intermediateRecords = useMemo(
    () => records.filter((r) => r.examType === 'INTERMEDIATE (+2)'),
    [records]
  );

  const matricRecords = useMemo(
    () => records.filter((r) => r.examType === 'MATRIC (10th)'),
    [records]
  );

  const currentModuleRecords = useMemo(
    () => (activeModule === 'INTERMEDIATE' ? intermediateRecords : matricRecords),
    [activeModule, intermediateRecords, matricRecords]
  );

  const handleClearCurrentModule = async () => {
    const isInter = activeModule === 'INTERMEDIATE';
    const toRemove = records.filter((r) =>
      isInter ? r.examType === 'INTERMEDIATE (+2)' : r.examType === 'MATRIC (10th)'
    );
    const remaining = records.filter((r) =>
      isInter ? r.examType !== 'INTERMEDIATE (+2)' : r.examType !== 'MATRIC (10th)'
    );
    setRecordsState(remaining);
    setCurrentPage(1);
    setProgress((prev) => ({
      ...prev,
      extractedCount: 0,
      statusMessage: '',
      errors: [],
    }));
    if (auth.currentUser && toRemove.length > 0) {
      await clearAllUserStudentsFromFirestore(toRemove);
      void logAppActivity({
        actorRole: 'ADMIN',
        action: 'BULK_DELETE',
        schoolCode: toRemove[0]?.schoolCode || toRemove[0]?.rollCode || '',
        examType: isInter ? 'INTERMEDIATE (+2)' : 'MATRIC (10th)',
        details: `Cleared ${toRemove.length} ${isInter ? '12th Intermediate' : '10th Matric'} students`,
        count: toRemove.length,
      });
    }
  };

  const handleDeleteRecord = async (id: string) => {
    const target = recordsRef.current.find((r) => r.id === id);
    pendingSyncMapRef.current.delete(id);
    setRecordsState((prev) =>
      prev
        .filter((r) => r.id !== id)
        .map((r, idx) => ({
          ...r,
          serialNo: idx + 1,
        }))
    );
    if (auth.currentUser) {
      await deleteStudentFromFirestore(id);
      void logAppActivity({
        actorRole: 'ADMIN',
        action: 'STUDENT_DELETE',
        schoolCode: target?.schoolCode || target?.rollCode || '',
        examType: target?.examType || '',
        details: `Deleted student ${target?.studentName || id} (${target?.registrationNo || ''})`,
        count: 1,
      });
    }
  };

  const handleUpdateRecord = (updated: AdmitCardRecord) => {
    const codeCheck = validateCodeForExamType(
      updated.schoolCode || updated.rollCode || '',
      updated.examType,
      recordsRef.current.filter((r) => r.id !== updated.id),
      schoolCodeRules,
      schoolCodePairs
    );
    if (!codeCheck.valid) {
      setFormatBannerNotice(`Blocked: ${codeCheck.reason}`);
      return;
    }
    setRecordsState((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    if (auth.currentUser) {
      upsertStudentInFirestore(
        updated,
        ownerAssignmentsRef.current,
        ownerClerkAssignmentsRef.current
      ).catch(console.error);
      void logAppActivity({
        actorRole: 'ADMIN',
        action: 'STUDENT_EDIT',
        schoolCode: updated.schoolCode || updated.rollCode || '',
        examType: updated.examType,
        details: `Edited student ${updated.studentName} (${updated.registrationNo || updated.id})`,
        count: 1,
      });
    }
  };

  const handleUpdateSingleRecordMark = (
    recordId: string,
    subjectName: string,
    markValue: string
  ) => {
    setRecords((prev) =>
      prev.map((r) => {
        if (r.id !== recordId) return r;
        return {
          ...r,
          subjectMarks: {
            ...(r.subjectMarks || {}),
            [subjectName]: markValue,
          },
        };
      })
    );
  };

  const handleUpdateModuleRecords = (updatedModuleRecords: AdmitCardRecord[]) => {
    // setRecords automatically diffs and debounces ONLY changed records to Firestore (no double-sync!)
    setRecords((prev) => {
      const isInter = activeModule === 'INTERMEDIATE';
      const otherRecords = prev.filter((r) =>
        isInter ? r.examType !== 'INTERMEDIATE (+2)' : r.examType !== 'MATRIC (10th)'
      );
      return [...otherRecords, ...updatedModuleRecords];
    });
  };

  const handleAddManualRecord = (newRecord: AdmitCardRecord) => {
    const codeCheck = validateCodeForExamType(
      newRecord.schoolCode || newRecord.rollCode || '',
      newRecord.examType,
      recordsRef.current,
      schoolCodeRules,
      schoolCodePairs
    );
    if (!codeCheck.valid) {
      setFormatBannerNotice(`Blocked: ${codeCheck.reason}`);
      return;
    }
    setRecordsState((prev) => [...prev, newRecord]);
    if (auth.currentUser) {
      upsertStudentInFirestore(
        newRecord,
        ownerAssignmentsRef.current,
        ownerClerkAssignmentsRef.current
      ).catch(console.error);
      void logAppActivity({
        actorRole: 'ADMIN',
        action: 'STUDENT_ADD',
        schoolCode: newRecord.schoolCode || newRecord.rollCode || '',
        examType: newRecord.examType,
        details: `Added student manually: ${newRecord.studentName} (${newRecord.registrationNo || newRecord.id})`,
        count: 1,
      });
    }
  };

  const uniqueSchoolsInModule = useMemo(() => {
    const map = new Map<string, { code: string; name: string; count: number }>();
    currentModuleRecords.forEach((r) => {
      const code = (r.schoolCode || r.rollCode || 'UNKNOWN').trim();
      const name = (r.schoolName || 'UNKNOWN SCHOOL').trim();
      if (!map.has(code)) {
        map.set(code, { code, name, count: 0 });
      }
      map.get(code)!.count++;
    });
    return Array.from(map.values());
  }, [currentModuleRecords]);

  const resetFilters = () => {
    setFilters({
      searchQuery: '',
      examType: 'ALL',
      faculty: 'ALL',
      gender: 'ALL',
      studentCategory: 'ALL',
      casteCategory: 'ALL',
      sourceFile: 'ALL',
      schoolCode: 'ALL',
    });
    setCurrentPage(1);
  };

  const filteredRecords = useMemo(() => {
    const q = filters.searchQuery.trim().toLowerCase();
    return currentModuleRecords.filter((r) => {
      if (filters.faculty !== 'ALL' && r.faculty !== filters.faculty) return false;
      if (filters.gender !== 'ALL' && r.gender !== filters.gender) return false;
      if (
        filters.studentCategory !== 'ALL' &&
        r.studentCategory.toUpperCase() !== filters.studentCategory
      ) {
        return false;
      }
      if (
        filters.casteCategory !== 'ALL' &&
        r.casteCategory.toUpperCase() !== filters.casteCategory
      ) {
        return false;
      }
      if (filters.sourceFile !== 'ALL' && r.sourceFileName !== filters.sourceFile) {
        return false;
      }
      if (filters.schoolCode !== 'ALL') {
        const sc = (r.schoolCode || r.rollCode || '').trim();
        if (sc !== filters.schoolCode) return false;
      }
      if (!q) return true;
      return (
        r.studentName.toLowerCase().includes(q) ||
        r.fatherName.toLowerCase().includes(q) ||
        r.motherName.toLowerCase().includes(q) ||
        r.bsebUniqueId.toLowerCase().includes(q) ||
        r.registrationNo.toLowerCase().includes(q) ||
        r.aadhaarNo.toLowerCase().includes(q) ||
        (r.schoolCode || '').toLowerCase().includes(q) ||
        (r.rollCode || '').toLowerCase().includes(q) ||
        r.schoolName.toLowerCase().includes(q) ||
        r.allSubjectsSummary.toLowerCase().includes(q)
      );
    });
  }, [currentModuleRecords, filters]);

  const stats = useMemo(() => computeSummaryStats(filteredRecords), [filteredRecords]);
  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRecords = useMemo(
    () => filteredRecords.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredRecords, safePage]
  );

  // Dedicated /supadm Super Admin Control Panel route
  if (isSuperAdminRoute) {
    return (
      <MotionConfig reducedMotion="user">
        <SuperAdminPortal
          firebaseUser={firebaseUser}
          authReady={authReady}
          onExitToMainPortal={handleExitSuperAdminRoute}
        />
      </MotionConfig>
    );
  }

  // Top-level screen routing with smooth GPU-composited AnimatePresence transitions
  const screenKey = !authReady
    ? 'auth-loading'
    : !firebaseUser || !activePortalRole
    ? 'login-screen'
    : activePortalRole === 'TEACHER'
    ? 'teacher-module'
    : activePortalRole === 'CLERK'
    ? 'clerk-module'
    : 'admin-module';

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        {screenKey === 'auth-loading' ? (
          <motion.div
            key="auth-loading"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="min-h-screen w-full bg-gradient-to-b from-[#0B3B91] via-[#3B82F6]/35 to-[#FFFFFF] flex items-center justify-center p-6"
          >
            <div className="flex flex-col items-center gap-3 rounded-3xl border border-white/80 bg-white/90 backdrop-blur-xl px-8 py-7 shadow-xl shadow-blue-950/10">
              <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
              <span className="text-sm font-semibold text-slate-800">Loading Portal...</span>
            </div>
          </motion.div>
        ) : screenKey === 'login-screen' ? (
          <motion.div
            key="login-screen"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          >
            <LoginPage
              loadingRole={loginLoadingRole}
              errorMessage={authError}
              onClearError={() => setAuthError('')}
              onLogin={handleRoleLogin}
            />
          </motion.div>
        ) : screenKey === 'teacher-module' && firebaseUser ? (
          <motion.div
            key="teacher-module"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="min-h-screen bg-gradient-to-b from-[#EFF6FF] via-[#F8FAFF] to-[#FFFFFF] text-[#191C20]"
          >
            <main className="mx-auto w-full max-w-[1360px] px-4 sm:px-6 py-4 sm:py-6">
              <TeacherMarksPortal
                user={firebaseUser}
                assignments={myTeacherAssignments}
                assignedStudents={teacherAssignedStudents}
                isLoadingAssignments={teacherAssignmentsLoading}
                isLoadingStudents={teacherStudentsLoading}
                studentsError={teacherStudentsError}
                onSignOut={handleFirebaseSignOut}
              />
            </main>
          </motion.div>
        ) : screenKey === 'clerk-module' && firebaseUser ? (
          <motion.div
            key="clerk-module"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="min-h-screen bg-gradient-to-b from-[#F0F9FF] via-[#F8FAFC] to-[#FFFFFF] text-[#191C20] print:bg-white"
          >
            <main className="mx-auto w-full max-w-[1360px] px-4 sm:px-6 py-4 sm:py-6 print:max-w-none print:p-0">
              <ClerkPrintDesk
                user={firebaseUser}
                assignments={myClerkAssignments}
                assignedStudents={clerkAssignedStudents}
                isLoadingAssignments={clerkAssignmentsLoading}
                isLoadingStudents={clerkStudentsLoading}
                studentsError={clerkStudentsError}
                globalFeatureFlags={globalFeatureFlags}
                schoolFeaturePolicies={schoolFeaturePolicies}
                onSignOut={handleFirebaseSignOut}
              />
            </main>
          </motion.div>
        ) : (
          <motion.div
            key="admin-module"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="h-screen overflow-hidden flex flex-col bg-[#F4F6FB] text-[#191C20] print:h-auto print:overflow-visible print:block print:bg-white"
          >
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        id="admit-card-file-input"
        type="file"
        multiple
        accept=".pdf,application/pdf,image/jpeg,image/png,image/webp,.xlsx,.xls,.csv"
        aria-label="Upload Admit Card PDF or Image files"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleFilesSelected(e.target.files);
          }
        }}
        className="sr-only"
      />

      <input
        ref={excelFormatInputRef}
        id="header-excel-format-input"
        type="file"
        accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
        aria-label="Upload Your Custom Excel Format or Marks Sheet"
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            handleCustomExcelUploaded(e.target.files[0]);
            e.target.value = '';
          }
        }}
        className="sr-only"
      />

      {/* Flutter Material 3 Slide-Out Navigation Drawer with smooth spring animation */}
      <AnimatePresence>
      {isDrawerOpen && (
        <div className="fixed inset-0 z-50 flex print:hidden">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs"
            onClick={() => setIsDrawerOpen(false)}
          />
          <motion.aside
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            aria-label="Navigation Drawer"
            className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white shadow-2xl rounded-r-3xl overflow-hidden"
          >
            {/* Drawer Header */}
            <div className="bg-indigo-600 p-5 text-white">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/20 font-bold text-sm">
                    BSEB
                  </div>
                  <div>
                    <div className="text-sm font-bold tracking-tight">BSEB Report Studio</div>
                    <div className="text-[11px] text-indigo-100 font-mono">
                      {records.length} Total Students
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsDrawerOpen(false)}
                  aria-label="Close Drawer"
                  className="rounded-full p-1.5 text-indigo-100 hover:bg-white/15"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Firebase Cloud Status inside Drawer Header */}
              <div className="mt-4 pt-3 border-t border-white/15 flex items-center justify-between gap-2">
                {firebaseUser ? (
                  <div className="truncate text-xs text-indigo-50">
                    <div className="font-semibold truncate">{firebaseUser.displayName || firebaseUser.email}</div>
                    <div className="text-[10px] text-emerald-200 flex items-center gap-1">
                      <Cloud className="h-3 w-3" /> Firebase Synced
                    </div>
                  </div>
                ) : (
                  <span className="text-xs text-indigo-100">Firebase Cloud Backup</span>
                )}
                {firebaseUser ? (
                  <button
                    type="button"
                    onClick={handleFirebaseSignOut}
                    className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold text-white hover:bg-white/25 shrink-0"
                  >
                    <LogOut className="h-3 w-3" />
                    <span>Sign Out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleFirebaseSignIn}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 shrink-0"
                  >
                    <Cloud className="h-3 w-3" />
                    <span>Sign In</span>
                  </button>
                )}
              </div>
            </div>

            {/* Pinned Highlighted Top Action: Marks Posting Settings & Tagging */}
            <div className="px-3 pt-3 pb-2 border-b border-amber-200/70 bg-amber-50/40">
              <button
                type="button"
                onClick={() => {
                  setIsDrawerOpen(false);
                  setIsSettingsOpen(true);
                }}
                className="group flex w-full items-center justify-between gap-2.5 rounded-xl border border-amber-300 bg-gradient-to-r from-amber-50 via-white to-indigo-50 px-3 py-2.5 text-left shadow-xs transition-all hover:border-amber-400 hover:shadow-sm active:scale-[0.99]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white shadow-2xs group-hover:bg-amber-600 transition-colors">
                    <Settings className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-slate-900 leading-tight truncate">
                      Marks Posting Settings &amp; Tagging
                    </div>
                    <div className="text-[10px] font-medium text-amber-800/90 leading-tight mt-0.5 truncate">
                      Random Marks · Practical · Subject Tags
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-amber-700 group-hover:translate-x-0.5 transition-transform" />
              </button>
            </div>

            {/* Dedicated Module Switcher in Drawer */}
            <div className="p-3 border-b border-slate-100 bg-slate-50/70">
              <div className="px-1 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                School Module
              </div>
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    handleSwitchModule('INTERMEDIATE');
                    setIsDrawerOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-bold transition-all ${
                    activeModule === 'INTERMEDIATE'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-indigo-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <GraduationCap className="h-4 w-4" />
                    <div className="text-left">
                      <div className="leading-tight">Intermediate (+2)</div>
                      <div className={`text-[10px] font-normal ${activeModule === 'INTERMEDIATE' ? 'text-indigo-100' : 'text-slate-400'}`}>
                        Science · Arts · Commerce
                      </div>
                    </div>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                    activeModule === 'INTERMEDIATE' ? 'bg-white/20 text-white font-bold' : 'bg-slate-100 text-slate-700'
                  }`}>
                    {intermediateRecords.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleSwitchModule('MATRIC');
                    setIsDrawerOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-bold transition-all ${
                    activeModule === 'MATRIC'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-emerald-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <School className="h-4 w-4" />
                    <div className="text-left">
                      <div className="leading-tight">Matric (10th)</div>
                      <div className={`text-[10px] font-normal ${activeModule === 'MATRIC' ? 'text-emerald-100' : 'text-slate-400'}`}>
                        Secondary Sent-Up Panji
                      </div>
                    </div>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                    activeModule === 'MATRIC' ? 'bg-white/20 text-white font-bold' : 'bg-slate-100 text-slate-700'
                  }`}>
                    {matricRecords.length}
                  </span>
                </button>
              </div>
            </div>

            {/* Drawer Navigation Destinations */}
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Screens ({activeModule === 'INTERMEDIATE' ? 'Intermediate' : 'Matric'})
              </div>
              <button
                type="button"
                onClick={() => handleSwitchTab('dashboard')}
                className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold transition-colors ${
                  activeTab === 'dashboard'
                    ? 'bg-indigo-100 text-indigo-950'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Building2 className="h-4 w-4 text-indigo-600" />
                  <span>Universal School Dashboard</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleSwitchTab('register')}
                className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold transition-colors ${
                  activeTab === 'register'
                    ? 'bg-indigo-100 text-indigo-950'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <FileText className="h-4 w-4" />
                  <span>Admit Cards</span>
                </span>
                <span className="rounded-full bg-white/80 px-2 py-0.5 font-mono text-[10px] text-indigo-900 font-bold">
                  {currentModuleRecords.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleSwitchTab('marks')}
                className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold transition-colors ${
                  activeTab === 'marks'
                    ? 'bg-indigo-100 text-indigo-950'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <BookOpen className="h-4 w-4" />
                  <span>{activeModule === 'INTERMEDIATE' ? '12th Marks Panji' : '10th Marks Panji'}</span>
                </span>
              </button>

              {effectiveAdminFeatures.attendanceSheet && (
              <button
                type="button"
                onClick={() => handleSwitchTab('attendance')}
                className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold transition-colors ${
                  activeTab === 'attendance'
                    ? 'bg-indigo-100 text-indigo-950'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <ClipboardCheck className="h-4 w-4 text-indigo-600" />
                  <span>Attendance Sheet (Print)</span>
                </span>
              </button>
              )}

              {effectiveAdminFeatures.letterPadAndLifafa && (
              <button
                type="button"
                onClick={() => handleSwitchTab('letterpad')}
                className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold transition-colors ${
                  activeTab === 'letterpad'
                    ? 'bg-indigo-100 text-indigo-950'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Printer className="h-4 w-4 text-indigo-600" />
                  <span>Letter Pad &amp; Lifafa (12th/10th)</span>
                </span>
              </button>
              )}

              {effectiveAdminFeatures.teacherClerkManagement && (
              <button
                type="button"
                onClick={() => handleSwitchTab('teachers')}
                className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold transition-colors ${
                  activeTab === 'teachers'
                    ? 'bg-indigo-100 text-indigo-950'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Users className="h-4 w-4 text-indigo-600" />
                  <span>Teachers &amp; Clerks</span>
                </span>
                {(ownerAssignments.length > 0 || ownerClerkAssignments.length > 0) && (
                  <span className="rounded-full bg-white/80 px-2 py-0.5 font-mono text-[10px] text-indigo-900 font-bold">
                    {ownerAssignments.length + ownerClerkAssignments.length}
                  </span>
                )}
              </button>
              )}

              <button
                type="button"
                onClick={() => handleSwitchTab('analytics')}
                className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold transition-colors ${
                  activeTab === 'analytics'
                    ? 'bg-indigo-100 text-indigo-950'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <BarChart3 className="h-4 w-4" />
                  <span>Analytics</span>
                </span>
              </button>

              <div className="pt-3 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Actions &amp; Exports
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsDrawerOpen(false);
                  fileInputRef.current?.click();
                }}
                className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Upload className="h-4 w-4 text-indigo-600" />
                <span>Upload Admit Card PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsDrawerOpen(false);
                  excelFormatInputRef.current?.click();
                }}
                className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                <span>Upload Custom Excel (.xlsx)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsDrawerOpen(false);
                  setIsManualModalOpen(true);
                }}
                className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-4 w-4 text-indigo-600" />
                <span>Add Student ({activeModule === 'INTERMEDIATE' ? '12th' : '10th'})</span>
              </button>

              <PWAInstallButton variant="drawer" onAction={() => setIsDrawerOpen(false)} />

              {currentModuleRecords.length > 0 &&
                (effectiveAdminFeatures.excelDownload ||
                  effectiveAdminFeatures.pdfDownload ||
                  effectiveAdminFeatures.completeZipDownload) && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setIsDrawerReportsOpen((prev) => !prev)}
                    aria-expanded={isDrawerReportsOpen}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors ${
                      isDrawerReportsOpen
                        ? 'border-indigo-200 bg-indigo-50/80 text-indigo-900'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Download className="h-4 w-4 text-indigo-600" />
                      <span>
                        Download Reports ({activeModule === 'INTERMEDIATE' ? '12th' : '10th'})
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 border border-indigo-100">
                        {activeModule === 'INTERMEDIATE' ? '3' : '4'}
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 text-slate-500 transition-transform duration-200 ${
                          isDrawerReportsOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </span>
                  </button>

                  {isDrawerReportsOpen && (
                    <div className="mt-1.5 rounded-xl border border-slate-200 bg-slate-50/80 p-2 space-y-1.5">
                      {effectiveAdminFeatures.completeZipDownload && (
                        <button
                          type="button"
                          disabled={Boolean(zipPackStatus)}
                          onClick={() => {
                            setIsDrawerOpen(false);
                            handleDownloadAdminCompletePack();
                          }}
                          className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-[11px] font-bold text-white shadow-2xs hover:bg-indigo-700 disabled:opacity-60 transition-colors"
                        >
                          {zipPackStatus ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <FolderArchive className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {zipPackStatus ? zipPackStatus : 'All Reports Complete ZIP Pack'}
                          </span>
                        </button>
                      )}

                      {(effectiveAdminFeatures.pdfDownload || effectiveAdminFeatures.excelDownload) && (
                        <div className="space-y-1">
                          {(activeModule === 'INTERMEDIATE'
                            ? [
                                {
                                  key: 'sentup-12',
                                  label: '12th Sent-Up Panji',
                                  onPdf: () =>
                                    exportSentUp12thPdf(
                                      currentModuleRecords,
                                      '12th_Sent-Up_Exam.-2026_Annual-2027',
                                      { annualYear: '2027', sentUpYear: '2026' }
                                    ),
                                  onExcel: () =>
                                    exportToExcel(currentModuleRecords, {
                                      mode: 'BSEB_12TH_SENTUP',
                                      customFormat,
                                      filenamePrefix: '12th_Sent-Up_Exam.-2026_Annual-2027',
                                      annualYear: '2027',
                                      sentUpYear: '2026',
                                    }),
                                },
                                {
                                  key: 'absent-12',
                                  label: 'Absent Students',
                                  onPdf: () =>
                                    exportAbsent12thPdf(
                                      currentModuleRecords,
                                      '12th_Absent_Students_Exam-2026_Annual-2027',
                                      { annualYear: '2027', sentUpYear: '2026' }
                                    ),
                                  onExcel: () =>
                                    exportAbsent12thExcel(currentModuleRecords, {
                                      annualYear: '2027',
                                      sentUpYear: '2026',
                                      filenamePrefix: '12th_Absent_Students_Exam-2026_Annual-2027',
                                    }),
                                },
                                {
                                  key: 'vocational-12',
                                  label: 'Vocational List',
                                  onPdf: () =>
                                    exportVocational12thPdf(
                                      currentModuleRecords,
                                      '12th_Vocational_Exam-2026_Annual-2027',
                                      { annualYear: '2027', sentUpYear: '2026' }
                                    ),
                                  onExcel: () =>
                                    exportVocational12thExcel(currentModuleRecords, {
                                      annualYear: '2027',
                                      sentUpYear: '2026',
                                      filenamePrefix: '12th_Vocational_Exam-2026_Annual-2027',
                                    }),
                                },
                              ]
                            : [
                                {
                                  key: 'sentup-10',
                                  label: '10th Sent-Up Panji',
                                  onPdf: () =>
                                    exportSentUp10thPdf(
                                      currentModuleRecords,
                                      '10th_Sent-Up_Exam.-2026_BSEB',
                                      { annualYear: '2027', sentUpYear: '2026' }
                                    ),
                                  onExcel: () =>
                                    exportToExcel(currentModuleRecords, {
                                      mode: 'BSEB_10TH_SENTUP',
                                      customFormat,
                                      filenamePrefix: '10th_Sent-Up_Exam.-2026_BSEB',
                                      annualYear: '2027',
                                      sentUpYear: '2026',
                                    }),
                                },
                                {
                                  key: 'absent-10',
                                  label: 'Matric Absent',
                                  onPdf: () =>
                                    exportAbsent10thPdf(
                                      currentModuleRecords,
                                      '10th_Absent_Students_Exam-2026_Annual-2027',
                                      { annualYear: '2027', sentUpYear: '2026' }
                                    ),
                                  onExcel: () =>
                                    exportAbsent10thExcel(currentModuleRecords, {
                                      annualYear: '2027',
                                      sentUpYear: '2026',
                                      filenamePrefix: '10th_Absent_Students_Exam-2026_Annual-2027',
                                    }),
                                },
                                {
                                  key: 'blind-sentup-10',
                                  label: 'Blind Sent-Up',
                                  onPdf: () =>
                                    exportVisuallyImpairedSentUp10thPdf(
                                      currentModuleRecords,
                                      '10th_Visually_Impaired_Sent-up_Exam-2026_Annual-2027',
                                      { annualYear: '2027', sentUpYear: '2026' }
                                    ),
                                  onExcel: () =>
                                    exportVisuallyImpairedSentUp10thExcel(currentModuleRecords, {
                                      annualYear: '2027',
                                      sentUpYear: '2026',
                                      filenamePrefix:
                                        '10th_Visually_Impaired_Sent-up_Exam-2026_Annual-2027',
                                    }),
                                },
                                {
                                  key: 'blind-absent-10',
                                  label: 'Blind Absent',
                                  onPdf: () =>
                                    exportVisuallyImpairedAbsent10thPdf(
                                      currentModuleRecords,
                                      '10th_Visually_Impaired_Non_Sent-up_Exam-2026_Annual-2027',
                                      { annualYear: '2027', sentUpYear: '2026' }
                                    ),
                                  onExcel: () =>
                                    exportVisuallyImpairedAbsent10thExcel(currentModuleRecords, {
                                      annualYear: '2027',
                                      sentUpYear: '2026',
                                      filenamePrefix:
                                        '10th_Visually_Impaired_Non_Sent-up_Exam-2026_Annual-2027',
                                    }),
                                },
                              ]
                          ).map((report) => (
                            <div
                              key={report.key}
                              className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 border border-slate-200/80"
                            >
                              <span className="text-[11px] font-semibold text-slate-700 truncate">
                                {report.label}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                {effectiveAdminFeatures.pdfDownload && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setIsDrawerOpen(false);
                                      report.onPdf();
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50/70 px-2 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-100 transition-colors"
                                  >
                                    <FileText className="h-3 w-3" />
                                    <span>PDF</span>
                                  </button>
                                )}
                                {effectiveAdminFeatures.excelDownload && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setIsDrawerOpen(false);
                                      report.onExcel();
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 transition-colors"
                                  >
                                    <FileSpreadsheet className="h-3 w-3" />
                                    <span>Excel</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </nav>
            <div className="shrink-0 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Designed &amp; Developed by</span>
              <span className="font-semibold text-slate-800">Dheeraj Jha</span>
            </div>
          </motion.aside>
        </div>
      )}
      </AnimatePresence>

      {/* Flutter Material 3 Top AppBar (Mobile-First & Desktop-Second) */}
      <header className="print:hidden shrink-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-indigo-100 bg-white px-3 sm:px-6 shadow-2xs">
        {/* Left: Hamburger Drawer Button + App Title */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setIsDrawerOpen(true)}
            aria-label="Open Navigation Drawer"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-700 hover:bg-indigo-50 active:scale-95 transition-all shrink-0"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2 min-w-0">
            {activeModule === 'INTERMEDIATE' ? (
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 shrink-0">
                  <GraduationCap className="h-4 w-4" />
                </div>
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="text-sm sm:text-base font-bold tracking-tight text-indigo-950 truncate">
                    Intermediate (+2) Module
                  </span>
                  <span className="rounded-full bg-indigo-100 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-800 shrink-0">
                    {intermediateRecords.length}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 shrink-0">
                  <School className="h-4 w-4" />
                </div>
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="text-sm sm:text-base font-bold tracking-tight text-emerald-950 truncate">
                    Matric (10th) Module
                  </span>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800 shrink-0">
                    {matricRecords.length}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: PWA Install + Firebase Cloud Sync + Primary Actions (Strictly Admin Module) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <PWAInstallButton variant="header" />
          {firebaseUser ? (
            <div
              title={`Firebase: ${firebaseUser.email || firebaseUser.displayName} (${cloudStatus === 'syncing' ? 'Syncing...' : 'Saved'})`}
              className="inline-flex items-center gap-1 sm:gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2 sm:px-3 py-1.5 text-xs font-semibold text-emerald-900"
            >
              <Cloud className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              <span className="hidden sm:inline">
                {cloudStatus === 'syncing' ? 'Syncing...' : 'Saved'}
              </span>
              <button
                type="button"
                onClick={handleFirebaseSignOut}
                title="Sign out of Firebase"
                className="ml-0.5 rounded-full p-0.5 text-emerald-700 hover:bg-emerald-200/60"
              >
                <LogOut className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleFirebaseSignIn}
              title="Save data to Firebase Firestore"
              className="inline-flex items-center gap-1 sm:gap-1.5 rounded-full border border-indigo-200 bg-[#EEF1FA] px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100 whitespace-nowrap shrink-0"
            >
              <Cloud className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
              <span className="hidden xs:inline sm:inline">Firebase</span>
            </button>
          )}

          {/* Strictly page-contextual header actions */}
          {activeTab === 'marks' && (
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              title="Practical & Random Marks Posting Settings"
              className="inline-flex items-center gap-1 sm:gap-1.5 rounded-full border border-indigo-200 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-50 shadow-2xs whitespace-nowrap shrink-0"
            >
              <Settings className="h-3.5 w-3.5 text-indigo-600" />
              <span className="hidden sm:inline">Marks Settings</span>
            </button>
          )}

          {activeTab === 'register' && (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={progress.isExtracting}
                title="Upload Admit Card PDF"
                className="inline-flex items-center gap-1 sm:gap-1.5 rounded-full bg-indigo-600 px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 shadow-2xs disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Upload PDF</span>
                <span className="sm:hidden">Upload</span>
              </button>

              {currentModuleRecords.length > 0 && effectiveAdminFeatures.bulkDeleteData && (
                <button
                  type="button"
                  onClick={handleClearCurrentModule}
                  title={`Clear all ${activeModule === 'INTERMEDIATE' ? '12th Intermediate' : '10th Matric'} students`}
                  className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-white p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      </header>



      {/* Main Scrollable Scaffold Body */}
      <div
        ref={mainScrollRef}
        className="flex-1 overflow-y-auto scroll-smooth print:overflow-visible print:flex-none"
      >
        <main id="top" className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 py-4 space-y-4 print:max-w-none print:p-0 print:space-y-0">
        {authError && (
          <div className="print:hidden flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            <span>{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError('')}
              className="font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Extraction Progress Banner */}
        {(progress.isExtracting || progress.statusMessage || progress.errors.length > 0) && (
          <section className="print:hidden rounded-2xl border border-indigo-100 bg-white px-4 py-3 shadow-xs space-y-2">
            {(progress.isExtracting || progress.statusMessage) && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="text-xs font-medium text-slate-700">
                    <span>{progress.statusMessage}</span>
                    {progress.totalPagesInFile > 0 && progress.isExtracting && (
                      <span className="ml-2 font-mono tabular-nums text-indigo-600">
                        ({Math.round((progress.currentPage / progress.totalPagesInFile) * 100)}%)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      Extracted: {progress.extractedCount}
                    </span>
                    {progress.isExtracting && (
                      <button
                        type="button"
                        onClick={handleStopExtraction}
                        className="inline-flex items-center gap-1.5 rounded-full border border-red-300 bg-red-50 px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        <span>Stop</span>
                      </button>
                    )}
                  </div>
                </div>
                {progress.isExtracting && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-indigo-100">
                    <div
                      className="h-full bg-indigo-600 transition-all duration-150"
                      style={{
                        width: `${Math.max(
                          5,
                          Math.round(
                            (progress.currentPage / Math.max(1, progress.totalPagesInFile)) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {progress.errors.length > 0 && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>Error:</span>
                </div>
                <ul className="mt-1 list-disc pl-5 space-y-0.5">
                  {progress.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* Admit Cards Tab: Action Bar & Multi-Filter Strip (Only when current module records exist) */}
        {activeTab === 'register' && currentModuleRecords.length > 0 && (
          <section className="rounded-2xl border border-indigo-100 bg-white p-3.5 sm:p-4 shadow-xs space-y-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  handleFilesSelected(e.dataTransfer.files);
                }
              }}
              className={`flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-dashed px-3.5 py-2.5 sm:px-4 sm:py-3 transition-colors ${
                isDragging
                  ? 'border-indigo-600 bg-indigo-50/70'
                  : 'border-indigo-200 bg-[#F8F9FE]'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl sm:rounded-2xl bg-indigo-100 text-indigo-700 shrink-0">
                  <Upload className="h-4 w-4 sm:h-5 sm:w-5" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    <span className="sm:hidden">
                      {activeModule === 'INTERMEDIATE' ? '12th Module' : '10th Module'}
                    </span>
                    <span className="hidden sm:inline">
                      {activeModule === 'INTERMEDIATE'
                        ? 'Intermediate (+2) Admit Cards & Excel'
                        : 'Matric (10th) Admit Cards & Excel'}
                    </span>
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-500">
                    {currentModuleRecords.length} {activeModule === 'INTERMEDIATE' ? '12th' : '10th'} students loaded
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsManualModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Student</span>
                </button>
                {effectiveAdminFeatures.completeZipDownload && (
                <button
                  type="button"
                  onClick={handleDownloadAdminCompletePack}
                  disabled={currentModuleRecords.length === 0 || Boolean(zipPackStatus)}
                  title="Download all PDFs, Excels, Attendance Sheet, Letter Pad & Lifafa Slips in 1 ZIP folder"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 shadow-2xs disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {zipPackStatus ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderArchive className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {zipPackStatus ||
                      `All ${activeModule === 'INTERMEDIATE' ? '12th' : '10th'} ZIP`}
                  </span>
                </button>
                )}
              </div>
            </div>

            {formatBannerNotice && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900">
                <div className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span>{formatBannerNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setFormatBannerNotice('')}
                  className="text-xs text-emerald-700 underline hover:text-emerald-900 shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Mobile Filter Chips Row (Module-Specific) */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
              {activeModule === 'INTERMEDIATE'
                ? [
                    { label: 'All 12th', faculty: 'ALL' as const },
                    { label: 'Science', faculty: 'SCIENCE' as const },
                    { label: 'Arts', faculty: 'ARTS' as const },
                    { label: 'Commerce', faculty: 'COMMERCE' as const },
                    { label: 'Vocational', faculty: 'VOCATIONAL' as const },
                  ].map((chip) => {
                    const isActive = filters.faculty === chip.faculty;
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          setFilters((prev) => ({
                            ...prev,
                            faculty: chip.faculty,
                          }));
                          setCurrentPage(1);
                        }}
                        className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
                          isActive
                            ? 'bg-indigo-600 text-white shadow-2xs'
                            : 'border border-indigo-200 bg-white text-slate-700 hover:bg-indigo-50'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })
                : [
                    { label: 'All 10th', studentCategory: 'ALL' as const },
                    { label: 'Regular', studentCategory: 'REGULAR' as const },
                    { label: 'Ex / Compartmental', studentCategory: 'EX' as const },
                  ].map((chip) => {
                    const isActive = filters.studentCategory === chip.studentCategory;
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          setFilters((prev) => ({
                            ...prev,
                            studentCategory: chip.studentCategory,
                          }));
                          setCurrentPage(1);
                        }}
                        className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
                          isActive
                            ? 'bg-emerald-700 text-white shadow-2xs'
                            : 'border border-emerald-200 bg-white text-slate-700 hover:bg-emerald-50'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
            </div>

            {/* Multi-School Detection & Filter Chips Bar */}
            {uniqueSchoolsInModule.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-indigo-50/80 border border-indigo-100 rounded-xl text-xs text-indigo-950">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="font-bold flex items-center gap-1 shrink-0 text-indigo-900">
                    <School className="h-3.5 w-3.5 text-indigo-600" />
                    <span>{uniqueSchoolsInModule.length} Schools Detected:</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1 overflow-x-auto scrollbar-none">
                    <button
                      type="button"
                      onClick={() => {
                        setFilters((prev) => ({ ...prev, schoolCode: 'ALL' }));
                        setCurrentPage(1);
                      }}
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-all shrink-0 ${
                        filters.schoolCode === 'ALL'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-white border border-indigo-200 text-indigo-900 hover:bg-indigo-100'
                      }`}
                    >
                      All ({currentModuleRecords.length})
                    </button>
                    {uniqueSchoolsInModule.map((sch) => (
                      <button
                        key={sch.code}
                        type="button"
                        onClick={() => {
                          setFilters((prev) => ({ ...prev, schoolCode: sch.code }));
                          setCurrentPage(1);
                        }}
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold transition-all shrink-0 ${
                          filters.schoolCode === sch.code
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-white border border-indigo-200 text-indigo-900 hover:bg-indigo-100'
                        }`}
                        title={`School ${sch.code}: ${sch.name}`}
                      >
                        Code {sch.code} ({sch.count})
                      </button>
                    ))}
                  </div>
                </div>
                {filters.schoolCode !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilters((prev) => ({ ...prev, schoolCode: 'ALL' }));
                      setCurrentPage(1);
                    }}
                    className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 underline shrink-0"
                  >
                    Clear Filter
                  </button>
                )}
              </div>
            )}

            {/* Search Input & Mobile Filter Toggle */}
            <div className="flex items-center gap-2 pt-1 border-t border-indigo-50">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  aria-label="Search students"
                  placeholder="Search Name, School Code, BSEB ID, Reg No..."
                  value={filters.searchQuery}
                  onChange={(e) => {
                    setFilters((prev) => ({ ...prev, searchQuery: e.target.value }));
                    setCurrentPage(1);
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowMobileFilters((prev) => !prev)}
                title="Toggle more filters"
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  showMobileFilters ||
                  filters.gender !== 'ALL' ||
                  filters.studentCategory !== 'ALL' ||
                  filters.casteCategory !== 'ALL' ||
                  filters.schoolCode !== 'ALL'
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Filters</span>
              </button>
              <button
                type="button"
                onClick={resetFilters}
                aria-label="Reset filters"
                title="Reset filters"
                className="rounded-xl border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 shrink-0"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </div>

            {/* Expandable Advanced Filters (School Code, Gender, Category, Caste, Exam) */}
            {(showMobileFilters || window.innerWidth >= 1024) && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-indigo-50">
                {uniqueSchoolsInModule.length > 1 && (
                  <select
                    aria-label="Filter by School Code"
                    value={filters.schoolCode}
                    onChange={(e) => {
                      setFilters((prev) => ({ ...prev, schoolCode: e.target.value }));
                      setCurrentPage(1);
                    }}
                    className="rounded-xl border border-indigo-300 bg-indigo-50/70 px-2.5 py-1.5 text-xs font-bold text-indigo-900"
                  >
                    <option value="ALL">🏫 All Schools ({uniqueSchoolsInModule.length})</option>
                    {uniqueSchoolsInModule.map((s) => (
                      <option key={s.code} value={s.code}>
                        School Code {s.code} ({s.count})
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Filter by Exam Type"
                  value={filters.examType}
                  onChange={(e) => {
                    setFilters((prev) => ({
                      ...prev,
                      examType: e.target.value as 'ALL' | ExamType,
                    }));
                    setCurrentPage(1);
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                >
                  <option value="ALL">All Exams</option>
                  <option value="MATRIC (10th)">MATRIC (10th)</option>
                  <option value="INTERMEDIATE (+2)">INTERMEDIATE (+2)</option>
                </select>

                <select
                  aria-label="Filter by Gender"
                  value={filters.gender}
                  onChange={(e) => {
                    setFilters((prev) => ({
                      ...prev,
                      gender: e.target.value as 'ALL' | 'MALE' | 'FEMALE',
                    }));
                    setCurrentPage(1);
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                >
                  <option value="ALL">All Genders</option>
                  <option value="MALE">MALE</option>
                  <option value="FEMALE">FEMALE</option>
                </select>

                <select
                  aria-label="Filter by Student Category"
                  value={filters.studentCategory}
                  onChange={(e) => {
                    setFilters((prev) => ({ ...prev, studentCategory: e.target.value }));
                    setCurrentPage(1);
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                >
                  <option value="ALL">All Categories</option>
                  <option value="REGULAR">REGULAR</option>
                  <option value="EX">EX</option>
                  <option value="COMPARTMENTAL">COMPARTMENTAL</option>
                </select>

                <select
                  aria-label="Filter by Caste"
                  value={filters.casteCategory}
                  onChange={(e) => {
                    setFilters((prev) => ({ ...prev, casteCategory: e.target.value }));
                    setCurrentPage(1);
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                >
                  <option value="ALL">All Castes</option>
                  <option value="GENERAL">GENERAL</option>
                  <option value="BC">BC</option>
                  <option value="EBC">EBC</option>
                  <option value="SC">SC</option>
                  <option value="ST">ST</option>
                </select>
              </div>
            )}
          </section>
        )}

        {/* Main Screen Body with smooth GPU page-switch transitions */}
        <AnimatePresence mode="wait">
          <motion.div
            key={`${activeTab}-${activeModule}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4 print:transform-none print:opacity-100"
          >
        {activeTab === 'dashboard' ? (
          <SchoolUniversalDashboard
            records={records}
            activeModule={activeModule}
            onSwitchModule={handleSwitchModule}
            onNavigateToMarks={() => handleSwitchTab('marks')}
            onSelectStudentForEdit={setSelectedRecord}
            codeRules={schoolCodeRules}
            onUpdateCodeRule={handleUpdateSchoolCodeRule}
            codePairs={schoolCodePairs}
            onSaveCodePairs={handleSaveSchoolCodePairs}
          />
        ) : activeTab === 'attendance' && effectiveAdminFeatures.attendanceSheet ? (
          <AttendanceSheetView
            records={records}
            activeModule={activeModule}
            onTriggerAdmitCardUpload={() => fileInputRef.current?.click()}
            allowExcelDownload={effectiveAdminFeatures.excelDownload}
            allowPdfDownload={effectiveAdminFeatures.pdfDownload}
          />
        ) : activeTab === 'letterpad' && effectiveAdminFeatures.letterPadAndLifafa ? (
          <IntermediateLetterPadView
            records={records}
            initialClassMode={activeModule}
            cloudProfile12th={cloudLetterPad12th}
            cloudProfile10th={cloudLetterPad10th}
            onCloudProfileChange={handleCloudLetterPadChange}
          />
        ) : activeTab === 'teachers' && effectiveAdminFeatures.teacherClerkManagement ? (
          <TeacherManagementView
            records={records}
            assignments={ownerAssignments}
            clerkAssignments={ownerClerkAssignments}
            firebaseUser={firebaseUser}
            onSignIn={handleFirebaseSignIn}
            onSaveAssignment={handleSaveTeacherAssignment}
            onSaveMultipleAssignments={handleSaveMultipleTeacherAssignments}
            onDeleteAssignment={handleDeleteTeacherAssignment}
            onSaveClerkAssignment={handleSaveClerkAssignment}
            onSaveMultipleClerkAssignments={handleSaveMultipleClerkAssignments}
            onDeleteClerkAssignment={handleDeleteClerkAssignment}
            onResyncAllAccess={handleResyncAllTeacherAccess}
          />
        ) : activeTab === 'analytics' ? (
          <SummaryAnalyticsView stats={stats} />
        ) : activeTab === 'marks' ? (
          <SubjectMarksAndFormatView
            records={filteredRecords}
            allRecords={records}
            codeRules={schoolCodeRules}
            codePairs={schoolCodePairs}
            customFormat={customFormat}
            exportMode={exportMode}
            activeModule={activeModule}
            onSwitchModule={handleSwitchModule}
            onUpdateRecords={handleUpdateModuleRecords}
            onUpdateSingleRecordMark={handleUpdateSingleRecordMark}
            onSetCustomFormat={setCustomFormat}
            onSetExportMode={setExportMode}
            onDeleteRecord={handleDeleteRecord}
            onTriggerAdmitCardUpload={() => fileInputRef.current?.click()}
            allowExcelDownload={effectiveAdminFeatures.excelDownload}
            allowPdfDownload={effectiveAdminFeatures.pdfDownload}
          />
        ) : currentModuleRecords.length === 0 ? (
          /* Single Unified Mobile-First Hero Card for the Active Module */
          <section
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                handleFilesSelected(e.dataTransfer.files);
              }
            }}
            className={`rounded-3xl border p-6 sm:p-10 text-center shadow-xs transition-colors ${
              isDragging
                ? 'border-indigo-600 bg-indigo-50/70'
                : 'border-indigo-100 bg-white'
            }`}
          >
            <div
              className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${
                activeModule === 'INTERMEDIATE'
                  ? 'bg-indigo-50 text-indigo-600'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {activeModule === 'INTERMEDIATE' ? (
                <GraduationCap className="h-7 w-7" />
              ) : (
                <School className="h-7 w-7" />
              )}
            </div>
            <h2 className="mt-3.5 text-base sm:text-lg font-bold text-slate-900">
              {activeModule === 'INTERMEDIATE'
                ? 'Intermediate (+2) Module'
                : 'Matric (10th) Module'}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
              {activeModule === 'INTERMEDIATE'
                ? 'Upload 12th Sent-Up Admit Card PDF or enter marks directly in Praptank Panji (Science, Arts, Commerce).'
                : 'Upload 10th Sent-Up Admit Card PDF or enter marks directly in Praptank Panji.'}
            </p>

            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={progress.isExtracting}
                className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-xs sm:text-sm font-semibold text-white shadow-md transition-all active:scale-98 ${
                  activeModule === 'INTERMEDIATE'
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : 'bg-emerald-700 hover:bg-emerald-800'
                }`}
              >
                <Upload className="h-4 w-4" />
                <span>Upload Admit Card PDF</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('marks')}
                className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full border px-6 py-3 text-xs sm:text-sm font-semibold transition-all ${
                  activeModule === 'INTERMEDIATE'
                    ? 'border-indigo-200 bg-indigo-50/70 text-indigo-900 hover:bg-indigo-100'
                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100'
                }`}
              >
                <BookOpen className="h-4 w-4" />
                <span>
                  Open {activeModule === 'INTERMEDIATE' ? '12th' : '10th'} Marks Panji
                </span>
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsManualModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add {activeModule === 'INTERMEDIATE' ? '12th' : '10th'} Student Manually</span>
              </button>
              <button
                type="button"
                onClick={() => excelFormatInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                <span>Upload Custom Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Menu className="h-3.5 w-3.5 text-slate-500" />
                <span>Open Menu / Change Module</span>
              </button>
            </div>
          </section>
        ) : (
          /* Student Records View: Mobile Cards (Mobile-First) & Desktop Data Table (Desktop-Second) */
          <section className="space-y-4">
            {/* 1. Mobile Cards View (Visible on mobile/tablets < 768px) */}
            <div className="space-y-3 block md:hidden">
              {paginatedRecords.map((rec) => {
                const marksSummary = calculateStudentMarksSummary(rec);
                return (
                  <div
                    key={rec.id}
                    className="rounded-2xl border border-indigo-100 bg-white p-3.5 shadow-xs space-y-2.5 transition-all"
                  >
                    {/* Top Row: Initial Avatar + Name + Serial No */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-100 bg-indigo-50 text-indigo-700 font-bold text-xs shrink-0">
                          {rec.studentName ? rec.studentName.charAt(0).toUpperCase() : '#'}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-slate-900 truncate">
                            {rec.studentName || 'Unnamed Student'}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            Reg: {rec.registrationNo || '—'}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            F: {rec.fatherName || '—'}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-700">
                          #{rec.serialNo}
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                          {rec.examType === 'MATRIC (10th)' ? '10th' : rec.faculty}
                        </span>
                      </div>
                    </div>

                    {/* Chips Strip */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="rounded-md bg-slate-50 border border-slate-200 px-2 py-0.5 text-slate-700 font-medium">
                        {rec.gender || '—'}
                      </span>
                      <span className="rounded-md bg-slate-50 border border-slate-200 px-2 py-0.5 text-slate-700">
                        {rec.studentCategory || 'REGULAR'}
                      </span>
                      {rec.rollCode && (
                        <span className="rounded-md bg-slate-50 border border-slate-200 px-2 py-0.5 font-mono text-slate-600">
                          Code: {rec.rollCode}
                        </span>
                      )}
                      {rec.bsebUniqueId && (
                        <span className="rounded-md bg-slate-50 border border-slate-200 px-2 py-0.5 font-mono text-slate-600">
                          ID: {rec.bsebUniqueId}
                        </span>
                      )}
                    </div>

                    {/* Marks Summary Pill */}
                    {marksSummary.enteredCount > 0 ? (
                      <div className="flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-1.5 text-xs text-emerald-900 border border-emerald-100">
                        <span className="font-medium">Sent-Up Marks:</span>
                        <span className="font-mono font-bold">
                          {marksSummary.totalMarks}/500 ({marksSummary.percentage})
                        </span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400 italic px-1">
                        No marks entered yet in Panji
                      </div>
                    )}

                    {/* Action Buttons Row */}
                    <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                      <button
                        type="button"
                        onClick={() => setActiveTab('marks')}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-50 border border-indigo-200 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>Marks Panji</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedRecord(rec)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-white border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRecord(rec.id)}
                        aria-label="Delete Student"
                        className="rounded-xl border border-red-200 bg-red-50 p-2 text-red-600 hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 2. Desktop High-Density Data Grid (Visible on md+ >= 768px) */}
            <div className="hidden md:block rounded-2xl border border-indigo-100 bg-white overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-indigo-100 bg-[#F3F5FC] text-[11px] font-semibold text-indigo-950">
                    <tr>
                      <th className="px-3 py-3 text-center w-10">#</th>
                      <th className="px-3 py-3">BSEB Unique ID &amp; Reg. No</th>
                      <th className="px-3 py-3">Student &amp; Parents Name</th>
                      <th className="px-3 py-3">Stream &amp; School Code</th>
                      <th className="px-3 py-3">DOB / Gender</th>
                      <th className="px-3 py-3">Category / Caste / Aadhaar</th>
                      <th className="px-3 py-3">Subjects &amp; Marks</th>
                      <th className="px-3 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {paginatedRecords.map((rec) => {
                      const marksSummary = calculateStudentMarksSummary(rec);
                      const formatSubjWithMark = (s: string) => {
                        if (!s) return '';
                        const m = getSubjectMark(rec, s);
                        return m !== '' ? `${s} [${m}]` : s;
                      };

                      return (
                        <tr key={rec.id} className="hover:bg-indigo-50/40 transition-colors">
                          <td className="px-3 py-2.5 text-center font-mono tabular-nums font-semibold text-slate-600">
                            {rec.serialNo}
                          </td>

                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-mono font-semibold tabular-nums text-slate-900">
                              {rec.bsebUniqueId || '—'}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                              Reg: {rec.registrationNo || '—'}
                            </div>
                          </td>

                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-slate-900">{rec.studentName || '—'}</div>
                            <div className="mt-0.5 text-[11px] text-slate-600">
                              F: {rec.fatherName || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              M: {rec.motherName || '—'}
                            </div>
                          </td>

                          <td className="px-3 py-2.5">
                            <div className="font-medium text-slate-900 whitespace-nowrap">
                              {rec.examType === 'MATRIC (10th)' ? 'MATRIC (10th)' : `INTER (${rec.faculty})`}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-600 whitespace-nowrap">
                              Code: {rec.rollCode || rec.schoolCode || '—'}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-medium text-slate-900">{rec.gender}</div>
                            {rec.dob && rec.dob !== 'N/A' && (
                              <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                                {rec.dob}
                              </div>
                            )}
                          </td>

                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="text-slate-800">
                              <span className="font-medium">{rec.studentCategory}</span>
                              {rec.casteCategory && rec.casteCategory !== 'N/A' && (
                                <>
                                  <span className="mx-1 text-slate-400">·</span>
                                  <span>{rec.casteCategory}</span>
                                </>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-600">
                              {rec.aadhaarNo || '—'}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 max-w-[280px]">
                            <div className="text-[11px] font-medium text-slate-800 leading-snug">
                              {[
                                formatSubjWithMark(rec.langSubject1),
                                formatSubjWithMark(rec.langSubject2),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-600 leading-snug">
                              {[
                                formatSubjWithMark(rec.compulsorySubject1),
                                formatSubjWithMark(rec.compulsorySubject2),
                                formatSubjWithMark(rec.compulsorySubject3),
                                formatSubjWithMark(rec.compulsorySubject4),
                              ]
                                .filter(Boolean)
                                .join(', ')}
                            </div>
                            {marksSummary.enteredCount > 0 && (
                              <div className="mt-1 font-mono text-[11px] font-semibold tabular-nums text-emerald-700">
                                Total: {marksSummary.totalMarks}/500 ({marksSummary.percentage})
                              </div>
                            )}
                          </td>

                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setSelectedRecord(rec)}
                                aria-label={`Edit ${rec.studentName || `Student ${rec.serialNo}`}`}
                                className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-3 py-1 text-xs font-medium text-indigo-900 hover:bg-indigo-50 whitespace-nowrap shrink-0"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteRecord(rec.id)}
                                aria-label={`Delete ${rec.studentName || `Student ${rec.serialNo}`}`}
                                className="rounded-full p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Pagination Controls (Mobile & Desktop) */}
            {filteredRecords.length > pageSize && (
              <div className="flex items-center justify-between rounded-2xl border border-indigo-100 bg-white px-4 py-3 text-xs text-slate-600 shadow-xs">
                <div className="font-mono tabular-nums">
                  {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredRecords.length)} of{' '}
                  {filteredRecords.length}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-indigo-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Prev</span>
                  </button>
                  <span className="font-mono tabular-nums px-2">
                    {safePage}/{totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-indigo-50 disabled:opacity-40"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
          </motion.div>
        </AnimatePresence>
        </main>
      </div>

      {/* Flutter Material 3 BottomNavigationBar with Smooth Animated Active Pill */}
      <nav
        aria-label="Bottom Navigation Bar"
        className="print:hidden shrink-0 z-30 flex h-16 items-center justify-around border-t border-indigo-100 bg-white px-2 sm:px-4 shadow-sm select-none"
      >
        {(
          [
            { id: 'dashboard' as const, label: 'Dashboard', Icon: Building2, visible: true },
            {
              id: 'register' as const,
              label: `Admit (${currentModuleRecords.length})`,
              Icon: FileText,
              visible: true,
            },
            {
              id: 'marks' as const,
              label: `Marks (${activeModule === 'INTERMEDIATE' ? '12th' : '10th'})`,
              Icon: BookOpen,
              visible: true,
            },
            {
              id: 'attendance' as const,
              label: 'Attendance',
              Icon: ClipboardCheck,
              visible: effectiveAdminFeatures.attendanceSheet,
            },
            {
              id: 'teachers' as const,
              label: 'Staff',
              Icon: Users,
              visible: effectiveAdminFeatures.teacherClerkManagement,
            },
          ] as const
        )
          .filter((item) => item.visible)
          .map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleSwitchTab(id)}
              className="group relative flex flex-col items-center justify-center gap-0.5 focus:outline-none min-w-0 cursor-pointer"
            >
              <span
                className={`relative flex h-8 w-12 sm:w-16 items-center justify-center rounded-full transition-colors ${
                  isActive ? 'text-indigo-950' : 'text-slate-500 group-hover:bg-slate-100'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="adminBottomNavActive"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-indigo-100"
                  />
                )}
                <Icon className="relative z-10 h-4 w-4" />
              </span>
              <span
                className={`text-[10px] sm:text-[11px] truncate transition-colors ${
                  isActive ? 'font-bold text-indigo-950' : 'font-medium text-slate-600'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Modals */}
      {selectedRecord && (
        <StudentDetailModal
          record={selectedRecord}
          onClose={() => setSelectedRecord(null)}
          onSave={handleUpdateRecord}
        />
      )}

      {isManualModalOpen && (
        <ManualEntryModal
          nextSerialNo={currentModuleRecords.length + 1}
          initialExamType={activeModule === 'INTERMEDIATE' ? 'INTERMEDIATE (+2)' : 'MATRIC (10th)'}
          onClose={() => setIsManualModalOpen(false)}
          onAdd={handleAddManualRecord}
        />
      )}

      {/* Upload Class / School Code Mismatch Guard Modal */}
      {pendingUploadReview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-guard-title"
        >
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                  pendingUploadReview.analysis.hasCodeViolation
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                {pendingUploadReview.analysis.hasCodeViolation ? (
                  <Lock className="h-5 w-5" />
                ) : (
                  <AlertTriangle className="h-5 w-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="upload-guard-title"
                  className="text-base font-bold text-slate-900"
                >
                  {pendingUploadReview.analysis.hasCodeViolation
                    ? 'School Code Lock Mismatch Detected!'
                    : 'Wrong Class Tab Me PDF Upload Hua Hai'}
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  Data abhi save nahi kiya gaya hai. Pehle confirm karein taaki 10th aur 12th ka
                  school code mix na ho.
                </p>
              </div>
            </div>

            {/* Mismatch Details Box */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-bold text-slate-500">File:</span>
                <span className="font-semibold text-slate-900 truncate max-w-[320px]">
                  {pendingUploadReview.fileNames.join(', ')}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="rounded-md bg-white border border-slate-200 px-2 py-0.5 font-semibold text-slate-700">
                  Active Tab:{' '}
                  <b>
                    {pendingUploadReview.analysis.activeModule === 'MATRIC'
                      ? '10th Matric'
                      : '12th Inter'}
                  </b>
                </span>
                <span className="rounded-md bg-white border border-slate-200 px-2 py-0.5 font-semibold text-slate-700">
                  PDF Me Mila:{' '}
                  <b>
                    {pendingUploadReview.analysis.interCount > 0 &&
                    pendingUploadReview.analysis.matricCount > 0
                      ? `12th (${pendingUploadReview.analysis.interCount}) + 10th (${pendingUploadReview.analysis.matricCount})`
                      : pendingUploadReview.analysis.interCount > 0
                      ? `12th Inter (${pendingUploadReview.analysis.interCount})`
                      : `10th Matric (${pendingUploadReview.analysis.matricCount})`}
                  </b>
                </span>
                {pendingUploadReview.analysis.detectedCodes.length > 0 && (
                  <span className="rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 font-mono font-bold text-indigo-900">
                    Code: {pendingUploadReview.analysis.detectedCodes.join(', ')}
                  </span>
                )}
              </div>

              {pendingUploadReview.analysis.hasCodeViolation && (
                <div className="mt-2 space-y-1.5 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-rose-900">
                  {pendingUploadReview.analysis.codeViolations.map((v, idx) => (
                    <div key={`${v.code}-${idx}`} className="flex items-start gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0 mt-0.5" />
                      <span>
                        Code <b className="font-mono">{v.code}</b> sirf{' '}
                        <b>{v.lockedTo === '10TH_ONLY' ? '10th Matric' : '12th Inter'}</b> ke liye
                        locked hai, lekin is PDF me{' '}
                        <b>
                          {v.count}{' '}
                          {v.uploadedClass === 'MATRIC (10th)' ? '10th Matric' : '12th Inter'}
                        </b>{' '}
                        students isi code ke saath mile hain.
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {!pendingUploadReview.analysis.hasCodeViolation &&
                pendingUploadReview.analysis.hasTabMismatch && (
                  <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-amber-950">
                    Aap abhi{' '}
                    <b>
                      {pendingUploadReview.analysis.activeModule === 'MATRIC'
                        ? '10th Matric'
                        : '12th Intermediate'}
                    </b>{' '}
                    module me hain, lekin ye PDF{' '}
                    <b>
                      {pendingUploadReview.analysis.interCount > 0
                        ? '12th Intermediate'
                        : '10th Matric'}
                    </b>{' '}
                    ka hai. Kya ise automatically sahi class me save karein?
                  </div>
                )}
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setPendingUploadReview(null);
                  setProgress((prev) => ({
                    ...prev,
                    statusMessage: 'Upload cancelled — koi data save nahi hua.',
                  }));
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel Upload</span>
              </button>

              {/* Case A: Tab Mismatch Only (Codes are valid for their class!) */}
              {!pendingUploadReview.analysis.hasCodeViolation && (
                <button
                  type="button"
                  onClick={() => {
                    const batch = pendingUploadReview.batchRecords;
                    commitExtractedBatch(batch, true);
                    setFormatBannerNotice(
                      `${batch.length} students sahi class (${
                        pendingUploadReview.analysis.interCount > 0 ? '12th Inter' : '10th Matric'
                      }) me safely save ho gaye.`
                    );
                    setPendingUploadReview(null);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 shadow-sm"
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                  <span>
                    Sahi Class (
                    {pendingUploadReview.analysis.interCount > 0 ? '12th Inter' : '10th Matric'}) Me
                    Save Karein
                  </span>
                </button>
              )}

              {/* Case B: Code Lock Violation — offer auto-fix if suggested valid code exists */}
              {pendingUploadReview.analysis.hasCodeViolation &&
                pendingUploadReview.analysis.codeViolations.every((v) => Boolean(v.suggestedCode)) && (
                  <button
                    type="button"
                    onClick={() => {
                      const violationLookup = new Map<string, string>();
                      pendingUploadReview.analysis.codeViolations.forEach((v) => {
                        if (v.suggestedCode) {
                          violationLookup.set(`${v.code}__${v.uploadedClass}`, v.suggestedCode);
                        }
                      });
                      const fixedBatch = pendingUploadReview.batchRecords.map((rec) => {
                        const norm = normalizeSchoolCode(rec.schoolCode || rec.rollCode);
                        const replacementCode = violationLookup.get(`${norm}__${rec.examType}`);
                        if (!replacementCode) return rec;
                        return {
                          ...rec,
                          schoolCode: replacementCode,
                          rollCode: replacementCode,
                        };
                      });
                      commitExtractedBatch(fixedBatch, true);
                      setFormatBannerNotice(
                        `${fixedBatch.length} students ko sahi locked School Code me fix karke save kar diya gaya.`
                      );
                      setPendingUploadReview(null);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>
                      Sahi Code (
                      {pendingUploadReview.analysis.codeViolations
                        .map((v) => v.suggestedCode)
                        .filter(Boolean)
                        .join(', ')}
                      ) Me Fix &amp; Save
                    </span>
                  </button>
                )}

              {/* Partial valid save if mixed batch */}
              {pendingUploadReview.analysis.hasCodeViolation &&
                pendingUploadReview.analysis.validRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const validOnly = pendingUploadReview.analysis.validRecords;
                      commitExtractedBatch(validOnly, true);
                      setFormatBannerNotice(
                        `Sirf ${validOnly.length} valid records save kiye gaye; locked-code mismatched records skip kar diye gaye.`
                      );
                      setPendingUploadReview(null);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 shadow-sm"
                  >
                    <span>
                      Sirf Valid ({pendingUploadReview.analysis.validRecords.length}) Save Karein
                    </span>
                  </button>
                )}
            </div>
          </div>
        </div>
      )}

      <SettingsModal
        records={records}
        activeModule={activeModule}
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onSwitchTab={handleSwitchTab}
        allowRandomMarksGenerator={effectiveAdminFeatures.randomMarksGenerator}
        teacherAssignments={ownerAssignments}
        onRandomMarksApplied={(summary) => {
          void logAppActivity({
            actorRole: 'ADMIN',
            action: 'RANDOM_MARKS_RUN',
            schoolCode: filters.schoolCode !== 'ALL' ? filters.schoolCode : '',
            examType: activeModule === 'INTERMEDIATE' ? 'INTERMEDIATE (+2)' : 'MATRIC (10th)',
            details: `Random Marks (${summary.preset}) applied to ${summary.updatedCount} students (Teacher slots skipped: ${summary.skippedTeacherSlots}, Manual skipped: ${summary.skippedManualSlots})`,
            count: summary.updatedCount,
          });
        }}
        onUpdateRecords={(updated) => {
          const prevById = new Map(recordsRef.current.map((r) => [r.id, r]));
          const changed = updated.filter((r) => prevById.get(r.id) !== r);
          setRecordsState(updated);
          if (auth.currentUser && activePortalRole === 'ADMIN' && changed.length > 0) {
            setCloudStatus('syncing');
            syncAllStudentsToFirestore(
              changed,
              ownerAssignmentsRef.current,
              ownerClerkAssignmentsRef.current
            )
              .then(() => setCloudStatus('synced'))
              .catch(() => setCloudStatus('error'));
          }
        }}
      />
          </motion.div>
        )}
      </AnimatePresence>
      <PdfPreviewModal />
      <OfflineIndicator />
    </MotionConfig>
  );
}
