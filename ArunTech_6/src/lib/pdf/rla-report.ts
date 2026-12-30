// ─── RLA (Remaining Life Assessment) report PDF generation ───
// Fifth main category, independent generator — the Piping / Vessel / Tank
// generator (pipeline-report.ts) and the Metro generator (metro-report.ts)
// are NOT modified.
//
// PAGE STRUCTURE (mirrors the editor's page-by-page wizard exactly):
//   1. Cover page — ArunTech logo LEFT, company name + report title
//      CENTERED, client logo RIGHT (same arrangement as the other reports),
//      the framed main image and the three sign-off boxes anchored at the
//      bottom. Deliberately NO report information table (client decision).
//   2. Table of Contents — generated automatically from the sections that
//      are actually included; page numbers are EXACT (two-pass generation,
//      the same architecture pipeline-report.ts uses).
//   3. Result, Observation and Summary (rich text through the shared RT1
//      engine) and the Remanent Life Summary heading — in this order.
//   4. Remanent Life Calculation — always on its own fresh page: the main
//      heading plus the seven client-specified subheadings (headings only).
//   5+ Drawing attachments — ONE drawing per page: editable heading ABOVE
//      the drawing, editable caption BELOW it, image fitted with its aspect
//      ratio preserved (never stretched or cropped).
//
// Excluded sections (enabled=false) and drawings never reach the PDF — and
// therefore never reach the Table of Contents either. Empty rich sections
// stay hidden (same as the other report families); heading-only sections
// always print. No unnecessary blank pages are emitted: page 3 exists only
// when at least one of its sections prints.
import PDFDocument from "pdfkit";
import type PDFKit from "pdfkit";
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { PassThrough } from "stream";
import { db } from "@/lib/db";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "../reviewed-by";
import {
  FONT_REGULAR,
  FONT_BOLD,
  FONT_ITALIC,
  MARGIN,
  loadEmbeddableImage,
  imageSize,
  fitInside,
  TABLE_FONT_BOLD,
  TABLE_FONT_REGULAR,
  wrapPdfCellLines,
  parseRt1Meta,
  // Shared rich-text engine (narrative sections) — the SAME layout and
  // drawing code the Piping / Vessel / Tank reports use for their rich-text
  // fields, so fonts, colours, highlights and justification behave
  // identically.
  parseRt1,
  sanitizeRt1Segs,
  drawRichBlock,
  richBlockHeight,
  // Shared photo-gallery cell (six-per-page 2×3 grid) — reused by the
  // Pipeline Corroded Portion photographs so the look matches every other
  // report's gallery exactly.
  drawPhotoCell,
  // Shared poppler rasterizer — uploaded PDF certificates are printed one
  // output page per source page, exactly like the Tank RLA certification
  // pages.
  rasterizePdfPages,
  type PdfRtSeg,
} from "./pipeline-report";
import type { ReportPhoto } from "@prisma/client";
import { drawCommonSignOff, commonSignOffHeight, type SignOffRole } from "./signoff";
// Dynamic cover logos (client correction) — the SELECTED PROVIDER logo on
// the LEFT (admin-managed provider record joined server-side) and the
// SELECTED CLIENT logo on the RIGHT (uploaded logoPath first, then the
// normalized-name map). No fixed TQ/TUV asset and no default logo can
// appear: a report without a selection prints an empty placeholder box,
// exactly like the Tank RLA / Vessel RLA covers.
import { resolveClientLogo, CLIENT_LOGO_DIR } from "@/lib/client-logo-mapping";
import { resolveProviderLogoPath } from "@/lib/provider-logos";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  fmtReportDateDMY,
} from "@/lib/report-frontpage";
import {
  RLA_REPORT_TITLE,
  RLA_SECTION_TITLES,
  RLA_CALC_KEYS,
  RLA_CALC_LABELS,
  RLA_TECH_CATEGORIES,
  RLA_TECH_CATEGORY_LABELS,
  normalizeRlaFormState,
  buildRlaSectionPlan,
  utAverage,
  type RlaFormState,
  type RlaSectionPlanEntry,
  type RlaDrawing,
  type RlaPhoto,
  type RlaTechRow,
} from "@/lib/rla-form";
import {
  computeRla,
  derivedRlaIntervals,
  fmt,
  lengthToMm,
  RLA_HEAD_LABEL,
  RLA_HEAD_CLAUSE,
  type RlaCalcResult,
  type RlaCalcStep,
  type RlaComponentResult,
} from "@/lib/rla-calculations";
import {
  computePipingEntry,
  pipingEntryHasValue,
  PIPING_PARAM_ROWS,
  PIPING_LIFE_ROWS,
  pipingNotationFor,
} from "@/lib/rla-piping-calc";
import { resolveStoredFile } from "@/lib/storage-paths";

type Doc = PDFKit.PDFDocument;

const PAGE_W = 595.28; // A4 portrait — same as every other report
const PAGE_H = 841.89;
// Printable bottom: everything must end above the page number (same
// limit the other report families use).
const CONTENT_BOTTOM = PAGE_H - 62;

// ── Landscape geometry — the Remaining Life Calculation tables turn the
//    A4 sheet sideways so the fixed parameter rows plus the schedule
//    columns keep readable widths (the client layout rule: a too-wide
//    table is handled by the page layout, NEVER compressed or misaligned). ──
const LAND_PAGE_W = PAGE_H;
const LAND_PAGE_H = PAGE_W;
const LAND_USABLE_W = LAND_PAGE_W - 2 * MARGIN;
const LAND_CONTENT_BOTTOM = LAND_PAGE_H - 62;

function drawLandscapeFooter(doc: Doc, pageNo: number) {
  doc.fontSize(7).fillColor("#666").font(FONT_REGULAR);
  const footerText = `Page ${pageNo}`;
  const footerW = doc.widthOfString(footerText);
  const footerX = MARGIN + (LAND_PAGE_W - 2 * MARGIN - footerW) / 2;
  doc.text(footerText, footerX, LAND_PAGE_H - 18, { lineBreak: false });
  doc.fillColor("#000");
}

const LOGO_BOX_W = 100; // FRONT_LOGO_BOX_PORTRAIT — shared first-page boxes
const LOGO_BOX_H = 75;

// ── Body typography — identical to the other report families ──
// 14 pt is pipeline-report's section-heading size (FONT_SIZE_SUB); 13 is
// its TOC main-row size; 12 is its body size (FONT_SIZE_BODY). Rich bodies
// use the same 1.28 line-height multiple.
const FONT_SIZE_SECTION = 14;
const FONT_SIZE_TOC_MAIN = 13;
const FONT_SIZE_BODY = 12.5;
const RICH_LINE_H = FONT_SIZE_BODY * 1.28;
const USABLE_W = PAGE_W - 2 * MARGIN;

// ── RLA Tank matched typography (pipeline-report.ts constants) — the RLA
//    Piping report reproduces the Tank RLA heading scale, table font and
//    table border palette exactly (first page to conclusion and the final
//    certificate pages). ──
/** Page-header / cover title — the Tank RLA title pattern with the piping
 *  equipment ("Piping Remaining Life Assessment Report"). */
const RLA_REPORT_TITLE_PIPING = "Piping Remaining Life Assessment Report";
const FONT_SIZE_MAIN = 16;          // main section headings ("1. API 570 …")
const FONT_SIZE_SUB = 14;           // subsection headings ("1.1 …")
const TANK_TABLE_FONT = 13.5;       // every Tank-style bordered table
const DPT_LINE_H = 15;              // Tank table line height
const DPT_LABEL_BG = "#f1f4f9";     // Tank header/label cell fill
const TABLE_OUTER_BORDER = "#374151";
const TABLE_INNER_BORDER = "#9ca3af";
// Shared page header band height (logo box 75 + 10 gap below) — every
// portrait page starts its content below the Tank-style header band.
const PAGE_HEADER_BAND_H = LOGO_BOX_H + 10;
/** Content top on a portrait page that carries the page header. */
const HEADER_CONTENT_TOP = MARGIN + PAGE_HEADER_BAND_H;

// ── Table of Contents entries (collected during the first render pass) ──
interface RlaTocEntry {
  num: string;   // "1", "2.1", "3.2.1", …
  title: string;
  page: number;  // absolute page number where the heading is drawn
  level: 0 | 1 | 2;
}

// Fixed TOC row rhythm by level — never shrunk to force the index onto one
// page: when the entries do not fit, the index simply continues onto the
// next page (client pagination rule).
const TOC_ROW_H: Record<0 | 1 | 2, number> = { 0: 30, 1: 24, 2: 21 };
const TOC_FONT: Record<0 | 1 | 2, number> = { 0: FONT_SIZE_TOC_MAIN, 1: 12, 2: 11.5 };
const TOC_INDENT: Record<0 | 1 | 2, number> = { 0: 0, 1: 18, 2: 36 };

/** How many TOC pages the given entries need at the fixed row heights. */
function tocPagesNeeded(entries: RlaTocEntry[]): number {
  if (entries.length === 0) return 1;
  const titleH = 60; // "TABLE OF CONTENTS" + rule + gap (first page only)
  const contHeaderH = 26; // "(continued)" header on follow-up pages
  let pages = 1;
  let y = HEADER_CONTENT_TOP + titleH;
  for (const e of entries) {
    const h = TOC_ROW_H[e.level];
    if (y + h > CONTENT_BOTTOM) {
      pages += 1;
      y = HEADER_CONTENT_TOP + contHeaderH;
    }
    y += h;
  }
  return pages;
}

function drawFooter(doc: Doc, pageNo: number) {
  // Page number only, same style as the other reports. Drawn WITHOUT a
  // width — pdfkit's LineWrapper would otherwise see the y position below
  // the printable bottom and push the footer onto a phantom extra page
  // (the same trap pipeline-report.ts documents).
  doc.fontSize(7).fillColor("#666").font(FONT_REGULAR);
  const footerText = `Page ${pageNo}`;
  const footerW = doc.widthOfString(footerText);
  const footerX = MARGIN + (PAGE_W - 2 * MARGIN - footerW) / 2;
  doc.text(footerText, footerX, PAGE_H - 18, { lineBreak: false });
  doc.fillColor("#000");
}

/** The Tank RLA page header band — reproduced exactly from the pipeline
 *  report generator's drawPageHeader for the RLA family: the selected
 *  PROVIDER's logo on the LEFT (placeholder box when none), the selected
 *  CLIENT's logo on the RIGHT, and between them the centred company name
 *  (blue), the "Remaining Life Assessment" equipment heading and the report
 *  title. Returns the y where the page content starts. */
function drawRlaPageHeader(
  doc: Doc,
  providerLogoPath: string | null,
  providerName: string,
  clientLogoPath: string | null,
  clientName: string,
  topY: number,
): number {
  const hPad = 5;
  const centerX = MARGIN + LOGO_BOX_W + hPad;
  const centerW = PAGE_W - 2 * MARGIN - 2 * (LOGO_BOX_W + hPad);
  // Order per the Tank spec: company name, equipment heading, report title.
  doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
  doc.text(REPORT_COMPANY_NAME, centerX, topY + 12, { width: centerW, align: "center" });
  doc.fillColor("#000");
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#1f2937");
  doc.text("Remaining Life Assessment", centerX, topY + 31, { width: centerW, align: "center" });
  doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
  doc.text(RLA_REPORT_TITLE_PIPING, centerX, topY + 48, { width: centerW, align: "center" });
  doc.fillColor("#000");
  drawLogoInBox(
    doc, providerLogoPath, MARGIN, topY, LOGO_BOX_W, LOGO_BOX_H,
    `${providerName || "Provider"}\nProvider Logo`,
  );
  const clientShort = clientName.length > 28 ? clientName.slice(0, 28) : clientName;
  drawLogoInBox(
    doc, clientLogoPath, PAGE_W - MARGIN - LOGO_BOX_W, topY, LOGO_BOX_W, LOGO_BOX_H,
    `${clientShort}\nClient Logo`,
  );
  return topY + PAGE_HEADER_BAND_H;
}

