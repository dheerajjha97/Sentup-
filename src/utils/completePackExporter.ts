import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { AdmitCardRecord } from '../types/admitCard';
import {
  exportAbsent10thExcel,
  exportAbsent10thPdf,
  exportAbsent12thExcel,
  exportAbsent12thPdf,
  exportAttendanceSheetExcel,
  exportAttendanceSheetPdf,
  exportSentUp10thPdf,
  exportSentUp12thPdf,
  exportToExcel,
  exportToPdfReport,
  exportVisuallyImpairedAbsent10thExcel,
  exportVisuallyImpairedAbsent10thPdf,
  exportVisuallyImpairedSentUp10thExcel,
  exportVisuallyImpairedSentUp10thPdf,
  exportVocational12thExcel,
  exportVocational12thPdf,
  runWithWorkbookCapture,
  sort12thRecordsByFaculty,
} from './exportReports';
import { runWithPdfCapture } from './pdfPreviewBus';
import {
  InterLetterCounts,
  LetterClassMode,
  MatricLetterCounts,
  SavedLetterProfile,
  compute10thLetterCounts,
  compute12thLetterCounts,
  loadSavedProfile,
  padTwoDigits,
} from './letterPadProfile';
import { normalizeSchoolCode } from './teacherSubjectMatcher';
import {
  RichTrueTextSegment,
  drawTrueUnicodeRichLine,
  drawTrueUnicodeText,
  drawTrueUnicodeWrappedParagraph,
  ensureDevanagariPdfReady,
  measureTrueTextWidthMm,
  registerDevanagariFontsOnDoc,
} from './pdfDevanagariTrueText';

export interface CompletePackOptions {
  classMode: LetterClassMode;
  records: AdmitCardRecord[];
  schoolCode?: string;
  schoolName?: string;
  onProgress?: (status: string) => void;
}

export interface LetterPadPdfParams {
  classMode: LetterClassMode;
  profile: SavedLetterProfile;
  records: AdmitCardRecord[];
  effectiveSchoolCode: string;
  withHeader: boolean;
  letterNumber?: string;
  letterDate?: string;
  interCountsOverride?: InterLetterCounts;
  matricCountsOverride?: MatricLetterCounts;
}

export interface EnvelopeSlipPdfParams {
  classMode: LetterClassMode;
  profile: SavedLetterProfile;
  records: AdmitCardRecord[];
  effectiveSchoolCode: string;
  copiesPerPage: 1 | 2;
  interCountsOverride?: InterLetterCounts;
  matricCountsOverride?: MatricLetterCounts;
  totalOverride?: string;
}

const COLOR_BLACK: [number, number, number] = [0, 0, 0];
const COLOR_OFFICIAL_PRIMARY: [number, number, number] = [136, 19, 55]; // #881337
const COLOR_OFFICIAL_SECONDARY: [number, number, number] = [30, 58, 138]; // #1e3a8a

/**
 * Builds a 100% TRUE VECTOR TEXT A4 PDF for the Official Hindi Forwarding Letter Pad
 * (either with full Digital School Letterhead or Pre-Printed Blank Top Margin).
 * Zero canvas rasterization or PNG images — all Hindi & English text is selectable & searchable.
 */
