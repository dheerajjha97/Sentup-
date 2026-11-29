import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Settings,
  Sparkles,
  Check,
  CheckCircle2,
  Trash2,
  SlidersHorizontal,
  FlaskConical,
  BookOpen,
  Shuffle,
  AlertCircle,
  HelpCircle,
  GraduationCap,
  School,
  ShieldCheck,
} from 'lucide-react';
import {
  AdmitCardRecord,
  InterSentUpMarks,
  MatricSentUpMarks,
  TeacherAssignment,
} from '../types/admitCard';
import { getEffectiveInterSentUp, getEffectiveMatricSentUp } from '../utils/marksAndFormat';
import { canonicalSubjectKey, normalizeSchoolCode } from '../utils/teacherSubjectMatcher';

export interface SubjectConfig {
  subjectName: string;
  hasPractical: boolean;
  maxTheory: number;
  maxPractical: number;
  isMatric?: boolean;
}

interface SettingsModalProps {
  records: AdmitCardRecord[];
  activeModule: 'INTERMEDIATE' | 'MATRIC';
  isOpen: boolean;
  onClose: () => void;
  onUpdateRecords: (updated: AdmitCardRecord[]) => void;
  onSwitchTab?: (tab: 'register' | 'marks' | 'analytics') => void;
  allowRandomMarksGenerator?: boolean;
  teacherAssignments?: TeacherAssignment[];
  onRandomMarksApplied?: (summary: {
    updatedCount: number;
    skippedTeacherSlots: number;
    skippedManualSlots: number;
    preset: string;
  }) => void;
}

// Default BSEB Practical subjects for 12th Intermediate
const BSEB_12TH_PRACTICAL_PATTERNS = [
  /117|physics/i,
  /118|chemistry/i,
  /119|biology/i,
  /120|agriculture/i,
  /122|computer/i,
  /123|multimedia/i,
  /317|yoga|physical/i,
  /318|music/i,
  /319|home\s*sc|h\.?\s*sc/i,
  /323|geography/i,
  /324|psychology/i,
];

// Default BSEB Practical subjects for 10th Matric Optional / Additional
const BSEB_10TH_OPTIONAL_PRACTICAL_PATTERNS = [
  /home\s*sc|h\.?\s*sc/i,
  /music|sangeet/i,
  /dance|nritya/i,
  /fine\s*art|lalit/i,
];

function isValidSubjectName(raw?: string | null): boolean {
  const s = (raw || '').trim();
  if (!s) return false;
  return !/^[-—–_]+$|^n\/?a$|^nil$|^none$/i.test(s);
}

function isFilledMarkValue(raw?: string | null): boolean {
  const s = (raw || '').trim();
  if (!s) return false;
  return !/^[-—–_]+$|^n\/?a$/i.test(s);
}

function normSubjLookupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Helper to generate a random integer in range [min, max]
function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  records,
  activeModule,
  isOpen,
  onClose,
  onUpdateRecords,
  onSwitchTab,
  allowRandomMarksGenerator = true,
  teacherAssignments = [],
  onRandomMarksApplied,
}) => {
  const [activeTab, setActiveTab] = useState<'TAGGING' | 'RANDOM_POSTING'>('TAGGING');
  const effectiveTab = allowRandomMarksGenerator ? activeTab : 'TAGGING';

  // Filter records for current module or all
  const moduleRecords = useMemo(
    () =>
      records.filter((r) =>
        activeModule === 'INTERMEDIATE'
          ? r.examType === 'INTERMEDIATE (+2)'
          : r.examType === 'MATRIC (10th)'
      ),
    [records, activeModule]
  );

  // Extract all unique subject names present in the current batch (including Marks-table edits)
  const uniqueSubjectsInBatch = useMemo(() => {
    const set = new Set<string>();
    moduleRecords.forEach((r) => {
      const addIfValid = (val?: string | null) => {
        if (isValidSubjectName(val)) set.add(val!.trim());
      };
      addIfValid(r.langSubject1);
      addIfValid(r.langSubject2);
      addIfValid(r.compulsorySubject1);
      addIfValid(r.compulsorySubject2);
      addIfValid(r.compulsorySubject3);
      addIfValid(r.compulsorySubject4);
      addIfValid(r.additionalSubject);
      if (r.interSentUp) {
        addIfValid(r.interSentUp.lang1Subject);
        addIfValid(r.interSentUp.lang2Subject);
        addIfValid(r.interSentUp.elective1Subject);
        addIfValid(r.interSentUp.elective2Subject);
        addIfValid(r.interSentUp.elective3Subject);
        addIfValid(r.interSentUp.additionalSubject);
        addIfValid(r.interSentUp.vocationalSubject);
      }
    });
    return Array.from(set);
  }, [moduleRecords]);

  const buildDefaultSubjectConfig = (subj: string, isMatric: boolean): SubjectConfig => {
    if (isMatric) {
      if (/science/i.test(subj) && !/social/i.test(subj)) {
        return { subjectName: subj, hasPractical: true, maxTheory: 80, maxPractical: 20, isMatric: true };
      }
      if (/social/i.test(subj)) {
        return { subjectName: subj, hasPractical: true, maxTheory: 80, maxPractical: 20, isMatric: true };
      }
      if (BSEB_10TH_OPTIONAL_PRACTICAL_PATTERNS.some((pat) => pat.test(subj))) {
        return { subjectName: subj, hasPractical: true, maxTheory: 70, maxPractical: 30, isMatric: true };
      }
      return { subjectName: subj, hasPractical: false, maxTheory: 100, maxPractical: 0, isMatric: true };
    }
    const isPrac = BSEB_12TH_PRACTICAL_PATTERNS.some((pat) => pat.test(subj));
    return {
      subjectName: subj,
      hasPractical: isPrac,
      maxTheory: isPrac ? 70 : 100,
      maxPractical: isPrac ? 30 : 0,
      isMatric: false,
    };
  };

  // State for Subject Practical Tagging Config (auto-syncs when new subjects appear or module switches)
  const [subjectConfigs, setSubjectConfigs] = useState<Record<string, SubjectConfig>>(() => {
    const initial: Record<string, SubjectConfig> = {};
    const isMatric = activeModule === 'MATRIC';
    uniqueSubjectsInBatch.forEach((subj) => {
      initial[subj] = buildDefaultSubjectConfig(subj, isMatric);
    });
    return initial;
  });

  useEffect(() => {
    const isMatric = activeModule === 'MATRIC';
    setSubjectConfigs((prev) => {
      let changed = false;
      const next = { ...prev };
      uniqueSubjectsInBatch.forEach((subj) => {
        if (!next[subj] || next[subj].isMatric !== isMatric) {
          next[subj] = buildDefaultSubjectConfig(subj, isMatric);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [uniqueSubjectsInBatch, activeModule]);

  // Random Posting Config State
  const [postingPreset, setPostingPreset] = useState<
    'TOPPER' | 'FIRST_DIV' | 'SECOND_DIV' | 'MIXED_BSEB'
  >('MIXED_BSEB');
  const [includeAbsentees, setIncludeAbsentees] = useState<boolean>(false);
  const [overwriteExisting, setOverwriteExisting] = useState<boolean>(true);
  const [skipTeacherEnteredSubjects, setSkipTeacherEnteredSubjects] = useState<boolean>(true);
  const [manualSkippedSubjectKeys, setManualSkippedSubjectKeys] = useState<string[]>([]);
  const [noticeMessage, setNoticeMessage] = useState<string>('');

  // Index active teacher assignments by (schoolCode|examType) -> Set of canonical subject keys
  // so marks entered by teachers (even retroactively before teacherEnteredSlots existed) are automatically detected.
  const activeTeacherSubjectIndex = useMemo(() => {
    const map = new Map<string, Set<string>>();
    teacherAssignments.forEach((a) => {
      if (!a.active) return;
      const code = normalizeSchoolCode(a.schoolCode);
      if (!code) return;
      a.assignedClasses.forEach((cls) => {
        const key = `${code}|${cls}`;
        let set = map.get(key);
        if (!set) {
          set = new Set<string>();
          map.set(key, set);
        }
        a.assignedSubjects.forEach((subj) => {
          const canon = canonicalSubjectKey(subj);
          if (canon) set!.add(canon);
        });
      });
    });
    return map;
  }, [teacherAssignments]);

  // Live summary of teacher-entered marks in the active module
  const teacherProtectedStats = useMemo(() => {
    let explicitSlotEntries = 0;
    let studentsWithTeacherMarks = 0;
    const assignedSubjectLabels = new Set<string>();
    const targetExamType = activeModule === 'MATRIC' ? 'MATRIC (10th)' : 'INTERMEDIATE (+2)';

    teacherAssignments.forEach((a) => {
      if (!a.active || !a.assignedClasses.includes(targetExamType)) return;
      a.assignedSubjects.forEach((s) => {
        if (s.trim()) assignedSubjectLabels.add(s.trim());
      });
    });

    moduleRecords.forEach((rec) => {
      const explicitCount = (rec.teacherEnteredSlots || []).length;
      if (explicitCount > 0) {
        explicitSlotEntries += explicitCount;
        studentsWithTeacherMarks += 1;
      }
    });

    return {
      explicitSlotEntries,
      studentsWithTeacherMarks,
      assignedSubjectLabels: Array.from(assignedSubjectLabels).sort(),
    };
  }, [moduleRecords, teacherAssignments, activeModule]);

  const toggleManualSkipSubject = (subjName: string) => {
    const canon = canonicalSubjectKey(subjName) || normSubjLookupKey(subjName);
    if (!canon) return;
    setManualSkippedSubjectKeys((prev) =>
      prev.includes(canon) ? prev.filter((k) => k !== canon) : [...prev, canon]
    );
  };

  if (!isOpen) return null;

  const toggleSubjectPractical = (subj: string) => {
    setSubjectConfigs((prev) => {
      const cur = prev[subj] || {
        subjectName: subj,
        hasPractical: false,
        maxTheory: 100,
        maxPractical: 0,
      };
      const nextHasPrac = !cur.hasPractical;
      return {
        ...prev,
        [subj]: {
          ...cur,
          hasPractical: nextHasPrac,
          maxTheory: nextHasPrac ? (activeModule === 'MATRIC' ? 80 : 70) : 100,
          maxPractical: nextHasPrac ? (activeModule === 'MATRIC' ? 20 : 30) : 0,
        },
      };
    });
  };

  // 1-Click Mass Fill Marks Engine (with Teacher-Entered Subject & Manual Subject Skip Protection)
  const handleGenerateRandomMarks = () => {
    if (!allowRandomMarksGenerator) {
      setNoticeMessage('Random Marks Generator is disabled by Super Admin.');
      return;
    }
    if (records.length === 0) {
      setNoticeMessage('Error: No student records available to populate marks.');
      return;
    }

    const findSubjectConfig = (subjName: string): SubjectConfig | undefined => {
      if (subjectConfigs[subjName]) return subjectConfigs[subjName];
      const norm = normSubjLookupKey(subjName);
      if (!norm) return undefined;
      for (const [k, v] of Object.entries(subjectConfigs)) {
        if (normSubjLookupKey(k) === norm) return v;
      }
      return undefined;
    };

    const manualSkipSet = new Set(manualSkippedSubjectKeys);

    const isSlotProtectedByTeacher = (
      rec: AdmitCardRecord,
      slotId: string,
      subjectName: string,
      hasFilledMark: boolean
    ): boolean => {
      if (!skipTeacherEnteredSubjects) return false;
      if (rec.teacherEnteredSlots && rec.teacherEnteredSlots.includes(slotId)) {
        return true;
      }
      if (!hasFilledMark) return false;
      const code = normalizeSchoolCode(rec.schoolCode, rec.rollCode);
      const assignedSet = activeTeacherSubjectIndex.get(`${code}|${rec.examType}`);
      if (!assignedSet || assignedSet.size === 0) return false;
      const canon = canonicalSubjectKey(subjectName);
      return Boolean(canon && assignedSet.has(canon));
    };

    const isSubjectManuallySkipped = (subjectName: string): boolean => {
      if (manualSkipSet.size === 0) return false;
      const canon = canonicalSubjectKey(subjectName) || normSubjLookupKey(subjectName);
      return Boolean(canon && manualSkipSet.has(canon));
    };

    let updatedCount = 0;
    let skippedTeacherSlots = 0;
    let skippedManualSlots = 0;
    const isMatric = activeModule === 'MATRIC';

    const updatedRecords = records.map((rec) => {
      // Check if record belongs to active module
      const isTarget = isMatric
        ? rec.examType === 'MATRIC (10th)'
        : rec.examType === 'INTERMEDIATE (+2)';

      if (!isTarget) return rec;

      // Check if absentees should be simulated (~3% chance)
      const isRandomAbsent = includeAbsentees && Math.random() < 0.03;

      if (isMatric) {
        const curMatric = getEffectiveMatricSentUp(rec);

        const milSubj = rec.langSubject1 || 'MIL - HINDI';
        const silSubj = rec.langSubject2 || 'SIL - SANSKRIT';
        const matSubj = rec.compulsorySubject1 || 'MATHEMATICS';
        const sscSubj = rec.compulsorySubject2 || 'SOCIAL SCIENCE';
        const sciSubj = rec.compulsorySubject3 || 'SCIENCE';
        const engSubj = rec.compulsorySubject4 || 'ENGLISH';

        const effectiveOptSubj = isValidSubjectName(rec.additionalSubject)
          ? rec.additionalSubject.trim()
          : '';
        const hasOpt = Boolean(effectiveOptSubj);

        const slotProtection = {
          mil: {
            teacher: isSlotProtectedByTeacher(rec, 'mil', milSubj, isFilledMarkValue(curMatric.milTheory)),
            manual: isSubjectManuallySkipped(milSubj),
          },
          sil: {
            teacher: isSlotProtectedByTeacher(rec, 'sil', silSubj, isFilledMarkValue(curMatric.silTheory)),
            manual: isSubjectManuallySkipped(silSubj),
          },
          mat: {
            teacher: isSlotProtectedByTeacher(rec, 'mat', matSubj, isFilledMarkValue(curMatric.matTheory)),
            manual: isSubjectManuallySkipped(matSubj),
          },
          sci: {
            teacher: isSlotProtectedByTeacher(
              rec,
              'sci',
              sciSubj,
              isFilledMarkValue(curMatric.sciTheory) || isFilledMarkValue(curMatric.sciPractical)
            ),
            manual: isSubjectManuallySkipped(sciSubj),
          },
          ssc: {
            teacher: isSlotProtectedByTeacher(
              rec,
              'ssc',
              sscSubj,
              isFilledMarkValue(curMatric.sscTheory) ||
                isFilledMarkValue(curMatric.sscLitAct) ||
                isFilledMarkValue(curMatric.sscPrWork)
            ),
            manual: isSubjectManuallySkipped(sscSubj),
          },
          eng: {
            teacher: isSlotProtectedByTeacher(rec, 'eng', engSubj, isFilledMarkValue(curMatric.engTheory)),
            manual: isSubjectManuallySkipped(engSubj),
          },
          opt: {
            teacher:
              hasOpt &&
              isSlotProtectedByTeacher(
                rec,
                'opt',
                effectiveOptSubj,
                isFilledMarkValue(curMatric.optTheory) || isFilledMarkValue(curMatric.optPractical)
              ),
            manual: hasOpt && isSubjectManuallySkipped(effectiveOptSubj),
          },
        };

        const anyProtectedSlot = Object.values(slotProtection).some((p) => p.teacher || p.manual);

        // If Overwrite is OFF, check if ANY non-protected required field is still missing
        const matricMissingAny =
          (!slotProtection.mil.teacher && !slotProtection.mil.manual && !isFilledMarkValue(curMatric.milTheory)) ||
          (!slotProtection.sil.teacher && !slotProtection.sil.manual && !isFilledMarkValue(curMatric.silTheory)) ||
          (!slotProtection.mat.teacher && !slotProtection.mat.manual && !isFilledMarkValue(curMatric.matTheory)) ||
          (!slotProtection.sci.teacher &&
            !slotProtection.sci.manual &&
            (!isFilledMarkValue(curMatric.sciTheory) || !isFilledMarkValue(curMatric.sciPractical))) ||
          (!slotProtection.ssc.teacher &&
            !slotProtection.ssc.manual &&
            (!isFilledMarkValue(curMatric.sscTheory) ||
              !isFilledMarkValue(curMatric.sscLitAct) ||
              !isFilledMarkValue(curMatric.sscPrWork))) ||
          (!slotProtection.eng.teacher && !slotProtection.eng.manual && !isFilledMarkValue(curMatric.engTheory)) ||
          (hasOpt &&
            !slotProtection.opt.teacher &&
            !slotProtection.opt.manual &&
            !isFilledMarkValue(curMatric.optTheory));

        if (!overwriteExisting && !matricMissingAny) {
          return rec;
        }

        // Never mark a student AB if any of their subjects are protected (e.g. Teacher already entered marks)
        if (isRandomAbsent && !anyProtectedSlot && (overwriteExisting || !curMatric.hasAnyMarks)) {
          updatedCount++;
          const subjMarksDict: Record<string, string> = {
            ...(rec.subjectMarks || {}),
            [milSubj]: 'AB',
            [silSubj]: 'AB',
            [matSubj]: 'AB',
            [sciSubj]: 'AB',
            [sscSubj]: 'AB',
            [engSubj]: 'AB',
          };
          if (hasOpt) {
            subjMarksDict[effectiveOptSubj] = 'AB';
          }
          return {
            ...rec,
            subjectMarks: subjMarksDict,
            matricSentUp: {
              milTheory: 'AB',
              silTheory: 'AB',
              matTheory: 'AB',
              sciTheory: 'AB',
              sscTheory: 'AB',
              engTheory: 'AB',
              optTheory: hasOpt ? 'AB' : '---',
              vocTheory: isFilledMarkValue(curMatric.vocTheory) ? curMatric.vocTheory : '---',
              sciPractical: 'AB',
              sscLitAct: 'AB',
              sscPrWork: 'AB',
              optPractical: hasOpt ? 'AB' : '---',
              vocPractical: isFilledMarkValue(curMatric.vocPractical) ? curMatric.vocPractical : '---',
            },
          };
        }

        // Determine mark range percentage multiplier per student profile
        let thPctMin = 0.55;
        let thPctMax = 0.85;

        if (postingPreset === 'TOPPER') {
          thPctMin = 0.75;
          thPctMax = 0.95;
        } else if (postingPreset === 'FIRST_DIV') {
          thPctMin = 0.62;
          thPctMax = 0.82;
        } else if (postingPreset === 'SECOND_DIV') {
          thPctMin = 0.48;
          thPctMax = 0.62;
        } else if (postingPreset === 'MIXED_BSEB') {
          const rand = Math.random();
          if (rand < 0.7) {
            thPctMin = 0.62;
            thPctMax = 0.88;
          } else if (rand < 0.92) {
            thPctMin = 0.48;
            thPctMax = 0.61;
          } else {
            thPctMin = 0.35;
            thPctMax = 0.47;
          }
        }

        const pickVal = (existing: string, generated: string, keepProtected: boolean) => {
          if (keepProtected) return existing;
          return !overwriteExisting && isFilledMarkValue(existing) ? existing.trim() : generated;
        };

        const countSkip = (p: { teacher: boolean; manual: boolean }) => {
          if (p.teacher) skippedTeacherSlots++;
          else if (p.manual) skippedManualSlots++;
        };

        countSkip(slotProtection.mil);
        countSkip(slotProtection.sil);
        countSkip(slotProtection.mat);
        countSkip(slotProtection.sci);
        countSkip(slotProtection.ssc);
        countSkip(slotProtection.eng);
        if (hasOpt) countSkip(slotProtection.opt);

        const milLocked = slotProtection.mil.teacher || slotProtection.mil.manual;
        const silLocked = slotProtection.sil.teacher || slotProtection.sil.manual;
        const matLocked = slotProtection.mat.teacher || slotProtection.mat.manual;
        const sciLocked = slotProtection.sci.teacher || slotProtection.sci.manual;
        const sscLocked = slotProtection.ssc.teacher || slotProtection.ssc.manual;
        const engLocked = slotProtection.eng.teacher || slotProtection.eng.manual;
        const optLocked = slotProtection.opt.teacher || slotProtection.opt.manual;

        const milStr = pickVal(
          curMatric.milTheory,
          String(randInt(Math.round(100 * thPctMin), Math.round(100 * thPctMax))),
          milLocked
        );
        const silStr = pickVal(
          curMatric.silTheory,
          String(randInt(Math.round(100 * thPctMin), Math.round(100 * thPctMax))),
          silLocked
        );
        const matStr = pickVal(
          curMatric.matTheory,
          String(randInt(Math.round(100 * thPctMin), Math.round(100 * thPctMax))),
          matLocked
        );
        const engStr = pickVal(
          curMatric.engTheory,
          String(randInt(Math.round(100 * thPctMin), Math.round(100 * thPctMax))),
          engLocked
        );

        const sciThStr = pickVal(
          curMatric.sciTheory,
          String(randInt(Math.round(80 * thPctMin), Math.round(80 * thPctMax))),
          sciLocked
        );
        const sciPrStr = pickVal(curMatric.sciPractical, String(randInt(15, 19)), sciLocked);

        const sscThStr = pickVal(
          curMatric.sscTheory,
          String(randInt(Math.round(80 * thPctMin), Math.round(80 * thPctMax))),
          sscLocked
        );
        const sscLitStr = pickVal(curMatric.sscLitAct, String(randInt(8, 10)), sscLocked);
        const sscPrStr = pickVal(curMatric.sscPrWork, String(randInt(8, 10)), sscLocked);

        const sciTot = (Number(sciThStr) || 0) + (Number(sciPrStr) || 0);
        const sscTot = (Number(sscThStr) || 0) + (Number(sscLitStr) || 0) + (Number(sscPrStr) || 0);

        let optTh = '---';
        let optPr = '---';
        let optTotStr = '';
        if (hasOpt) {
          if (optLocked) {
            optTh = curMatric.optTheory;
            optPr = curMatric.optPractical;
            const tot = (Number(optTh) || 0) + (Number(optPr) || 0);
            optTotStr = isFilledMarkValue(optTh) || isFilledMarkValue(optPr) ? String(tot) : '';
          } else {
            const optConfig = findSubjectConfig(effectiveOptSubj);
            const isOptPrac = optConfig
              ? optConfig.hasPractical
              : BSEB_10TH_OPTIONAL_PRACTICAL_PATTERNS.some((p) => p.test(effectiveOptSubj));

            if (isOptPrac) {
              const maxTh = optConfig?.maxTheory || 70;
              const maxPr = optConfig?.maxPractical || 30;
              const genOptTh = String(randInt(Math.round(maxTh * thPctMin), Math.round(maxTh * thPctMax)));
              const genOptPr = String(randInt(Math.round(maxPr * 0.72), Math.max(1, maxPr - 1)));
              optTh = pickVal(curMatric.optTheory, genOptTh, false);
              optPr = pickVal(curMatric.optPractical, genOptPr, false);
              optTotStr = String((Number(optTh) || 0) + (Number(optPr) || 0));
            } else {
              const genOptTh = String(randInt(Math.round(100 * thPctMin), Math.round(100 * thPctMax)));
              optTh = pickVal(curMatric.optTheory, genOptTh, false);
              optPr = !overwriteExisting && isFilledMarkValue(curMatric.optPractical)
                ? curMatric.optPractical.trim()
                : '---';
              optTotStr = optTh;
            }
          }
        }

        const subjMarksDict: Record<string, string> = {
          ...(rec.subjectMarks || {}),
          [milSubj]: milStr,
          [silSubj]: silStr,
          [matSubj]: matStr,
          [sciSubj]: String(sciTot),
          [sscSubj]: String(sscTot),
          [engSubj]: engStr,
          'HINDI': milStr,
          'SANSKRIT': silStr,
          'MATHEMATICS': matStr,
          'SCIENCE': String(sciTot),
          'SOCIAL SCIENCE': String(sscTot),
          'ENGLISH': engStr,
        };
        if (hasOpt && optTotStr) {
          subjMarksDict[effectiveOptSubj] = optTotStr;
        }

        updatedCount++;
        return {
          ...rec,
          subjectMarks: subjMarksDict,
          matricSentUp: {
            milTheory: milStr,
            silTheory: silStr,
            matTheory: matStr,
            sciTheory: sciThStr,
            sscTheory: sscThStr,
            engTheory: engStr,
            optTheory: optTh,
            vocTheory: isFilledMarkValue(curMatric.vocTheory) ? curMatric.vocTheory : '---',
            sciPractical: sciPrStr,
            sscLitAct: sscLitStr,
            sscPrWork: sscPrStr,
            optPractical: optPr,
            vocPractical: isFilledMarkValue(curMatric.vocPractical) ? curMatric.vocPractical : '---',
          },
        };
      } else {
        // 12th Intermediate Marks Posting
        const curInter = getEffectiveInterSentUp(rec);

        // Respect edited subjects in interSentUp as well as root AdmitCardRecord fields
        const l1Subj = isValidSubjectName(curInter.lang1Subject)
          ? curInter.lang1Subject.trim()
          : rec.langSubject1 || '306-Hindi';
        const l2Subj = isValidSubjectName(curInter.lang2Subject)
          ? curInter.lang2Subject.trim()
          : rec.langSubject2 || '305-English';
        const e1Subj = isValidSubjectName(curInter.elective1Subject)
          ? curInter.elective1Subject.trim()
          : rec.compulsorySubject1 || '117-PHYSICS';
        const e2Subj = isValidSubjectName(curInter.elective2Subject)
          ? curInter.elective2Subject.trim()
          : rec.compulsorySubject2 || '118-CHEMISTRY';
        const e3Subj = isValidSubjectName(curInter.elective3Subject)
          ? curInter.elective3Subject.trim()
          : rec.compulsorySubject3 || '119-BIOLOGY';

        // Read Additional & Vocational subjects from BOTH interSentUp (Marks table) AND root record
        const effectiveAdditionalSubject = isValidSubjectName(curInter.additionalSubject)
          ? curInter.additionalSubject.trim()
          : isValidSubjectName(rec.additionalSubject)
          ? rec.additionalSubject.trim()
          : '';
        const hasAdditional = Boolean(effectiveAdditionalSubject);

        const effectiveVocationalSubject = isValidSubjectName(curInter.vocationalSubject)
          ? curInter.vocationalSubject.trim()
          : '';
        const hasVocational = Boolean(effectiveVocationalSubject);

        const slotProtection = {
          lang1: {
            teacher: isSlotProtectedByTeacher(rec, 'lang1', l1Subj, isFilledMarkValue(curInter.lang1Marks)),
            manual: isSubjectManuallySkipped(l1Subj),
          },
          lang2: {
            teacher: isSlotProtectedByTeacher(rec, 'lang2', l2Subj, isFilledMarkValue(curInter.lang2Marks)),
            manual: isSubjectManuallySkipped(l2Subj),
          },
          elective1: {
            teacher: isSlotProtectedByTeacher(
              rec,
              'elective1',
              e1Subj,
              isFilledMarkValue(curInter.elective1Theory) || isFilledMarkValue(curInter.elective1Practical)
            ),
            manual: isSubjectManuallySkipped(e1Subj),
          },
          elective2: {
            teacher: isSlotProtectedByTeacher(
              rec,
              'elective2',
              e2Subj,
              isFilledMarkValue(curInter.elective2Theory) || isFilledMarkValue(curInter.elective2Practical)
            ),
            manual: isSubjectManuallySkipped(e2Subj),
          },
          elective3: {
            teacher: isSlotProtectedByTeacher(
              rec,
              'elective3',
              e3Subj,
              isFilledMarkValue(curInter.elective3Theory) || isFilledMarkValue(curInter.elective3Practical)
            ),
            manual: isSubjectManuallySkipped(e3Subj),
          },
          additional: {
            teacher:
              hasAdditional &&
              isSlotProtectedByTeacher(
                rec,
                'additional',
                effectiveAdditionalSubject,
                isFilledMarkValue(curInter.additionalTheory) ||
                  isFilledMarkValue(curInter.additionalPractical)
              ),
            manual: hasAdditional && isSubjectManuallySkipped(effectiveAdditionalSubject),
          },
          vocational: {
            teacher:
              hasVocational &&
              isSlotProtectedByTeacher(
                rec,
                'vocational',
                effectiveVocationalSubject,
                isFilledMarkValue(curInter.vocationalTheory) ||
                  isFilledMarkValue(curInter.vocationalPractical)
              ),
            manual: hasVocational && isSubjectManuallySkipped(effectiveVocationalSubject),
          },
        };

        const anyProtectedSlot = Object.values(slotProtection).some((p) => p.teacher || p.manual);

        // If Overwrite is OFF, still fill any non-protected missing fields
        const interMissingAny =
          (!slotProtection.lang1.teacher && !slotProtection.lang1.manual && !isFilledMarkValue(curInter.lang1Marks)) ||
          (!slotProtection.lang2.teacher && !slotProtection.lang2.manual && !isFilledMarkValue(curInter.lang2Marks)) ||
          (!slotProtection.elective1.teacher &&
            !slotProtection.elective1.manual &&
            !isFilledMarkValue(curInter.elective1Theory)) ||
          (!slotProtection.elective2.teacher &&
            !slotProtection.elective2.manual &&
            !isFilledMarkValue(curInter.elective2Theory)) ||
          (!slotProtection.elective3.teacher &&
            !slotProtection.elective3.manual &&
            !isFilledMarkValue(curInter.elective3Theory)) ||
          (hasAdditional &&
            !slotProtection.additional.teacher &&
            !slotProtection.additional.manual &&
            !isFilledMarkValue(curInter.additionalTheory)) ||
          (hasVocational &&
            !slotProtection.vocational.teacher &&
            !slotProtection.vocational.manual &&
            !isFilledMarkValue(curInter.vocationalTheory));

        if (!overwriteExisting && !interMissingAny) {
          return rec;
        }

        if (isRandomAbsent && !anyProtectedSlot && (overwriteExisting || !curInter.hasAnyMarks)) {
          updatedCount++;
          const subjMarksDict: Record<string, string> = {
            ...(rec.subjectMarks || {}),
            [l1Subj]: 'AB',
            [l2Subj]: 'AB',
            [e1Subj]: 'AB',
            [e2Subj]: 'AB',
            [e3Subj]: 'AB',
          };
          if (hasAdditional) {
            subjMarksDict[effectiveAdditionalSubject] = 'AB';
          }
          if (hasVocational) {
            subjMarksDict[effectiveVocationalSubject] = 'AB';
          }
          return {
            ...rec,
            additionalSubject: hasAdditional ? effectiveAdditionalSubject : '',
            subjectMarks: subjMarksDict,
            interSentUp: {
              lang1Subject: l1Subj,
              lang1Marks: 'AB',
              lang2Subject: l2Subj,
              lang2Marks: 'AB',
              elective1Subject: e1Subj,
              elective1Theory: 'AB',
              elective1Practical: 'AB',
              elective2Subject: e2Subj,
              elective2Theory: 'AB',
              elective2Practical: 'AB',
              elective3Subject: e3Subj,
              elective3Theory: 'AB',
              elective3Practical: 'AB',
              additionalSubject: hasAdditional ? effectiveAdditionalSubject : '---',
              additionalTheory: hasAdditional ? 'AB' : '---',
              additionalPractical: hasAdditional ? 'AB' : '---',
              vocationalSubject: hasVocational ? effectiveVocationalSubject : '---',
              vocationalTheory: hasVocational ? 'AB' : '---',
              vocationalPractical: hasVocational ? 'AB' : '---',
              resultStatus: 'NON SENT-UP',
            },
          };
        }

        // Multipliers
        let thPctMin = 0.58;
        let thPctMax = 0.86;

        if (postingPreset === 'TOPPER') {
          thPctMin = 0.75;
          thPctMax = 0.94;
        } else if (postingPreset === 'FIRST_DIV') {
          thPctMin = 0.62;
          thPctMax = 0.82;
        } else if (postingPreset === 'SECOND_DIV') {
          thPctMin = 0.48;
          thPctMax = 0.61;
        } else if (postingPreset === 'MIXED_BSEB') {
          const rand = Math.random();
          if (rand < 0.7) {
            thPctMin = 0.62;
            thPctMax = 0.88;
          } else if (rand < 0.92) {
            thPctMin = 0.48;
            thPctMax = 0.61;
          } else {
            thPctMin = 0.35;
            thPctMax = 0.47;
          }
        }

        const pickVal = (existing: string, generated: string, keepProtected: boolean) => {
          if (keepProtected) return existing;
          return !overwriteExisting && isFilledMarkValue(existing) ? existing.trim() : generated;
        };

        const countSkip = (p: { teacher: boolean; manual: boolean }) => {
          if (p.teacher) skippedTeacherSlots++;
          else if (p.manual) skippedManualSlots++;
        };

        countSkip(slotProtection.lang1);
        countSkip(slotProtection.lang2);
        countSkip(slotProtection.elective1);
        countSkip(slotProtection.elective2);
        countSkip(slotProtection.elective3);
        if (hasAdditional) countSkip(slotProtection.additional);
        if (hasVocational) countSkip(slotProtection.vocational);

        const l1Locked = slotProtection.lang1.teacher || slotProtection.lang1.manual;
        const l2Locked = slotProtection.lang2.teacher || slotProtection.lang2.manual;
        const e1Locked = slotProtection.elective1.teacher || slotProtection.elective1.manual;
        const e2Locked = slotProtection.elective2.teacher || slotProtection.elective2.manual;
        const e3Locked = slotProtection.elective3.teacher || slotProtection.elective3.manual;
        const addLocked = slotProtection.additional.teacher || slotProtection.additional.manual;
        const vocLocked = slotProtection.vocational.teacher || slotProtection.vocational.manual;

        // Lang 1 & Lang 2: Out of 100
        const l1Str = pickVal(
          curInter.lang1Marks,
          String(randInt(Math.round(100 * thPctMin), Math.round(100 * thPctMax))),
          l1Locked
        );
        const l2Str = pickVal(
          curInter.lang2Marks,
          String(randInt(Math.round(100 * thPctMin), Math.round(100 * thPctMax))),
          l2Locked
        );

        // Helper to generate theory + practical for electives, additional & vocational
        const genInterSubjMarks = (
          subjName: string,
          existingTh: string,
          existingPr: string,
          keepProtected: boolean
        ) => {
          if (keepProtected) {
            return { th: existingTh, pr: existingPr };
          }
          const config = findSubjectConfig(subjName);
          const isPrac = config
            ? config.hasPractical
            : BSEB_12TH_PRACTICAL_PATTERNS.some((p) => p.test(subjName));

          if (isPrac) {
            const genTh = String(randInt(Math.round(70 * thPctMin), Math.round(70 * thPctMax)));
            const genPr = String(randInt(22, 29));
            return {
              th: pickVal(existingTh, genTh, false),
              pr: pickVal(existingPr, genPr, false),
            };
          } else {
            const genTh = String(randInt(Math.round(100 * thPctMin), Math.round(100 * thPctMax)));
            return {
              th: pickVal(existingTh, genTh, false),
              pr: !overwriteExisting && isFilledMarkValue(existingPr) ? existingPr.trim() : '0',
            };
          }
        };

        const e1 = genInterSubjMarks(e1Subj, curInter.elective1Theory, curInter.elective1Practical, e1Locked);
        const e2 = genInterSubjMarks(e2Subj, curInter.elective2Theory, curInter.elective2Practical, e2Locked);
        const e3 = genInterSubjMarks(e3Subj, curInter.elective3Theory, curInter.elective3Practical, e3Locked);

        const e1Tot = (Number(e1.th) || 0) + (Number(e1.pr) || 0);
        const e2Tot = (Number(e2.th) || 0) + (Number(e2.pr) || 0);
        const e3Tot = (Number(e3.th) || 0) + (Number(e3.pr) || 0);

        let addTheory = '---';
        let addPractical = '---';
        let addTotStr = '';

        if (hasAdditional) {
          const addGen = genInterSubjMarks(
            effectiveAdditionalSubject,
            curInter.additionalTheory,
            curInter.additionalPractical,
            addLocked
          );
          addTheory = addGen.th;
          addPractical = addGen.pr;
          const addTot = (Number(addGen.th) || 0) + (Number(addGen.pr) || 0);
          addTotStr = isFilledMarkValue(addGen.th) || isFilledMarkValue(addGen.pr) ? String(addTot) : '';
        }

        let vocTheory = '---';
        let vocPractical = '---';
        let vocTotStr = '';

        if (hasVocational) {
          const vocGen = genInterSubjMarks(
            effectiveVocationalSubject,
            curInter.vocationalTheory,
            curInter.vocationalPractical,
            vocLocked
          );
          vocTheory = vocGen.th;
          vocPractical = vocGen.pr;
          const vocTot = (Number(vocGen.th) || 0) + (Number(vocGen.pr) || 0);
          vocTotStr = isFilledMarkValue(vocGen.th) || isFilledMarkValue(vocGen.pr) ? String(vocTot) : '';
        }

        const subjMarksDict: Record<string, string> = {
          ...(rec.subjectMarks || {}),
          [l1Subj]: l1Str,
          [l2Subj]: l2Str,
          [e1Subj]: String(e1Tot),
          [e2Subj]: String(e2Tot),
          [e3Subj]: String(e3Tot),
        };

        if (hasAdditional && addTotStr) {
          subjMarksDict[effectiveAdditionalSubject] = addTotStr;
        }
        if (hasVocational && vocTotStr) {
          subjMarksDict[effectiveVocationalSubject] = vocTotStr;
        }

        updatedCount++;
        return {
          ...rec,
          additionalSubject: hasAdditional ? effectiveAdditionalSubject : '',
          subjectMarks: subjMarksDict,
          interSentUp: {
            lang1Subject: l1Subj,
            lang1Marks: l1Str,
            lang2Subject: l2Subj,
            lang2Marks: l2Str,
            elective1Subject: e1Subj,
            elective1Theory: e1.th,
            elective1Practical: e1.pr,
            elective2Subject: e2Subj,
            elective2Theory: e2.th,
            elective2Practical: e2.pr,
            elective3Subject: e3Subj,
            elective3Theory: e3.th,
            elective3Practical: e3.pr,
            additionalSubject: hasAdditional ? effectiveAdditionalSubject : '---',
            additionalTheory: addTheory,
            additionalPractical: addPractical,
            vocationalSubject: hasVocational ? effectiveVocationalSubject : '---',
            vocationalTheory: vocTheory,
            vocationalPractical: vocPractical,
            resultStatus: 'SENT-UP',
          },
        };
      }
    });

    onUpdateRecords(updatedRecords);
    onRandomMarksApplied?.({
      updatedCount,
      skippedTeacherSlots,
      skippedManualSlots,
      preset: postingPreset,
    });
    const skipParts: string[] = [];
    if (skippedTeacherSlots > 0) {
      skipParts.push(`${skippedTeacherSlots} teacher-entered subject marks preserved`);
    }
    if (skippedManualSlots > 0) {
      skipParts.push(`${skippedManualSlots} manually skipped`);
    }
    setNoticeMessage(
      `✓ Updated random marks for ${updatedCount} ${activeModule === 'MATRIC' ? '10th Matric' : '12th Intermediate'} students${skipParts.length > 0 ? ` (${skipParts.join(', ')})` : ''}.`
    );
  };

  // Reset / Clear All Marks for Active Module
  const handleClearAllModuleMarks = () => {
    const isMatric = activeModule === 'MATRIC';
    const updatedRecords = records.map((rec) => {
      const isTarget = isMatric
        ? rec.examType === 'MATRIC (10th)'
        : rec.examType === 'INTERMEDIATE (+2)';
      if (!isTarget) return rec;

      if (isMatric) {
        return {
          ...rec,
          matricSentUp: undefined,
          subjectMarks: {},
          teacherEnteredSlots: [],
        };
      } else {
        const curInter = getEffectiveInterSentUp(rec);
        const keptAdd = isValidSubjectName(curInter.additionalSubject)
          ? curInter.additionalSubject.trim()
          : isValidSubjectName(rec.additionalSubject)
          ? rec.additionalSubject.trim()
          : '';
        const keptVoc = isValidSubjectName(curInter.vocationalSubject)
          ? curInter.vocationalSubject.trim()
          : '';
        return {
          ...rec,
          additionalSubject: keptAdd,
          teacherEnteredSlots: [],
          interSentUp: keptVoc
            ? {
                ...curInter,
                lang1Marks: '',
                lang2Marks: '',
                elective1Theory: '',
                elective1Practical: '',
                elective2Theory: '',
                elective2Practical: '',
                elective3Theory: '',
                elective3Practical: '',
                additionalSubject: keptAdd || '---',
                additionalTheory: '',
                additionalPractical: '',
                vocationalSubject: keptVoc,
                vocationalTheory: '',
                vocationalPractical: '',
              }
            : undefined,
          subjectMarks: {},
        };
      }
    });

    onUpdateRecords(updatedRecords);
    setNoticeMessage(
      `✓ Reset all marks to blank for ${activeModule === 'MATRIC' ? '10th Matric' : '12th Intermediate'} records.`
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-3xl border border-indigo-100 bg-white shadow-2xl overflow-hidden">
        {/* Modal Top AppBar Header */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-indigo-50 bg-[#F6F8FD] px-5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-xs">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-indigo-950">
                {allowRandomMarksGenerator
                  ? 'Settings & Random Marks Posting'
                  : 'Subject Practical Tagging Settings'}
              </h2>
              <p className="text-xs text-indigo-800">
                {allowRandomMarksGenerator
                  ? `Subject Tagging & 1-Click Mass Marks Generator (${activeModule === 'MATRIC' ? '10th Matric' : '12th Intermediate'})`
                  : `Configure Practical vs Theory Subjects (${activeModule === 'MATRIC' ? '10th Matric' : '12th Intermediate'})`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200/80 active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab Switcher (Subject Tagging vs Random Posting) */}
        <div className="flex shrink-0 border-b border-indigo-100 bg-white px-5 pt-3 gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('TAGGING')}
            className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-bold transition-all ${
              effectiveTab === 'TAGGING'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <FlaskConical className="h-4 w-4" />
            <span>Subject Practical Tagging ({uniqueSubjectsInBatch.length})</span>
          </button>
          {allowRandomMarksGenerator && (
            <button
              type="button"
              onClick={() => setActiveTab('RANDOM_POSTING')}
              className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-bold transition-all ${
                effectiveTab === 'RANDOM_POSTING'
                  ? 'border-indigo-600 text-indigo-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="h-4 w-4 text-indigo-600" />
              <span>1-Click Random Marks Generator</span>
            </button>
          )}
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs text-slate-700">
          {noticeMessage && (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-emerald-950 font-semibold animate-in fade-in shadow-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                <span className="text-xs">{noticeMessage}</span>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-auto">
                {onSwitchTab && (
                  <button
                    type="button"
                    onClick={() => {
                      onSwitchTab('marks');
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 shrink-0"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>View Marks Panji</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setNoticeMessage('')}
                  className="text-emerald-700 hover:underline text-[11px] font-bold px-1"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {effectiveTab === 'TAGGING' ? (
            /* Tab 1: Subject Practical vs Non-Practical Tagging */
            <div className="space-y-4">
              <div className="rounded-2xl bg-indigo-50/70 border border-indigo-100 p-3.5 space-y-1">
                <div className="font-bold text-indigo-950 flex items-center gap-1.5">
                  <HelpCircle className="h-4 w-4 text-indigo-600" />
                  <span>Subject Practical Rules ({activeModule === 'MATRIC' ? '10th Matric' : '12th Intermediate'})</span>
                </div>
                <p className="text-slate-600 text-[11px]">
                  {activeModule === 'MATRIC'
                    ? '10th Science: 80 Theory + 20 Practical. Social Science: 80 Theory + 10 Literacy + 10 Project Work. Other subjects: 100 Theory.'
                    : '12th Science & Arts Practical subjects (Physics, Chemistry, Biology, Geography, Home Science, etc.): 70 Theory + 30 Practical.'}
                </p>
              </div>

              {uniqueSubjectsInBatch.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
                  No subjects detected yet in uploaded cards. Upload an Admit Card PDF or add students to configure subject tagging.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider px-1">
                    <span>Subject Name</span>
                    <span>Practical Tag & Max Marks</span>
                  </div>

                  <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
                    {uniqueSubjectsInBatch.map((subj) => {
                      const cfg = subjectConfigs[subj] || {
                        subjectName: subj,
                        hasPractical: false,
                        maxTheory: 100,
                        maxPractical: 0,
                      };
                      return (
                        <div
                          key={subj}
                          className="flex items-center justify-between gap-3 p-3 hover:bg-slate-50/80 transition-colors"
                        >
                          <div className="font-bold text-slate-900 min-w-0 truncate">
                            {subj}
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono text-[11px] text-slate-500 font-semibold">
                              {cfg.hasPractical
                                ? `${cfg.maxTheory} Th + ${cfg.maxPractical} Pr`
                                : '100 Theory'}
                            </span>

                            <button
                              type="button"
                              onClick={() => toggleSubjectPractical(subj)}
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                cfg.hasPractical ? 'bg-indigo-600' : 'bg-slate-300'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                                  cfg.hasPractical ? 'translate-x-5' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Tab 2: 1-Click Random Marks Posting Engine */
            <div className="space-y-5">
              <div className="rounded-2xl bg-indigo-50/70 border border-indigo-100 p-4 space-y-2">
                <div className="font-bold text-indigo-950 text-sm flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-indigo-600" />
                  <span>1-Click Random Marks Generator</span>
                </div>
                <p className="text-slate-600 text-xs">
                  Populate realistic BSEB Sent-Up marks across all {moduleRecords.length} loaded {activeModule === 'MATRIC' ? '10th Matric' : '12th Intermediate'} students in 1 click.
                </p>
              </div>

              {/* Preset Selector Cards */}
              <div className="space-y-2">
                <label className="font-bold text-slate-900 block">Select Marks Generation Preset Profile:</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPostingPreset('MIXED_BSEB')}
                    className={`p-3.5 rounded-2xl border text-left transition-all ${
                      postingPreset === 'MIXED_BSEB'
                        ? 'border-indigo-600 bg-indigo-50/80 shadow-xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold text-indigo-950 flex items-center justify-between">
                      <span>🎲 Realistic BSEB Pattern</span>
                      {postingPreset === 'MIXED_BSEB' && <CheckCircle2 className="h-4 w-4 text-indigo-600" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      70% First Div (60%+), 22% Second Div (45%-59%), 8% Pass Div.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPostingPreset('TOPPER')}
                    className={`p-3.5 rounded-2xl border text-left transition-all ${
                      postingPreset === 'TOPPER'
                        ? 'border-indigo-600 bg-indigo-50/80 shadow-xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold text-indigo-950 flex items-center justify-between">
                      <span>🥇 Toppers / High Scorers</span>
                      {postingPreset === 'TOPPER' && <CheckCircle2 className="h-4 w-4 text-indigo-600" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      75% - 95% Marks across all subjects (Ideal for top rankers).
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPostingPreset('FIRST_DIV')}
                    className={`p-3.5 rounded-2xl border text-left transition-all ${
                      postingPreset === 'FIRST_DIV'
                        ? 'border-indigo-600 bg-indigo-50/80 shadow-xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold text-indigo-950 flex items-center justify-between">
                      <span>🥈 First Division Profile</span>
                      {postingPreset === 'FIRST_DIV' && <CheckCircle2 className="h-4 w-4 text-indigo-600" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      62% - 82% Marks across all subjects.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPostingPreset('SECOND_DIV')}
                    className={`p-3.5 rounded-2xl border text-left transition-all ${
                      postingPreset === 'SECOND_DIV'
                        ? 'border-indigo-600 bg-indigo-50/80 shadow-xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold text-indigo-950 flex items-center justify-between">
                      <span>🥉 Second Division Profile</span>
                      {postingPreset === 'SECOND_DIV' && <CheckCircle2 className="h-4 w-4 text-indigo-600" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      48% - 62% Marks across all subjects.
                    </p>
                  </button>
                </div>
              </div>

              {/* Simulation & Teacher Protection Options */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipTeacherEnteredSubjects}
                      onChange={(e) => setSkipTeacherEnteredSubjects(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded-md border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                    />
                    <div className="space-y-0.5">
                      <span className="font-bold text-emerald-950 flex items-center gap-1.5">
                        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span>Skip Teacher-Entered Subjects (Recommended)</span>
                      </span>
                      <p className="text-[11px] text-emerald-800">
                        Jis subject me Teachers ne marks entry ki hai usko Random Marks Generator bilkul touch nahi karega (Overwrite ON hone par bhi teacher ke marks safe rahenge).
                      </p>
                    </div>
                  </label>

                  {(teacherProtectedStats.explicitSlotEntries > 0 ||
                    teacherProtectedStats.assignedSubjectLabels.length > 0) && (
                    <div className="pl-6 text-[11px] text-emerald-900/90 space-y-0.5">
                      {teacherProtectedStats.explicitSlotEntries > 0 && (
                        <div>
                          Protected entries:{' '}
                          <span className="font-bold font-mono">
                            {teacherProtectedStats.explicitSlotEntries}
                          </span>{' '}
                          subject marks across{' '}
                          <span className="font-bold font-mono">
                            {teacherProtectedStats.studentsWithTeacherMarks}
                          </span>{' '}
                          students
                        </div>
                      )}
                      {teacherProtectedStats.assignedSubjectLabels.length > 0 && (
                        <div className="truncate">
                          Active teacher subjects:{' '}
                          <span className="font-semibold">
                            {teacherProtectedStats.assignedSubjectLabels.join(', ')}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {uniqueSubjectsInBatch.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-700">
                        Manually Skip Specific Subjects (Optional):
                      </span>
                      {manualSkippedSubjectKeys.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setManualSkippedSubjectKeys([])}
                          className="text-[11px] font-semibold text-indigo-600 hover:underline"
                        >
                          Clear ({manualSkippedSubjectKeys.length})
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {uniqueSubjectsInBatch.map((subj) => {
                        const canon = canonicalSubjectKey(subj) || normSubjLookupKey(subj);
                        const isSkipped = manualSkippedSubjectKeys.includes(canon);
                        return (
                          <button
                            key={subj}
                            type="button"
                            onClick={() => toggleManualSkipSubject(subj)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                              isSkipped
                                ? 'border-amber-500 bg-amber-100 text-amber-950'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {isSkipped && <Check className="h-3 w-3 text-amber-700" />}
                            <span>{subj}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAbsentees}
                    onChange={(e) => setIncludeAbsentees(e.target.checked)}
                    className="h-4 w-4 rounded-md border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="font-semibold text-slate-800">
                    Randomly mark ~3% students as Absent / Non-SentUp
                  </span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overwriteExisting}
                    onChange={(e) => setOverwriteExisting(e.target.checked)}
                    className="h-4 w-4 rounded-md border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="font-semibold text-slate-800">
                    Overwrite existing entered marks (If unchecked, only fills blank student rows)
                  </span>
                </label>
              </div>

              {/* 1-Click Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center gap-2.5 pt-3">
                <button
                  type="button"
                  onClick={handleGenerateRandomMarks}
                  disabled={moduleRecords.length === 0}
                  className="w-full sm:flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-indigo-600 px-6 py-3 text-xs font-bold text-white shadow-md hover:bg-indigo-700 active:scale-98 disabled:opacity-40"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>1-Click Generate & Apply Marks ({moduleRecords.length} Students)</span>
                </button>

                <button
                  type="button"
                  onClick={handleClearAllModuleMarks}
                  disabled={moduleRecords.length === 0}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full border border-rose-200 bg-rose-50 px-5 py-3 text-xs font-bold text-rose-800 hover:bg-rose-100 active:scale-98 disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4 text-rose-600" />
                  <span>Clear All Marks</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-slate-100 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-indigo-600 px-6 py-2 text-xs font-bold text-white hover:bg-indigo-700 shadow-xs"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