function registerFonts(doc: Doc) {
  // Same Calibri faces (metric-compatible Carlito TTFs) as the other
  // report generators.
  const cdir = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts");
  if (existsSync(join(cdir, "Carlito-Regular.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
  if (existsSync(join(cdir, "Carlito-Bold.ttf"))) doc.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
  if (existsSync(join(cdir, "Carlito-Italic.ttf"))) doc.registerFont("Calibri-Italic", join(cdir, "Carlito-Italic.ttf"));
  if (existsSync(join(cdir, "Carlito-BoldItalic.ttf"))) doc.registerFont("Calibri-BoldItalic", join(cdir, "Carlito-BoldItalic.ttf"));
}

/** Draw a logo fitted inside a fixed box, aspect ratio preserved, centered
    (object-fit: contain) — mirrors drawLogoInBox in pipeline-report.ts. */
function drawLogoInBox(
  doc: Doc,
  logoPath: string | null,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  fallbackText: string,
) {
  const hasLogo = Boolean(logoPath && existsSync(logoPath));
  if (!hasLogo) doc.rect(boxX, boxY, boxW, boxH).stroke("#ddd");
  if (hasLogo && logoPath) {
    try {
      const buf = readFileSync(logoPath);
      const dims = imageSize(buf, doc);
      if (dims.w > 0 && dims.h > 0) {
        const availW = boxW * 0.92;
        const availH = boxH * 0.88;
        const ratio = Math.min(availW / dims.w, availH / dims.h);
        const drawW = dims.w * ratio;
        const drawH = dims.h * ratio;
        doc.image(buf, boxX + (boxW - drawW) / 2, boxY + (boxH - drawH) / 2, {
          width: drawW,
          height: drawH,
        });
      } else {
        doc.image(buf, boxX + 4, boxY + 4, { fit: [boxW - 8, boxH - 8], align: "center", valign: "center" });
      }
    } catch {
      doc.fontSize(7).fillColor("#999").font(FONT_REGULAR);
      doc.text(fallbackText, boxX, boxY + (boxH - 14) / 2, { width: boxW, align: "center" });
    }
  } else {
    doc.fontSize(7).fillColor("#999").font(FONT_REGULAR);
    doc.text(fallbackText, boxX, boxY + (boxH - 14) / 2, { width: boxW, align: "center" });
  }
  doc.fillColor("#000");
}

// ─── Table of Contents pages (page 2, continuing onto the next page(s))
//     whenever the entries do not fit — the row heights and font sizes are
//     NEVER shrunk to squeeze the index onto one page) ───
// `reservedPages` is the count computed by tocPagesNeeded(); every pass
// reserves exactly that many pages so body page numbers are final. Pass 1
// (tocData = null) draws the reserved pages with their headers only; pass 2
// fills in the collected entries with their exact page numbers. Level 0
// rows are bold, dotted leaders run to the right-aligned page number,
// sub-entries indent. `newPage` is the caller's addRlaPage (footer + pageNo
// stay in sync); it returns the top y of the fresh page.
function drawTocPages(
  doc: Doc,
  tocData: RlaTocEntry[] | null,
  firstTopY: number,
  reservedPages: number,
  newPage: () => number,
): number {
  const entries = tocData ?? [];
  const contHeaderH = 26;
  let pagesDrawn = 0;
  let idx = 0;
  let y = firstTopY;
  while (pagesDrawn < Math.max(1, reservedPages)) {
    const first = pagesDrawn === 0;
    if (!first) y = newPage();
    if (first) {
      doc.font(FONT_BOLD).fontSize(16).fillColor("#000");
      doc.text("TABLE OF CONTENTS", MARGIN, y + 14, { width: USABLE_W });
      y += 44;
      // CLIENT REQUEST (global formatting): no rule under the ToC heading.
      y += 16; // first entry lands at MARGIN + 60 (matches tocPagesNeeded)
    } else {
      doc.font(FONT_BOLD).fontSize(11).fillColor("#000");
      doc.text("TABLE OF CONTENTS — continued", MARGIN, y + 6, { width: USABLE_W });
      y += 20;
      // CLIENT REQUEST (global formatting): no rule under the continued
      // ToC heading either.
      y += 6; // continuation header totals 26 pt (matches tocPagesNeeded)
    }
    pagesDrawn += 1;
    if (entries.length === 0) continue;
    for (; idx < entries.length; idx += 1) {
      const e = entries[idx];
      const rowH = TOC_ROW_H[e.level];
      if (y + rowH > CONTENT_BOTTOM) break;
      const indent = TOC_INDENT[e.level];
      const labelX = MARGIN + indent;
      // Tank numbering shapes: main "N. Title" (dot), subs "N.x Title"
      // (no trailing dot).
      const label = e.level === 0 ? `${e.num}. ${e.title}` : `${e.num} ${e.title}`;
      const pageStr = String(e.page);
      const pageStrW = doc.widthOfString(pageStr);
      // Manual truncation keeps every entry on one line (drawing without
      // `width` avoids pdfkit's LineWrapper and any phantom page breaks).
      const maxLabelW = PAGE_W - MARGIN - labelX - pageStrW - 30;
      let label2 = label;
      if (doc.widthOfString(label2) > maxLabelW) {
        const keep = Math.floor((maxLabelW / Math.max(1, doc.widthOfString(label2))) * label2.length);
        label2 = label2.slice(0, Math.max(1, keep - 1)) + "…";
      }
      doc.font(e.level === 0 ? FONT_BOLD : FONT_REGULAR).fontSize(TOC_FONT[e.level]).fillColor("#000");
      doc.text(label2, labelX, y, { lineBreak: false });
      // Dotted leader between the title and the right-aligned page number.
      const dotStart = labelX + doc.widthOfString(label2) + 6;
      const dotEnd = PAGE_W - MARGIN - pageStrW - 6;
      if (dotEnd > dotStart + 8) {
        doc.font(FONT_REGULAR).fontSize(TOC_FONT[e.level] - 1).fillColor("#9ca3af");
        const dot = " .";
        const dotW = doc.widthOfString(dot);
        for (let dx = dotStart; dx + dotW < dotEnd; dx += dotW) {
          doc.text(dot, dx, y + 1, { lineBreak: false });
        }
        doc.fillColor("#000");
      }
      doc.font(e.level === 0 ? FONT_BOLD : FONT_REGULAR).fontSize(TOC_FONT[e.level]).fillColor("#000");
      doc.text(pageStr, PAGE_W - MARGIN - pageStrW, y, { lineBreak: false });
      y += rowH;
    }
  }
  doc.fillColor("#000");
  return pagesDrawn;
}

// ─── One drawing per page: editable heading ABOVE, caption BELOW ───
// Returns the bottom-most y the page content reached, so the caller's flow
// cursor knows the page is USED (the corroded-portion photo pages that
// follow each drawing must start on a fresh sheet, never overlap it).
function drawDrawingPage(doc: Doc, drawing: RlaDrawing, buf: Buffer): number {
  const contentTop = MARGIN;
  // Heading at the TOP of the page (auto "Drawing N" or the custom title).
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
  const headingText = drawing.heading.trim() || "Drawing";
  doc.text(headingText, MARGIN, contentTop, { width: USABLE_W });
  const headingH = doc.heightOfString(headingText, { width: USABLE_W });
  doc.fillColor("#000");

  const caption = drawing.caption.trim();
  // Reserve caption space so the drawing never pushes its own caption off
  // the page ("caption directly below the drawing").
  doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
  const capH = caption ? doc.heightOfString(caption, { width: USABLE_W }) : 0;

  const availTop = contentTop + headingH + 8;
  const availH = CONTENT_BOTTOM - availTop - (caption ? capH + 8 : 0);
  const dims = imageSize(buf, doc);
  const fit = dims.w > 0 && dims.h > 0
    ? fitInside(dims.w, dims.h, USABLE_W - 12, Math.max(60, availH - 12))
    : { w: 0, h: 0 };
  if (fit.w > 0) {
    const frameW = fit.w + 12;
    const frameH = fit.h + 12;
    // Vertically center the framed drawing in the space under the heading.
    const frameX = MARGIN + (USABLE_W - frameW) / 2;
    const frameY = availTop + Math.max(0, (availH - frameH) / 2);
    doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
    try {
      doc.image(buf, frameX + 6, frameY + 6, { width: fit.w, height: fit.h });
    } catch {
      doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
      doc.text("[The drawing could not be embedded]", frameX, frameY + frameH / 2 - 6, {
        width: frameW, align: "center",
      });
      doc.fillColor("#000");
    }
    // Caption directly below the drawing, centered under the frame.
    if (caption) {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(caption, MARGIN, frameY + frameH + 8, { width: USABLE_W, align: "center" });
      doc.fillColor("#000");
    }
    return frameY + frameH + (caption ? capH + 8 : 0) + 6;
  } else {
    doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#999");
    doc.text("[The drawing could not be read]", MARGIN, availTop + availH / 2 - 6, {
      width: USABLE_W, align: "center",
    });
    doc.fillColor("#000");
    return availTop + 24;
  }
}

// ─── Calculation report tables ────────────────────────────────────────
// Compact grid tables for the calculation pages: wrapped cells, bold grey
// header row, row-by-row page-break flow (a table never overruns the
// printable bottom; it continues on the next page instead).

const TABLE_FONT = 9.5;
const TABLE_LINE_H = TABLE_FONT * 1.3;

function wrapRlaCell(doc: Doc, text: string, width: number, fontSize: number): string[] {
  doc.font(FONT_REGULAR).fontSize(fontSize);
  const out: string[] = [];
  for (const rawLine of text.split("\n")) {
    const words = rawLine.split(" ");
    let line = "";
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      if (doc.widthOfString(candidate) <= width - 6 || !line) {
        line = candidate;
      } else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

/** Draw a simple grid table. rows are string cells; a trailing null row
    ([]) draws a full-width merged line (used for note rows). Returns the y
    position after the table (moving to new pages via opts.onPageBreak). */
function drawRlaTable(
  doc: Doc,
  yIn: number,
  colWidths: number[],
  header: string[],
  rows: string[][],
  opts: { maxY: number; onPageBreak: () => number },
): number {
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  let y = yIn;
  const drawRow = (cells: string[], isHeader: boolean): number => {
    const wrapped = cells.map((c, i) => wrapRlaCell(doc, c, colWidths[i], TABLE_FONT));
    const lineCount = Math.max(1, ...wrapped.map((w) => w.length));
    const rowH = lineCount * TABLE_LINE_H + 4;
    if (y + rowH > opts.maxY) {
      y = opts.onPageBreak();
      // Re-draw the header on the continuation page.
      doc.font(FONT_BOLD).fontSize(TABLE_FONT).fillColor("#000");
      doc.rect(MARGIN, y, totalW, TABLE_LINE_H + 4).fill("#eef2f7");
      doc.rect(MARGIN, y, totalW, TABLE_LINE_H + 4).stroke("#999");
      let hx = MARGIN;
      header.forEach((h, i) => {
        doc.text(h, hx + 3, y + 2, { width: colWidths[i] - 6, lineBreak: false });
        hx += colWidths[i];
      });
      doc.fillColor("#000");
      y += TABLE_LINE_H + 4;
    }
    if (isHeader) {
      doc.rect(MARGIN, y, totalW, rowH).fill("#eef2f7");
    }
    doc.rect(MARGIN, y, totalW, rowH).stroke("#999");
    let cx = MARGIN;
    doc.font(isHeader ? FONT_BOLD : FONT_REGULAR).fontSize(TABLE_FONT).fillColor("#000");
    wrapped.forEach((lines, i) => {
      // Cell separators.
      if (i > 0) doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke("#bbb");
      let ly = y + Math.max(2, (rowH - lines.length * TABLE_LINE_H) / 2 + 1);
      for (const ln of lines) {
        doc.text(ln, cx + 3, ly, { width: colWidths[i] - 6, lineBreak: false });
        ly += TABLE_LINE_H;
      }
      cx += colWidths[i];
    });
    doc.fillColor("#000");
    return y + rowH;
  };
  y = drawRow(header, true);
  for (const r of rows) y = drawRow(r, false);
  return y;
}

function calcStepTableRows(steps: RlaCalcStep[]): string[][] {
  // Maximum two decimals for every displayed value (client request) — the
  // engine keeps full internal precision.
  return steps.map((st) => [
    st.label,
    st.formula,
    st.substitution,
    `${fmt(st.value, 2)} ${st.unit}`.trim(),
    st.reference,
  ]);
}

const CALC_TABLE_COLS = [95, 160, 148, 64, 72];

function rateStepsOf(c: RlaComponentResult): RlaCalcStep[] {
  return c.steps.filter(
    (st) =>
      st.label.includes("corrosion rate") ||
      st.label.includes("Corrosion Rate") ||
      st.label.includes("remaining life") ||
      st.label.includes("Remaining life") ||
      st.label.includes("Half remaining"),
  );
}

// ─── One photograph per page: heading ABOVE, caption BELOW (same rhythm
// as the drawing pages, so the report reads uniformly) ───
function drawPhotoPage(doc: Doc, buf: Buffer, caption: string, index: number) {
  const contentTop = MARGIN;
  const headingText = `Photograph ${index}`;
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
  doc.text(headingText, MARGIN, contentTop, { width: USABLE_W });
  const headingH = doc.heightOfString(headingText, { width: USABLE_W });
  doc.fillColor("#000");

  const cap = caption.trim();
  doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
  const capH = cap ? doc.heightOfString(cap, { width: USABLE_W }) : 0;

  const availTop = contentTop + headingH + 8;
  const availH = CONTENT_BOTTOM - availTop - (cap ? capH + 8 : 0);
  const dims = imageSize(buf, doc);
  const fit = dims.w > 0 && dims.h > 0
    ? fitInside(dims.w, dims.h, USABLE_W - 12, Math.max(60, availH - 12))
    : { w: 0, h: 0 };
  if (fit.w > 0) {
    const frameW = fit.w + 12;
    const frameH = fit.h + 12;
    const frameX = MARGIN + (USABLE_W - frameW) / 2;
    const frameY = availTop + Math.max(0, (availH - frameH) / 2);
    doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
    doc.image(buf, frameX + 6, frameY + 6, { width: fit.w, height: fit.h });
    if (cap) {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(cap, MARGIN, frameY + frameH + 8, { width: USABLE_W, align: "center" });
      doc.fillColor("#000");
    }
  }
}

// ─── Public entry point — converging multi-pass generation (exact TOC page
//     numbers with a MULTI-PAGE index) ───
//   The index is laid out at fixed row heights and continues onto as many
//   pages as it needs. Because those pages shift every body page number, the
//   renderer runs until the reserved TOC page count is stable: pass 1
//   reserves one TOC page and records every section's exact page; the
//   required TOC page count follows from the collected entries; pass 2
//   reserves that count and re-records (the body layout is identical, only
//   the TOC reservation changed); pass 3 writes the collected entries onto
//   the reserved pages. Entry COUNT never depends on the TOC length, so this
//   converges in at most three renders.
export async function generateRlaFirstPagePdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  let tocPages = 1;
  let finalEntries: RlaTocEntry[] = [];
  for (let iter = 0; iter < 3; iter += 1) {
    const sink = new PassThrough();
    sink.resume();
    const collected: RlaTocEntry[] = [];
    await new Promise<void>((resolve, reject) => {
      sink.on("finish", () => resolve());
      sink.on("error", reject);
      renderRlaReportPdf(sink, reportId, null, collected, tocPages).catch(reject);
    });
    const needed = tocPagesNeeded(collected);
    finalEntries = collected;
    if (needed === tocPages) break;
    tocPages = needed;
  }
  // Final render: the collected entries are written onto the pages that are
  // already reserved — the body layout (and therefore every recorded page
  // number) is byte-for-byte the same as the recording pass.
  await renderRlaReportPdf(writable, reportId, finalEntries, [], tocPages);
}

async function renderRlaReportPdf(
  out: import("stream").Writable,
  reportId: string,
  tocData: RlaTocEntry[] | null,
  collected: RlaTocEntry[],
  tocPages: number = 1,
): Promise<void> {
  const report = await db.rlaAssessment.findUnique({
    where: { id: reportId },
    include: {
      client: { select: { id: true, name: true, logoPath: true } },
      provider: { select: { id: true, name: true, logoPath: true } },
    },
  });
  if (!report) throw new Error(`RLA report not found: ${reportId}`);

  const state: RlaFormState =
    normalizeRlaFormState("RLA_FIRST_PAGE", safeParse(report.formState)) ??
    normalizeRlaFormState("RLA_FIRST_PAGE", {})!;

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — ${RLA_REPORT_TITLE}`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(out);
  registerFonts(doc);

  // ── Dynamic report logos (client correction) ── the cover carries the
  // SELECTED PROVIDER logo on the LEFT (admin-managed provider record,
  // resolved through the same helper the Tank RLA / Vessel RLA covers use)
  // and the SELECTED CLIENT logo on the RIGHT (the client's uploaded
  // logoPath first, then the exact-name mapping). NO default or unrelated
  // logo: without a selection / logo file the box stays an empty
  // placeholder. drawLogoInBox keeps the original aspect ratio
  // (object-fit: contain) and never stretches, crops or duplicates.
  const serviceLogoPath = resolveProviderLogoPath(
    ((report as unknown as { provider?: { logoPath?: string | null } }).provider?.logoPath) ?? null,
  );
  // The client's uploaded logoPath is resolved through resolveStoredFile —
  // legacy absolute references recorded by an earlier checkout are re-rooted
  // into THIS workspace (and fall back to a basename search inside storage/),
  // so a logo that was uploaded and saved still prints after a workspace
  // move. Only when the upload genuinely cannot be found does the exact-name
  // mapping decide, and only when BOTH fail does the box stay a placeholder.
  let clientLogoPath = report.client.logoPath ? resolveStoredFile(report.client.logoPath) : null;
  if (!clientLogoPath) {
    const mappedFile = resolveClientLogo(report.client.name);
    const candidate = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    clientLogoPath = candidate && existsSync(candidate) ? candidate : null;
  }

  // ═══ PAGE 1 — COVER (RLA Tank layout, reproduced exactly) ═══
  // Header band → two bordered rich-text title boxes (Box 1 Equipment
  // Name, Box 2 Equipment Description / Title) directly above the
  // reference diagram → the diagram inside a FIXED standard container
  // (Portrait or Landscape, selected in the editor, A4 aspect ratio) →
  // the Inspected / Reviewed / Approved sign-off band → footer.
  const providerName =
    (report as unknown as { provider?: { name?: string | null } }).provider?.name ?? "";
  const coverTopY = drawRlaPageHeader(
    doc, serviceLogoPath, providerName, clientLogoPath, report.client.name, MARGIN,
  );

  // ── Tank cover title boxes + reference-diagram container ──
  const rleCaps: string[] = [state.frontCaption1.value, state.frontCaption2.value];
  // Fixed standard containers (pt, ≈A4 aspect ratio): Landscape spans the
  // usable width; Portrait is the centred A4-proportioned column.
  const LANDSCAPE_RATIO = 1.414;
  const PORTRAIT_W = 280;
  const PORTRAIT_H = 380;
  const wantPortrait = state.mainImageLayout === "PORTRAIT";
  const stdContW = wantPortrait ? Math.min(PORTRAIT_W, USABLE_W) : USABLE_W;
  const stdContH = wantPortrait ? PORTRAIT_H : Math.min(Math.round(USABLE_W / LANDSCAPE_RATIO), 330);
  // 1) Measure the two title boxes at the container width.
  const rleBoxPad = 5;
  const rleBoxInnerW = stdContW - 2 * rleBoxPad - 4;
  const boxHeights = rleCaps.map((capVal) => {
    const capSegsRaw = parseRt1(capVal);
    const capSegs = capSegsRaw ? sanitizeRt1Segs(capSegsRaw) : null;
    if (!capSegs || !capSegs.length) return { h: 24, segs: null as PdfRtSeg[] | null };
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
    const contentH = richBlockHeight(doc, rleBoxInnerW, capSegs, FONT_SIZE_BODY, RICH_LINE_H);
    return { h: Math.max(24, contentH + 10), segs: capSegs };
  });

  // 2) Sign-off band — the roles are built first so the reserved band
  //    height is MEASURED from the common sign-off roles, and the draw
  //    step below only renders.
  const coverSignatories: Array<{ label: string; sign: typeof state.inspectedBy }> = [
    { label: "Inspected By", sign: state.inspectedBy },
    { label: "Reviewed By", sign: state.reviewedBy },
    { label: "Approved By", sign: state.approvedBy },
  ];
  const coverSignBufs: Array<Buffer | null> = coverSignatories.map((b) => {
    try {
      // resolveStoredFile re-roots legacy absolute signature references (a
      // signature uploaded before a workspace move still prints).
      const sigPath = b.sign.signaturePath ? resolveStoredFile(b.sign.signaturePath) : null;
      if (sigPath && existsSync(sigPath)) {
        return readFileSync(sigPath);
      }
    } catch { /* unreadable signature → empty strip */ }
    return null;
  });
  const coverSignRoles: SignOffRole[] = coverSignatories.map((b, i) => ({
    label: b.label,
    name: b.sign.name,
    designation: b.sign.designation,
    date: b.sign.date ? fmtReportDateDMY(b.sign.date) : "",
    signature: coverSignBufs[i],
  }));
  const rleSignBandH = 14 + commonSignOffHeight(coverSignRoles);
  // 3) Fit the container between the boxes and the sign-off. The standard
  //    container size holds whenever the page can carry it; with very tall
  //    box text the container shrinks (keeping its aspect ratio) rather
  //    than overlapping the footer or the sign-off.
  const rleGaps = 8 + 10 + 12;
  const pageBottom = CONTENT_BOTTOM - 6;
  const availForPhoto =
    pageBottom - coverTopY - boxHeights.reduce((a, b) => a + b.h, 0) - rleGaps - rleSignBandH;
  let contW = stdContW;
  let contH = stdContH;
  if (availForPhoto < contH) {
    contH = Math.max(160, availForPhoto);
    contW = wantPortrait
      ? Math.max(160, Math.min(stdContW, Math.round(contH * (PORTRAIT_W / PORTRAIT_H))))
      : Math.max(220, Math.min(stdContW, Math.round(contH * LANDSCAPE_RATIO)));
  }
  const contX = MARGIN + (USABLE_W - contW) / 2;
  // 4) Draw the two bordered title boxes — centred under their own width,
  //    centre-aligned rich text, height from the content.
  let rleCapY = coverTopY + 4;
  boxHeights.forEach((box, bi) => {
    doc.rect(contX, rleCapY, contW, box.h).stroke("#999");
    if (box.segs) {
      // Force centre alignment inside the box (Tank requirement) and clip
      // to the inner width so text can never extend past the border.
      const centred = box.segs.map((s) => ({ ...s, j: "center" as const }));
      drawRichBlock(doc, contX + rleBoxPad, rleCapY + 5, rleBoxInnerW, centred, FONT_SIZE_BODY, {
        lineH: RICH_LINE_H,
        maxY: rleCapY + box.h - 4,
        onPageBreak: () => rleCapY + box.h - 4, // never flows out of the box
        justify: false,
      });
    }
    rleCapY += box.h + (bi === 0 ? 6 : 0);
  });
  // 5) The reference diagram inside its fixed container — fit (never
  //    stretch or crop), centred on both axes, framed. The fixed standard
  //    container is always visible — the image is centred inside it at its
  //    aspect-fit size (portrait leaves symmetric margins).
  const rlePhotoTop = rleCapY + 10;
  const rlePhotoBottom = pageBottom - rleSignBandH;
  doc.rect(contX, rlePhotoTop, contW, rlePhotoBottom - rlePhotoTop).stroke("#bbb");
  const mainPath = state.mainImagePath ? resolveStoredFile(state.mainImagePath) : null;
  if (mainPath && existsSync(mainPath)) {
    try {
      const photoBuf = await loadEmbeddableImage(mainPath);
      const buf = photoBuf ?? readFileSync(mainPath);
      const dims = imageSize(buf, doc);
      if (dims.w > 0 && dims.h > 0) {
        const availW = contW - 24;
        const availH = rlePhotoBottom - rlePhotoTop - 24;
        const ratio = Math.min(availW / dims.w, availH / dims.h);
        const drawW = dims.w * ratio;
        const drawH = dims.h * ratio;
        const frameW = drawW + 12;
        const frameH = drawH + 12;
        const frameX = contX + (contW - frameW) / 2;
        const frameY = rlePhotoTop + (rlePhotoBottom - rlePhotoTop - frameH) / 2;
        doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
        doc.image(buf, frameX + 6, frameY + 6, { width: drawW, height: drawH });
      } else {
        doc.image(buf, contX + 6, rlePhotoTop + 6, {
          fit: [contW - 12, rlePhotoBottom - rlePhotoTop - 12],
          align: "center", valign: "center",
        });
      }
    } catch (err) {
      doc.rect(contX, rlePhotoTop, contW, rlePhotoBottom - rlePhotoTop).stroke("#bbb");
      doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
      doc.text(
        "[The equipment image could not be embedded]",
        contX, rlePhotoTop + (rlePhotoBottom - rlePhotoTop) / 2 - 6,
        { width: contW, align: "center" },
      );
      doc.fillColor("#000");
      console.error("[RLA PDF] main image embed failed:", err);
    }
  } else {
    doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#999");
    doc.text(
      "Equipment image will appear here — upload a primary inspection photo from the editor.",
      contX, rlePhotoTop + (rlePhotoBottom - rlePhotoTop) / 2 - 6,
      { width: contW, align: "center" },
    );
    doc.fillColor("#000");
  }
  // 6) First-page sign-off — the COMMON three-box bordered layout shared
  //    by the RLA reports: Inspected By | Reviewed By | Approved By, each
  //    with name, designation and date; an uploaded signature image prints
  //    inside its box.
  const rleSignSepY = pageBottom - rleSignBandH + 4;
  drawCommonSignOff(doc, {
    marginX: MARGIN,
    pageW: PAGE_W,
    y: rleSignSepY + 6,
    roles: coverSignRoles,
    fontRegular: FONT_REGULAR,
    fontBold: FONT_BOLD,
    fontSize: FONT_SIZE_BODY,
    contentText: "#2b2b2b",
    borderColor: "#999",
  });

  drawFooter(doc, 1);
  let pageNo = 1;
  // Every portrait page after the cover carries the SAME Tank-style page
  // header band (provider logo left, client logo right, company name,
  // "Remaining Life Assessment" equipment heading, report title) — the
  // body content starts below it.
  const addRlaPage = (): number => {
    doc.addPage();
    pageNo += 1;
    drawFooter(doc, pageNo);
    return drawRlaPageHeader(
      doc, serviceLogoPath, providerName, clientLogoPath, report.client.name, MARGIN,
    );
  };

  // ═══ PAGE 2(+n) — TABLE OF CONTENTS (reserved; may span several pages) ═══
  drawTocPages(doc, tocData, addRlaPage(), tocPages, addRlaPage);

  // ═══ BODY — plan-driven ═══
  // Every printed section consumes the SAME numbered plan the editor's index
  // estimate builds (buildRlaSectionPlan), so the report body and the Table
  // of Contents can never disagree — numbering, order and titles all come
  // from one source. y === 0 is the "no body page yet" sentinel: the first
  // body page is created lazily by the first section that prints, so an
  // all-excluded report never emits a blank page.
  let y = 0;
  const ensureBodyPage = (): number => {
    if (y === 0) y = addRlaPage();
    return y;
  };
  const plan = buildRlaSectionPlan(state);
  let planIdx = 0;
  // Consume the plan: returns the numbered entry when the next planned
  // section is `key`; null means that section is not in the printing plan
  // (removed or has no content) and must not print.
  const take = (key: string): RlaSectionPlanEntry | null => {
    const e = plan[planIdx];
    if (e && e.key === key) {
      planIdx += 1;
      return e;
    }
    return null;
  };
  const pushToc = (entry: RlaSectionPlanEntry, page: number): void => {
    collected.push({ num: entry.num, title: entry.title, page, level: entry.level });
  };

  const drawSectionHeading = (
    headingText: string,
    headingSize: number,
    gapBefore: number,
    /** Vertical space that must still be available below the heading so it
        never sits alone at the bottom of a page (≈3 body lines). */
    followSpace: number,
  ): void => {
    y = ensureBodyPage();
    doc.font(FONT_BOLD).fontSize(headingSize);
    const headingH = doc.heightOfString(headingText, { width: USABLE_W }) + 3;
    if (y + gapBefore + headingH + followSpace > CONTENT_BOTTOM) {
      y = addRlaPage();
    }
    y += gapBefore;
    doc.font(FONT_BOLD).fontSize(headingSize).fillColor("#000");
    doc.text(headingText, MARGIN, y, { width: USABLE_W });
    y += headingH;
    doc.fillColor("#000");
  };

  // Plan-aware numbered heading — level 0 = 14 pt main heading, levels 1/2 =
  // subheadings. followSpace keeps every heading with its content; the TOC
  // entry records the exact page where the heading is drawn.
  const drawPlanHeading = (entry: RlaSectionPlanEntry, followSpace: number): void => {
    // RLA Tank heading scale: main sections 16 pt bold, subsections 14 pt,
    // sub-subsections 12.5 pt (main entries print with the trailing dot,
    // subsections without — the Tank numbering shapes).
    drawSectionHeading(
      entry.level === 0 ? `${entry.num}. ${entry.title}` : `${entry.num} ${entry.title}`,
      entry.level === 0 ? FONT_SIZE_MAIN : entry.level === 1 ? FONT_SIZE_SUB : FONT_SIZE_BODY,
      entry.level === 0 ? 10 : 6,
      followSpace,
    );
    pushToc(entry, pageNo);
  };

  const drawRichBody = (segs: PdfRtSeg[]): void => {
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
    const bodyH = richBlockHeight(doc, USABLE_W, segs, FONT_SIZE_BODY, RICH_LINE_H);
    if (y + bodyH > CONTENT_BOTTOM && bodyH <= CONTENT_BOTTOM - MARGIN) {
      y = addRlaPage();
    }
    const drawn = drawRichBlock(doc, MARGIN, y, USABLE_W, segs, FONT_SIZE_BODY, {
      lineH: RICH_LINE_H,
      maxY: CONTENT_BOTTOM,
      onPageBreak: () => addRlaPage(),
      justify: true, // narrative sections justify — same as the other reports
    });
    y = drawn.y + 6;
    doc.fillColor("#000");
  };

  /** A numbered rich-text section (Result / Observation and Summary, and the
      Site Observation text subsections): heading + entered content kept
      together (the body height is measured BEFORE the heading is drawn —
      the page-break rule). Skipped entirely when empty. A value that is
      plain text (not the RT1 JSON the rich-text editor saves) still prints
      — as clean plain paragraphs — so the body can never disagree with the
      section plan (a plan-printed section whose body was skipped would
      break the numbering and leave a blank page). */
  const drawRichSection = (entry: RlaSectionPlanEntry, section: { enabled: boolean; value: string }): void => {
    const richSegsRaw = parseRt1(section.value);
    let segs = richSegsRaw ? sanitizeRt1Segs(richSegsRaw) : null;
    if (!segs || !segs.length) {
      // Plain-text fallback — strip markup so no raw tags ever print.
      const plain = section.value
        .replace(/<[^>]*>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!plain) return;
      segs = [{ t: plain }];
    }
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
    const bodyH = richBlockHeight(doc, USABLE_W, segs, FONT_SIZE_BODY, RICH_LINE_H);
    // Tank heading shape/scale: main "N. Title" 16 pt bold.
    const headingText =
      entry.level === 0 ? `${entry.num}. ${entry.title}` : `${entry.num} ${entry.title}`;
    const headingSize = entry.level === 0 ? FONT_SIZE_MAIN : entry.level === 1 ? FONT_SIZE_SUB : FONT_SIZE_BODY;
    doc.font(FONT_BOLD).fontSize(headingSize);
    const headingH = doc.heightOfString(headingText, { width: USABLE_W }) + 3;
    const gapBefore = 8;
    const gapAfter = 8;
    const minBodyPreviewH = FONT_SIZE_BODY * 3 + 4;
    const needed =
      bodyH > CONTENT_BOTTOM - MARGIN
        ? gapBefore + headingH + gapAfter + minBodyPreviewH
        : gapBefore + headingH + gapAfter + bodyH + 6;
    y = ensureBodyPage();
    if (y + needed > CONTENT_BOTTOM) y = addRlaPage();
    pushToc(entry, pageNo);
    y += gapBefore;
    doc.font(FONT_BOLD).fontSize(headingSize).fillColor("#000");
    doc.text(headingText, MARGIN, y, { width: USABLE_W });
    y += headingH + gapAfter;
    doc.fillColor("#000");
    drawRichBody(segs);
  };

  // ── Banded Equipment Technical Data table (GENERAL / DIMENSION / GEOMETRY
  //    / DATE MANUFACTURE). Fixed units are part of the field format — they
  //    print as fixed text after the value and are never typed by the user.
  //    A category band repeats on the continuation page when the table
  //    breaks, and a band never sits alone at the bottom of a page. ──
  const drawTechDataTable = (rows: RlaTechRow[]): void => {
    const colLabel = 240;
    const colValue = USABLE_W - colLabel;
    const bandRowH = TABLE_LINE_H + 4;
    const drawBand = (catLabel: string): void => {
      doc.rect(MARGIN, y, USABLE_W, bandRowH).fill("#eef2f7");
      doc.rect(MARGIN, y, USABLE_W, bandRowH).stroke("#999");
      doc.font(FONT_BOLD).fontSize(TABLE_FONT).fillColor("#000");
      doc.text(catLabel, MARGIN + 3, y + 2, { width: USABLE_W - 6, lineBreak: false });
      doc.fillColor("#000");
      y += bandRowH;
    };
    for (const cat of RLA_TECH_CATEGORIES) {
      const catRows = rows.filter((r) => r.category === cat);
      if (!catRows.length) continue;
      y = ensureBodyPage();
      // Band + first data row kept together (never a lone band at the bottom).
      if (y + bandRowH + (TABLE_LINE_H + 4) > CONTENT_BOTTOM) y = addRlaPage();
      drawBand(RLA_TECH_CATEGORY_LABELS[cat]);
      for (const r of catRows) {
        // The fixed unit is part of the field format — it prints as fixed
        // text after the value (never typed by the user); empty values
        // print an em dash.
        const valueText = `${r.value.trim() || "\u2014"}${r.unit ? ` ${r.unit}` : ""}`;
        const lines = wrapRlaCell(doc, valueText, colValue, TABLE_FONT);
        const rowH = Math.max(1, lines.length) * TABLE_LINE_H + 4;
        if (y + rowH > CONTENT_BOTTOM) {
          y = addRlaPage();
          drawBand(RLA_TECH_CATEGORY_LABELS[cat]); // repeat the band on the continuation page
        }
        doc.rect(MARGIN, y, USABLE_W, rowH).stroke("#999");
        doc.moveTo(MARGIN + colLabel, y).lineTo(MARGIN + colLabel, y + rowH).stroke("#bbb");
        doc.font(FONT_REGULAR).fontSize(TABLE_FONT).fillColor("#000");
        doc.text(r.label, MARGIN + 3, y + 2, { width: colLabel - 6, lineBreak: false });
        let vy = y + 2;
        for (const ln of lines) {
          doc.text(ln, MARGIN + colLabel + 3, vy, { width: colValue - 6, lineBreak: false });
          vy += TABLE_LINE_H;
        }
        doc.fillColor("#000");
        y += rowH;
      }
    }
  };

  /** Photographs of one subsection — the heading and the FIRST photograph
      share a page (a heading never sits alone); the remaining photographs
      follow one per page, aspect ratio preserved, caption below. The
      "Photograph N" label keeps the same numbering rhythm as the existing
      photo pages. */
  const drawPhotoAt = (buf: Buffer, caption: string, label: string, yTop: number): number => {
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text(label, MARGIN, yTop, { width: USABLE_W });
    let cy = yTop + doc.heightOfString(label, { width: USABLE_W }) + 6;
    doc.fillColor("#000");
    const cap = caption.trim();
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
    const capH = cap ? doc.heightOfString(cap, { width: USABLE_W }) : 0;
    const dims = imageSize(buf, doc);
    const availH = CONTENT_BOTTOM - cy - (cap ? capH + 8 : 0);
    const fit = dims.w > 0 && dims.h > 0
      ? fitInside(dims.w, dims.h, USABLE_W - 12, Math.max(60, availH - 12))
      : { w: 0, h: 0 };
    if (fit.w > 0) {
      const frameW = fit.w + 12;
      const frameH = fit.h + 12;
      const frameX = MARGIN + (USABLE_W - frameW) / 2;
      const frameY = cy + Math.max(0, (availH - frameH) / 2);
      doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
      doc.image(buf, frameX + 6, frameY + 6, { width: fit.w, height: fit.h });
      if (cap) {
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text(cap, MARGIN, frameY + frameH + 8, { width: USABLE_W, align: "center" });
        doc.fillColor("#000");
      }
      return frameY + frameH + (cap ? capH + 8 : 0);
    }
    return cy + 20;
  };

  const drawPhotoGroup = async (entry: RlaSectionPlanEntry, photos: RlaPhoto[]): Promise<void> => {
    const printable: Array<{ path: string; caption: string }> = [];
    for (const p of photos) {
      if (!p.enabled || !p.path) continue;
      // Resolve through the shared stored-file resolver so re-rooted legacy
      // references still find their file instead of silently vanishing.
      const resolved = resolveStoredFile(p.path);
      if (!resolved) continue;
      printable.push({ path: resolved, caption: p.caption });
    }
    if (!printable.length) return; // files vanished — skip, numbering stays consistent
    drawPlanHeading(entry, 220);
    for (const [pi, ph] of printable.entries()) {
      try {
        const prepared = await loadEmbeddableImage(ph.path);
        const buf = prepared ?? readFileSync(ph.path);
        if (pi === 0) {
          y = drawPhotoAt(buf, ph.caption, "Photograph 1", y + 6);
        } else {
          y = addRlaPage();
          drawPhotoPage(doc, buf, ph.caption, pi + 1);
        }
      } catch (err) {
        console.error("[RLA PDF] photo embed failed:", err);
      }
    }
    y = 0; // the next section starts on a fresh page after a photo block
  };

  // ── The RLA calculation (shared engine — the editor shows exactly this) ──
  const calc: RlaCalcResult = computeRla(
    state.calc,
    report.inspectionDate instanceof Date
      ? report.inspectionDate.toISOString().slice(0, 10)
      : String(report.inspectionDate ?? "").slice(0, 10),
  );

  const tableFlow = { maxY: CONTENT_BOTTOM, onPageBreak: () => addRlaPage() };

  // ═══ 1 EQUIPMENT DRAWING — one drawing per PDF page, aspect preserved ═══
  // Stored references resolve through resolveStoredFile (re-rooted
  // workspaces / re-uploaded basenames still found); a reference whose file
  // is genuinely missing prints an explicit notice page instead of silently
  // vanishing from the report.
  // ═══ 1. API 570 SUITABILITY FOR CONTINUED SERVICE CERTIFICATION + ═══
  // ═══ 1.1 INSPECTION STATUS AND INSPECTOR SIGNATURE ═══
  // The RLA Tank report's front certification section, reproduced with the
  // piping standard: "To whom so ever it may concern", the Date of
  // Certification, the information label/value lines (label left · colon ·
  // value, the nine locked defaults plus any user-added fields), the free
  // rich-text certification body, then the editable status statement, the
  // Particulars/Details table (four fixed rows + user rows) and the
  // signature area (typeable name / designation / certificate number + the
  // uploaded signature and stamp images, proportionally scaled).
  const apiCertEntry = take("apiCert");
  const inspectionStatusEntry = take("inspectionStatus");
  if (apiCertEntry) {
    const certUsable = USABLE_W;
    const certLineH = Math.max(DPT_LINE_H, FONT_SIZE_BODY * 1.3);
    const blob = {
      certification: state.apiCert,
      status: state.inspectionStatus,
      signature: state.inspectionStatus.signature,
    };
    const certDmy = (iso: string): string => {
      const t = String(iso ?? "").trim();
      return /^\d{4}-\d{2}-\d{2}$/.test(t)
        ? `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`
        : t;
    };

    // Numbered main heading — Tank style: 16 pt bold "N. Title".
    const certMainHeading = (num: string, title: string, reserve = 60): void => {
      const text = `${num}. ${title}`;
      y = ensureBodyPage();
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_MAIN).fillColor("#000");
      const h = doc.heightOfString(text, { width: certUsable });
      if (y + h + reserve > CONTENT_BOTTOM) y = addRlaPage();
      y += 6;
      doc.text(text, MARGIN, y, { width: certUsable });
      y += h + 10;
      doc.fillColor("#000");
    };
    // Plain body line with wrapping (rich "RT1" values keep their editor
    // formatting through drawRichBlock).
    const certLine = (text: string, bold = false): void => {
      if (!String(text ?? "").trim()) return;
      const richSegs = sanitizeRt1Segs(parseRt1(text) ?? []);
      if (richSegs.length > 0) {
        const richH = richBlockHeight(doc, certUsable, richSegs, FONT_SIZE_BODY, certLineH);
        if (y + richH > CONTENT_BOTTOM) y = addRlaPage();
        const drawn = drawRichBlock(doc, MARGIN, y, certUsable, richSegs, FONT_SIZE_BODY, {
          lineH: certLineH,
          maxY: CONTENT_BOTTOM,
          onPageBreak: () => addRlaPage(),
          justify: true,
        });
        y = drawn.y + 4;
        doc.fillColor("#000");
        return;
      }
      doc.font(bold ? FONT_BOLD : FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      for (const ln of wrapPdfCellLines(doc, text, certUsable, bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, FONT_SIZE_BODY)) {
        if (y + certLineH > CONTENT_BOTTOM) y = addRlaPage();
        doc.text(ln, MARGIN, y, { width: certUsable, lineBreak: false });
        y += certLineH;
      }
      y += 4;
      doc.fillColor("#000");
    };
    // Information line — three-position layout (label | colon | value at the
    // SAME x positions on every line, Tank request): the colon column sits
    // just after the widest printed label; values start immediately after
    // the colon; wrapped continuations align with the value start.
    const certInfoEntries: Array<{ label: string; value: string }> = [
      { label: "Date of Certification", value: certDmy(blob.certification.dateOfCertification) },
    ];
    for (const f of blob.certification.infoFields) {
      if (f.locked || String(f.label ?? "").trim() || String(f.value ?? "").trim()) {
        certInfoEntries.push({ label: String(f.label ?? ""), value: String(f.value ?? "") });
      }
    }
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
    const certLabelW = Math.max(
      10,
      ...certInfoEntries.map((e) => doc.widthOfString(String(e.label).trim() || " ")),
    );
    const certColonX = MARGIN + certLabelW + 6;
    const certValueX = certColonX + doc.widthOfString(":") + 6;
    const certInfoLine = (label: string, value: string): void => {
      const val = String(value ?? "").trim();
      if (!String(label ?? "").trim() && !val) return;
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      const valueW = Math.max(40, certUsable - (certValueX - MARGIN));
      const lines = val
        ? wrapPdfCellLines(doc, val, valueW, TABLE_FONT_REGULAR, FONT_SIZE_BODY)
        : [""];
      lines.forEach((ln, li) => {
        if (y + certLineH > CONTENT_BOTTOM) y = addRlaPage();
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
        if (li === 0 && String(label ?? "").trim()) {
          doc.text(String(label).trim(), MARGIN, y, { lineBreak: false });
          doc.text(":", certColonX, y, { lineBreak: false });
        }
        if (ln) {
          doc.text(ln, certValueX, y, { lineBreak: false });
        }
        y += certLineH;
      });
      y += 3;
      doc.fillColor("#000");
    };
    // Bordered table painter — the Tank table visual language (grey header
    // band, wrapping cells, header repeated on page continuation).
    const certTable = (
      rows: Array<Array<{ text: string; bold?: boolean; bg?: boolean; w: number; align?: "left" | "center" }>>,
    ): void => {
      if (rows.length === 0) return;
      const totalW = rows[0]?.reduce((a, c) => a + c.w, 0) ?? 1;
      const headerCells = rows.length > 1 && rows[0].every((c) => c.bold && c.bg) ? rows[0] : null;
      type CertCell = { text: string; bold?: boolean; bg?: boolean; w: number; align?: "left" | "center"; cw: number; lines: string[] };
      const measureRow = (cells: typeof rows[number]): { measured: CertCell[]; rH: number } => {
        let maxLines = 1;
        const measured = cells.map((c) => {
          const cw = (certUsable * c.w) / totalW;
          const lines = wrapPdfCellLines(doc, c.text, cw - 8, c.bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, TANK_TABLE_FONT);
          maxLines = Math.max(maxLines, lines.length);
          return { ...c, cw, lines };
        });
        const rH = Math.max(20, maxLines * certLineH + 8);
        return { measured, rH };
      };
      const drawRow = (measured: CertCell[], rH: number): void => {
        let x = MARGIN;
        for (const c of measured) {
          doc.rect(x, y, c.cw, rH).fill(c.bg ? DPT_LABEL_BG : "#ffffff");
          doc.font(c.bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(TANK_TABLE_FONT).fillColor("#000");
          let ly = y + (rH - c.lines.length * certLineH) / 2 + 1;
          for (const ln of c.lines) {
            // Centre EACH WRAPPED LINE (Tank correction — the full unwrapped
            // width would shift multi-line centred cells outside their
            // column).
            const textX = c.align === "center" ? x + (c.cw - doc.widthOfString(ln)) / 2 : x + 4;
            doc.text(ln, textX, ly, { width: c.cw - 8, lineBreak: false });
            ly += certLineH;
          }
          x += c.cw;
        }
        doc.rect(MARGIN, y, certUsable, rH).stroke(TABLE_OUTER_BORDER);
        let vx = MARGIN;
        for (let i = 0; i < measured.length - 1; i++) {
          vx += (certUsable * measured[i].w) / totalW;
          doc.moveTo(vx, y).lineTo(vx, y + rH).stroke(TABLE_INNER_BORDER);
        }
        doc.fillColor("#000");
      };
      const paintRow = (cells: typeof rows[number], isHeader = false): void => {
        const { measured, rH } = measureRow(cells);
        if (y + rH > CONTENT_BOTTOM) {
          y = addRlaPage();
          if (headerCells && !isHeader) paintRow(headerCells, true);
        }
        drawRow(measured, rH);
        y += rH;
      };
      const bodyRows = headerCells ? rows.slice(1) : rows;
      const totalH =
        (headerCells ? measureRow(headerCells).rH : 0) +
        bodyRows.reduce((a, c) => a + measureRow(c).rH, 0);
      // Move the WHOLE table to a fresh page only when it fits on one page
      // but not in the remaining space (Tank keep-together rule).
      if (y + totalH > CONTENT_BOTTOM && totalH <= CONTENT_BOTTOM - HEADER_CONTENT_TOP) y = addRlaPage();
      if (headerCells) paintRow(headerCells, true);
      for (const cells of bodyRows) paintRow(cells);
      y += 6;
    };

    // ── 1. API 570 Suitability for Continued Service Certification ──
    certMainHeading(apiCertEntry.num, apiCertEntry.title);
    pushToc(apiCertEntry, pageNo);
    certLine("To whom so ever it may concern", true);
    certInfoLine("Date of Certification", certDmy(blob.certification.dateOfCertification));
    for (const f of blob.certification.infoFields) {
      // The nine DEFAULT lines always print (formal template); a user
      // field prints when either side carries text — nothing is invented.
      if (f.locked || String(f.label ?? "").trim() || String(f.value ?? "").trim()) {
        certInfoLine(f.label, f.value);
      }
    }
    const certBodyRaw = parseRt1(blob.certification.body.value);
    // Plain-text fallback — a non-RT1 body value still prints, so the
    // certification body can never disagree with the section plan.
    const certBodyPlain = (() => {
      if (certBodyRaw) return null;
      const plain = String(blob.certification.body.value ?? "")
        .replace(/<[^>]*>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return plain ? [{ t: plain }] : null;
    })();
    if (certBodyRaw || certBodyPlain) {
      const certMeta = certBodyRaw ? parseRt1Meta(blob.certification.body.value) : undefined;
      const certSegs = certBodyRaw ? sanitizeRt1Segs(certBodyRaw) : certBodyPlain!;
      if (certSegs.length) {
        y += 6;
        const bodyH = richBlockHeight(doc, certUsable, certSegs, FONT_SIZE_BODY, certLineH, certMeta);
        if (y + Math.min(bodyH, 60) > CONTENT_BOTTOM) y = addRlaPage();
        const drawn = drawRichBlock(doc, MARGIN, y, certUsable, certSegs, FONT_SIZE_BODY, {
          lineH: certLineH,
          maxY: CONTENT_BOTTOM,
          onPageBreak: () => addRlaPage(),
          justify: false,
          meta: certMeta,
        });
        y = drawn.y + 10;
        doc.fillColor("#000");
      }
    }

    // ── 1.1 Inspection Status and Inspector Signature ── the status table
    //    rows are built and measured BEFORE the heading so the heading,
    //    statement and table move to a fresh page together (Tank rule).
    if (inspectionStatusEntry) {
      const statusRows: Array<Array<{ text: string; bold?: boolean; bg?: boolean; w: number; align?: "left" | "center" }>> = [
        [
          { text: "Particulars", bold: true, bg: true, w: 42 },
          { text: "Details", bold: true, bg: true, w: 58 },
        ],
      ];
      for (const r of blob.status.rows) {
        if (r.locked || String(r.particulars ?? "").trim() || String(r.details ?? "").trim()) {
          statusRows.push([
            { text: r.particulars || "", bold: r.locked, w: 42 },
            { text: r.details || "", w: 58 },
          ]);
        }
      }
      const measureCertRowsH = (
        rows: Array<Array<{ text: string; bold?: boolean; bg?: boolean; w: number }>>,
      ): number => {
        if (rows.length === 0) return 0;
        const totalW = rows[0]?.reduce((a, c) => a + c.w, 0) ?? 1;
        let h = 0;
        for (const cells of rows) {
          let maxLines = 1;
          for (const c of cells) {
            const cw = (certUsable * c.w) / totalW;
            const lines = wrapPdfCellLines(doc, c.text, cw - 8, c.bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, TANK_TABLE_FONT);
            maxLines = Math.max(maxLines, lines.length);
          }
          h += Math.max(20, maxLines * certLineH + 8);
        }
        return h;
      };
      const statementLines = blob.status.statement.value.trim()
        ? wrapPdfCellLines(doc, blob.status.statement.value, certUsable, TABLE_FONT_REGULAR, FONT_SIZE_BODY).length
        : 0;
      const statusReserve = Math.min(
        statementLines * certLineH + 12 + measureCertRowsH(statusRows) + 40,
        CONTENT_BOTTOM - HEADER_CONTENT_TOP,
      );
      {
        const statusNum = `${apiCertEntry.num}.1`;
        const stText = `${statusNum} Inspection Status and Inspector Signature`;
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
        const stH = doc.heightOfString(stText, { width: certUsable });
        if (y + stH + statusReserve > CONTENT_BOTTOM) y = addRlaPage();
        pushToc(inspectionStatusEntry, pageNo);
        y += 6;
        doc.text(stText, MARGIN, y, { width: certUsable });
        y += stH + 10;
        doc.fillColor("#000");
      }
      certLine(blob.status.statement.value);
      if (statusRows.length > 1) certTable(statusRows);
      y += 8;

      // Signature area — typeable details (NEVER prefilled) + the uploaded
      // signature / stamp images proportionally scaled side by side.
      const sig = blob.signature;
      const sigAreaH = 132;
      if (y + sigAreaH + 30 > CONTENT_BOTTOM) y = addRlaPage();
      const sigAreaY = y;
      doc.save();
      doc.lineWidth(0.75).rect(MARGIN, sigAreaY, certUsable, sigAreaH).stroke("#999");
      doc.restore();
      const halfW = certUsable / 2;
      const imgAreaH = 64;
      const drawScaledImage = async (path: string | null, cx: number, cw: number, scale: number): Promise<void> => {
        if (!path) return;
        const resolved = resolveStoredFile(path);
        if (!resolved) return;
        const buf = await loadEmbeddableImage(resolved);
        if (!buf) return;
        const dims = imageSize(buf, doc);
        if (!dims.w || !dims.h) return;
        // Proportional base fit inside the half-column, then the user scale
        // — clamped so the image can never leave its box or overlap text.
        const base = fitInside(dims.w, dims.h, cw - 12, imgAreaH);
        let w = base.w * scale;
        let h = base.h * scale;
        const maxW = cw - 12;
        const maxH = imgAreaH;
        if (w > maxW || h > maxH) {
          const clamped = fitInside(base.w * scale, base.h * scale, maxW, maxH);
          w = clamped.w;
          h = clamped.h;
        }
        const ix = cx + (maxW - w) / 2;
        const iy = sigAreaY + 8 + (maxH - h) / 2;
        try { doc.image(buf, ix, iy, { width: w, height: h }); } catch { /* unreadable — skip */ }
      };
      await drawScaledImage(sig.signaturePath, MARGIN, halfW, sig.sigScale);
      await drawScaledImage(sig.stampPath, MARGIN + halfW, halfW, sig.stampScale);
      // Baselines + the typeable details (blank when nothing was entered).
      const baselineY = sigAreaY + 8 + imgAreaH + 10;
      doc.save();
      doc.lineWidth(0.75);
      doc.moveTo(MARGIN + 8, baselineY).lineTo(MARGIN + halfW - 16, baselineY).stroke("#666");
      doc.moveTo(MARGIN + halfW + 8, baselineY).lineTo(MARGIN + certUsable - 8, baselineY).stroke("#666");
      doc.restore();
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      const detailY = baselineY + 6;
      const detailLineH = FONT_SIZE_BODY * 1.3;
      const sigDetail = (lines: string[], cx: number, cw: number): void => {
        let dy = detailY;
        for (const ln of lines) {
          doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
          const wrapped = wrapPdfCellLines(doc, ln, cw - 12, TABLE_FONT_REGULAR, FONT_SIZE_BODY);
          for (const wl of wrapped) {
            if (dy + detailLineH > sigAreaY + sigAreaH - 4) return; // never leave the box
            doc.text(wl, cx + 6, dy, { width: cw - 12, lineBreak: false });
            dy += detailLineH;
          }
        }
      };
      sigDetail(
        [
          sig.inspectorName ? `Name: ${sig.inspectorName}` : "Name:",
          sig.designation ? `Designation: ${sig.designation}` : "Designation:",
        ],
        MARGIN,
        halfW,
      );
      sigDetail(
        [sig.certificateNumber ? `Certificate No.: ${sig.certificateNumber}` : "Certificate No.:"],
        MARGIN + halfW,
        halfW,
      );
      y = sigAreaY + sigAreaH + 12;
      doc.fillColor("#000");
    }
  }

  // ═══ 2. RESULT AND CONCLUSION · 3. OBSERVATION AND SUMMARY ═══
  // RLA Tank order: the two findings print directly after the certification
  // (main headings, same hierarchy and content style).
  const resultEntry = take("result");
  if (resultEntry) {
    drawPlanHeading(resultEntry, 70);
    const resSegsRaw = parseRt1(state.result.value);
    const resSegs = resSegsRaw ? sanitizeRt1Segs(resSegsRaw) : null;
    if (resSegs && resSegs.length) drawRichBody(resSegs);
  }
  const obsEntry = take("observationSummary");
  if (obsEntry) {
    drawPlanHeading(obsEntry, 70);
    const obsSegsRaw2 = parseRt1(state.observationSummary.value);
    const obsSegs2 = obsSegsRaw2 ? sanitizeRt1Segs(obsSegsRaw2) : null;
    if (obsSegs2 && obsSegs2.length) drawRichBody(obsSegs2);
  }

  const drawingEntry = take("drawing");
  if (drawingEntry) {
    let first = true;
    for (const drawing of state.drawings) {
      if (!drawing.enabled) continue;
      const imgRef = drawing.imagePath;
      const resolvedImg = imgRef ? resolveStoredFile(imgRef) : null;
      if (!resolvedImg) {
        if (!imgRef) continue; // no upload yet — no page for this entry
        y = addRlaPage();
        if (first) {
          pushToc(drawingEntry, pageNo);
          first = false;
        }
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        const headingText = drawing.heading.trim() || "Drawing";
        doc.text(headingText, MARGIN, MARGIN, { width: USABLE_W });
        doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
        doc.text(
          "[The drawing image file is missing on disk — re-upload it in the editor]",
          MARGIN, MARGIN + 30, { width: USABLE_W, align: "center" },
        );
        doc.fillColor("#000");
        continue;
      }
      try {
        const prepared = await loadEmbeddableImage(imgRef as string);
        const buf = prepared ?? readFileSync(resolvedImg);
        y = addRlaPage();
        if (first) {
          pushToc(drawingEntry, pageNo);
          first = false;
        }
        drawDrawingPage(doc, drawing, buf);
      } catch (err) {
        console.error("[RLA PDF] drawing embed failed:", err);
        doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
        doc.text("[The drawing file could not be embedded]", MARGIN, MARGIN + 30, {
          width: USABLE_W, align: "center",
        });
        doc.fillColor("#000");
      }
    }
    y = 0; // the technical-data chapter starts on a fresh page
  }

  // ═══ 2 EQUIPMENT TECHNICAL DATA (+ 2.1 Reference Standard · 2.2 Scope of
  //     Inspection — the scope sits immediately before Site Observation) ═══
  const techEntry = take("techData");
  if (techEntry) {
    drawPlanHeading(techEntry, 110);
    drawTechDataTable(state.equipmentTechData.rows);
    y += 8;

    const refEntry = take("refStandard");
    if (refEntry) {
      drawPlanHeading(refEntry, 80);
      y = drawRlaTable(
        doc, y,
        [36, 180, USABLE_W - 216],
        ["S.No", "Standard / Code", "Description"],
        state.referenceStandards.rows.map((r, i) => [
          String(i + 1), // S.No is always the row's position — auto-numbered
          r.code.trim() || "\u2014",
          r.description.trim() || "\u2014",
        ]),
        tableFlow,
      );
      y += 8;
    }

    const scopeEntry = take("scope");
    if (scopeEntry) {
      drawPlanHeading(scopeEntry, 100);
      const scopeSegsRaw = parseRt1(state.scopeOfInspection.text.value);
      const scopeSegs = scopeSegsRaw ? sanitizeRt1Segs(scopeSegsRaw) : null;
      if (scopeSegs && scopeSegs.length) drawRichBody(scopeSegs);
      if (state.scopeOfInspection.rows.length > 0) {
        y = drawRlaTable(
          doc, y,
          [180, USABLE_W - 180],
          ["Inspection Type", "Purpose"],
          state.scopeOfInspection.rows.map((r) => [
            r.inspectionType.trim() || "\u2014",
            r.purpose.trim() || "\u2014",
          ]),
          tableFlow,
        );
      }
    }
    y = 0; // section 3 (Site Observation) starts on a fresh page
  }

  // ═══ 3 SITE OBSERVATION (+ 3.1–3.6 with their sub-subsections) ═══
  const soEntry = take("siteObservation");
  if (soEntry) {
    drawPlanHeading(soEntry, 130);
    const av = state.siteObservation.apiVisual;
    const avEntry = take("apiVisual");
    if (avEntry) {
      drawPlanHeading(avEntry, 90);
      const extEntry = take("av.external");
      if (extEntry) drawRichSection(extEntry, av.external);
      const extPhotosEntry = take("av.externalPhotos");
      if (extPhotosEntry) await drawPhotoGroup(extPhotosEntry, av.externalPhotos);
      const intEntry = take("av.internal");
      if (intEntry) drawRichSection(intEntry, av.internal);
      const intPhotosEntry = take("av.internalPhotos");
      if (intPhotosEntry) await drawPhotoGroup(intPhotosEntry, av.internalPhotos);
      y = 0;
    }

    // Labeled sub-block inside a Details subsection (Observation and
    // Results / Acceptance Criteria) — unnumbered, kept with its content.
    const drawLabeledRich = (label: string, value: string): void => {
      const segsRaw = parseRt1(value);
      const segs = segsRaw ? sanitizeRt1Segs(segsRaw) : null;
      if (!segs || !segs.length) return;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      const labelH = doc.heightOfString(label, { width: USABLE_W }) + 2;
      const bodyH = richBlockHeight(doc, USABLE_W, segs, FONT_SIZE_BODY, RICH_LINE_H);
      if (y + labelH + Math.min(bodyH, 60) > CONTENT_BOTTOM) y = addRlaPage();
      doc.text(label, MARGIN, y, { width: USABLE_W });
      y += labelH + 4;
      doc.fillColor("#000");
      drawRichBody(segs);
    };
    const drawNarrative = (value: string): void => {
      const segsRaw = parseRt1(value);
      const segs = segsRaw ? sanitizeRt1Segs(segsRaw) : null;
      if (segs && segs.length) drawRichBody(segs);
    };

    const renderMethod = async (
      key: string,
      g: typeof state.siteObservation.utThickness,
      paramsKey: string | null,
      detailsKey: string,
      photosKey: string,
      renderDetails: () => void,
    ): Promise<void> => {
      const gEntry = take(key);
      if (!gEntry) return;
      drawPlanHeading(gEntry, 110);
      const pEntry = paramsKey ? take(paramsKey) : null;
      if (pEntry) {
        drawPlanHeading(pEntry, 60);
        y = drawRlaTable(
          doc, y,
          [180, USABLE_W - 180],
          ["Parameter", "Value"],
          g.parameters.map((r) => [r.parameter.trim() || "\u2014", r.value.trim() || "\u2014"]),
          tableFlow,
        );
        y += 6;
      }
      const dEntry = take(detailsKey);
      if (dEntry) {
        drawPlanHeading(dEntry, 110);
        renderDetails();
      }
      const phEntry = take(photosKey);
      if (phEntry) await drawPhotoGroup(phEntry, g.photos);
      y = 0; // the next subsection starts on a fresh page
    };

    // 3.2 UT Thickness Measurement — the Probe Details (parameters) table
    // is REMOVED entirely (client request): readings (Avg computed),
    // observations narrative and photographs only.
    await renderMethod("ut", state.siteObservation.utThickness, null, "ut.readings", "ut.photos", () => {
      const g2 = state.siteObservation.utThickness;
      if (g2.readings.length > 0) {
        y = drawRlaTable(
          doc, y,
          [30, 95, 125, 52, 52, 52, USABLE_W - 406],
          ["Sl.", "Component", "Location", "R1 (mm)", "R2 (mm)", "R3 (mm)", "Avg. (mm)"],
          g2.readings.map((r, i) => [
            String(i + 1),
            r.component.trim() || "\u2014",
            r.location.trim() || "\u2014",
            r.r1.trim() || "\u2014",
            r.r2.trim() || "\u2014",
            r.r3.trim() || "\u2014",
            utAverage(r) || "\u2014",
          ]),
          tableFlow,
        );
        y += 6;
      }
      drawNarrative(g2.narrative.value);
    });

    // 3.3 Weld Scan — parameters, Item | Description details, photographs.
    await renderMethod("weld", state.siteObservation.weldScan, "weld.params", "weld.details", "weld.photos", () => {
      const g2 = state.siteObservation.weldScan;
      if (g2.details.length > 0) {
        y = drawRlaTable(
          doc, y,
          [180, USABLE_W - 180],
          ["Item", "Description"],
          g2.details.map((r) => [r.item.trim() || "\u2014", r.description.trim() || "\u2014"]),
          tableFlow,
        );
        y += 6;
      }
      drawNarrative(g2.narrative.value);
    });

    // 3.4 MPT / 3.5 DPT — parameters, details narrative + Observation and
    // Results, photographs.
    for (const [key, gKey] of [["mpt", "mpt"], ["dpt", "dpt"]] as const) {
      const g2 = state.siteObservation[gKey];
      await renderMethod(key, g2, `${gKey}.params`, `${gKey}.details`, `${gKey}.photos`, () => {
        drawNarrative(g2.narrative.value);
        drawLabeledRich("Observation and Results", g2.results.value);
      });
    }

    // 3.6 Hardness Testing — parameters, readings + acceptance criteria,
    // photographs.
    await renderMethod("hardness", state.siteObservation.hardness, "hardness.params", "hardness.details", "hardness.photos", () => {
      const g2 = state.siteObservation.hardness;
      if (g2.hardnessReadings.length > 0) {
        y = drawRlaTable(
          doc, y,
          [30, 150, 58, 58, 58, USABLE_W - 354],
          ["Sl.", "Location / Component", "Value 1", "Value 2", "Value 3", "Remarks"],
          g2.hardnessReadings.map((r, i) => [
            String(i + 1),
            r.location.trim() || "\u2014",
            r.v1.trim() || "\u2014",
            r.v2.trim() || "\u2014",
            r.v3.trim() || "\u2014",
            r.remarks.trim() || "\u2014",
          ]),
          tableFlow,
        );
        y += 6;
      }
      drawLabeledRich("Acceptance Criteria", g2.acceptance.value);
    });
  }

  // (Result and Conclusion / Observation and Summary moved to the FRONT —
  // the RLA Tank order prints them as sections 2 and 3, directly after the
  // API 570 certification; see the renderer above.)

  // ═══ PIPING SECTIONS (client workbook "LNG Line_UT Reading.xlsx") — ═══
  // the four client-specified sections in their exact order, immediately
  // after Observation and Summary. Each prints only when it carries content.

  // ── Pipe Sizes and Thicknesses ── serial numbers are the row position.
  const pipeEntry = take("pipeSizes");
  if (pipeEntry) {
    drawPlanHeading(pipeEntry, 150);
    y = drawRlaTable(
      doc, y,
      [50, 130, 130, USABLE_W - 310],
      ["Sl. No.", "Pipe Size (inch)", "Pipe Schedule", "Pipe Wall Thickness (mm)"],
      state.pipeSizes.rows.map((r, i) => [
        String(i + 1),
        r.pipeSize.trim() || "\u2014",
        r.schedule.trim() || "\u2014",
        r.wallThickness.trim() || "\u2014",
      ]),
      tableFlow,
    );
    y = 0; // the calculation tables start on their own landscape pages
  }

  // ── Remaining Life Calculation — ONE landscape page per calculation-table
  //    block: the group heading and its complete transposed table share the
  //    page. The calculation parameters are FIXED row headings on the left;
  //    every schedule is one column on the right carrying its own values
  //    and its own computed results. The A4 sheet is turned sideways so the
  //    label column plus the schedule columns keep readable widths (a
  //    too-wide table is handled by the page layout, never compressed or
  //    overlapping). ──
  const rlEntry = take("remainingLife");
  if (rlEntry) {
    const printedBlocks = state.remainingLife.blocks.filter((b) =>
      b.entries.some((e) => pipingEntryHasValue(e)),
    );
    if (printedBlocks.length > 0) {
      const toLandscape = (): number => {
        doc.addPage({ size: [LAND_PAGE_W, LAND_PAGE_H], margin: MARGIN });
        pageNo += 1;
        drawLandscapeFooter(doc, pageNo);
        return MARGIN;
      };
      let ly = toLandscape();
      // Section heading on the FIRST landscape page — the heading and its
      // tables never separate (client pagination rule).
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_SECTION).fillColor("#000");
      const rlHeading = `${rlEntry.num}. ${rlEntry.title}`;
      doc.text(rlHeading, MARGIN, ly, { width: LAND_USABLE_W });
      ly += doc.heightOfString(rlHeading, { width: LAND_USABLE_W }) + 6;
      doc.fillColor("#000");
      pushToc(rlEntry, pageNo);

      const landFlow = { maxY: LAND_CONTENT_BOTTOM, onPageBreak: toLandscape };
      const dash = "\u2014";
      for (const [bi, block] of printedBlocks.entries()) {
        if (bi > 0) ly = toLandscape(); // every block on a FRESH landscape page
        const gh = block.groupHeading.trim();
        if (gh) {
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
          doc.text(gh, MARGIN, ly, { width: LAND_USABLE_W });
          ly += doc.heightOfString(gh, { width: LAND_USABLE_W }) + 5;
          doc.fillColor("#000");
        }
        // ONE transposed table per block — calculation parameters as fixed
        // row headings on the left, one column per schedule on the right.
        // Every schedule column carries its own designation, MOC, entered
        // values and its own live-computed results (t / tm / CR / remaining
        // life) from the same workbook formulas.
        const n = Math.max(1, block.entries.length);
        const labelW = n > 8 ? 168 : 195;
        const schedW = Math.max(46, (LAND_USABLE_W - labelW) / n);
        const cols = [labelW, ...block.entries.map(() => schedW)];
        ly = drawRlaTable(
          doc, ly, cols,
          [
            "Calculation Parameter",
            ...block.entries.map((e, i) => e.scheduleId.trim() || `Schedule ${i + 1}`),
          ],
          [
            ["Alphabetical Notation", ...block.entries.map((e, i) => e.notation.trim() || pipingNotationFor(i))],
            ["MOC", ...block.entries.map((e) => e.moc.trim() || dash)],
            // The eleven fixed calculation rows — exact client order.
            [PIPING_PARAM_ROWS[0], ...block.entries.map((e) => e.designThickness.trim() || dash)],
            [PIPING_PARAM_ROWS[1], ...block.entries.map((e) => e.designPressure.trim() || dash)],
            [PIPING_PARAM_ROWS[2], ...block.entries.map((e) => e.outsideDiameter.trim() || dash)],
            [PIPING_PARAM_ROWS[3], ...block.entries.map((e) => e.stressValue.trim() || dash)],
            [PIPING_PARAM_ROWS[4], ...block.entries.map((e) => e.qualityFactor.trim() || dash)],
            [PIPING_PARAM_ROWS[5], ...block.entries.map((e) => e.weldJointFactor.trim() || dash)],
            [PIPING_PARAM_ROWS[6], ...block.entries.map((e) => e.coeffY.trim() || dash)],
            [PIPING_PARAM_ROWS[7], ...block.entries.map((e) => e.designTemperature.trim() || dash)],
            [PIPING_PARAM_ROWS[8], ...block.entries.map((e) => e.corrosionAllowance.trim() || dash)],
            [PIPING_PARAM_ROWS[9], ...block.entries.map((e) => fmt(computePipingEntry(e).tPressure, 2))],
            [PIPING_PARAM_ROWS[10], ...block.entries.map((e) => fmt(computePipingEntry(e).tm, 2))],
            // Corrosion rates and remaining life — the working calculations.
            [PIPING_LIFE_ROWS[0], ...block.entries.map((e) => e.tInitial.trim() || dash)],
            [PIPING_LIFE_ROWS[1], ...block.entries.map((e) => e.tPrevious.trim() || dash)],
            [PIPING_LIFE_ROWS[2], ...block.entries.map((e) => e.tActual.trim() || dash)],
            [PIPING_LIFE_ROWS[3], ...block.entries.map((e) => e.intervalYears.trim() || dash)],
            [PIPING_LIFE_ROWS[4], ...block.entries.map((e) => fmt(computePipingEntry(e).crLt, 2))],
            [PIPING_LIFE_ROWS[5], ...block.entries.map((e) => fmt(computePipingEntry(e).crSt, 2))],
            [PIPING_LIFE_ROWS[6], ...block.entries.map((e) => fmt(computePipingEntry(e).crGoverning, 2))],
            [PIPING_LIFE_ROWS[7], ...block.entries.map((e) => fmt(computePipingEntry(e).remainingLife, 2))],
            [PIPING_LIFE_ROWS[8], ...block.entries.map((e) => fmt(computePipingEntry(e).halfLife, 2))],
          ],
          landFlow,
        );
        ly += 10;
      }
      // Back to portrait for the sections that follow (explicit options —
      // pdfkit inherits the previous page's size otherwise). The portrait
      // page starts empty; if the next printed section is the FIRST corroded
      // drawing it reuses this page instead of forcing a blank sheet.
      doc.addPage({ size: [PAGE_W, PAGE_H], margin: MARGIN });
      pageNo += 1;
      drawFooter(doc, pageNo);
      y = MARGIN;
    }
  }

  // ── Potential Damage Mechanism — editable content area (rich text). ──
  const dmgEntry = take("potentialDamage");
  if (dmgEntry) drawRichSection(dmgEntry, state.potentialDamage);

  // ── Pipeline Corroded Portion – Instrumental Drawing and Photograph ──
  // ONE complete page per drawing (never two drawings on one page, never
  // split or cropped); the drawing's OWN photographs follow immediately at
  // exactly six per page in a 2×3 grid — photographs never mix between
  // drawings. Sequence: Drawing 1 → its photographs → Drawing 2 → …
  // Stored file references resolve through resolveStoredFile (re-rooted
  // workspaces / re-uploaded basenames still found); a reference whose file
  // is genuinely missing prints an explicit notice — never a silently
  // vanished page and never a broken-image placeholder where an uploaded
  // image should be.
  const corrEntry = take("corrodedPortion");
  if (corrEntry) {
    const corrDrawings = state.corrodedPortion.drawings.filter((d) => d.enabled);
    let firstCorr = true;
    const corrPage = (): void => {
      // Reuse the still-empty portrait page the Remaining Life Calculation
      // left behind (its fresh-page return) — otherwise start a new page —
      // so no blank sheet can appear between the two sections.
      if (y !== MARGIN) y = addRlaPage();
      else y = MARGIN; // current page is empty — draw here
      if (firstCorr) { pushToc(corrEntry, pageNo); firstCorr = false; }
    };
    for (const drawing of corrDrawings) {
      const imgRef = drawing.imagePath;
      const drawingResolved = imgRef ? resolveStoredFile(imgRef) : null;
      if (drawingResolved && imgRef) {
        try {
          const prepared = await loadEmbeddableImage(imgRef);
          const buf = prepared ?? readFileSync(drawingResolved);
          corrPage();
          y = drawDrawingPage(doc, drawing, buf);
        } catch (err) {
          console.error("[RLA PDF] corroded drawing embed failed:", err);
          y = CONTENT_BOTTOM; // the page is used — photos go on the next sheet
        }
      } else if (imgRef) {
        // The entry references a drawing file that cannot be found on disk.
        corrPage();
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        const headingText = drawing.heading.trim() || "Drawing";
        doc.text(headingText, MARGIN, y, { width: USABLE_W });
        y += doc.heightOfString(headingText, { width: USABLE_W }) + 10;
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#666");
        doc.text(
          "[The drawing image file is missing on disk — re-upload it in the editor]",
          MARGIN, y, { width: USABLE_W },
        );
        doc.fillColor("#000");
        y += 30;
      }
      const corrPhotos = drawing.photos.filter((p) => p.enabled && p.path);
      const missingPhotos = corrPhotos.filter((p) => !resolveStoredFile(p.path));
      const printablePhotos = corrPhotos.filter((p) => resolveStoredFile(p.path));
      if (printablePhotos.length > 0) {
        const heading = `Photographs — ${drawing.heading.trim() || "Drawing"}`;
        for (let start = 0; start < printablePhotos.length; start += 6) {
          corrPage();
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_SECTION).fillColor("#000");
          doc.text(heading, MARGIN, y, { width: USABLE_W });
          y += doc.heightOfString(heading, { width: USABLE_W }) + 8;
          doc.fillColor("#000");
          const group = printablePhotos.slice(start, start + 6);
          const gapX = 12;
          const gapY = 12;
          const capH = 36;
          const cellW = Math.floor((USABLE_W - gapX) / 2);
          const gridTop = y;
          const rowH = Math.floor((CONTENT_BOTTOM - gridTop - 2 * gapY) / 3);
          const boxH = rowH - capH;
          for (let g = 0; g < group.length; g++) {
            const col = g % 2;
            const row = Math.floor(g / 2);
            const px = MARGIN + col * (cellW + gapX);
            const py = gridTop + row * (rowH + gapY);
            try {
              const prepared = await loadEmbeddableImage(group[g].path);
              const buf = prepared ?? readFileSync(resolveStoredFile(group[g].path) as string);
              drawPhotoCell(
                doc,
                { caption: group[g].caption, fileName: "", filePath: group[g].path } as unknown as ReportPhoto,
                px, py, cellW, boxH, FONT_REGULAR, buf,
                {
                  figureNo: start + g + 1,
                  hideFilenameFallback: true,
                  captionStripH: capH,
                  combinedBorder: true,
                  centeredCaption: true,
                },
              );
            } catch (err) {
              console.error("[RLA PDF] corroded photo embed failed:", err);
            }
          }
        }
      }
      if (missingPhotos.length > 0) {
        // Explicit notice for photograph files that went missing on disk —
        // the entries exist and the reviewer must see they are absent.
        corrPage();
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        const heading = `Photographs — ${drawing.heading.trim() || "Drawing"}`;
        doc.text(heading, MARGIN, y, { width: USABLE_W });
        y += doc.heightOfString(heading, { width: USABLE_W }) + 8;
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#666");
        doc.text(
          `[${missingPhotos.length} photograph file${missingPhotos.length > 1 ? "s" : ""} missing on disk — re-upload in the editor]`,
          MARGIN, y, { width: USABLE_W },
        );
        doc.fillColor("#000");
        y += 30;
      }
    }
    if (!firstCorr) y = 0; // the next section starts on a fresh page
  }

  // 6 Remnant Life Summary — heading only, NO table, NO placeholder
  // content (the client supplies the table in a later round).
  const rlSummaryEntry = take("rlSummary");
  if (rlSummaryEntry) drawPlanHeading(rlSummaryEntry, 70);
  y = 0; // the calculation chapter starts on a fresh page

  // ═══ 7 REMANENT LIFE CALCULATION — ALWAYS on its own fresh page ═══
  const tableFlowCalc = tableFlow;
  const readingsTable = (title: string, r: RlaComponentResult): number => {
    const intervals = title === "Shell"
      ? state.calc.readingsShell
      : title === "Dish end"
        ? state.calc.readingsDish
        : null;
    // Intervals follow the engine: derived from the inspection dates when a
    // valid date pair is present (client request), otherwise the typed years.
    const derived = intervals ? derivedRlaIntervals(intervals) : null;
    const ltShown = derived?.lt !== null && derived?.lt !== undefined && derived.lt !== null
      ? derived.lt.toFixed(2)
      : intervals?.intervalLt || "\u2014";
    const stShown = derived?.st !== null && derived?.st !== undefined && derived.st !== null
      ? derived.st.toFixed(2)
      : intervals?.intervalSt || "\u2014";
    // (fmtReportDateDMY comes from the shared front-page module — DD/MM/YYYY.)
    // CLIENT REQUEST: dates print DD/MM/YYYY.
    const dmy = (v?: string) => (v && v !== "\u2014" ? fmtReportDateDMY(v) : "\u2014");
    const datesShown = intervals
      ? `${dmy(intervals.dateInitial)} / ${dmy(intervals.datePrevious)} / ${dmy(intervals.dateCurrent)}`
      : "\u2014";
    return drawRlaTable(
      doc, y,
      [90, 88, 88, 88, 85, 100],
      ["Component", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Intervals LT / ST (yr)", "Inspection dates (initial / previous / current)"],
      [[
        title,
        r.tInitial !== null ? fmt(r.tInitial, 2) : "\u2014",
        r.tPrevious !== null ? fmt(r.tPrevious, 2) : "\u2014",
        fmt(r.tActual, 2),
        `${ltShown} / ${stShown}`,
        datesShown,
      ]],
      tableFlowCalc,
    );
  };

  const calcEntry = take("remanentLifeCalculation");
  if (calcEntry) {
    y = addRlaPage(); // separate page, exactly as the client specified
    drawPlanHeading(calcEntry, 40);
    // Design data and head geometry (the inspector-verifiable inputs).
    if (state.remanentLifeCalculation.enabled) {
      drawSectionHeading("Design Data and Head Geometry", FONT_SIZE_BODY, 4, 60);
      y = drawRlaTable(
        doc, y,
        [150, 180, 90, 119],
        ["Parameter", "Value", "Unit", "Reference"],
        [
          ["Equipment", state.equipmentName.trim() || "\u2014", "", ""],
          ["Vessel orientation", state.calc.vesselOrientation === "VERTICAL" ? "Vertical pressure vessel" : "Horizontal pressure vessel", "", ""],
          ["Head type (dish end)", RLA_HEAD_LABEL[state.calc.headType], "", RLA_HEAD_CLAUSE[state.calc.headType]],
          ["Design pressure P", fmt(Number(state.calc.designPressure) || null, 4), state.calc.pressureUnit === "MPa" ? "MPa" : state.calc.pressureUnit === "KGF_CM2" ? "kg/cm\u00b2" : state.calc.pressureUnit === "BAR" ? "bar" : "psi", "\u2014"],
          ["Allowable stress S", fmt(Number(state.calc.allowableStress) || null, 2), state.calc.stressUnit === "MPa" ? "MPa" : state.calc.stressUnit === "KGF_CM2" ? "kg/cm\u00b2" : state.calc.stressUnit === "BAR" ? "bar" : "psi", "ASME Sec. II, Part D"],
          ["Weld joint efficiency E", fmt(Number(state.calc.jointEfficiency) || null, 2), "\u2014", "ASME VIII-1, UW-12"],
          ["Corrosion allowance CA", fmt(lengthToMm(Number(state.calc.corrosionAllowance) || 0, state.calc.corrosionAllowanceUnit) || null, 2), "mm", "\u2014"],
          ["Shell inside diameter D", fmt(lengthToMm(Number(state.calc.shellDiameterMm) || 0, state.calc.shellDiameterUnit) || null, 1), "mm", "\u2014"],
          ["Shell design thickness", fmt(lengthToMm(Number(state.calc.shellDesignThicknessMm) || 0, state.calc.shellDesignThicknessUnit) || null, 2), "mm", "\u2014"],
          ["Dish end inside diameter D", fmt(lengthToMm(Number(state.calc.dishDiameterMm) || 0, state.calc.dishDiameterUnit) || null, 1), "mm", "\u2014"],
          ["Dish end design thickness", fmt(lengthToMm(Number(state.calc.dishDesignThicknessMm) || 0, state.calc.dishDesignThicknessUnit) || null, 2), "mm", "\u2014"],
          ["Shell MOC", state.calc.shellMoc || "\u2014", "", ""],
          ["Head MOC", state.calc.headMoc || "\u2014", "", ""],
          ["Nozzle MOC", state.calc.nozzleMoc || "\u2014", "", ""],
        ],
        tableFlow,
      );
      y += 6;
    }
    for (const key of RLA_CALC_KEYS) {
      const subEntry = take(`calc.${key}`);
      if (!subEntry) continue;
      drawPlanHeading(subEntry, 60);
      switch (key) {
        case "shellLife": {
          if (calc.shell) {
            y = readingsTable("Shell", calc.shell);
            y += 4;
            y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(rateStepsOf(calc.shell)), tableFlow);
          }
          break;
        }
        case "dishEndLife": {
          if (calc.dish) {
            y = readingsTable("Dish end", calc.dish);
            y += 4;
            y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(rateStepsOf(calc.dish)), tableFlow);
          }
          break;
        }
        case "nozzleLife": {
          for (const nz of calc.nozzles) {
            drawSectionHeading(nz.label, 10.5, 4, 60);
            if (nz.tActual !== null) {
              y = drawRlaTable(
                doc, y,
                [107.8, 107.8, 107.8, 107.8, 107.8],
                ["Nozzle", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Pipe OD (mm)"],
                [[nz.label, nz.tInitial !== null ? fmt(nz.tInitial, 2) : "\u2014", nz.tPrevious !== null ? fmt(nz.tPrevious, 2) : "\u2014", fmt(nz.tActual, 2), nz.odMm !== null ? fmt(nz.odMm, 2) : "\u2014"]],
                tableFlow,
              );
              y += 4;
              y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(rateStepsOf(nz)), tableFlow);
            }
            y += 4;
          }
          break;
        }
        case "allowableStress": {
          y = drawRlaTable(
            doc, y,
            [110, 175, 130, 124],
            ["Component", "MOC", "Max. allowable stress S", "Joint efficiency E"],
            [
              ["Shell", state.calc.shellMoc || "\u2014", `${fmt(Number(state.calc.allowableStress) || null, 2)} ${state.calc.stressUnit === "MPa" ? "MPa" : state.calc.stressUnit === "KGF_CM2" ? "kg/cm\u00b2" : "psi"}`, fmt(Number(state.calc.jointEfficiency) || null, 2)],
              ["Dish end", state.calc.headMoc || "\u2014", "\u2014", "\u2014"],
              ["Nozzles", state.calc.nozzleMoc || "\u2014", "\u2014", "\u2014"],
            ],
            tableFlow,
          );
          y += 4;
          break;
        }
        case "shellMinThickness": {
          if (calc.shell) {
            y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(calc.shell.steps), tableFlow);
            y += 4;
          }
          break;
        }
        case "dishEndMinThickness": {
          if (calc.dish) {
            y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(calc.dish.steps), tableFlow);
            y += 4;
          }
          break;
        }
        case "nozzleMinThickness": {
          for (const nz of calc.nozzles) {
            drawSectionHeading(nz.label, 10.5, 4, 60);
            if (nz.steps.length > 0) {
              y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(nz.steps), tableFlow);
              y += 4;
            }
          }
          break;
        }
      }
    }
    // Applicable code references (RLA Calculation Software.pdf §7).
    if (state.remanentLifeCalculation.enabled) {
      drawSectionHeading("Applicable Code References", FONT_SIZE_BODY, 8, 80);
      const refs: string[][] = [
        ["Cylindrical shell", "ASME VIII-1, UG-27(c)(1)"],
        [state.calc.headType === "TORI_STANDARD" ? "Standard torispherical head" : state.calc.headType === "TORI_GENERAL" ? "General torispherical head" : state.calc.headType === "HEMISPHERICAL" ? "Hemispherical head" : state.calc.headType === "FLAT" ? "Flat head" : state.calc.headType === "CONICAL" ? "Conical head" : "Ellipsoidal head", RLA_HEAD_CLAUSE[state.calc.headType]],
        ["Nozzle neck thickness", "ASME VIII-1, UG-45 + UG-16(b)"],
        ["Allowable stress", "ASME Section II, Part D"],
        ["Joint efficiency", "ASME VIII-1, UW-12"],
        ["Remaining life calculation", "API 510, Section 7.1 / 7.2 (11th edition)"],
        ["General metal loss", "API 579-1, Part 4"],
        ["Local metal loss", "API 579-1, Part 5"],
        ["Pitting corrosion", "API 579-1, Part 6"],
      ];
      y = drawRlaTable(doc, y, [269, 270], ["Assessment", "Code reference"], refs, tableFlow);
      y += 4;
      const note = "The formulas above are for internal pressure and are subject to the respective code applicability limits. Verify the clause references and formula applicability limits against the controlled copy of the applicable ASME code edition before issuing the final client report.";
      for (const wl of wrapRlaCell(doc, note, USABLE_W, 9.5)) {
        if (y + 14 > CONTENT_BOTTOM) y = addRlaPage();
        doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#555");
        doc.text(wl, MARGIN, y, { width: USABLE_W });
        y += 12;
      }
      doc.fillColor("#000");
    }
  }

  // ═══ 8 INSPECTION PHOTOGRAPHS — one per page, caption below ═══
  const photosEntry = take("photos");
  if (photosEntry) {
    // Every photo reference resolves through resolveStoredFile BEFORE the
    // existence filter: legacy absolute paths recorded by an earlier
    // checkout are re-rooted (or basename-searched) into this workspace, so
    // an uploaded photograph is never silently omitted from the report
    // because its stored path points at a machine that no longer exists.
    const printablePhotos = state.photos
      .map((p) => ({ ...p, resolved: p.path ? resolveStoredFile(p.path) : null }))
      .filter((p) => p.enabled && p.resolved && existsSync(p.resolved));
    if (printablePhotos.length > 0) {
      drawPlanHeading(photosEntry, 220);
      for (const [pi, photo] of printablePhotos.entries()) {
        try {
          const prepared = await loadEmbeddableImage(photo.resolved!);
          const buf = prepared ?? readFileSync(photo.resolved!);
          if (pi === 0) {
            y = drawPhotoAt(buf, photo.caption, "Photograph 1", y + 6);
          } else {
            y = addRlaPage();
            drawPhotoPage(doc, buf, photo.caption, pi + 1);
          }
        } catch (err) {
          console.error("[RLA PDF] photo embed failed:", err);
        }
      }
    }
  }

  // ═══ CLOSING SECTIONS (RLA Tank final pages) — printed AFTER Inspection
  // Photographs: Reference Documents · Scope of Work · Equipment Used ·
  // Calibration Standards · Personnel Qualification and Certification.
  // All five are editable in the editor, saved with the formState and never
  // hardcoded. Headings use the Tank narrative style (16 pt bold main
  // section headings); tables use the Tank bordered table painter. ──
  const tankUsable = USABLE_W;
  const tTable = (
    rows: Array<Array<{ text: string; bold?: boolean; bg?: boolean | string; w: number; align?: "left" | "center" }>>,
  ): void => {
    if (rows.length === 0) return;
    const tabFont = TANK_TABLE_FONT;
    const tabLineH = Math.max(DPT_LINE_H, tabFont * 1.3);
    const totalW = rows[0]?.reduce((a, c) => a + c.w, 0) ?? 1;
    const headerCells = rows.length > 1 && rows[0].every((c) => c.bold && c.bg) ? rows[0] : null;
    type TCell = { text: string; bold?: boolean; bg?: boolean | string; w: number; align?: "left" | "center"; cw: number; lines: string[] };
    const measureRow = (cells: typeof rows[number]): { measured: TCell[]; rH: number } => {
      let maxLines = 1;
      const measured = cells.map((c) => {
        const cw = (tankUsable * c.w) / totalW;
        const lines = wrapPdfCellLines(doc, c.text, cw - 8, c.bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR, tabFont);
        maxLines = Math.max(maxLines, lines.length);
        return { ...c, cw, lines };
      });
      const rH = Math.max(20, maxLines * tabLineH + 8);
      return { measured, rH };
    };
    const drawRow = (measured: TCell[], rH: number): void => {
      let x = MARGIN;
      for (const c of measured) {
        const fill = typeof c.bg === "string" ? c.bg : c.bg ? DPT_LABEL_BG : "#ffffff";
        doc.rect(x, y, c.cw, rH).fill(fill);
        doc.font(c.bold ? TABLE_FONT_BOLD : TABLE_FONT_REGULAR).fontSize(tabFont).fillColor("#000");
        let ly = y + (rH - c.lines.length * tabLineH) / 2 + 1;
        for (const ln of c.lines) {
          // Centre EACH WRAPPED LINE inside the cell (Tank correction).
          const tx = c.align === "center" ? x + (c.cw - doc.widthOfString(ln)) / 2 : x + 4;
          doc.text(ln, tx, ly, { width: c.cw - 8, lineBreak: false });
          ly += tabLineH;
        }
        x += c.cw;
      }
      doc.rect(MARGIN, y, tankUsable, rH).stroke(TABLE_OUTER_BORDER);
      let vx = MARGIN;
      for (let i = 0; i < measured.length - 1; i++) {
        vx += (tankUsable * measured[i].w) / totalW;
        doc.moveTo(vx, y).lineTo(vx, y + rH).stroke(TABLE_INNER_BORDER);
      }
      doc.fillColor("#000");
    };
    const paintRow = (cells: typeof rows[number], isHeader = false): void => {
      const { measured, rH } = measureRow(cells);
      if (y + rH > CONTENT_BOTTOM) {
        y = addRlaPage();
        if (headerCells && !isHeader) paintRow(headerCells, true);
      }
      drawRow(measured, rH);
      y += rH;
    };
    const bodyRows = headerCells ? rows.slice(1) : rows;
    const totalH =
      (headerCells ? measureRow(headerCells).rH : 0) +
      bodyRows.reduce((a, c) => a + measureRow(c).rH, 0);
    if (y + totalH > CONTENT_BOTTOM && totalH <= CONTENT_BOTTOM - HEADER_CONTENT_TOP) y = addRlaPage();
    if (headerCells) paintRow(headerCells, true);
    for (const cells of bodyRows) paintRow(cells);
    y += 6;
  };
  const tNote = (text: string, colour = "#6B7280"): void => {
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(colour);
    const h = doc.heightOfString(text, { width: tankUsable });
    if (y + h > CONTENT_BOTTOM) y = addRlaPage();
    doc.text(text, MARGIN, y, { width: tankUsable });
    y += h + 6;
    doc.fillColor("#000");
  };
  // Narrative rich flow for the closing text sections — returns false when
  // the value carries no printable content. A PLAIN-text value (not the
  // RT1 JSON the rich editor saves) still prints as clean paragraphs, so
  // the body can never disagree with the section plan.
  const tankNarrRichFlow = (value: string): boolean => {
    const richSegsRaw = parseRt1(value);
    let segs = richSegsRaw ? sanitizeRt1Segs(richSegsRaw) : null;
    if (!segs || !segs.length) {
      const plain = value
        .replace(/<[^>]*>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!plain) return false;
      segs = [{ t: plain }];
    }
    const bodyH = richBlockHeight(doc, tankUsable, segs, FONT_SIZE_BODY, RICH_LINE_H);
    if (y + bodyH > CONTENT_BOTTOM) y = addRlaPage();
    const drawn = drawRichBlock(doc, MARGIN, y, tankUsable, segs, FONT_SIZE_BODY, {
      lineH: RICH_LINE_H,
      maxY: CONTENT_BOTTOM,
      onPageBreak: () => addRlaPage(),
      justify: true,
    });
    y = drawn.y + 8;
    doc.fillColor("#000");
    return true;
  };

  // ── Reference Documents (Sl.No. table) ──
  const referenceDocsEntry = take("referenceDocs");
  if (referenceDocsEntry) {
    const refRows: Array<Array<{ text: string; bold?: boolean; bg?: boolean; w: number; align?: "left" | "center" }>> = [
      [
        { text: "Sl.No.", bold: true, bg: true, w: 10, align: "center" },
        { text: "Reference Document", bold: true, bg: true, w: 90 },
      ],
    ];
    const activeRefs = state.closing.referenceDocs.rows.filter((r) => !r.deleted && r.text.trim() !== "");
    activeRefs.forEach((r, i) => {
      refRows.push([
        { text: String(i + 1), w: 10, align: "center" },
        { text: r.text.trim(), w: 90 },
      ]);
    });
    drawPlanHeading(referenceDocsEntry, 100);
    if (activeRefs.length) {
      tTable(refRows);
    } else {
      tNote("No reference documents have been listed.");
    }
    y += 6;
  }

  // ── Scope of Work ──
  const scopeOfWorkEntry = take("scopeOfWork");
  if (scopeOfWorkEntry) {
    drawPlanHeading(scopeOfWorkEntry, 100);
    if (!tankNarrRichFlow(state.closing.scopeOfWork.value)) {
      tNote("No scope of work has been entered for this section.");
    }
    y += 4;
  }

  // ── Equipment Used ──
  const equipmentUsedEntry = take("equipmentUsed");
  if (equipmentUsedEntry) {
    drawPlanHeading(equipmentUsedEntry, 100);
    if (!tankNarrRichFlow(state.closing.equipmentUsed.value)) {
      tNote("No equipment details have been entered for this section.");
    }
    y += 4;
  }

  // ── Calibration Standards ──
  const calibrationStandardsEntry = take("calibrationStandards");
  if (calibrationStandardsEntry) {
    drawPlanHeading(calibrationStandardsEntry, 100);
    if (!tankNarrRichFlow(state.closing.calibrationStandards.value)) {
      tNote("No calibration standards have been entered for this section.");
    }
    y += 4;
  }

  // ── Personnel Qualification and Certification — the same structured
  //    Sl.No. / Name / Position / Qualification table the Tank report uses
  //    (never a plain text box). ──
  const personnelEntry = take("personnel");
  if (personnelEntry) {
    const persRows: Array<Array<{ text: string; bold?: boolean; bg?: boolean; w: number; align?: "left" | "center" }>> = [
      [
        { text: "Sl.No.", bold: true, bg: true, w: 8, align: "center" },
        { text: "Name", bold: true, bg: true, w: 24 },
        { text: "Position", bold: true, bg: true, w: 34 },
        { text: "Qualification", bold: true, bg: true, w: 34 },
      ],
    ];
    const personnel = state.closing.personnel.length
      ? state.closing.personnel
      : [{ id: "e1", name: "", position: "", qualification: "" }];
    personnel.forEach((p, i) => {
      persRows.push([
        { text: String(i + 1), w: 8, align: "center" },
        { text: p.name || "—", w: 24 },
        { text: p.position || "—", w: 34 },
        { text: p.qualification || "—", w: 34 },
      ]);
    });
    drawPlanHeading(personnelEntry, 100);
    tTable(persRows);
    y += 6;
  }

  // ═══ 9 CERTIFICATES — the Tank-RLA three-section certification flow ═══
  // API 570 Inspector Certificate · ASNT NDT UT Level 2 Certificates ·
  // Inspection UT Instrument Calibration Certificate — one continuous
  // two-certificates-per-page flow with greedy packing (a new page starts
  // only when the remaining space cannot take the next complete
  // certificate). Every certificate carries its own heading (never the
  // uploaded filename) and its optional caption line; aspect ratio is
  // always preserved (fit, never stretch or crop); multi-page PDF
  // certificates continue on their own full-area pages. The sections print
  // only when at least one certificate file exists; an empty category
  // prints its heading and note inline.
  if (state.certificates.length > 0) {
    const CERT_SUBHEAD_H = 22;
    const CERT_HEADING_H = 18;
    const CERT_CAPTION_H = 18;
    const CERT_GAP = 24;
    const CERT_SLOT_OVERHEAD = CERT_SUBHEAD_H + CERT_HEADING_H + CERT_CAPTION_H;

    const certHeadingLabel = (c: (typeof state.certificates)[number]): string => {
      const t = (c.title || "").trim();
      if (c.category === "PERSONNEL") {
        if (t.includes("NDT Level 3")) return "NDT Level 3 Certificate";
        if (t.includes("NDT Level 2")) return "NDT Level 2 Certificate";
        return "Inspector Certificate";
      }
      return "Instrument Calibration Certificate";
    };
    const certCaptionOf = (c: (typeof state.certificates)[number]): string => c.caption.trim();

    // Fit a buffer inside a rectangle (aspect preserved, centered) — the
    // shared fitInside helper the other report families use.
    const drawCertImage = (buf: Buffer, sx: number, sy: number, sw: number, sh: number): void => {
      try {
        doc.image(buf, sx, sy, { fit: [sw, sh], align: "center", valign: "center" });
      } catch {
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#999");
        doc.text("[Could not embed certificate image]", sx, sy + sh / 2, { width: sw, align: "center" });
        doc.fillColor("#000");
      }
    };

    /** Draw one certificate slot; returns extra full pages printed for a
        multi-page PDF certificate. */
    const drawCertSlot = async (
      cert: (typeof state.certificates)[number],
      slotX: number,
      slotY: number,
      slotW: number,
      slotH: number,
      sectionHeading: string | null,
    ): Promise<number> => {
      if (sectionHeading) {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_SECTION).fillColor("#000");
        doc.text(sectionHeading, slotX, slotY, { width: slotW });
        doc.fillColor("#000");
      }
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(certHeadingLabel(cert), slotX, slotY + CERT_SUBHEAD_H, { width: slotW, align: "center" });
      doc.fillColor("#000");
      const caption = certCaptionOf(cert);
      if (caption) {
        doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text(caption, slotX, slotY + CERT_SUBHEAD_H + CERT_HEADING_H + 1, { width: slotW, align: "center" });
        doc.fillColor("#000");
      }
      const imgY = slotY + CERT_SLOT_OVERHEAD;
      const imgH = Math.max(40, slotH - CERT_SLOT_OVERHEAD);
      const resolvedPath = resolveStoredFile(cert.filePath);
      if (!resolvedPath || !existsSync(resolvedPath)) {
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#666");
        doc.text(
          `[Certificate file missing on disk: ${cert.fileName} — re-upload it in the editor]`,
          slotX, imgY + imgH / 2, { width: slotW, align: "center" },
        );
        doc.fillColor("#000");
        return 0;
      }
      const ext = (cert.fileExtension || "").toLowerCase();
      if (ext === ".pdf") {
        const pageBuffers = await rasterizePdfPages(resolvedPath);
        if (pageBuffers.length === 0) {
          doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#999");
          doc.text(`[Could not rasterize PDF certificate: ${cert.fileName}]`, slotX, imgY + imgH / 2, {
            width: slotW, align: "center",
          });
          doc.fillColor("#000");
          return 0;
        }
        drawCertImage(pageBuffers[0], slotX, imgY, slotW, imgH);
        // Remaining pages of the SAME PDF certificate: full-area pages with
        // the certificate's heading + caption repeated above each one.
        for (let p = 1; p < pageBuffers.length; p++) {
          y = addRlaPage();
          let fy = y;
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
          doc.text(certHeadingLabel(cert), MARGIN, fy, { width: USABLE_W, align: "center" });
          doc.fillColor("#000");
          fy += CERT_HEADING_H;
          if (caption) {
            doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor("#000");
            doc.text(caption, MARGIN, fy + 1, { width: USABLE_W, align: "center" });
            doc.fillColor("#000");
          }
          fy += CERT_CAPTION_H;
          doc.font(FONT_REGULAR).fontSize(8).fillColor("#666");
          doc.text(`Page ${p + 1} of ${pageBuffers.length}`, MARGIN, fy, { width: USABLE_W, align: "center" });
          doc.fillColor("#000");
          fy += 14;
          drawCertImage(pageBuffers[p], MARGIN, fy, USABLE_W, Math.max(60, CONTENT_BOTTOM - fy));
        }
        return pageBuffers.length - 1;
      }
      if ([".png", ".jpg", ".jpeg"].includes(ext)) {
        try {
          const prepared = await loadEmbeddableImage(resolvedPath);
          const buf = prepared ?? readFileSync(resolvedPath);
          drawCertImage(buf, slotX, imgY, slotW, imgH);
        } catch {
          doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#999");
          doc.text("[Could not embed certificate image]", slotX, imgY + imgH / 2, { width: slotW, align: "center" });
          doc.fillColor("#000");
        }
        return 0;
      }
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#666");
      doc.text(
        `[${ext.toUpperCase()} certificate: ${cert.fileName} — preview not available]`,
        slotX, imgY + imgH / 2, { width: slotW, align: "center" },
      );
      doc.fillColor("#000");
      return 0;
    };

    // ── RLA Tank three-section certificate presentation (client-specified
    //    order): the certificates print as THREE main sections — API 570
    //    Inspector Certificate · ASNT NDT UT Level 2 Certificates ·
    //    Inspection UT Instrument Calibration Certificate — sharing ONE
    //    continuous two-certificates-per-page flow: certificates pack
    //    GREEDILY, and a new page starts only when the remaining space
    //    cannot take the next complete certificate. An empty category prints
    //    its heading and note INLINE (never on a wasted fresh page). Slots
    //    keep the shared fixed size (sized so two headed slots fit one
    //    page) — consistent image areas, captions and alignment across
    //    every certificate.
    const tankCertGroups: Array<{
      entry: RlaSectionPlanEntry | null;
      title: string;
      certs: (typeof state.certificates)[number][];
    }> = [
      {
        entry: take("certApi570"),
        title: "API 570 Inspector Certificate",
        certs: state.certificates.filter(
          (c) => c.category === "PERSONNEL" && /^api\s*570/i.test(c.title || ""),
        ),
      },
      {
        entry: take("certNdt"),
        title: "ASNT NDT UT Level 2 Certificates",
        certs: state.certificates.filter(
          (c) => c.category === "PERSONNEL" && !/^api\s*570/i.test(c.title || ""),
        ),
      },
      {
        entry: take("certInstrument"),
        title: "Inspection UT Instrument Calibration Certificate",
        certs: state.certificates.filter((c) => c.category === "EQUIPMENT"),
      },
    ];
    // Slot geometry with a section heading reserved for the LOWER slot —
    // the worst case (two certificates, each opening its own section on one
    // page) drives the fixed slot size, so EVERY certificate keeps an
    // identical image area.
    const tankCertHeadingReserve = FONT_SIZE_MAIN * 1.4 + 8;
    const tankCertSlotH = Math.floor(
      (CONTENT_BOTTOM - HEADER_CONTENT_TOP - CERT_GAP - tankCertHeadingReserve) / 2,
    );
    const tankCertImgH = Math.max(40, tankCertSlotH - CERT_SLOT_OVERHEAD);

    for (const g of tankCertGroups) {
      if (!g.entry) continue;
      if (g.certs.length === 0) {
        // The section stays listed (never omitted) — heading + note inline,
        // moved to the next page only when the block cannot fit there.
        const noteH = FONT_SIZE_BODY * 1.4;
        const reserveHead = FONT_SIZE_MAIN * 1.4 + 8 + noteH + 8;
        if (y + reserveHead > CONTENT_BOTTOM) y = addRlaPage();
        drawPlanHeading(g.entry, noteH + 10);
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#6B7280");
        doc.text("No certificates of this category have been uploaded.", MARGIN, y, { width: USABLE_W });
        doc.fillColor("#000");
        y += noteH + 12;
        continue;
      }
      let headingDrawn = false;
      for (const cert of g.certs) {
        const needH = (headingDrawn ? 0 : tankCertHeadingReserve) + tankCertSlotH;
        if (y + needH > CONTENT_BOTTOM) {
          y = addRlaPage();
          if (!headingDrawn) {
            drawPlanHeading(g.entry, 60);
            headingDrawn = true;
          }
        } else if (!headingDrawn) {
          drawPlanHeading(g.entry, 60);
          headingDrawn = true;
        }
        const extra = await drawCertSlot(cert, MARGIN, y, USABLE_W, tankCertSlotH, null);
        y += tankCertSlotH + CERT_GAP;
        if (extra > 0) y = addRlaPage(); // multi-page PDF certificate consumed the page
      }
    }
  }

  doc.end();
  await new Promise<void>((resolve) => doc.on("end", () => resolve()));
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}
