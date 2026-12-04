import test from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  drawTrueUnicodeRichLine,
  drawTrueUnicodeText,
  drawTrueUnicodeWrappedParagraph,
  ensureDevanagariPdfReady,
  isDevanagariPdfReady,
  registerDevanagariFontsOnDoc,
  splitScriptRuns,
} from './pdfDevanagariTrueText';
import { exportSentUp10thPdf, exportSentUp12thPdf } from './exportReports';
import { runWithPdfCapture } from './pdfPreviewBus';
import { renderEnvelopeSlipPdfBytes, renderLetterPadPdfBytes } from './completePackExporter';
import { DEFAULT_PROFILE_10TH, DEFAULT_PROFILE_12TH } from './letterPadProfile';
import type { AdmitCardRecord } from '../types/admitCard';

async function inspectPdfWithPdfJs(bytes: Uint8Array): Promise<{
  numPages: number;
  imagePaintOps: number;
  textOps: number;
  extractedText: string;
}> {
  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice(), verbosity: 0 });
  const pdfDoc = await loadingTask.promise;
  let imagePaintOps = 0;
  let textOps = 0;
  const textParts: string[] = [];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const opList = await page.getOperatorList();
    for (const fnId of opList.fnArray) {
      if (
        fnId === pdfjsLib.OPS.paintImageXObject ||
        fnId === pdfjsLib.OPS.paintInlineImageXObject
      ) {
        imagePaintOps++;
      }
      if (fnId === pdfjsLib.OPS.showText || fnId === pdfjsLib.OPS.showSpacedText) {
        textOps++;
      }
    }
    const textContent = await page.getTextContent();
    for (const item of textContent.items) {
      if ('str' in item && item.str) {
        textParts.push(item.str);
      }
    }
  }

  await loadingTask.destroy();
  return {
    numPages: pdfDoc.numPages,
    imagePaintOps,
    textOps,
    extractedText: textParts.join(' '),
  };
}

function makeSampleRecord(examType: 'INTERMEDIATE (+2)' | 'MATRIC (10th)'): AdmitCardRecord {
  const isInter = examType === 'INTERMEDIATE (+2)';
  return {
    id: isInter ? 'sample-12th-1' : 'sample-10th-1',
    serialNo: 1,
    examType,
    examYear: '2026',
    faculty: isInter ? 'SCIENCE' : 'SECONDARY',
    bsebUniqueId: '1234567890123',
    schoolCode: '51042',
    schoolName: 'INTER SCHOOL BERUA, MUZAFFARPUR',
    studentName: 'RAHUL KUMAR',
    motherName: 'SUNITA DEVI',
    fatherName: 'SURESH PRASAD',
    dob: '01/01/2009',
    gender: 'MALE',
    maritalStatus: 'UNMARRIED',
    aadhaarNo: '123456789012',
    studentCategory: 'REGULAR',
    casteCategory: 'BC',
    differentlyAbled: 'NO',
    registrationNo: isInter ? 'R-510420001-24' : '51042-00001-25',
    rollCode: '51042',
    rollNumber: '2600001',
    examCenter: '51042 - INTER SCHOOL BERUA',
    langSubject1: isInter ? '105 - ENGLISH' : '101 - HINDI',
    langSubject2: isInter ? '106 - HINDI' : '105 - SANSKRIT',
    compulsorySubject1: isInter ? '117 - PHYSICS' : '110 - MATHEMATICS',
    compulsorySubject2: isInter ? '118 - CHEMISTRY' : '111 - SOCIAL SCIENCE',
    compulsorySubject3: isInter ? '121 - MATHEMATICS' : '112 - SCIENCE',
    compulsorySubject4: isInter ? '' : '113 - ENGLISH',
    additionalSubject: '',
    allSubjectsSummary: isInter
      ? 'ENGLISH, HINDI, PHYSICS, CHEMISTRY, MATHEMATICS'
      : 'HINDI, SANSKRIT, MATHEMATICS, SOCIAL SCIENCE, SCIENCE, ENGLISH',
    sourceFileName: 'sample.pdf',
    sourcePageNumber: 1,
    extractionMethod: 'PDF_TEXT_LAYER',
  };
}

test('splitScriptRuns cleanly separates Devanagari and Latin segments', () => {
  const runs = splitScriptRuns('बिहार विद्यालय परीक्षा समिति (BSEB), पटना — 2027');
  assert.ok(runs.some((r) => r.script === 'deva' && r.text.includes('बिहार')));
  assert.ok(runs.some((r) => r.script === 'latin' && r.text.includes('BSEB')));
  assert.ok(runs.some((r) => r.script === 'latin' && r.text.includes('2027')));
});

