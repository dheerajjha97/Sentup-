import type { jsPDF } from 'jspdf';

type HarfBuzzModule = typeof import('harfbuzzjs');

interface LoadedFontAssets {
  hb: HarfBuzzModule;
  regularBytes: Uint8Array;
  boldBytes: Uint8Array;
  regularBase64: string;
  boldBase64: string;
  regularBlob: InstanceType<HarfBuzzModule['Blob']>;
  regularFace: InstanceType<HarfBuzzModule['Face']>;
  regularFont: InstanceType<HarfBuzzModule['Font']>;
  regularUpem: number;
  boldBlob: InstanceType<HarfBuzzModule['Blob']>;
  boldFace: InstanceType<HarfBuzzModule['Face']>;
  boldFont: InstanceType<HarfBuzzModule['Font']>;
  boldUpem: number;
}

interface JsPdfInternalFont {
  id: string;
  encoding?: string;
  metadata?: {
    rawData: Uint8Array;
    glyIdsUsed: number[];
    toUnicode: Record<number, number>;
    Unicode: { widths: Array<number | number[]> };
    cmap?: { unicode?: { codeMap?: Record<number, number> } };
    subset?: { encode: (...args: unknown[]) => Uint8Array };
    widthOfGlyph: (gid: number) => number;
  };
}

interface JsPdfInternalApi {
  scaleFactor: number;
  pageSize: { getHeight: () => number; getWidth: () => number };
  write: (str: string) => void;
}

const FONT_FAMILY_DEVA = 'NotoDeva';
const FONT_FILE_REG = 'NotoSansDevanagari-Regular.ttf';
const FONT_FILE_BOLD = 'NotoSansDevanagari-Bold.ttf';

let cachedAssets: LoadedFontAssets | null = null;
let loadingPromise: Promise<LoadedFontAssets | null> | null = null;

const registeredDocs = new WeakSet<jsPDF>();
const widthIndexedByFontObj = new WeakMap<object, Set<number>>();
const usedGlyphsByFontObj = new WeakMap<object, Set<number>>();

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