export async function buildLetterPadTrueTextPdf(params: LetterPadPdfParams): Promise<jsPDF> {
  await ensureDevanagariPdfReady();

  const {
    classMode,
    profile,
    records,
    effectiveSchoolCode,
    withHeader,
    letterNumber,
    letterDate,
    interCountsOverride,
    matricCountsOverride,
  } = params;
  const isInter = classMode === 'INTERMEDIATE';

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  registerDevanagariFontsOnDoc(doc);

  const pageW = 210;
  const sidePad = Math.max(8, Math.min(28, profile.sideMarginMm || 16));
  const contentW = pageW - sidePad * 2;
  const isColor = profile.headerTheme === 'OFFICIAL_COLOR';

  let y = 0;

  if (!withHeader) {
    // Blank top margin for feeding physical pre-printed school letter pad
    y = Math.max(12, profile.topMarginMm || 42) + 5;
  } else {
    y = 14;
    const primary: [number, number, number] = isColor ? COLOR_OFFICIAL_PRIMARY : COLOR_BLACK;
    const secondary: [number, number, number] = isColor ? COLOR_OFFICIAL_SECONDARY : COLOR_BLACK;

    // Top Strip: Email | Dept Line | Phone
    if (
      profile.headerDeptLine.trim() ||
      profile.headerEmail.trim() ||
      profile.headerPhone.trim()
    ) {
      if (profile.headerEmail.trim()) {
        drawTrueUnicodeText(doc, `Email: ${profile.headerEmail.trim()}`, sidePad, y, {
          fontSizePt: 8.2,
          bold: true,
          mono: true,
          align: 'left',
          color: secondary,
          maxWidthMm: contentW * 0.34,
        });
      }
      if (profile.headerDeptLine.trim()) {
        drawTrueUnicodeText(doc, profile.headerDeptLine.trim(), pageW / 2, y, {
          fontSizePt: 9.5,
          bold: true,
          align: 'center',
          color: secondary,
          maxWidthMm: contentW * 0.44,
        });
      }
      if (profile.headerPhone.trim()) {
        drawTrueUnicodeText(doc, `मो०: ${profile.headerPhone.trim()}`, pageW - sidePad, y, {
          fontSizePt: 8.2,
          bold: true,
          mono: true,
          align: 'right',
          color: secondary,
          maxWidthMm: contentW * 0.3,
        });
      }
      y += 5;
    }

    // Main Header Row: Centered Official School Title
    if (profile.headerOfficeLine.trim()) {
      drawTrueUnicodeText(doc, profile.headerOfficeLine.trim(), pageW / 2, y + 3.5, {
        fontSizePt: 10,
        bold: true,
        align: 'center',
        color: secondary,
        maxWidthMm: contentW,
      });
    }

    drawTrueUnicodeText(doc, profile.schoolNameHindi, pageW / 2, y + 11.2, {
      fontSizePt: 18.5,
      bold: true,
      align: 'center',
      color: primary,
      maxWidthMm: contentW,
    });

    drawTrueUnicodeText(doc, profile.blockDistrictHindi, pageW / 2, y + 16.8, {
      fontSizePt: 11,
      bold: true,
      align: 'center',
      color: secondary,
      maxWidthMm: contentW,
    });

    y += 21.2;

    // Codes Bar
    const codeParts: string[] = [];
    if (effectiveSchoolCode) {
      codeParts.push(`${isInter ? '+2 विद्यालय कोड' : 'विद्यालय कोड'} : ${effectiveSchoolCode}`);
    }
    if (profile.headerUdiseCode.trim()) {
      codeParts.push(`UDISE कोड : ${profile.headerUdiseCode.trim()}`);
    }
    if (profile.headerEstYear.trim()) {
      codeParts.push(`स्थापना वर्ष : ${profile.headerEstYear.trim()}`);
    }
    if (codeParts.length > 0) {
      drawTrueUnicodeText(doc, codeParts.join('    |    '), pageW / 2, y, {
        fontSizePt: 9,
        bold: true,
        align: 'center',
        color: COLOR_BLACK,
        maxWidthMm: contentW,
      });
      y += 3.2;
    }

    // Crisp Vector Double Rule Divider
    doc.setFillColor(primary[0], primary[1], primary[2]);
    doc.rect(sidePad, y, contentW, 0.7, 'F');
    doc.setFillColor(secondary[0], secondary[1], secondary[2]);
    doc.rect(sidePad, y + 1.25, contentW, 0.3, 'F');
    y += 7.8;
  }

  // Main Letter Body
  const bodyPt = 10.8;
  const lineH = 6.9;

  // Row 1: Patrank & Dinank
  const patrankText = letterNumber?.trim()
    ? `पत्रांक :-  ${letterNumber.trim()}`
    : 'पत्रांक :-  .............../';
  const dinankText = letterDate?.trim()
    ? `दिनांक :-  ${letterDate.trim()}`
    : `दिनांक :-  ........../......../ ${profile.sentUpYear}`;

  drawTrueUnicodeText(doc, patrankText, sidePad, y, {
    fontSizePt: bodyPt,
    bold: true,
    align: 'left',
    color: COLOR_BLACK,
  });
  drawTrueUnicodeText(doc, dinankText, pageW - sidePad, y, {
    fontSizePt: bodyPt,
    bold: true,
    align: 'right',
    color: COLOR_BLACK,
  });
  y += 9.8;

  // Preshak
  const colLabelW = 25.5;
  drawTrueUnicodeText(doc, 'प्रेषक :-', sidePad, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
  });
  drawTrueUnicodeText(doc, `${profile.designation},`, sidePad + colLabelW, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
    maxWidthMm: contentW - colLabelW,
  });
  y += 6.1;
  drawTrueUnicodeText(doc, `${profile.schoolNameHindi},`, sidePad + colLabelW, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
    maxWidthMm: contentW - colLabelW,
  });
  y += 6.1;
  drawTrueUnicodeText(doc, `${profile.blockDistrictHindi}।`, sidePad + colLabelW, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
    maxWidthMm: contentW - colLabelW,
  });
  y += 8.8;

  // Sewa Mein
  drawTrueUnicodeText(doc, 'सेवा में,', sidePad, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
  });
  y += 6.4;
  drawTrueUnicodeText(doc, `${profile.recipientTitle},`, sidePad + colLabelW, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
    maxWidthMm: contentW - colLabelW,
  });
  y += 6.1;
  drawTrueUnicodeText(doc, `${profile.recipientDistrict}।`, sidePad + colLabelW, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
    maxWidthMm: contentW - colLabelW,
  });
  y += 8.8;

  // Subject
  drawTrueUnicodeText(doc, 'विषय :-', sidePad, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
  });
  const subjectText = isInter
    ? `इन्टरमीडिएट वार्षिक परीक्षा, ${profile.annualYear} में सम्मिलित होने वाले परीक्षार्थियों के उत्प्रेषण (Sent-Up)/जाँच परीक्षा, ${profile.sentUpYear} का परीक्षाफल (हार्ड एवं सॉफ्ट कॉपी) का विहित प्रपत्र में आवश्यक कार्यार्थ प्रेषण।`
    : `वार्षिक माध्यमिक परीक्षा, ${profile.annualYear} में सम्मिलित होने वाले परीक्षार्थियों के उत्प्रेषण (Sent-Up)/जाँच परीक्षा, ${profile.sentUpYear} का परीक्षाफल (हार्ड एवं सॉफ्ट कॉपी) का विहित प्रपत्र में आवश्यक कार्यार्थ प्रेषण।`;
  y = drawTrueUnicodeWrappedParagraph(
    doc,
    subjectText,
    sidePad + colLabelW,
    y,
    contentW - colLabelW,
    6.4,
    { fontSizePt: bodyPt, color: COLOR_BLACK }
  );
  y += 4.2;

  // Mahashay + Paragraph
  drawTrueUnicodeText(doc, 'महाशय,', sidePad, y, {
    fontSizePt: bodyPt,
    align: 'left',
    color: COLOR_BLACK,
  });
  y += 6.6;

  const bodyParagraph = isInter
    ? `उपर्युक्त विषयक प्रासंगिक पत्र के सम्बन्ध में अंकित करना है कि इन्टरमीडिएट वार्षिक परीक्षा, ${profile.annualYear} में सम्मिलित होने वाले पंजीकृत छात्र/छात्राओं का उत्प्रेषण (Sent-up)/जाँच परीक्षा दिनांक ${profile.examStartDate} से दिनांक ${profile.examEndDate} तक विद्यालय में संचालित की गई।`
    : `उपर्युक्त विषयक प्रासंगिक पत्र के सम्बन्ध में अंकित करना है कि वार्षिक माध्यमिक परीक्षा, ${profile.annualYear} में सम्मिलित होने वाले पंजीकृत छात्र/छात्राओं का उत्प्रेषण (Sent-up)/जाँच परीक्षा–${profile.sentUpYear} दिनांक ${profile.examStartDate} से दिनांक ${profile.examEndDate} तक विद्यालय में संचालित की गई।`;
  y = drawTrueUnicodeWrappedParagraph(doc, bodyParagraph, sidePad, y, contentW, lineH, {
    fontSizePt: bodyPt,
    firstLineIndentMm: 17,
    color: COLOR_BLACK,
  });
  y += 3.2;

  // Bold Underlined Lead-in
  const leadInText = 'परीक्षा में उपस्थित/अनुपस्थित नियमित/स्वतन्त्र छात्र–छात्राओं की विवरणी निम्नांकित है :-';
  drawTrueUnicodeText(doc, leadInText, sidePad, y, {
    fontSizePt: bodyPt,
    bold: true,
    align: 'left',
    color: COLOR_BLACK,
    maxWidthMm: contentW,
    underline: true,
  });
  y += 7.8;

  // Breakdown Rows
  const colonX = pageW - sidePad - 23;
  const valueX = pageW - sidePad - 8;
  const labelMaxW = colonX - (sidePad + 7.2) - 4;
  const rowPt = 10.2;
  const rowH = isInter ? 7.2 : 6.6;

  if (isInter) {
    const counts = interCountsOverride || compute12thLetterCounts(records);
    const rows: Array<{ num: string; segments: RichTrueTextSegment[]; val: string }> = [
      {
        num: '1.',
        segments: [{ text: 'उत्प्रेषित (Sent-Up)/जाँच परीक्षा में उपस्थित नियमित छात्र–छात्राओं की संख्या' }],
        val: counts.presentRegular || '00',
      },
      {
        num: '2.',
        segments: [{ text: 'व्यवसायिक पाठ्यक्रम के परीक्षार्थियों की संख्या' }],
        val: counts.vocational || '00',
      },
      {
        num: '3.',
        segments: [{ text: 'अनुपस्थित/अनुत्तीर्ण (Absent/Non Sent-up) नियमित छात्र–छात्राओं की संख्या' }],
        val: counts.absentNonSentUp || '00',
      },
      {
        num: '4.',
        segments: [{ text: 'दृष्टिबाधित (Visually Impaired/Blind) छात्र–छात्राओं की संख्या' }],
        val: counts.visuallyImpaired || '00',
      },
      {
        num: '5.',
        segments: [{ text: 'स्वतन्त्र (Private) छात्र–छात्राओं की संख्या' }],
        val: counts.privateStudents || '00',
      },
    ];

    rows.forEach((row) => {
      drawTrueUnicodeText(doc, row.num, sidePad, y, {
        fontSizePt: rowPt,
        mono: true,
        align: 'left',
        color: COLOR_BLACK,
      });
      drawTrueUnicodeRichLine(doc, row.segments, sidePad + 7.2, y, {
        fontSizePt: rowPt,
        defaultColor: COLOR_BLACK,
        maxWidthMm: labelMaxW,
      });
      drawTrueUnicodeText(doc, ':-', colonX, y, {
        fontSizePt: rowPt,
        align: 'center',
        color: COLOR_BLACK,
      });
      drawTrueUnicodeText(doc, row.val, valueX, y, {
        fontSizePt: rowPt,
        bold: true,
        mono: true,
        align: 'center',
        color: COLOR_BLACK,
      });
      y += rowH;
    });
  } else {
    const counts = matricCountsOverride || compute10thLetterCounts(records);
    const rows: Array<{ num: string; segments: RichTrueTextSegment[]; val: string }> = [
      {
        num: '1.',
        segments: [
          { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
          { text: 'उपस्थित नियमित', bold: true },
          { text: ' छात्र–छात्राओं की संख्या' },
        ],
        val: counts.presentRegular || '00',
      },
      {
        num: '2.',
        segments: [
          { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
          { text: 'उपस्थित पूर्ववर्ती', bold: true },
          { text: ' छात्र–छात्राओं की संख्या' },
        ],
        val: counts.presentEx || '00',
      },
      {
        num: '3.',
        segments: [
          { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
          { text: 'अनुपस्थित/अनुत्तीर्ण', bold: true },
          { text: ' छात्र–छात्राओं की संख्या' },
        ],
        val: counts.absentFail || '00',
      },
      {
        num: '4.',
        segments: [
          { text: 'दृष्टिबाधित (Visually Impaired/Blind) ' },
          { text: 'उत्प्रेषित (Sent-Up)', bold: true },
          { text: ' छात्र–छात्राओं की संख्या' },
        ],
        val: counts.blindSentUp || '00',
      },
      {
        num: '5.',
        segments: [
          { text: 'दृष्टिबाधित (Visually Impaired/Blind) ' },
          { text: 'अनुपस्थित/अनुत्तीर्ण', bold: true },
          { text: ' छात्र–छात्राओं की संख्या' },
        ],
        val: counts.blindAbsent || '00',
      },
      {
        num: '6.',
        segments: [
          { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
          { text: 'उपस्थित स्वतन्त्र', bold: true },
          { text: ' (Private) छात्र–छात्राओं की संख्या' },
        ],
        val: counts.presentPrivate || '00',
      },
    ];

    rows.forEach((row) => {
      drawTrueUnicodeText(doc, row.num, sidePad, y, {
        fontSizePt: rowPt,
        mono: true,
        align: 'left',
        color: COLOR_BLACK,
      });
      drawTrueUnicodeRichLine(doc, row.segments, sidePad + 7.2, y, {
        fontSizePt: rowPt,
        defaultColor: COLOR_BLACK,
        maxWidthMm: labelMaxW,
      });
      drawTrueUnicodeText(doc, ':-', colonX, y, {
        fontSizePt: rowPt,
        align: 'center',
        color: COLOR_BLACK,
      });
      drawTrueUnicodeText(doc, row.val, valueX, y, {
        fontSizePt: rowPt,
        bold: true,
        mono: true,
        align: 'center',
        color: COLOR_BLACK,
      });
      y += rowH;
    });
  }

  y += 4.2;

  // Closing Sentence
  y = drawTrueUnicodeWrappedParagraph(
    doc,
    'अतः परीक्षोपरान्त विहित प्रपत्र में परीक्षाफल की हार्ड एवं सॉफ्ट कॉपी आवश्यक कार्यार्थ भवदीय को सादर समर्पित।',
    sidePad,
    y,
    contentW,
    lineH,
    { fontSizePt: bodyPt, firstLineIndentMm: 10.5, color: COLOR_BLACK }
  );
  y += 9;

  // Enclosure + Vishwasbhajan Signature Block
  const sanlagnak = 'संलग्नक';
  const sanW = drawTrueUnicodeText(doc, sanlagnak, sidePad, y, {
    fontSizePt: bodyPt,
    bold: true,
    align: 'left',
    color: COLOR_BLACK,
    underline: true,
  });
  drawTrueUnicodeText(doc, ' :- यथोक्त।', sidePad + sanW, y, {
    fontSizePt: bodyPt,
    bold: true,
    align: 'left',
    color: COLOR_BLACK,
  });

  const sigCenterX = pageW - sidePad - 31;
  drawTrueUnicodeText(doc, 'विश्वासभाजन', sigCenterX, y, {
    fontSizePt: bodyPt,
    align: 'center',
    color: COLOR_BLACK,
  });

  const sigY = y + 19.5;
  drawTrueUnicodeText(doc, profile.signatureDesignation, sigCenterX, sigY, {
    fontSizePt: bodyPt,
    bold: true,
    align: 'center',
    color: COLOR_BLACK,
    maxWidthMm: 64,
  });
  drawTrueUnicodeText(doc, profile.schoolNameHindi, sigCenterX, sigY + 6.1, {
    fontSizePt: bodyPt,
    align: 'center',
    color: COLOR_BLACK,
    maxWidthMm: 74,
  });
  drawTrueUnicodeText(doc, profile.blockDistrictHindi, sigCenterX, sigY + 12.2, {
    fontSizePt: bodyPt,
    align: 'center',
    color: COLOR_BLACK,
    maxWidthMm: 74,
  });

  return doc;
}

export async function renderLetterPadPdfBytes(params: LetterPadPdfParams): Promise<Uint8Array> {
  const doc = await buildLetterPadTrueTextPdf(params);
  return new Uint8Array(doc.output('arraybuffer'));
}

/**
 * Builds a 100% TRUE VECTOR TEXT A4 PDF for the Official BSEB Lifafa (Envelope) Paste Slip
 * (1 Slip per A4 or 2 Slips per A4 with crisp vector dashed cut guides).
 * Zero canvas rasterization or PNG images — all text is selectable & searchable.
 */
export async function buildEnvelopeSlipTrueTextPdf(
  params: EnvelopeSlipPdfParams
): Promise<jsPDF> {
  await ensureDevanagariPdfReady();

  const {
    classMode,
    profile,
    records,
    effectiveSchoolCode,
    copiesPerPage,
    interCountsOverride,
    matricCountsOverride,
    totalOverride,
  } = params;
  const isInter = classMode === 'INTERMEDIATE';

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  registerDevanagariFontsOnDoc(doc);

  const pageW = 210;

  const drawSingleSlip = (topY: number, slipHeight: number) => {
    const outerMarginX = 12.5;
    const slipW = pageW - outerMarginX * 2;
    const padX = 7;

    // Optional Dashed Cut Border
    if (profile.envelopeShowCutBorder) {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.3);
      doc.setLineDashPattern([2.2, 1.5], 0);
      doc.rect(outerMarginX, topY, slipW, slipHeight, 'S');
      doc.setLineDashPattern([], 0);
    }

    // Double-Bordered Header Box
    const boxW = slipW * 0.88;
    const boxX = outerMarginX + (slipW - boxW) / 2;
    const boxY = topY + 5.5;
    const boxH = 29.5;

    if (profile.envelopeBoxStyle === 'CREAM') {
      doc.setFillColor(255, 246, 214); // #fff6d6
      doc.rect(boxX + 1.1, boxY + 1.1, boxW - 2.2, boxH - 2.2, 'F');
    }

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.85);
    doc.rect(boxX, boxY, boxW, boxH, 'S');
    doc.setLineWidth(0.3);
    doc.rect(boxX + 1.3, boxY + 1.3, boxW - 2.6, boxH - 2.6, 'S');

    const headerPt = 12.6;
    const headerMaxW = boxW - 7;
    if (isInter) {
      drawTrueUnicodeText(
        doc,
        `इन्टरमीडिएट वार्षिक परीक्षा—${profile.annualYear} में सम्मिलित होने वाले`,
        pageW / 2,
        boxY + 9.5,
        { fontSizePt: headerPt, bold: true, align: 'center', color: COLOR_BLACK, maxWidthMm: headerMaxW }
      );
      drawTrueUnicodeText(
        doc,
        `परीक्षार्थियों का उत्प्रेषण (Sent-Up)/जाँच परीक्षा—${profile.sentUpYear} का`,
        pageW / 2,
        boxY + 17.4,
        { fontSizePt: headerPt, bold: true, align: 'center', color: COLOR_BLACK, maxWidthMm: headerMaxW }
      );
      drawTrueUnicodeText(
        doc,
        'प्राप्तांक विहित प्रपत्रों में (हार्ड एवं सॉफ्ट कॉपी में)',
        pageW / 2,
        boxY + 25.2,
        { fontSizePt: headerPt, bold: true, align: 'center', color: COLOR_BLACK, maxWidthMm: headerMaxW }
      );
    } else {
      drawTrueUnicodeText(
        doc,
        `माध्यमिक वार्षिक परीक्षा—${profile.annualYear} में सम्मिलित होने वाले परीक्षार्थियों का`,
        pageW / 2,
        boxY + 9.5,
        { fontSizePt: headerPt, bold: true, align: 'center', color: COLOR_BLACK, maxWidthMm: headerMaxW }
      );
      drawTrueUnicodeText(
        doc,
        `उत्प्रेषण (Sent-Up)/जाँच परीक्षा—${profile.sentUpYear} का प्राप्तांक विहित प्रपत्रों में`,
        pageW / 2,
        boxY + 17.4,
        { fontSizePt: headerPt, bold: true, align: 'center', color: COLOR_BLACK, maxWidthMm: headerMaxW }
      );
      drawTrueUnicodeText(
        doc,
        '(हार्ड एवं सॉफ्ट कॉपी में)',
        pageW / 2,
        boxY + 25.2,
        { fontSizePt: headerPt, bold: true, align: 'center', color: COLOR_BLACK, maxWidthMm: headerMaxW }
      );
    }

    // Underlined Bold Sub-heading
    let y = boxY + boxH + 8.2;
    const leftX = outerMarginX + padX;
    const innerW = slipW - padX * 2;
    const leadIn = 'परीक्षा में उपस्थित/अनुपस्थित नियमित/स्वतन्त्र छात्र–छात्राओं की विवरणी निम्नांकित है :—';
    drawTrueUnicodeText(doc, leadIn, leftX, y, {
      fontSizePt: 10.4,
      bold: true,
      align: 'left',
      color: COLOR_BLACK,
      maxWidthMm: innerW,
      underline: true,
    });
    y += 7.4;

    const colonX = outerMarginX + slipW - padX - 21;
    const valX = outerMarginX + slipW - padX - 7;
    const labelMaxW = colonX - (leftX + 6.8) - 3.5;
    const rowPt = 10;
    const rowH = isInter ? 7.1 : 6.4;

    if (isInter) {
      const counts = interCountsOverride || compute12thLetterCounts(records);
      const totalStr = totalOverride || padTwoDigits(records.length);
      const rows: Array<{ num: string; segments: RichTrueTextSegment[]; val: string }> = [
        {
          num: '1.',
          segments: [{ text: 'उत्प्रेषित (Sent-Up)/जाँच परीक्षा में उपस्थित नियमित छात्र–छात्राओं की संख्या' }],
          val: counts.presentRegular || '00',
        },
        {
          num: '2.',
          segments: [{ text: 'व्यवसायिक पाठ्यक्रम के परीक्षार्थियों की संख्या' }],
          val: counts.vocational || '00',
        },
        {
          num: '3.',
          segments: [{ text: 'अनुपस्थित/अनुत्तीर्ण (Absent/Non Sent-up) नियमित छात्र–छात्राओं की संख्या' }],
          val: counts.absentNonSentUp || '00',
        },
        {
          num: '4.',
          segments: [{ text: 'दृष्टिबाधित (Visually Impaired/Blind) छात्र–छात्राओं की संख्या' }],
          val: counts.visuallyImpaired || '00',
        },
        {
          num: '5.',
          segments: [{ text: 'स्वतन्त्र (Private) छात्र–छात्राओं की संख्या' }],
          val: counts.privateStudents || '00',
        },
      ];

      rows.forEach((row) => {
        drawTrueUnicodeText(doc, row.num, leftX, y, {
          fontSizePt: rowPt,
          mono: true,
          align: 'left',
          color: COLOR_BLACK,
        });
        drawTrueUnicodeRichLine(doc, row.segments, leftX + 6.8, y, {
          fontSizePt: rowPt,
          defaultColor: COLOR_BLACK,
          maxWidthMm: labelMaxW,
        });
        drawTrueUnicodeText(doc, ':-', colonX, y, {
          fontSizePt: rowPt,
          align: 'center',
          color: COLOR_BLACK,
        });
        drawTrueUnicodeText(doc, row.val, valX, y, {
          fontSizePt: rowPt,
          bold: true,
          mono: true,
          align: 'center',
          color: COLOR_BLACK,
        });
        y += rowH;
      });

      // Bottom Total Row (12th)
      y += 2.6;
      drawTrueUnicodeText(doc, 'विद्यालय में नामांकित कुल छात्रों की संख्या:—', colonX + 3.5, y, {
        fontSizePt: 11,
        bold: true,
        align: 'right',
        color: COLOR_BLACK,
      });
      drawTrueUnicodeText(doc, totalStr, valX, y, {
        fontSizePt: 11.4,
        bold: true,
        mono: true,
        align: 'center',
        color: COLOR_BLACK,
      });
    } else {
      const counts = matricCountsOverride || compute10thLetterCounts(records);
      const totalStr = totalOverride || padTwoDigits(records.length);
      const rows: Array<{ num: string; segments: RichTrueTextSegment[]; val: string }> = [
        {
          num: '1.',
          segments: [
            { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
            { text: 'उपस्थित नियमित', bold: true },
            { text: ' छात्र–छात्राओं की संख्या' },
          ],
          val: counts.presentRegular || '00',
        },
        {
          num: '2.',
          segments: [
            { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
            { text: 'उपस्थित पूर्ववर्ती', bold: true },
            { text: ' छात्र–छात्राओं की संख्या' },
          ],
          val: counts.presentEx || '00',
        },
        {
          num: '3.',
          segments: [
            { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
            { text: 'अनुपस्थित/अनुत्तीर्ण', bold: true },
            { text: ' छात्र–छात्राओं की संख्या' },
          ],
          val: counts.absentFail || '00',
        },
        {
          num: '4.',
          segments: [
            { text: 'दृष्टिबाधित (Visually Impaired/Blind) ' },
            { text: 'उत्प्रेषित (Sent-Up)', bold: true },
            { text: ' छात्र–छात्राओं की संख्या' },
          ],
          val: counts.blindSentUp || '00',
        },
        {
          num: '5.',
          segments: [
            { text: 'दृष्टिबाधित (Visually Impaired/Blind) ' },
            { text: 'अनुपस्थित/अनुत्तीर्ण', bold: true },
            { text: ' छात्र–छात्राओं की संख्या' },
          ],
          val: counts.blindAbsent || '00',
        },
        {
          num: '6.',
          segments: [
            { text: 'उत्प्रेषण (Sent-Up)/जाँच परीक्षा में ' },
            { text: 'उपस्थित स्वतन्त्र', bold: true },
            { text: ' (Private) छात्र–छात्राओं की संख्या' },
          ],
          val: counts.presentPrivate || '00',
        },
      ];

      rows.forEach((row) => {
        drawTrueUnicodeText(doc, row.num, leftX, y, {
          fontSizePt: rowPt,
          mono: true,
          align: 'left',
          color: COLOR_BLACK,
        });
        drawTrueUnicodeRichLine(doc, row.segments, leftX + 6.8, y, {
          fontSizePt: rowPt,
          defaultColor: COLOR_BLACK,
          maxWidthMm: labelMaxW,
        });
        drawTrueUnicodeText(doc, ':-', colonX, y, {
          fontSizePt: rowPt,
          align: 'center',
          color: COLOR_BLACK,
        });
        drawTrueUnicodeText(doc, row.val, valX, y, {
          fontSizePt: rowPt,
          bold: true,
          mono: true,
          align: 'center',
          color: COLOR_BLACK,
        });
        y += rowH;
      });

      // Bottom Total Row (10th)
      y += 2.6;
      drawTrueUnicodeText(doc, 'विद्यालय में पंजीकृत कुल छात्रों की संख्या:—', colonX + 3.5, y, {
        fontSizePt: 11,
        bold: true,
        align: 'right',
        color: COLOR_BLACK,
      });
      drawTrueUnicodeText(doc, totalStr, valX, y, {
        fontSizePt: 11.4,
        bold: true,
        mono: true,
        align: 'center',
        color: COLOR_BLACK,
      });
    }

    // Optional School Footer
    if (profile.envelopeShowSchoolFooter) {
      y += 5.8;
      doc.setDrawColor(140, 140, 140);
      doc.setLineWidth(0.25);
      doc.line(leftX, y - 3.2, outerMarginX + slipW - padX, y - 3.2);

      const codeText = effectiveSchoolCode
        ? `${isInter ? '+2 Code' : 'Code'}: ${effectiveSchoolCode}`
        : '';
      const codeReserveW = codeText
        ? measureTrueTextWidthMm(doc, codeText, { fontSizePt: 8.6, bold: true, mono: true }) + 4
        : 0;

      drawTrueUnicodeText(
        doc,
        `प्रेषक: ${profile.schoolNameHindi}, ${profile.blockDistrictHindi}`,
        leftX,
        y + 0.8,
        {
          fontSizePt: 9,
          bold: true,
          align: 'left',
          color: COLOR_BLACK,
          maxWidthMm: innerW - codeReserveW,
        }
      );

      if (codeText) {
        drawTrueUnicodeText(doc, codeText, outerMarginX + slipW - padX, y + 0.8, {
          fontSizePt: 8.6,
          bold: true,
          mono: true,
          align: 'right',
          color: COLOR_BLACK,
        });
      }
    }
  };

  const singleHeight = profile.envelopeShowSchoolFooter ? 110 : 102;

  if (copiesPerPage === 1) {
    drawSingleSlip(18, singleHeight);
  } else {
    drawSingleSlip(14, singleHeight);

    // Crisp Vector Dashed Cut Divider Line
    const midY = 14 + singleHeight + 17;
    const cutLabel = 'काटने की रेखा (Cut Here)';
    const cutLabelW = measureTrueTextWidthMm(doc, cutLabel, { fontSizePt: 8.5, bold: true });
    const gapHalf = cutLabelW / 2 + 4;

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.3);
    doc.setLineDashPattern([2.5, 1.8], 0);
    doc.line(12.5, midY, pageW / 2 - gapHalf, midY);
    doc.line(pageW / 2 + gapHalf, midY, pageW - 12.5, midY);
    doc.setLineDashPattern([], 0);

    drawTrueUnicodeText(doc, cutLabel, pageW / 2, midY + 1, {
      fontSizePt: 8.5,
      bold: true,
      align: 'center',
      color: COLOR_BLACK,
    });

    drawSingleSlip(midY + 17, singleHeight);
  }

  return doc;
}

export async function renderEnvelopeSlipPdfBytes(
  params: EnvelopeSlipPdfParams
): Promise<Uint8Array> {
  const doc = await buildEnvelopeSlipTrueTextPdf(params);
  return new Uint8Array(doc.output('arraybuffer'));
}

/**
 * Generates and downloads a single organized ZIP folder pack containing ALL PDF reports,
 * Excel registers, Attendance Sheets, Official Letter Pad PDFs, and Lifafa Paste Slips
 * for the selected class (12th Intermediate or 10th Matric).
 */
export async function downloadCompleteClassPackZip(options: CompletePackOptions): Promise<void> {
  const { classMode, records, onProgress } = options;
  const isInter = classMode === 'INTERMEDIATE';
  const targetExamType = isInter ? 'INTERMEDIATE (+2)' : 'MATRIC (10th)';

  const rawClassRecords = records.filter((r) => r.examType === targetExamType);
  if (rawClassRecords.length === 0) {
    throw new Error(`No ${isInter ? '12th Intermediate' : '10th Matric'} students available to bundle.`);
  }

  const classRecords = isInter ? sort12thRecordsByFaculty(rawClassRecords) : rawClassRecords;
  const profile = loadSavedProfile(classMode);

  // Resolve school metadata
  const detectedCode =
    options.schoolCode ||
    normalizeSchoolCode(classRecords[0]?.schoolCode, classRecords[0]?.rollCode) ||
    'ALL';
  const detectedName =
    options.schoolName || classRecords[0]?.schoolName || profile.schoolNameHindi || 'School';
  const effectiveSchoolCode =
    profile.headerSchoolCode.trim() || (detectedCode !== 'ALL' ? detectedCode : '');

  const dateStamp = new Date().toISOString().slice(0, 10);
  const classSlug = isInter ? '12th_Intermediate' : '10th_Matric';
  const safeCode = (detectedCode || 'ALL').replace(/[^A-Za-z0-9_-]/g, '');
  const rootFolderName = `BSEB_${classSlug}_${safeCode}_Complete_Pack`;

  const zip = new JSZip();
  const rootFolder = zip.folder(rootFolderName)!;
  const excelFolder = rootFolder.folder('01_Excel_Reports')!;
  const pdfFolder = rootFolder.folder('02_PDF_Reports')!;
  const attendanceFolder = rootFolder.folder('03_Attendance_Sheets')!;
  const letterFolder = rootFolder.folder('04_Letter_Pad_and_Lifafa')!;

  const manifestLines: string[] = [
    `====================================================================`,
    `BSEB COMPLETE SUBMISSION PACK — ${isInter ? 'INTERMEDIATE (12th)' : 'MATRIC (10th)'}`,
    `====================================================================`,
    `School Name  : ${profile.schoolNameHindi} (${detectedName})`,
    `School Code  : ${effectiveSchoolCode || 'ALL'}`,
    `Total Roster : ${classRecords.length} Students`,
    `Exam Years   : Annual ${profile.annualYear} / Sent-Up ${profile.sentUpYear}`,
    `Generated On : ${new Date().toLocaleString('en-IN')}`,
    ``,
    `INCLUDED FILES:`,
  ];

  // Load HarfBuzz + NotoSansDevanagari TTF fonts upfront so EVERY PDF in the pack emits 100% true vector text
  onProgress?.('Loading Hindi Vector Fonts...');
  await ensureDevanagariPdfReady();

  const annualYear = profile.annualYear || '2027';
  const sentUpYear = profile.sentUpYear || '2026';

  // 1. Capture ALL Excel Reports
  onProgress?.('Generating Excel Reports...');
  const excelFiles = runWithWorkbookCapture(() => {
    if (isInter) {
      exportToExcel(classRecords, {
        mode: 'BSEB_12TH_SENTUP',
        filenamePrefix: `01_12th_SentUp_Praptank_Panji_${safeCode}`,
        annualYear,
        sentUpYear,
      });
      exportAbsent12thExcel(classRecords, {
        filenamePrefix: `02_12th_Absent_NonSentUp_${safeCode}`,
        annualYear,
        sentUpYear,
      });
      exportVocational12thExcel(classRecords, {
        filenamePrefix: `03_12th_Vocational_${safeCode}`,
        annualYear,
        sentUpYear,
      });
      exportToExcel(classRecords, {
        mode: 'SLOT_WISE_DETAILED',
        filenamePrefix: `04_12th_Master_Register_${safeCode}`,
        annualYear,
        sentUpYear,
      });
    } else {
      exportToExcel(classRecords, {
        mode: 'BSEB_10TH_SENTUP',
        filenamePrefix: `01_10th_SentUp_Praptank_Panji_${safeCode}`,
        annualYear,
        sentUpYear,
      });
      exportAbsent10thExcel(classRecords, {
        filenamePrefix: `02_10th_Absent_NonSentUp_${safeCode}`,
        annualYear,
        sentUpYear,
      });
      exportVisuallyImpairedSentUp10thExcel(classRecords, {
        filenamePrefix: `03_10th_VisuallyImpaired_SentUp_${safeCode}`,
        annualYear,
        sentUpYear,
      });
      exportVisuallyImpairedAbsent10thExcel(classRecords, {
        filenamePrefix: `04_10th_VisuallyImpaired_Absent_${safeCode}`,
        annualYear,
        sentUpYear,
      });
      exportToExcel(classRecords, {
        mode: 'SLOT_WISE_DETAILED',
        filenamePrefix: `05_10th_Master_Register_${safeCode}`,
        annualYear,
        sentUpYear,
      });
    }
  });

  excelFiles.forEach((f) => {
    excelFolder.file(f.filename, f.bytes);
    manifestLines.push(`  [Excel]      01_Excel_Reports/${f.filename}`);
  });

  // 2. Capture ALL PDF Reports (True Vector Text)
  onProgress?.('Generating PDF Reports...');
  const pdfFiles = runWithPdfCapture(() => {
    if (isInter) {
      exportSentUp12thPdf(classRecords, `01_12th_SentUp_Praptank_Panji_${safeCode}`, {
        annualYear,
        sentUpYear,
      });
      exportAbsent12thPdf(classRecords, `02_12th_Absent_NonSentUp_${safeCode}`, {
        annualYear,
        sentUpYear,
      });
      exportVocational12thPdf(classRecords, `03_12th_Vocational_${safeCode}`, {
        annualYear,
        sentUpYear,
      });
      exportToPdfReport(classRecords, false, `04_12th_Master_Summary_${safeCode}`);
    } else {
      exportSentUp10thPdf(classRecords, `01_10th_SentUp_Praptank_Panji_${safeCode}`, {
        annualYear,
        sentUpYear,
      });
      exportAbsent10thPdf(classRecords, `02_10th_Absent_NonSentUp_${safeCode}`, {
        annualYear,
        sentUpYear,
      });
      exportVisuallyImpairedSentUp10thPdf(
        classRecords,
        `03_10th_VisuallyImpaired_SentUp_${safeCode}`,
        { annualYear, sentUpYear }
      );
      exportVisuallyImpairedAbsent10thPdf(
        classRecords,
        `04_10th_VisuallyImpaired_Absent_${safeCode}`,
        { annualYear, sentUpYear }
      );
      exportToPdfReport(classRecords, false, `05_10th_Master_Summary_${safeCode}`);
    }
  });

  pdfFiles.forEach((f) => {
    pdfFolder.file(f.filename, f.bytes);
    manifestLines.push(`  [PDF]        02_PDF_Reports/${f.filename}`);
  });

  // 3. Capture Attendance Sheets (PDF + Excel)
  onProgress?.('Generating Attendance Sheets...');
  const attendanceConfig = {
    examTitle: `BSEB SENT-UP / TEST EXAMINATION ${sentUpYear}`,
    examDate: dateStamp,
    sitting: '1st Sitting (09:30 AM – 12:45 PM)',
    classLabel: isInter ? 'Intermediate (+2 / 12th)' : 'Matric (10th)',
    facultyLabel: isInter ? 'ALL (Science → Arts → Commerce)' : 'ALL (Secondary)',
    subjectLabel: 'All Registered Students',
    schoolCode: effectiveSchoolCode,
    schoolName: detectedName,
    includePhoto: false,
    studentsPerPage: 25,
  };

  const attPdfFiles = runWithPdfCapture(() => {
    exportAttendanceSheetPdf(classRecords, attendanceConfig);
  });
  attPdfFiles.forEach((f) => {
    const cleanName = `${isInter ? '12th' : '10th'}_Attendance_Sheet_${safeCode}.pdf`;
    attendanceFolder.file(cleanName, f.bytes);
    manifestLines.push(`  [Attendance] 03_Attendance_Sheets/${cleanName}`);
  });

  const attExcelFiles = runWithWorkbookCapture(() => {
    exportAttendanceSheetExcel(classRecords, attendanceConfig);
  });
  attExcelFiles.forEach((f) => {
    const cleanName = `${isInter ? '12th' : '10th'}_Attendance_Sheet_${safeCode}.xlsx`;
    attendanceFolder.file(cleanName, f.bytes);
    manifestLines.push(`  [Attendance] 03_Attendance_Sheets/${cleanName}`);
  });

  // 4. Generate Official Hindi Letter Pad PDFs & Lifafa Paste Slip PDFs (100% True Vector Text)
  onProgress?.('Generating Letter Pad & Lifafa PDFs...');
  const letterPrefix = isInter ? '12th' : '10th';

  const letterWithHeaderBytes = await renderLetterPadPdfBytes({
    classMode,
    profile,
    records: classRecords,
    effectiveSchoolCode,
    withHeader: true,
  });
  const f1 = `01_${letterPrefix}_Letter_Pad_With_Header.pdf`;
  letterFolder.file(f1, letterWithHeaderBytes);
  manifestLines.push(`  [Letter Pad] 04_Letter_Pad_and_Lifafa/${f1}`);

  const letterPrePrintedBytes = await renderLetterPadPdfBytes({
    classMode,
    profile,
    records: classRecords,
    effectiveSchoolCode,
    withHeader: false,
  });
  const f2 = `02_${letterPrefix}_Letter_Pad_PrePrinted_Blank_Top.pdf`;
  letterFolder.file(f2, letterPrePrintedBytes);
  manifestLines.push(`  [Letter Pad] 04_Letter_Pad_and_Lifafa/${f2}`);

  const lifafa1Bytes = await renderEnvelopeSlipPdfBytes({
    classMode,
    profile,
    records: classRecords,
    effectiveSchoolCode,
    copiesPerPage: 1,
  });
  const f3 = `03_${letterPrefix}_Lifafa_Slip_1_Per_A4.pdf`;
  letterFolder.file(f3, lifafa1Bytes);
  manifestLines.push(`  [Lifafa]     04_Letter_Pad_and_Lifafa/${f3}`);

  const lifafa2Bytes = await renderEnvelopeSlipPdfBytes({
    classMode,
    profile,
    records: classRecords,
    effectiveSchoolCode,
    copiesPerPage: 2,
  });
  const f4 = `04_${letterPrefix}_Lifafa_Slip_2_Per_A4_Cut.pdf`;
  letterFolder.file(f4, lifafa2Bytes);
  manifestLines.push(`  [Lifafa]     04_Letter_Pad_and_Lifafa/${f4}`);

  rootFolder.file('README_INDEX.txt', manifestLines.join('\n'));

  // 5. Compress ZIP and Trigger Browser Download
  onProgress?.('Packaging ZIP Folder...');
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const zipFilename = `${rootFolderName}_${dateStamp}.zip`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = zipFilename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('bseb-report-download', {
        detail: {
          kind: 'ZIP',
          filename: zipFilename,
          schoolCode: effectiveSchoolCode,
          examType: isInter ? 'INTERMEDIATE (+2)' : 'MATRIC (10th)',
          count: classRecords.length,
        },
      })
    );
  }
}