test('True-text Devanagari engine embeds vector fonts with zero image operators', async () => {
  const ready = await ensureDevanagariPdfReady();
  assert.equal(ready, true);
  assert.equal(isDevanagariPdfReady(), true);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  assert.equal(registerDevanagariFontsOnDoc(doc), true);

  drawTrueUnicodeText(
    doc,
    'इंटरमीडिएट वार्षिक परीक्षा, 2027 में सम्मिलित होने वाले विद्यार्थियों के लिए उत्प्रेषण (Sent-up)/जाँच परीक्षा',
    105,
    25,
    { fontSizePt: 11, bold: true, align: 'center', maxWidthMm: 180 }
  );

  drawTrueUnicodeRichLine(
    doc,
    [
      { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
      { text: 'उपस्थित नियमित', bold: true },
      { text: ' छात्र–छात्राओं की संख्या' },
    ],
    16,
    45,
    { fontSizePt: 10.5 }
  );

  drawTrueUnicodeWrappedParagraph(
    doc,
    'अतः परीक्षोपरान्त विहित प्रपत्र में परीक्षाफल की हार्ड एवं सॉफ्ट कॉपी आवश्यक कार्यार्थ भवदीय को सादर समर्पित।',
    16,
    60,
    178,
    7,
    { fontSizePt: 10.5, firstLineIndentMm: 10 }
  );

  const bytes = new Uint8Array(doc.output('arraybuffer'));
  const report = await inspectPdfWithPdfJs(bytes);

  assert.equal(report.numPages, 1);
  assert.equal(report.imagePaintOps, 0, 'PDF must not contain rasterized image text');
  assert.ok(report.textOps > 10, 'PDF must emit real vector text operators');
  assert.ok(report.extractedText.includes('2027'));
  assert.ok(report.extractedText.includes('Sent-Up'));
});

test('BSEB 12th and 10th Sent-Up PDFs emit 100% true vector text (zero text-as-image)', async () => {
  await ensureDevanagariPdfReady();

  const captured = runWithPdfCapture(() => {
    exportSentUp12thPdf([makeSampleRecord('INTERMEDIATE (+2)')], 'test_12th_sentup', {
      annualYear: '2027',
      sentUpYear: '2026',
    });
    exportSentUp10thPdf([makeSampleRecord('MATRIC (10th)')], 'test_10th_sentup', {
      annualYear: '2027',
      sentUpYear: '2026',
    });
  });

  assert.equal(captured.length, 2);

  for (const file of captured) {
    const info = await inspectPdfWithPdfJs(file.bytes);
    assert.ok(info.numPages >= 1, `${file.filename} should have at least 1 page`);
    assert.equal(
      info.imagePaintOps,
      0,
      `${file.filename} should have zero raster image ops for Hindi headers/footers`
    );
    assert.ok(info.textOps > 20, `${file.filename} should contain real vector text`);
    assert.ok(
      info.extractedText.includes('RAHUL KUMAR'),
      `${file.filename} should contain searchable student name`
    );
  }
});

test('Letter Pad and Lifafa Slip PDFs emit 100% true vector text with zero images', async () => {
  await ensureDevanagariPdfReady();

  const sample12 = [makeSampleRecord('INTERMEDIATE (+2)')];
  const sample10 = [makeSampleRecord('MATRIC (10th)')];

  const letter12 = await renderLetterPadPdfBytes({
    classMode: 'INTERMEDIATE',
    profile: DEFAULT_PROFILE_12TH,
    records: sample12,
    effectiveSchoolCode: '51042',
    withHeader: true,
    letterNumber: '142/2026',
    letterDate: '28/11/2026',
  });

  const letter10PrePrinted = await renderLetterPadPdfBytes({
    classMode: 'MATRIC',
    profile: DEFAULT_PROFILE_10TH,
    records: sample10,
    effectiveSchoolCode: '51042',
    withHeader: false,
  });

  const lifafa12Double = await renderEnvelopeSlipPdfBytes({
    classMode: 'INTERMEDIATE',
    profile: DEFAULT_PROFILE_12TH,
    records: sample12,
    effectiveSchoolCode: '51042',
    copiesPerPage: 2,
  });

  const lifafa10Single = await renderEnvelopeSlipPdfBytes({
    classMode: 'MATRIC',
    profile: DEFAULT_PROFILE_10TH,
    records: sample10,
    effectiveSchoolCode: '51042',
    copiesPerPage: 1,
  });

  for (const [label, bytes] of [
    ['12th Letter Pad', letter12],
    ['10th Pre-Printed Letter Pad', letter10PrePrinted],
    ['12th Lifafa 2x', lifafa12Double],
    ['10th Lifafa 1x', lifafa10Single],
  ] as const) {
    const info = await inspectPdfWithPdfJs(bytes);
    assert.equal(info.numPages, 1, `${label} should fit cleanly on 1 A4 page`);
    assert.equal(info.imagePaintOps, 0, `${label} must have 0 image ops (100% vector text)`);
    assert.ok(info.textOps > 30, `${label} must contain real vector text operators`);
  }
});