async function fetchFontBytes(relativeUrl: string, nodeRelativePath: string): Promise<Uint8Array> {
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const res = await fetch(relativeUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch font ${relativeUrl} (${res.status})`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }
  // Node.js environment (unit tests)
  const fsMod = await import(/* @vite-ignore */ 'node:fs');
  const pathMod = await import(/* @vite-ignore */ 'node:path');
  const fullPath = pathMod.resolve(process.cwd(), nodeRelativePath);
  return new Uint8Array(fsMod.readFileSync(fullPath));
}

export function isDevanagariPdfReady(): boolean {
  return cachedAssets !== null;
}

export async function ensureDevanagariPdfReady(): Promise<boolean> {
  if (cachedAssets) return true;
  if (!loadingPromise) {
    loadingPromise = (async () => {
      try {
        const [hb, regularBytes, boldBytes] = await Promise.all([
          import('harfbuzzjs'),
          fetchFontBytes(`/fonts/${FONT_FILE_REG}`, `public/fonts/${FONT_FILE_REG}`),
          fetchFontBytes(`/fonts/${FONT_FILE_BOLD}`, `public/fonts/${FONT_FILE_BOLD}`),
        ]);

        const regularBlob = new hb.Blob(regularBytes);
        const regularFace = new hb.Face(regularBlob);
        const regularFont = new hb.Font(regularFace);

        const boldBlob = new hb.Blob(boldBytes);
        const boldFace = new hb.Face(boldBlob);
        const boldFont = new hb.Font(boldFace);

        cachedAssets = {
          hb,
          regularBytes,
          boldBytes,
          regularBase64: uint8ToBase64(regularBytes),
          boldBase64: uint8ToBase64(boldBytes),
          regularBlob,
          regularFace,
          regularFont,
          regularUpem: regularFace.upem || 1000,
          boldBlob,
          boldFace,
          boldFont,
          boldUpem: boldFace.upem || 1000,
        };
        return cachedAssets;
      } catch (err) {
        console.warn('True-text Devanagari PDF font loader warning:', err);
        loadingPromise = null;
        return null;
      }
    })();
  }
  const result = await loadingPromise;
  return result !== null;
}

// Non-blocking background preload in browser so clicks are instant
if (typeof window !== 'undefined') {
  void ensureDevanagariPdfReady();
}

function patchDevanagariFontMetadata(doc: jsPDF, style: 'normal' | 'bold'): JsPdfInternalFont | null {
  doc.setFont(FONT_FAMILY_DEVA, style);
  const fontObj = (doc.getFont() as unknown) as JsPdfInternalFont;
  if (!fontObj?.metadata) return null;

  // Preserve exact original TTF GIDs so HarfBuzz GIDs map 1:1 with /CIDToGIDMap /Identity
  if (fontObj.metadata.subset) {
    const rawData = fontObj.metadata.rawData;
    fontObj.metadata.subset.encode = () => rawData;
  }

  // Seed /ToUnicode from the font's own Unicode cmap so single-codepoint glyphs extract cleanly
  const cmapEntries = fontObj.metadata.cmap?.unicode?.codeMap;
  if (cmapEntries && fontObj.metadata.toUnicode) {
    for (const [codePointStr, gid] of Object.entries(cmapEntries)) {
      const cp = Number(codePointStr);
      if (gid > 0 && cp > 0 && cp <= 0xffff && fontObj.metadata.toUnicode[gid] === undefined) {
        fontObj.metadata.toUnicode[gid] = cp;
      }
    }
  }

  return fontObj;
}

export function registerDevanagariFontsOnDoc(doc: jsPDF): boolean {
  if (!cachedAssets) return false;
  if (registeredDocs.has(doc)) return true;

  const prevFont = doc.getFont();
  doc.addFileToVFS(FONT_FILE_REG, cachedAssets.regularBase64);
  doc.addFont(FONT_FILE_REG, FONT_FAMILY_DEVA, 'normal', 'Identity-H');
  doc.addFileToVFS(FONT_FILE_BOLD, cachedAssets.boldBase64);
  doc.addFont(FONT_FILE_BOLD, FONT_FAMILY_DEVA, 'bold', 'Identity-H');

  patchDevanagariFontMetadata(doc, 'normal');
  patchDevanagariFontMetadata(doc, 'bold');

  registeredDocs.add(doc);
  if (prevFont?.fontName) {
    doc.setFont(prevFont.fontName, prevFont.fontStyle || 'normal');
  }
  return true;
}

export interface ScriptRun {
  script: 'deva' | 'latin';
  text: string;
}

// Characters natively present and best shaped inside NotoSansDevanagari (Devanagari block + dashes/joiners)
const DEVA_CHAR_RE = /[\u0900-\u097F\u200C\u200D\u2013\u2014]/;

export function containsDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

/**
 * Splits a mixed Hindi + English string into clean script runs so Devanagari runs are shaped
 * via HarfBuzz (NotoSansDevanagari TTF) and ASCII/Latin runs use built-in vector Helvetica/Courier.
 */
export function splitScriptRuns(text: string): ScriptRun[] {
  if (!text) return [];
  const runs: ScriptRun[] = [];
  let currentScript: 'deva' | 'latin' | null = null;
  let buf = '';

  const flush = () => {
    if (buf && currentScript) {
      runs.push({ script: currentScript, text: buf });
      buf = '';
    }
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') {
      // Keep spaces attached to the active run (or default to latin if leading)
      if (!currentScript) {
        currentScript = 'latin';
      }
      buf += ch;
      continue;
    }

    const isDeva = DEVA_CHAR_RE.test(ch);
    const nextScript: 'deva' | 'latin' = isDeva ? 'deva' : 'latin';
    if (currentScript && currentScript !== nextScript) {
      flush();
    }
    currentScript = nextScript;
    buf += ch;
  }
  flush();

  return runs;
}

interface ShapedRun {
  infos: Array<{ codepoint: number; cluster: number }>;
  positions: Array<{ xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }>;
  totalAdvanceUnits: number;
  upem: number;
}

function shapeDevanagariRun(text: string, bold: boolean): ShapedRun | null {
  if (!cachedAssets) return null;
  const { hb } = cachedAssets;
  const hbFont = bold ? cachedAssets.boldFont : cachedAssets.regularFont;
  const upem = bold ? cachedAssets.boldUpem : cachedAssets.regularUpem;

  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(hbFont, buffer);

  const rawInfos = buffer.getGlyphInfos();
  const rawPositions = buffer.getGlyphPositions();
  const infos: ShapedRun['infos'] = [];
  const positions: ShapedRun['positions'] = [];
  let totalAdvanceUnits = 0;

  for (let i = 0; i < rawInfos.length; i++) {
    infos.push({
      codepoint: rawInfos[i].codepoint,
      cluster: rawInfos[i].cluster,
    });
    positions.push({
      xAdvance: rawPositions[i].xAdvance,
      yAdvance: rawPositions[i].yAdvance,
      xOffset: rawPositions[i].xOffset,
      yOffset: rawPositions[i].yOffset,
    });
    totalAdvanceUnits += rawPositions[i].xAdvance;
  }

  return { infos, positions, totalAdvanceUnits, upem };
}

function encodeUtf16BeHex(text: string): string {
  let out = 'FEFF';
  for (let i = 0; i < text.length; i++) {
    out += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  }
  return out;
}

function sanitizeForWinAnsi(text: string): string {
  // Replace non-WinAnsi characters that occasionally slip into Latin runs
  return text
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2702/g, '')
    .replace(/[\u0900-\u097F]/g, '');
}

export interface TrueTextDrawOptions {
  fontSizePt: number;
  bold?: boolean;
  mono?: boolean;
  align?: 'left' | 'center' | 'right';
  color?: [number, number, number];
  maxWidthMm?: number;
  underline?: boolean;
}

const PT_TO_MM = 25.4 / 72;

export function measureTrueTextWidthMm(
  doc: jsPDF,
  text: string,
  options: { fontSizePt: number; bold?: boolean; mono?: boolean }
): number {
  const { fontSizePt, bold = false, mono = false } = options;
  if (!text) return 0;

  const latinFamily = mono ? 'courier' : 'helvetica';
  if (!cachedAssets || !containsDevanagari(text)) {
    doc.setFont(latinFamily, bold ? 'bold' : 'normal');
    doc.setFontSize(fontSizePt);
    return doc.getTextWidth(sanitizeForWinAnsi(text));
  }

  const runs = splitScriptRuns(text);
  let totalMm = 0;
  for (const run of runs) {
    if (run.script === 'deva') {
      const shaped = shapeDevanagariRun(run.text, bold);
      if (shaped) {
        totalMm += (shaped.totalAdvanceUnits / shaped.upem) * fontSizePt * PT_TO_MM;
      }
    } else {
      doc.setFont(latinFamily, bold ? 'bold' : 'normal');
      doc.setFontSize(fontSizePt);
      totalMm += doc.getTextWidth(sanitizeForWinAnsi(run.text));
    }
  }
  return totalMm;
}

function emitDevanagariRun(
  doc: jsPDF,
  text: string,
  xMm: number,
  yMm: number,
  fontSizePt: number,
  bold: boolean,
  color: [number, number, number]
): number {
  const shaped = shapeDevanagariRun(text, bold);
  if (!shaped || shaped.infos.length === 0) return 0;

  doc.setFont(FONT_FAMILY_DEVA, bold ? 'bold' : 'normal');
  const fontObj = (doc.getFont() as unknown) as JsPdfInternalFont;
  if (!fontObj?.metadata) return 0;

  let usedSet = usedGlyphsByFontObj.get(fontObj);
  if (!usedSet) {
    usedSet = new Set<number>(fontObj.metadata.glyIdsUsed);
    usedGlyphsByFontObj.set(fontObj, usedSet);
  }

  let widthIndexed = widthIndexedByFontObj.get(fontObj);
  if (!widthIndexed) {
    widthIndexed = new Set<number>();
    const wArr = fontObj.metadata.Unicode.widths;
    for (let i = 0; i < wArr.length; i += 2) {
      if (typeof wArr[i] === 'number') widthIndexed.add(wArr[i] as number);
    }
    widthIndexedByFontObj.set(fontObj, widthIndexed);
  }

  const internal = (doc.internal as unknown) as JsPdfInternalApi;
  const k = internal.scaleFactor;
  const pageHeightPt = internal.pageSize.getHeight() * k;

  let penXPt = xMm * k;
  let penYPt = pageHeightPt - yMm * k;
  const r = (color[0] / 255).toFixed(4);
  const g = (color[1] / 255).toFixed(4);
  const b = (color[2] / 255).toFixed(4);

  const cmds: string[] = [
    'BT',
    `/${fontObj.id} ${fontSizePt.toFixed(3)} Tf`,
    `${r} ${g} ${b} rg`,
  ];

  const widths = fontObj.metadata.Unicode.widths;
  const toUnicode = fontObj.metadata.toUnicode;

  for (let i = 0; i < shaped.infos.length; i++) {
    const gid = shaped.infos[i].codepoint;
    const pos = shaped.positions[i];
    const clusterIdx = shaped.infos[i].cluster;

    if (!usedSet.has(gid)) {
      usedSet.add(gid);
      fontObj.metadata.glyIdsUsed.push(gid);
    }
    if (toUnicode[gid] === undefined) {
      const codeUnit = text.charCodeAt(clusterIdx);
      if (codeUnit > 0 && codeUnit <= 0xffff) {
        toUnicode[gid] = codeUnit;
      }
    }
    if (!widthIndexed.has(gid)) {
      widthIndexed.add(gid);
      widths.push(gid, [Math.round(fontObj.metadata.widthOfGlyph(gid))]);
    }

    const gx = penXPt + (pos.xOffset / shaped.upem) * fontSizePt;
    const gy = penYPt + (pos.yOffset / shaped.upem) * fontSizePt;
    const hex = gid.toString(16).padStart(4, '0');
    cmds.push(`1 0 0 1 ${gx.toFixed(3)} ${gy.toFixed(3)} Tm <${hex}> Tj`);

    penXPt += (pos.xAdvance / shaped.upem) * fontSizePt;
    penYPt += (pos.yAdvance / shaped.upem) * fontSizePt;
  }

  cmds.push('ET');
  internal.write(cmds.join('\n'));

  return (shaped.totalAdvanceUnits / shaped.upem) * fontSizePt * PT_TO_MM;
}

/**
 * Draws mixed Devanagari (Hindi) + English text directly as crisp, selectable, searchable
 * TRUE VECTOR PDF TEXT using embedded NotoSansDevanagari + HarfBuzz OpenType shaping + /ActualText.
 * Zero canvas rasterization or PNG images.
 */
export function drawTrueUnicodeText(
  doc: jsPDF,
  text: string,
  xMm: number,
  yMm: number,
  options: TrueTextDrawOptions
): number {
  const {
    bold = false,
    mono = false,
    align = 'left',
    color = [0, 0, 0],
    maxWidthMm,
    underline = false,
  } = options;
  let fontSizePt = options.fontSizePt;

  if (!text) return 0;

  const latinFamily = mono ? 'courier' : 'helvetica';
  const hasDeva = containsDevanagari(text);

  if (hasDeva) {
    registerDevanagariFontsOnDoc(doc);
  }

  let measuredWidthMm = measureTrueTextWidthMm(doc, text, { fontSizePt, bold, mono });
  if (maxWidthMm && maxWidthMm > 0 && measuredWidthMm > maxWidthMm) {
    fontSizePt = Math.max(4.5, fontSizePt * (maxWidthMm / measuredWidthMm));
    measuredWidthMm = measureTrueTextWidthMm(doc, text, { fontSizePt, bold, mono });
  }

  let cursorXMm = xMm;
  if (align === 'center') {
    cursorXMm = xMm - measuredWidthMm / 2;
  } else if (align === 'right') {
    cursorXMm = xMm - measuredWidthMm;
  }

  const startXMm = cursorXMm;

  if (!hasDeva || !cachedAssets) {
    doc.setFont(latinFamily, bold ? 'bold' : 'normal');
    doc.setFontSize(fontSizePt);
    doc.setTextColor(color[0], color[1], color[2]);
    doc.text(sanitizeForWinAnsi(text), cursorXMm, yMm);
  } else {
    const internal = (doc.internal as unknown) as JsPdfInternalApi;
    const actualTextHex = encodeUtf16BeHex(text);
    internal.write(`/Span << /ActualText <${actualTextHex}> >> BDC`);

    const runs = splitScriptRuns(text);
    for (const run of runs) {
      if (run.script === 'deva') {
        const advMm = emitDevanagariRun(doc, run.text, cursorXMm, yMm, fontSizePt, bold, color);
        cursorXMm += advMm;
      } else {
        const safeLatin = sanitizeForWinAnsi(run.text);
        if (safeLatin) {
          doc.setFont(latinFamily, bold ? 'bold' : 'normal');
          doc.setFontSize(fontSizePt);
          doc.setTextColor(color[0], color[1], color[2]);
          doc.text(safeLatin, cursorXMm, yMm);
          cursorXMm += doc.getTextWidth(safeLatin);
        }
      }
    }

    internal.write('EMC');
  }

  if (underline && measuredWidthMm > 0) {
    doc.setDrawColor(color[0], color[1], color[2]);
    doc.setLineWidth(0.25);
    doc.line(startXMm, yMm + 0.9, startXMm + measuredWidthMm, yMm + 0.9);
  }

  // Restore clean standard font state so subsequent jsPDF / autoTable calls stay predictable
  doc.setFont('helvetica', 'normal');
  return measuredWidthMm;
}

export interface RichTrueTextSegment {
  text: string;
  bold?: boolean;
  mono?: boolean;
  color?: [number, number, number];
}

export function drawTrueUnicodeRichLine(
  doc: jsPDF,
  segments: RichTrueTextSegment[],
  xMm: number,
  yMm: number,
  options: { fontSizePt: number; defaultColor?: [number, number, number]; maxWidthMm?: number }
): number {
  const { defaultColor = [0, 0, 0], maxWidthMm } = options;
  let fontSizePt = options.fontSizePt;

  const fullText = segments.map((s) => s.text).join('');
  if (containsDevanagari(fullText)) {
    registerDevanagariFontsOnDoc(doc);
  }

  const measureAll = (pt: number) =>
    segments.reduce(
      (sum, seg) =>
        sum +
        measureTrueTextWidthMm(doc, seg.text, {
          fontSizePt: pt,
          bold: Boolean(seg.bold),
          mono: Boolean(seg.mono),
        }),
      0
    );

  let totalMm = measureAll(fontSizePt);
  if (maxWidthMm && maxWidthMm > 0 && totalMm > maxWidthMm) {
    fontSizePt = Math.max(5.5, fontSizePt * (maxWidthMm / totalMm));
    totalMm = measureAll(fontSizePt);
  }

  let cursorX = xMm;
  for (const seg of segments) {
    const w = drawTrueUnicodeText(doc, seg.text, cursorX, yMm, {
      fontSizePt,
      bold: Boolean(seg.bold),
      mono: Boolean(seg.mono),
      color: seg.color || defaultColor,
      align: 'left',
    });
    cursorX += w;
  }

  return totalMm;
}

export function drawTrueUnicodeWrappedParagraph(
  doc: jsPDF,
  text: string,
  xMm: number,
  yMm: number,
  maxWidthMm: number,
  lineHeightMm: number,
  options: {
    fontSizePt: number;
    bold?: boolean;
    firstLineIndentMm?: number;
    color?: [number, number, number];
  }
): number {
  const { fontSizePt, bold = false, firstLineIndentMm = 0, color = [0, 0, 0] } = options;
  if (containsDevanagari(text)) {
    registerDevanagariFontsOnDoc(doc);
  }

  const words = text.split(/\s+/).filter(Boolean);
  let line = '';
  let currentY = yMm;
  let isFirstLine = true;

  for (let i = 0; i < words.length; i++) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    const allowedW = isFirstLine ? maxWidthMm - firstLineIndentMm : maxWidthMm;
    const testW = measureTrueTextWidthMm(doc, testLine, { fontSizePt, bold });
    if (testW > allowedW && line) {
      drawTrueUnicodeText(doc, line, isFirstLine ? xMm + firstLineIndentMm : xMm, currentY, {
        fontSizePt,
        bold,
        color,
        align: 'left',
      });
      line = words[i];
      currentY += lineHeightMm;
      isFirstLine = false;
    } else {
      line = testLine;
    }
  }

  if (line) {
    drawTrueUnicodeText(doc, line, isFirstLine ? xMm + firstLineIndentMm : xMm, currentY, {
      fontSizePt,
      bold,
      color,
      align: 'left',
    });
    currentY += lineHeightMm;
  }

  return currentY;
}
