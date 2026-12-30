// ─── RLA (Remaining Life Assessment) report — WORD (.docx) generator ───
// The Word counterpart of generateRlaFirstPagePdf (src/lib/pdf/rla-report.ts),
// built on the SHARED docx toolkit (word/docx-kit.ts) exactly like the
// Hardness and ECT Word generators. Both exports read their page geometry
// and table column widths from the same source (the RLA PDF's constants and
// the shared hardness-layout page model), so the Word download and the PDF
// download are the same document:
//   1. Cover page — service logo LEFT, company name + report title CENTERED,
//      client logo RIGHT, the framed main image, the three sign-off boxes.
//   2. Table of Contents — entries collected from the sections that actually
//      print; page numbers EXACT via a two-pass measurement (the same
//      architecture ect-report.ts uses, and the caller may also supply the
//      measured rows through tocData).
//   3. Result → Observation and Summary (rich text through the shared RT1
//      engine) and the Remanent Life Summary heading + component table.
//   4. Remanent Life Calculation — always on its own fresh page: the main
//      heading, Design Data and Head Geometry, the seven client-specified
//      sub-sections with their calculation tables, Applicable Code References.
//   5+ Inspection photographs and drawings — ONE per page, heading ABOVE,
//      framed image, editable caption BELOW.
// Excluded (enabled=false) sections, photos and drawings never reach the
// document — and never reach the Table of Contents either, exactly like the
// PDF. An IR block list is built from the same values the PDF uses, then
// validated and corrected BEFORE the .docx is materialised.
import {
  AlignmentType,
  Document,
  Footer,
  LineRuleType,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  TextRun,
} from "docx";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  imageSize,
  parseRt1,
  sanitizeRt1Segs,
  rasterizePdfPages,
  type PdfRtSeg,
} from "@/lib/pdf/pipeline-report";
import { resolveClientLogo, CLIENT_LOGO_DIR } from "@/lib/client-logo-mapping";
import { resolveProviderLogoPath } from "@/lib/provider-logos";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
} from "@/lib/report-frontpage";
import {
  RLA_REPORT_TITLE,
  RLA_SECTION_TITLES,
  RLA_BODY_TITLES,
  RLA_CALC_KEYS,
  RLA_CALC_LABELS,
  RLA_TECH_CATEGORIES,
  normalizeRlaFormState,
  buildRlaSectionPlan,
  utAverage,
  type RlaFormState,
  type RlaCertificate,
  type RlaSectionPlanEntry,
  type RlaSignatory,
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
import { PAGE, HEADER, TABLE, ptToTwip, DOCX } from "@/lib/hardness-layout";
import {
  type Block,
  type ParBlock,
  type ImageBlock,
  type CellSpec,
  type RowSpec,
  type TableBlock,
  type RunSpec,
  type DocImage,
  type Align,
  validateAndCorrectBlocks,
  materialise,
  textWidthPt,
  wrapLinesPt,
  imageFormat,
  safeParse,
  par,
  pageBreak,
  spacer,
  textParCell,
  commonSignOffWordBlocks,
  FONT_FAMILY,
} from "@/lib/word/docx-kit";

// ═══ Type scale (the shared Word report hierarchy) ═══
// body / table text 12.5 pt, subheadings 14.5 pt, main section titles 16 pt —
// Calibri (metric twin of the PDF's Carlito) everywhere via docx-kit.
const BODY_PT = 12.5;
const SUB_PT = 14.5;
const MAIN_PT = 16;
const BODY_HALF = Math.round(BODY_PT * 2); // 25
const SUB_HALF = Math.round(SUB_PT * 2);   // 29
const MAIN_HALF = Math.round(MAIN_PT * 2); // 32

// ═══ Page geometry — the RLA PDF's exact numbers ═══
// PAGE_W/PAGE_H/MARGIN come from the shared layout (A4 portrait, 28 pt);
// CONTENT_BOTTOM is the RLA PDF's own printable bottom (PAGE_H − 62, so
// everything ends above the page number).
const CONTENT_BOTTOM_PT = PAGE.h - 62;
const CONTENT_H_PT = CONTENT_BOTTOM_PT - PAGE.margin;
const USABLE_W = PAGE.w - 2 * PAGE.margin;
const CONTENT_W = DOCX.contentWTwip;

const FILL_HEADER = "EEF2F7";   // the RLA PDF's calc-table header fill
const BORDER_GREY = "999999";   // the RLA PDF's table/frame border colour
const NOTE_GREY = "555555";     // the small print notes
const FOOTER_GREY = "666666";   // the "Page N" footer colour
const CELL_LINE_H = 15;         // one wrapped line at 12.5 pt
const RICH_LINE_H = 16;         // rich-text line height (12.5 × 1.28)

// ── Image budgets (pt) ──
const MAIN_IMG_MAX_W = USABLE_W - 24;  // the PDF's framed main image (6 pt pad)
const MAIN_IMG_MAX_H = 495;            // cover band + image + sign-off ≤ page

// ── Calculation table geometry — the RLA PDF's exact column widths ──
const CALC_TABLE_COLS = [95, 160, 148, 64, 72];

// ── Landscape geometry — the Remaining Life Calculation table prints in a
//    LANDSCAPE Word section (the same layout decision as the PDF: the A4
//    sheet turns sideways so the fixed parameter rows plus the schedule
//    columns keep readable widths — never compressed). ──
const LAND_USABLE_PT = PAGE.h - 2 * PAGE.margin;
const LAND_CONTENT_W_TWIP = ptToTwip(LAND_USABLE_PT);

// Corroded-portion photograph grid (six per page — 2 columns × 3 rows).
const PHOTO_GRID_ROW_H_PT = Math.floor((CONTENT_H_PT - 44) / 3);
const PHOTO_GRID_CELL_W_PT = Math.floor(USABLE_W / 2);
const PHOTO_GRID_IMG_H_PT = PHOTO_GRID_ROW_H_PT - 34;

type RlaTocEntry = { num: string; title: string; level: 0 | 1 | 2; page: number };

// ═══ Image loading — the same pipeline the PDF uses ═══
async function loadDocImage(filePath: string): Promise<DocImage | null> {
  try {
    const buf = await loadEmbeddableImage(filePath);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  } catch {
    return null;
  }
}

// ═══ Table builders ═══

// A calc-style grid table: light-blue header row, grey single-line borders,
// wrapped cells with computed exact row heights (never overflows), left
// aligned text — the drawRlaTable look in Word units.
function gridTable(
  headers: string[],
  widthsPt: number[],
  rowsData: string[][],
  opts: { minRowH?: number; /** Content width for a non-default section
      (the landscape Remaining Life Calculation tables). */ contentWTwip?: number;
      /** Cell font size in pt (default BODY_PT — the 12.5 pt narrative size).
      The wide transposed calculation table renders at the PDF's 9.5 pt
      table size so both exports carry the SAME type scale. */ fontPt?: number;
      /** Width (pt) treated as unavailable when measuring wrapped lines —
      covers Word's default cell margins and renderer metric drift so a
      near-boundary label that wraps one line more than predicted can never
      be clipped by the exact row height. */ wrapSafetyPt?: number } = {},
): TableBlock {
  const contentW = opts.contentWTwip ?? CONTENT_W;
  const fontPt = opts.fontPt ?? BODY_PT;
  const fontHalf = Math.round(fontPt * 2);
  const widths = widthsPt.map(ptToTwip);
  widths[widths.length - 1] += contentW - widths.reduce((a, b) => a + b, 0);
  const wrapW = (c: number) => Math.max(24, widthsPt[c] - 2 * TABLE.cellPad - (opts.wrapSafetyPt ?? 0));
  const headLines = headers.map((h, c) => wrapLinesPt(h, wrapW(c), fontPt, true).length);
  const headH = Math.max(TABLE.minRowH, Math.max(...headLines) * CELL_LINE_H + 2 * TABLE.cellPad);
  const rows: RowSpec[] = [{
    header: true,
    exactHeightTwip: ptToTwip(headH),
    cells: headers.map((h, c) => textParCell(h, {
      wTwip: widths[c], fill: FILL_HEADER, bold: true, borderHex: BORDER_GREY, sizeHalfPt: fontHalf,
    }, ptToTwip(CELL_LINE_H))),
  }];
  for (const r of rowsData) {
    const lines = Math.max(1, ...r.map((cell, c) => wrapLinesPt(cell, wrapW(c), fontPt).length));
    const h = Math.max(opts.minRowH ?? TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad);
    rows.push({
      exactHeightTwip: ptToTwip(h),
      cells: r.map((cell, c) => textParCell(cell, {
        wTwip: widths[c], borderHex: BORDER_GREY, sizeHalfPt: fontHalf,
      }, ptToTwip(CELL_LINE_H))),
    });
  }
  return { kind: "table", colWidths: widths, rows, borders: "grid" };
}

// A full-width bordered image area (one cell, grey border, image centered
// with its aspect ratio preserved) — the PDF's #999 drawing/photo frame.
function imageFrame(img: DocImage, maxWPt: number, maxHPt: number): TableBlock {
  return {
    kind: "table",
    colWidths: [CONTENT_W],
    borders: "none",
    rows: [{
      cells: [{
        wTwip: CONTENT_W,
        borderHex: BORDER_GREY,
        children: [{ kind: "image", img, maxWPt, maxHPt, align: "center" } as ImageBlock],
      }],
    }],
  };
}

// The cover's placeholder band when the main image is missing / unreadable —
// a quiet framed area with the same text the PDF prints.
function placeholderFrame(text: string, heightPt: number): TableBlock {
  return {
    kind: "table",
    colWidths: [CONTENT_W],
    borders: "none",
    rows: [{
      exactHeightTwip: ptToTwip(heightPt),
      cells: [{
        wTwip: CONTENT_W,
        borderHex: "BBBBBB",
        children: [par([{ text, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }], { align: "center" })],
      }],
    }],
  };
}

// ═══ Calculation helpers — copied verbatim from the RLA PDF generator ═══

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

// ═══ ToC page-number measurement — render the pass-one docx with soffice and
// locate each heading's page via pdftotext landmarks. Falls back to blank
// numbers when the renderer is unavailable. ═══
function measureTocPages(docx: Buffer, landmarks: string[]): Map<string, number> {
  const out = new Map<string, number>();
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), "rla-word-toc-"));
    const docxPath = join(dir, "measure.docx");
    const pdfPath = join(dir, "measure.pdf");
    writeFileSync(docxPath, docx);
    const r = spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, docxPath], { timeout: 90_000 });
    if (r.status !== 0 || !existsSync(pdfPath)) return out;
    const text = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (text.status !== 0) return out;
    const pages = (text.stdout as string).split("\f");
    // scan only the pages AFTER the ToC — every heading also appears as a
    // ToC row, which would otherwise match its own entry.
    const tocIdx = pages.findIndex((p) => p.includes("TABLE OF CONTENTS"));
    let bodyStart = tocIdx >= 0 ? tocIdx + 1 : 0;
    // skip ToC continuation pages (pages dense with dotted-leader rows) so a
    // spilled ToC never reports its own rows as section pages
    while (bodyStart < pages.length && ((pages[bodyStart].match(/\.\s*\.\s*\./g) ?? []).length >= 3)) {
      bodyStart += 1;
    }
    for (const lm of landmarks) {
      for (let i = bodyStart; i < pages.length; i++) {
        if (pages[i].includes(lm)) { out.set(lm, i + 1); break; }
      }
    }
  } catch {
    // no renderer available — the ToC prints without page numbers
  } finally {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
  return out;
}

// ═══ Entry point ═══
export async function generateRlaReportWord(
  reportId: string,
  tocData?: Array<{ num: string; title: string; indent: boolean; page: number }>,
): Promise<Buffer> {
  // ── Data loading — the SAME DB model + form-state normalizer the PDF
  //    generator uses (copied from renderRlaReportPdf). ──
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

  // ── The shared RLA calculation (the editor shows exactly this) ──
  const calc: RlaCalcResult = computeRla(
    state.calc,
    report.inspectionDate instanceof Date
      ? report.inspectionDate.toISOString().slice(0, 10)
      : String(report.inspectionDate ?? "").slice(0, 10),
  );

  // ── Dynamic report logos (client correction) — same rule as the PDF: the
  // cover carries the SELECTED PROVIDER logo on the LEFT (admin-managed
  // provider record) and the SELECTED CLIENT logo on the RIGHT (uploaded
  // logoPath first — resolved through resolveStoredFile so legacy absolute
  // references survive a workspace move — then the exact-name mapping).
  // NO default or unrelated logo: without a selection / logo file the box
  // stays an empty placeholder. loadDocImage preserves the aspect ratio.
  const serviceLogoPath = resolveProviderLogoPath(
    ((report as unknown as { provider?: { logoPath?: string | null } }).provider?.logoPath) ?? null,
  );
  let clientLogoPath = report.client.logoPath ? resolveStoredFile(report.client.logoPath) : null;
  if (!clientLogoPath) {
    const mappedFile = resolveClientLogo(report.client.name);
    const candidate = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    clientLogoPath = candidate && existsSync(candidate) ? candidate : null;
  }
  const serviceLogo = serviceLogoPath ? await loadDocImage(serviceLogoPath) : null;
  const clientLogo = clientLogoPath ? await loadDocImage(clientLogoPath) : null;
  const signImgs = await Promise.all(
    [state.inspectedBy, state.reviewedBy, state.approvedBy].map(async (s) => {
      // Signature scans resolve through resolveStoredFile too — an uploaded
      // signature recorded under a previous workspace root still loads.
      const resolved = s.signaturePath ? resolveStoredFile(s.signaturePath) : null;
      return resolved ? loadDocImage(resolved) : null;
    }),
  );
  // The main first-page image resolves exactly like the PDF renders it:
  // re-rooted stored reference first, verbatim path as a fallback.
  const mainImageResolved = state.mainImagePath ? resolveStoredFile(state.mainImagePath) : null;
  const mainImage = mainImageResolved
    ? await loadDocImage(mainImageResolved)
    : null;

  // ── Print conditions — a section prints only when enabled AND non-empty
  //    (empty rich sections stay hidden; heading-only sections always print).
  //    The printing SET comes from the shared section plan (built below). ──
  const richSegs = (value: string): PdfRtSeg[] | null => {
    const raw = parseRt1(value);
    const segs = raw ? sanitizeRt1Segs(raw) : null;
    if (segs && segs.length > 0) return segs;
    // Plain-text fallback — a non-RT1 (e.g. plain typed) value must still
    // print, so the body can never disagree with the section plan (a
    // plan-printed section whose body was skipped would break the numbering
    // and leave an orphan heading).
    const plain = value
      .replace(/<[^>]*>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return plain ? [{ t: plain }] : null;
  };
  const resultSegs = richSegs(state.result.value);
  const obsSegs = richSegs(state.observationSummary.value);

  // Rich-text blocks into an arbitrary target (the cover captions use it
  // before the body's pushRich exists). defaultAlign applies when a segment
  // carries no explicit alignment (cover captions default to centered).
  const pushRichInto = (target: Block[], segs: PdfRtSeg[], defaultAlign: Align = "both"): void => {
    let currentAlign: string | undefined;
    let paraRuns: RunSpec[] = [];
    const flush = () => {
      if (paraRuns.length === 0) return;
      const align: Align = currentAlign === "center" ? "center"
        : currentAlign === "right" ? "right"
        : currentAlign === "left" ? "left"
        : defaultAlign;
      target.push(par(paraRuns, { align, lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(4) }));
      paraRuns = [];
    };
    for (const seg of segs) {
      if (seg.j !== undefined) currentAlign = seg.j === true ? "both" : seg.j === false ? "left" : seg.j;
      const size = seg.s && seg.s > 0 ? Math.max(14, Math.round(BODY_HALF * seg.s)) : BODY_HALF;
      const chunks = (seg.t ?? "").split("\n");
      chunks.forEach((chunk, ci) => {
        paraRuns.push({
          text: chunk,
          bold: seg.b, italics: seg.i, underline: seg.u,
          color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
          highlight: seg.h, sizeHalfPt: size,
        });
        if (ci < chunks.length - 1) flush();
      });
    }
    flush();
  };

  // ═══ COVER BLOCKS (page 1) ═══
  const cover: Block[] = [];
  // DD/MM/YYYY (slice-only, same rule as the shared fmtReportDateDMY).
  // User-typeable dates may hold any text (a typed DD/MM/YYYY string or an
  // unparseable value) — those print as typed, never crash the export.
  const rlaDmyWord = (v: string): string => {
    const raw = String(v ?? "").trim();
    if (!raw) return "\u2014";
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
      return `${raw.slice(8, 10)}/${raw.slice(5, 7)}/${raw.slice(0, 4)}`;
    }
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    const iso = parsed.toISOString();
    return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  };
  {
    // Logo band — service logo | company + report title + equipment | client
    // logo, NO borders (the PDF cover draws the same arrangement).
    const logoWPt = HEADER.logoBoxW * 0.92;
    const logoHPt = HEADER.logoBoxH * 0.88;
    const midW = CONTENT_W - 2 * ptToTwip(HEADER.logoBoxW);
    const centerChildren: ParBlock[] = [
      par(
        [{ text: REPORT_COMPANY_NAME, bold: true, sizeHalfPt: Math.round(REPORT_COMPANY_FONT_PT * 2), color: REPORT_COMPANY_BLUE.replace("#", "").toUpperCase() }],
        { align: "center", lineTwip: ptToTwip(REPORT_COMPANY_FONT_PT + 2) },
      ),
      // Tank header order: company name → "Remaining Life Assessment"
      // equipment heading → report title.
      par(
        [{ text: "Remaining Life Assessment", bold: true, sizeHalfPt: Math.round(14 * 2), color: "1F2937" }],
        { align: "center", lineTwip: ptToTwip(16) },
      ),
      par(
        [{ text: "Piping Remaining Life Assessment Report", bold: true, sizeHalfPt: Math.round(REPORT_TITLE_FONT_PT * 2) }],
        { align: "center", lineTwip: ptToTwip(REPORT_TITLE_FONT_PT + 2), afterTwip: ptToTwip(4) },
      ),
    ];
    const logoCell = (img: DocImage | null): CellSpec => ({
      wTwip: ptToTwip(HEADER.logoBoxW),
      ...(img ? {} : { borderHex: "DDDDDD" }),
      children: img
        ? [{ kind: "image", img, maxWPt: logoWPt, maxHPt: logoHPt, align: "center" } as ImageBlock]
        : [spacer(56)],
    });
    cover.push({
      kind: "table",
      colWidths: [ptToTwip(HEADER.logoBoxW), midW, ptToTwip(HEADER.logoBoxW)],
      borders: "none",
      rows: [{
        cantSplit: true,
        cells: [
          logoCell(serviceLogo),
          { wTwip: midW, children: centerChildren },
          logoCell(clientLogo),
        ],
      }],
    } as TableBlock);
    // ── RLA Tank cover structure: TWO bordered rich-text title boxes (Box 1
    //    Equipment Name, Box 2 Equipment Description / Title) directly above
    //    the reference diagram, then the diagram inside a FIXED standard
    //    container (Portrait / Landscape selected in the editor; ≈A4 aspect
    //    ratio; aspect-fit — never stretched or cropped), then the common
    //    three-box sign-off band. The three-column spacer rows centre the
    //    narrow (portrait) content.
    const wantPortrait = state.mainImageLayout === "PORTRAIT";
    const usableWPt = CONTENT_W / 20; // twips → pt
    const contWPt = wantPortrait ? Math.min(280, usableWPt) : usableWPt;
    const contHPt = wantPortrait ? 380 : Math.min(Math.round(usableWPt / 1.414), 330);
    const contWTw = ptToTwip(contWPt);
    const sideWTw = Math.max(0, Math.floor((CONTENT_W - contWTw) / 2));
    const emptySideCell = (): CellSpec => ({
      wTwip: sideWTw,
      children: [par([{ text: "" }], { lineTwip: ptToTwip(RICH_LINE_H) })],
    });
    const rleCapParBlocks = (capVal: string): ParBlock[] => {
      const segs = parseRt1(capVal);
      const out: ParBlock[] = [];
      if (!segs || segs.length === 0) return out;
      for (const seg of segs) {
        const size = seg.s && seg.s > 0 ? Math.max(14, Math.round(BODY_HALF * seg.s)) : BODY_HALF;
        const chunks = (seg.t ?? "").split("\n");
        for (const chunk of chunks) {
          out.push(par(
            [{
              text: chunk,
              bold: seg.b, italics: seg.i, underline: seg.u,
              color: seg.c ? seg.c.replace("#", "").toUpperCase() : "000000",
              highlight: seg.h, sizeHalfPt: size,
            }],
            { align: "center", lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(2) },
          ));
        }
      }
      return out;
    };
    cover.push(spacer(6));
    // Box 1 + Box 2 — bordered, container width, centred, height-adaptive.
    for (const cap of [state.frontCaption1.value, state.frontCaption2.value]) {
      const kids = rleCapParBlocks(cap);
      cover.push({
        kind: "table",
        colWidths: [sideWTw, contWTw, sideWTw],
        borders: "none",
        rows: [{
          cantSplit: true,
          cells: [
            emptySideCell(),
            {
              wTwip: contWTw,
              borderHex: "999999",
              children: kids.length ? kids : [par([{ text: "" }], { lineTwip: ptToTwip(RICH_LINE_H) })],
            },
            emptySideCell(),
          ],
        }],
      } as TableBlock);
      cover.push(spacer(3));
    }
    cover.push(spacer(2));
    // The reference diagram inside its fixed standard container — centred,
    // aspect-fit (never stretched or cropped), or the same quiet
    // placeholder the PDF cover shows before the first upload.
    const rleImgKids: (ParBlock | ImageBlock)[] = mainImage
      ? [{ kind: "image", img: mainImage, maxWPt: contWPt - 16, maxHPt: contHPt - 16, align: "center" } as ImageBlock]
      : [par(
          [{ text: "Equipment image will appear here \u2014 upload a primary inspection photo from the editor.", sizeHalfPt: BODY_HALF, color: "999999" }],
          { align: "center", lineTwip: ptToTwip(RICH_LINE_H) },
        )];
    cover.push({
      kind: "table",
      colWidths: [sideWTw, contWTw, sideWTw],
      borders: "none",
      rows: [{
        exactHeightTwip: ptToTwip(contHPt),
        cantSplit: true,
        cells: [
          emptySideCell(),
          { wTwip: contWTw, borderHex: "999999", children: rleImgKids },
          emptySideCell(),
        ],
      }],
    } as TableBlock);
    cover.push(spacer(6));
    // First-page sign-off — the shared commonSignOffWordBlocks builder,
    // the SAME three-box bordered layout the Tank RLA cover prints.
    cover.push(...commonSignOffWordBlocks({
      roles: [
        { label: "Inspected By", name: state.inspectedBy.name, designation: state.inspectedBy.designation, date: rlaDmyWord(state.inspectedBy.date), scan: signImgs[0] },
        { label: "Reviewed By", name: state.reviewedBy.name, designation: state.reviewedBy.designation, date: rlaDmyWord(state.reviewedBy.date), scan: signImgs[1] },
        { label: "Approved By", name: state.approvedBy.name, designation: state.approvedBy.designation, date: rlaDmyWord(state.approvedBy.date), scan: signImgs[2] },
      ],
      contentWTwip: CONTENT_W,
      sizeHalfPt: BODY_HALF,
    }));
  }

  // ═══ BODY BLOCKS (pages 3+) — built first so the ToC rows are known ═══
  // The SAME numbered plan the PDF and the editor consume (buildRlaSectionPlan):
  // 1 Equipment Drawing · 2 Equipment Technical Data (2.1 Reference Standard ·
  // 2.2 Scope of Inspection) · 3 Site Observation (3.1–3.6) · 4 Result ·
  // 5 Observation and Summary · 6 Remanent Life Summary · 7 Remanent Life
  // Calculation (7.1–7.7) · 8 Inspection Photographs.
  const bodyBlocks: Block[] = [];
  const collected: Array<{ num: string; title: string; level: 0 | 1 | 2; landmark: string }> = [];
  const plan = buildRlaSectionPlan(state);
  let planIdx = 0;
  // Consume the plan: returns the numbered entry when the next planned
  // section is `key`; null means that section does not print.
  const take = (key: string): RlaSectionPlanEntry | null => {
    const e = plan[planIdx];
    if (e && e.key === key) {
      planIdx += 1;
      return e;
    }
    return null;
  };
  const pushToc = (entry: RlaSectionPlanEntry): void => {
    collected.push({ num: entry.num, title: entry.title, level: entry.level, landmark: `${entry.num}. ${entry.title}` });
  };

  const mainHeading = (text: string, gapBefore = 0): void => {
    bodyBlocks.push(par(
      [{ text, bold: true, sizeHalfPt: MAIN_HALF }],
      {
        lineTwip: ptToTwip(MAIN_PT), beforeTwip: ptToTwip(gapBefore),
        afterTwip: ptToTwip(6), keepNext: true,
      },
    ));
  };
  const subHeading = (text: string, gapBefore = 0): void => {
    bodyBlocks.push(par(
      [{ text, bold: true, sizeHalfPt: SUB_HALF }],
      {
        lineTwip: ptToTwip(SUB_PT), beforeTwip: ptToTwip(gapBefore),
        afterTwip: ptToTwip(4), keepNext: true,
      },
    ));
  };
  const subSubHeading = (text: string, gapBefore = 0): void => {
    bodyBlocks.push(par(
      [{ text, bold: true, sizeHalfPt: BODY_HALF }],
      {
        lineTwip: ptToTwip(CELL_LINE_H), beforeTwip: ptToTwip(gapBefore),
        afterTwip: ptToTwip(3), keepNext: true,
      },
    ));
  };
  // Plan-aware numbered heading (0 = 16 pt, 1 = 14.5 pt, 2 = 12.5 pt bold).
  const planHeading = (entry: RlaSectionPlanEntry, gapBefore = 0): void => {
    // Tank numbering shapes: main "N. Title" (dot), subs "N.x Title".
    const text =
      entry.level === 0 ? `${entry.num}. ${entry.title}` : `${entry.num} ${entry.title}`;
    if (entry.level === 0) mainHeading(text, gapBefore);
    else if (entry.level === 1) subHeading(text, gapBefore);
    else subSubHeading(text, gapBefore);
    pushToc(entry);
  };
  // Labeled sub-block inside a Details subsection — unnumbered, kept with
  // its content (Observation and Results / Acceptance Criteria).
  const pushLabeledRich = (label: string, value: string): void => {
    const segs = richSegs(value);
    if (!segs) return;
    subSubHeading(label, 4);
    pushRich(segs);
  };
  const pushNarrative = (value: string): void => {
    const segs = richSegs(value);
    if (segs) pushRich(segs);
  };

  // ── Rich-text section — the shared RT1 engine's Word rendering (the same
  //    run model the Hardness/ECT Word generators use): bold / italic /
  //    underline / colour / highlight / list markers / justification ──
  const pushRich = (segs: PdfRtSeg[]): void => {
    let listCounter = 0;
    let currentAlign: string | undefined;
    let paraRuns: RunSpec[] = [];
    // The kind of list the CURRENT paragraph carries — drives the hanging
    // indent (marker on the first line, wrapped text aligned with the
    // text start, never back underneath the bullet / number symbol).
    let curList: "ul" | "ol" | null = null;
    const flush = () => {
      if (paraRuns.length === 0) return;
      const align: Align = currentAlign === "center" ? "center"
        : currentAlign === "right" ? "right"
        : currentAlign === "left" ? "left"
        : "both"; // the PDF renders narrative sections justified
      bodyBlocks.push(par(paraRuns, {
        align,
        lineTwip: ptToTwip(RICH_LINE_H),
        afterTwip: ptToTwip(6),
        ...(curList ? { indentLeftTwip: ptToTwip(18), indentHangingTwip: ptToTwip(18) } : {}),
      }));
      paraRuns = [];
      curList = null;
    };
    for (const seg of segs) {
      if (seg.lb === "ol") { flush(); listCounter += 1; paraRuns = [{ text: `${listCounter}. ` }]; curList = "ol"; currentAlign = undefined; }
      if (seg.lb === "ul") { flush(); paraRuns = [{ text: "• " }]; curList = "ul"; currentAlign = undefined; }
      if (seg.j !== undefined) currentAlign = seg.j === true ? "both" : seg.j === false ? "left" : seg.j;
      const size = seg.s && seg.s > 0 ? Math.max(14, Math.round(BODY_HALF * seg.s)) : BODY_HALF;
      const chunks = (seg.t ?? "").split("\n");
      chunks.forEach((chunk, ci) => {
        paraRuns.push({
          text: chunk,
          bold: seg.b, italics: seg.i, underline: seg.u,
          color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
          highlight: seg.h, sizeHalfPt: size,
        });
        if (ci < chunks.length - 1) flush();
      });
    }
    flush();
  };

  // ── Photographs of one subsection — heading + one photograph per page ──
  // Paths resolve through resolveStoredFile (re-rooted / basename-searched)
  // so photographs uploaded under a previous workspace root still print.
  const pushPhotoGroup = async (entry: RlaSectionPlanEntry, photos: Array<{ path: string; caption: string; enabled: boolean }>): Promise<void> => {
    const printable: Array<{ path: string; caption: string }> = [];
    for (const p of photos) {
      if (!p.enabled || !p.path) continue;
      const resolved = resolveStoredFile(p.path);
      if (!resolved || !existsSync(resolved)) continue;
      printable.push({ path: resolved, caption: p.caption });
    }
    if (!printable.length) return; // files vanished — numbering stays consistent
    planHeading(entry, 4);
    for (const [pi, photo] of printable.entries()) {
      const img = await loadDocImage(photo.path);
      if (!img) continue;
      if (pi > 0) bodyBlocks.push(pageBreak());
      const cap = photo.caption.trim();
      const headH = CELL_LINE_H + 6;
      const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
      bodyBlocks.push(par(
        [{ text: `Photograph ${pi + 1}`, bold: true, sizeHalfPt: BODY_HALF }],
        { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
      ));
      bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - headH - capH - 14) - 12));
      if (cap) {
        bodyBlocks.push(par(
          [{ text: cap, sizeHalfPt: BODY_HALF }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
        ));
      }
    }
  };

  // ── 1 EQUIPMENT DRAWING — one drawing per page: heading ABOVE, framed
  //    drawing, editable caption BELOW (moved to the FRONT of the report) ──
  // Stored references resolve through resolveStoredFile; a reference whose
  // file is genuinely missing prints an explicit notice instead of silently
  // vanishing from the report.
  // ═══ 1. API 570 SUITABILITY FOR CONTINUED SERVICE CERTIFICATION + ═══
  // ═══ 1.1 INSPECTION STATUS AND INSPECTOR SIGNATURE — the RLA Tank front
  //     certification section with the piping standard (API 570 replacing
  //     API 653), reproduced like the PDF: "To whom so ever it may
  //     concern", the Date of Certification + the information lines, the
  //     rich certification body, the status statement, the
  //     Particulars/Details table and the signature/stamp area. ═══
  const apiCertEntry = take("apiCert");
  const inspectionStatusEntry = take("inspectionStatus");
  if (apiCertEntry) {
    mainHeading(`${apiCertEntry.num}. ${apiCertEntry.title}`, 0);
    pushToc(apiCertEntry);
    bodyBlocks.push(par(
      [{ text: "To whom so ever it may concern", bold: true, sizeHalfPt: BODY_HALF, color: "000000" }],
      { lineTwip: ptToTwip(RICH_LINE_H) },
    ));
    bodyBlocks.push(spacer(2));
    // Information lines — three columns at the SAME positions on every
    // line (label | colon | value), the Tank layout.
    const certDmyW = (iso: string): string => {
      const t = String(iso ?? "").trim();
      return /^\d{4}-\d{2}-\d{2}$/.test(t)
        ? `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`
        : t;
    };
    const certInfoEntries: Array<{ label: string; value: string }> = [
      { label: "Date of Certification", value: certDmyW(state.apiCert.dateOfCertification) },
    ];
    for (const f of state.apiCert.infoFields) {
      if (f.locked || String(f.label ?? "").trim() || String(f.value ?? "").trim()) {
        certInfoEntries.push({ label: String(f.label ?? ""), value: String(f.value ?? "") });
      }
    }
    const certLabelWpt = Math.max(
      10,
      ...certInfoEntries.map((e) => textWidthPt(String(e.label).trim() || " ", BODY_HALF / 2, true)),
    );
    const certColonWpt = 10;
    const certValueWpt = Math.max(40, USABLE_W - certLabelWpt - certColonWpt - 8);
    const certInfoRows: RowSpec[] = certInfoEntries.map((e) => {
      const cellPar = (text: string): ParBlock => par(
        [{ text, sizeHalfPt: BODY_HALF, color: "000000" }],
        { lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(3) },
      );
      return {
        cantSplit: true,
        cells: [
          { wTwip: ptToTwip(certLabelWpt), children: [cellPar(e.label)] },
          { wTwip: ptToTwip(certColonWpt), children: [cellPar(":")] },
          { wTwip: ptToTwip(certValueWpt), children: [cellPar(e.value)] },
        ],
      };
    });
    bodyBlocks.push({
      kind: "table",
      colWidths: [ptToTwip(certLabelWpt), ptToTwip(certColonWpt), ptToTwip(certValueWpt)],
      borders: "none",
      rows: certInfoRows,
    } as TableBlock);
    bodyBlocks.push(spacer(4));
    const certBodySegs = richSegs(state.apiCert.body.value);
    if (certBodySegs) pushRich(certBodySegs);
    bodyBlocks.push(spacer(8));

    if (inspectionStatusEntry) {
      subHeading(`${apiCertEntry.num}.1 Inspection Status and Inspector Signature`, 0);
      pushToc(inspectionStatusEntry);
      const stmtSegs = richSegs(state.inspectionStatus.statement.value);
      if (stmtSegs) pushRich(stmtSegs);
      bodyBlocks.push(spacer(4));
      const statusRows = state.inspectionStatus.rows.filter(
        (r) => r.locked || String(r.particulars ?? "").trim() || String(r.details ?? "").trim(),
      );
      if (statusRows.length > 0) {
        const pW = Math.round(USABLE_W * 0.42);
        const dW = USABLE_W - pW;
        const statusTableRows: RowSpec[] = [
          {
            header: true,
            cantSplit: true,
            cells: [
              textParCell("Particulars", { wTwip: ptToTwip(pW), fill: "F1F4F9", bold: true, sizeHalfPt: BODY_HALF, borderHex: BORDER_GREY }, ptToTwip(CELL_LINE_H)),
              textParCell("Details", { wTwip: ptToTwip(dW), fill: "F1F4F9", bold: true, sizeHalfPt: BODY_HALF, borderHex: BORDER_GREY }, ptToTwip(CELL_LINE_H)),
            ],
          },
          ...statusRows.map((r) => {
            const lines = Math.max(
              wrapLinesPt(r.particulars || "—", pW - 2 * TABLE.cellPad, BODY_HALF / 2, r.locked).length,
              wrapLinesPt(r.details || "—", dW - 2 * TABLE.cellPad, BODY_HALF / 2).length,
            );
            const rowH = Math.max(22, lines * CELL_LINE_H + 2 * TABLE.cellPad);
            return {
              exactHeightTwip: ptToTwip(rowH),
              cantSplit: true,
              cells: [
                textParCell(r.particulars || "\u2014", { wTwip: ptToTwip(pW), bold: r.locked, sizeHalfPt: BODY_HALF, borderHex: BORDER_GREY }, ptToTwip(CELL_LINE_H)),
                textParCell(r.details || "\u2014", { wTwip: ptToTwip(dW), sizeHalfPt: BODY_HALF, borderHex: BORDER_GREY }, ptToTwip(CELL_LINE_H)),
              ],
            };
          }),
        ];
        bodyBlocks.push({
          kind: "table",
          colWidths: [ptToTwip(pW), ptToTwip(dW)],
          rows: statusTableRows,
          borders: "grid",
        } as TableBlock);
        bodyBlocks.push(spacer(8));
      }
      // Signature & stamp images side by side (each clamped inside its
      // half column, aspect preserved), typeable details beneath.
      const sigW = state.inspectionStatus.signature;
      const halfWTw = Math.floor(CONTENT_W / 2);
      const sigHalfWpt = Math.floor(USABLE_W / 2);
      const loadSig = async (path: string | null, scale: number): Promise<ImageBlock | null> => {
        const resolved = path ? resolveStoredFile(path) : null;
        if (!resolved) return null;
        const img = await loadDocImage(resolved);
        if (!img) return null;
        return { kind: "image", img, maxWPt: sigHalfWpt * scale, maxHPt: 78 * scale, align: "center" } as ImageBlock;
      };
      const sigImgL = await loadSig(sigW.signaturePath, Math.min(1.6, Math.max(0.3, sigW.sigScale)));
      const sigImgR = await loadSig(sigW.stampPath, Math.min(1.6, Math.max(0.3, sigW.stampScale)));
      bodyBlocks.push({
        kind: "table",
        colWidths: [halfWTw, halfWTw],
        borders: "grid",
        rows: [
          {
            exactHeightTwip: ptToTwip(92),
            cells: [
              { wTwip: halfWTw, children: [sigImgL ?? par([{ text: "" }], { lineTwip: ptToTwip(RICH_LINE_H) })] },
              { wTwip: halfWTw, children: [sigImgR ?? par([{ text: "" }], { lineTwip: ptToTwip(RICH_LINE_H) })] },
            ],
          },
          {
            cells: [
              { wTwip: halfWTw, children: [
                par([{ text: `Name: ${sigW.inspectorName || ""}`, sizeHalfPt: BODY_HALF, color: "000000" }], { lineTwip: ptToTwip(RICH_LINE_H) }),
                par([{ text: `Designation: ${sigW.designation || ""}`, sizeHalfPt: BODY_HALF, color: "000000" }], { lineTwip: ptToTwip(RICH_LINE_H) }),
              ] },
              { wTwip: halfWTw, children: [
                par([{ text: `Certificate No.: ${sigW.certificateNumber || ""}`, sizeHalfPt: BODY_HALF, color: "000000" }], { lineTwip: ptToTwip(RICH_LINE_H) }),
              ] },
            ],
          },
        ],
      } as TableBlock);
      bodyBlocks.push(spacer(8));
    }
  }

  // ═══ 2. RESULT AND CONCLUSION · 3. OBSERVATION AND SUMMARY — the RLA
  //     Tank order: the findings follow the API certification. ═══
  const resultEntry = take("result");
  if (resultEntry) {
    planHeading(resultEntry, 4);
    if (resultSegs) pushRich(resultSegs);
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  const obsEntry = take("observationSummary");
  if (obsEntry) {
    planHeading(obsEntry, 8);
    if (obsSegs) pushRich(obsSegs);
    bodyBlocks.push(spacer(TABLE.blockGap));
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
        if (first) { pushToc(drawingEntry); first = false; }
        bodyBlocks.push(pageBreak());
        bodyBlocks.push(par(
          [{ text: drawing.heading.trim() || "Drawing", bold: true, sizeHalfPt: BODY_HALF }],
          { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
        ));
        bodyBlocks.push(par(
          [{ text: "[The drawing image file is missing on disk — re-upload it in the editor]", italics: true, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
        ));
        continue;
      }
      if (first) { pushToc(drawingEntry); first = false; }
      bodyBlocks.push(pageBreak());
      const headText = drawing.heading.trim() || "Drawing";
      const headLines = wrapLinesPt(headText, USABLE_W - 6, BODY_PT, true).length;
      const headH = headLines * CELL_LINE_H + 6;
      bodyBlocks.push(par(
        [{ text: headText, bold: true, sizeHalfPt: BODY_HALF }],
        { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
      ));
      const img = await loadDocImage(resolvedImg);
      if (img) {
        const cap = drawing.caption.trim();
        const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
        bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - headH - capH - 14) - 12));
        if (cap) {
          bodyBlocks.push(par(
            [{ text: cap, sizeHalfPt: BODY_HALF }],
            { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
          ));
        }
      } else {
        bodyBlocks.push(par(
          [{ text: "[The drawing could not be read]", italics: true, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
        ));
      }
    }
  }

  // ── 2 EQUIPMENT TECHNICAL DATA (+ 2.1 Reference Standard · 2.2 Scope of
  //    Inspection — the scope sits immediately before Site Observation) ──
  const techEntry = take("techData");
  if (techEntry) {
    planHeading(techEntry, 4);
    // Banded parameter table — one sub-table per category band, fixed units
    // printed as part of the value format.
    for (const cat of RLA_TECH_CATEGORIES) {
      const catRows = state.equipmentTechData.rows.filter((r) => r.category === cat);
      if (!catRows.length) continue;
      subSubHeading(cat, 6);
      bodyBlocks.push(gridTable(
        ["Parameter", "Value"],
        [240, USABLE_W - 240],
        catRows.map((r) => [r.label, r.value.trim() ? `${r.value.trim()}${r.unit ? ` ${r.unit}` : ""}` : "\u2014"]),
      ));
      bodyBlocks.push(spacer(4));
    }
    bodyBlocks.push(spacer(TABLE.blockGap));

    const refEntry = take("refStandard");
    if (refEntry) {
      planHeading(refEntry, 4);
      bodyBlocks.push(gridTable(
        ["S.No", "Standard / Code", "Description"],
        [36, 180, USABLE_W - 216],
        state.referenceStandards.rows.map((r, i) => [
          String(i + 1), // S.No is always the row's position — auto-numbered
          r.code.trim() || "\u2014",
          r.description.trim() || "\u2014",
        ]),
      ));
      bodyBlocks.push(spacer(TABLE.blockGap));
    }

    const scopeEntry = take("scope");
    if (scopeEntry) {
      planHeading(scopeEntry, 4);
      const scopeSegs = richSegs(state.scopeOfInspection.text.value);
      if (scopeSegs) pushRich(scopeSegs);
      if (state.scopeOfInspection.rows.length > 0) {
        bodyBlocks.push(spacer(4));
        bodyBlocks.push(gridTable(
          ["Inspection Type", "Purpose"],
          [180, USABLE_W - 180],
          state.scopeOfInspection.rows.map((r) => [
            r.inspectionType.trim() || "\u2014",
            r.purpose.trim() || "\u2014",
          ]),
        ));
      }
      bodyBlocks.push(spacer(TABLE.blockGap));
    }
  }

  // ── 3 SITE OBSERVATION (3.1 API Visual · 3.2 UT · 3.3 Weld Scan · 3.4 MPT ·
  //    3.5 DPT · 3.6 Hardness — each with Parameters / Details / Photographs) ──
  const soEntry = take("siteObservation");
  if (soEntry) {
    planHeading(soEntry, 4);
    const av = state.siteObservation.apiVisual;
    const avEntry = take("apiVisual");
    if (avEntry) {
      planHeading(avEntry, 4);
      const extEntry = take("av.external");
      if (extEntry) {
        planHeading(extEntry, 2);
        const segs = richSegs(av.external.value);
        if (segs) pushRich(segs);
      }
      const extPhotosEntry = take("av.externalPhotos");
      if (extPhotosEntry) await pushPhotoGroup(extPhotosEntry, av.externalPhotos);
      const intEntry = take("av.internal");
      if (intEntry) {
        planHeading(intEntry, 2);
        const segs = richSegs(av.internal.value);
        if (segs) pushRich(segs);
      }
      const intPhotosEntry = take("av.internalPhotos");
      if (intPhotosEntry) await pushPhotoGroup(intPhotosEntry, av.internalPhotos);
    }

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
      planHeading(gEntry, 4);
      const pEntry = paramsKey ? take(paramsKey) : null;
      if (pEntry) {
        planHeading(pEntry, 2);
        bodyBlocks.push(gridTable(
          ["Parameter", "Value"],
          [180, USABLE_W - 180],
          g.parameters.map((r) => [r.parameter.trim() || "\u2014", r.value.trim() || "\u2014"]),
        ));
        bodyBlocks.push(spacer(4));
      }
      const dEntry = take(detailsKey);
      if (dEntry) {
        planHeading(dEntry, 2);
        renderDetails();
      }
      const phEntry = take(photosKey);
      if (phEntry) await pushPhotoGroup(phEntry, g.photos);
    };

    // 4.2 UT Thickness Measurement — Probe Details (parameters) removed:
    // readings with a computed Avg. column, narrative and photographs only.
    await renderMethod("ut", state.siteObservation.utThickness, null, "ut.readings", "ut.photos", () => {
      const g2 = state.siteObservation.utThickness;
      if (g2.readings.length > 0) {
        bodyBlocks.push(gridTable(
          ["Sl.", "Component", "Location", "R1 (mm)", "R2 (mm)", "R3 (mm)", "Avg. (mm)"],
          [30, 95, 125, 52, 52, 52, USABLE_W - 406],
          g2.readings.map((r, i) => [
            String(i + 1),
            r.component.trim() || "\u2014",
            r.location.trim() || "\u2014",
            r.r1.trim() || "\u2014",
            r.r2.trim() || "\u2014",
            r.r3.trim() || "\u2014",
            utAverage(r) || "\u2014",
          ]),
        ));
        bodyBlocks.push(spacer(4));
      }
      pushNarrative(g2.narrative.value);
    });

    // 3.3 Weld Scan — Item | Description details.
    await renderMethod("weld", state.siteObservation.weldScan, "weld.params", "weld.details", "weld.photos", () => {
      const g2 = state.siteObservation.weldScan;
      if (g2.details.length > 0) {
        bodyBlocks.push(gridTable(
          ["Item", "Description"],
          [180, USABLE_W - 180],
          g2.details.map((r) => [r.item.trim() || "\u2014", r.description.trim() || "\u2014"]),
        ));
        bodyBlocks.push(spacer(4));
      }
      pushNarrative(g2.narrative.value);
    });

    // 3.4 MPT / 3.5 DPT — details narrative + Observation and Results.
    for (const gKey of ["mpt", "dpt"] as const) {
      const g2 = state.siteObservation[gKey];
      await renderMethod(gKey, g2, `${gKey}.params`, `${gKey}.details`, `${gKey}.photos`, () => {
        pushNarrative(g2.narrative.value);
        pushLabeledRich("Observation and Results", g2.results.value);
      });
    }

    // 3.6 Hardness Testing — readings + acceptance criteria.
    await renderMethod("hardness", state.siteObservation.hardness, "hardness.params", "hardness.details", "hardness.photos", () => {
      const g2 = state.siteObservation.hardness;
      if (g2.hardnessReadings.length > 0) {
        bodyBlocks.push(gridTable(
          ["Sl.", "Location / Component", "Value 1", "Value 2", "Value 3", "Remarks"],
          [30, 150, 58, 58, 58, USABLE_W - 354],
          g2.hardnessReadings.map((r, i) => [
            String(i + 1),
            r.location.trim() || "\u2014",
            r.v1.trim() || "\u2014",
            r.v2.trim() || "\u2014",
            r.v3.trim() || "\u2014",
            r.remarks.trim() || "\u2014",
          ]),
        ));
        bodyBlocks.push(spacer(4));
      }
      pushLabeledRich("Acceptance Criteria", g2.acceptance.value);
    });
  }

  // (Result and Conclusion / Observation and Summary moved to the FRONT —
  // the RLA Tank order prints them as sections 2 and 3, directly after the
  // API 570 certification; see the renderer above.)

  // ── PIPING SECTIONS (client workbook "LNG Line_UT Reading.xlsx") — the
  //    four client-specified sections in their exact order, immediately
  //    after Observation and Summary. The Remaining Life Calculation tables
  //    live in their own LANDSCAPE document section (the slice markers below
  //    split the body blocks for the assembly). ──
  let rlSliceStart = -1;
  let rlSliceEnd = -1;

  // Pipe Sizes and Thicknesses — serial numbers are the row position.
  const pipeEntry = take("pipeSizes");
  if (pipeEntry) {
    planHeading(pipeEntry, 4);
    bodyBlocks.push(gridTable(
      ["Sl. No.", "Pipe Size (inch)", "Pipe Schedule", "Pipe Wall Thickness (mm)"],
      [50, 130, 130, USABLE_W - 310],
      state.pipeSizes.rows.map((r, i) => [
        String(i + 1),
        r.pipeSize.trim() || "\u2014",
        r.schedule.trim() || "\u2014",
        r.wallThickness.trim() || "\u2014",
      ]),
    ));
    bodyBlocks.push(spacer(TABLE.blockGap));
  }

  // Remaining Life Calculation — ONE landscape page per calculation-table
  // block: group heading + ONE transposed table — calculation parameters as
  // fixed row headings on the left, one column per schedule on the right
  // (each column carrying its own designation, MOC, values and computed
  // results — identical structure to the PDF).
  const rlEntry = take("remainingLife");
  if (rlEntry) {
    const printedBlocks = state.remainingLife.blocks.filter((b) =>
      b.entries.some((e) => pipingEntryHasValue(e)),
    );
    if (printedBlocks.length > 0) {
      rlSliceStart = bodyBlocks.length;
      planHeading(rlEntry, 0);
      const dash = "\u2014";
      for (const block of printedBlocks) {
        const gh = block.groupHeading.trim();
        if (gh) subHeading(gh, 6);
        const n = Math.max(1, block.entries.length);
        const labelW = n > 8 ? 168 : 195;
        const schedW = Math.max(46, (LAND_USABLE_PT - labelW) / n);
        bodyBlocks.push(gridTable(
          [
            "Calculation Parameter",
            ...block.entries.map((e, i) => e.scheduleId.trim() || `Schedule ${i + 1}`),
          ],
          [labelW, ...block.entries.map(() => schedW)],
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
          { contentWTwip: LAND_CONTENT_W_TWIP, fontPt: 9.5, wrapSafetyPt: 6 },
        ));
        bodyBlocks.push(spacer(8));
      }
      rlSliceEnd = bodyBlocks.length;
    }
  }

  // Potential Damage Mechanism — editable content area (rich text). The
  // heading prints only when the section plan includes it; the body falls
  // back to plain text for non-RT1 values (never an orphan heading).
  const dmgEntry = take("potentialDamage");
  if (dmgEntry) {
    planHeading(dmgEntry, 4);
    const dmgSegs = richSegs(state.potentialDamage.value);
    if (dmgSegs) pushRich(dmgSegs);
    bodyBlocks.push(spacer(TABLE.blockGap));
  }

  // Pipeline Corroded Portion – Instrumental Drawing and Photograph — ONE
  // complete page per drawing; the drawing's OWN photographs follow at six
  // per page in a 2×3 grid (never mixed between drawings). Stored file
  // references resolve through resolveStoredFile; a reference whose file is
  // genuinely missing prints an explicit notice instead of silently
  // vanishing from the report.
  const corrEntry = take("corrodedPortion");
  if (corrEntry) {
    const corrDrawings = state.corrodedPortion.drawings.filter((d) => d.enabled);
    let firstCorr = true;
    for (const drawing of corrDrawings) {
      const imgRef = drawing.imagePath;
      const resolvedImg = imgRef ? resolveStoredFile(imgRef) : null;
      if (resolvedImg && imgRef) {
        const img = await loadDocImage(imgRef);
        if (img) {
          if (firstCorr) { pushToc(corrEntry); firstCorr = false; }
          bodyBlocks.push(pageBreak());
          const headText = drawing.heading.trim() || "Drawing";
          bodyBlocks.push(par(
            [{ text: headText, bold: true, sizeHalfPt: BODY_HALF }],
            { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
          ));
          const cap = drawing.caption.trim();
          const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
          bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - 40 - capH - 14) - 12));
          if (cap) {
            bodyBlocks.push(par(
              [{ text: cap, sizeHalfPt: BODY_HALF }],
              { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
            ));
          }
        }
      } else if (imgRef) {
        if (firstCorr) { pushToc(corrEntry); firstCorr = false; }
        bodyBlocks.push(pageBreak());
        bodyBlocks.push(par(
          [{ text: drawing.heading.trim() || "Drawing", bold: true, sizeHalfPt: BODY_HALF }],
          { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
        ));
        bodyBlocks.push(par(
          [{ text: "[The drawing image file is missing on disk — re-upload it in the editor]", italics: true, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
        ));
      }
      const corrPhotos = drawing.photos.filter((p) => p.enabled && p.path);
      const printablePhotos: Array<{ resolved: string; caption: string }> = [];
      let missingPhotoCount = 0;
      for (const p of corrPhotos) {
        const resolved = resolveStoredFile(p.path);
        if (resolved) printablePhotos.push({ resolved, caption: p.caption });
        else missingPhotoCount += 1;
      }
      if (printablePhotos.length > 0) {
        if (firstCorr) { pushToc(corrEntry); firstCorr = false; }
        const headText = `Photographs — ${drawing.heading.trim() || "Drawing"}`;
        for (let start = 0; start < printablePhotos.length; start += 6) {
          bodyBlocks.push(pageBreak());
          bodyBlocks.push(par(
            [{ text: headText, bold: true, sizeHalfPt: MAIN_HALF }],
            { lineTwip: ptToTwip(MAIN_PT), afterTwip: ptToTwip(8), keepNext: true },
          ));
          const chunk = printablePhotos.slice(start, start + 6);
          const gridRows: RowSpec[] = [];
          for (let gr = 0; gr < 3; gr++) {
            const pair = chunk.slice(gr * 2, gr * 2 + 2);
            const cells: CellSpec[] = [];
            for (let gc = 0; gc < 2; gc++) {
              const ph = pair[gc];
              const children: (ParBlock | ImageBlock)[] = [];
              if (ph) {
                children.push(par(
                  [{ text: ph.caption.trim() || `Figure ${start + gr * 2 + gc + 1}`, sizeHalfPt: BODY_HALF }],
                  { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
                ));
                const img = await loadDocImage(ph.resolved);
                if (img) {
                  children.push({ kind: "image", img, maxWPt: PHOTO_GRID_CELL_W_PT - 16, maxHPt: PHOTO_GRID_IMG_H_PT, align: "center" });
                } else {
                  children.push(par(
                    [{ text: "[The photograph could not be read]", italics: true, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }],
                    { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
                  ));
                }
              } else {
                children.push(par([{ text: "", sizeHalfPt: BODY_HALF }]));
              }
              cells.push({ wTwip: ptToTwip(PHOTO_GRID_CELL_W_PT), borderHex: BORDER_GREY, children });
            }
            gridRows.push({ cells, exactHeightTwip: ptToTwip(PHOTO_GRID_ROW_H_PT), cantSplit: true });
          }
          bodyBlocks.push({ kind: "table", colWidths: [ptToTwip(PHOTO_GRID_CELL_W_PT), ptToTwip(PHOTO_GRID_CELL_W_PT)], borders: "grid", rows: gridRows });
        }
      }
      if (missingPhotoCount > 0) {
        // Explicit notice for photograph files that went missing on disk —
        // the entries exist and the reviewer must see they are absent.
        if (firstCorr) { pushToc(corrEntry); firstCorr = false; }
        bodyBlocks.push(pageBreak());
        bodyBlocks.push(par(
          [{ text: `Photographs — ${drawing.heading.trim() || "Drawing"}`, bold: true, sizeHalfPt: MAIN_HALF }],
          { lineTwip: ptToTwip(MAIN_PT), afterTwip: ptToTwip(8), keepNext: true },
        ));
        bodyBlocks.push(par(
          [{ text: `[${missingPhotoCount} photograph file${missingPhotoCount > 1 ? "s" : ""} missing on disk — re-upload in the editor]`, italics: true, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
        ));
      }
    }
  }

  const rlSummaryEntry = take("rlSummary");
  if (rlSummaryEntry) planHeading(rlSummaryEntry, 8); // heading only — NO table

  // ── 7 REMANENT LIFE CALCULATION — ALWAYS on its own fresh page ──
  const readingsTable = (title: string, r: RlaComponentResult): void => {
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
    const datesShown = intervals
      ? `${intervals.dateInitial || "\u2014"} / ${intervals.datePrevious || "\u2014"} / ${intervals.dateCurrent || "\u2014"}`
      : "\u2014";
    bodyBlocks.push(gridTable(
      ["Component", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Intervals LT / ST (yr)", "Inspection dates (initial / previous / current)"],
      [90, 88, 88, 88, 85, 100],
      [[
        title,
        r.tInitial !== null ? fmt(r.tInitial, 2) : "\u2014",
        r.tPrevious !== null ? fmt(r.tPrevious, 2) : "\u2014",
        fmt(r.tActual, 2),
        `${ltShown} / ${stShown}`,
        datesShown,
      ]],
    ));
  };

  const calcEntry = take("remanentLifeCalculation");
  if (calcEntry) {
    bodyBlocks.push(pageBreak()); // separate page, exactly as the client specified
    planHeading(calcEntry, 0);
    if (state.remanentLifeCalculation.enabled) {
      subHeading("Design Data and Head Geometry", 4);
      bodyBlocks.push(gridTable(["Parameter", "Value", "Unit", "Reference"], [150, 180, 90, 119], [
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
      ]));
      bodyBlocks.push(spacer(6));
    }
    for (const key of RLA_CALC_KEYS) {
      const subEntry = take(`calc.${key}`);
      if (!subEntry) continue;
      planHeading(subEntry, 6);
      switch (key) {
        case "shellLife": {
          if (calc.shell) {
            readingsTable("Shell", calc.shell);
            bodyBlocks.push(spacer(4));
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(rateStepsOf(calc.shell)),
            ));
          }
          break;
        }
        case "dishEndLife": {
          if (calc.dish) {
            readingsTable("Dish end", calc.dish);
            bodyBlocks.push(spacer(4));
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(rateStepsOf(calc.dish)),
            ));
          }
          break;
        }
        case "nozzleLife": {
          for (const nz of calc.nozzles) {
            subHeading(nz.label, 4);
            if (nz.tActual !== null) {
              bodyBlocks.push(gridTable(
                ["Nozzle", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Pipe OD (mm)"],
                [107.8, 107.8, 107.8, 107.8, 107.8],
                [[nz.label, nz.tInitial !== null ? fmt(nz.tInitial, 2) : "\u2014", nz.tPrevious !== null ? fmt(nz.tPrevious, 2) : "\u2014", fmt(nz.tActual, 2), nz.odMm !== null ? fmt(nz.odMm, 2) : "\u2014"]],
              ));
              bodyBlocks.push(spacer(4));
              bodyBlocks.push(gridTable(
                ["Step", "Formula", "Substitution", "Result", "Reference"],
                CALC_TABLE_COLS,
                calcStepTableRows(rateStepsOf(nz)),
              ));
            }
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "allowableStress": {
          bodyBlocks.push(gridTable(
            ["Component", "MOC", "Max. allowable stress S", "Joint efficiency E"],
            [110, 175, 130, 124],
            [
              ["Shell", state.calc.shellMoc || "\u2014", `${fmt(Number(state.calc.allowableStress) || null, 2)} ${state.calc.stressUnit === "MPa" ? "MPa" : state.calc.stressUnit === "KGF_CM2" ? "kg/cm\u00b2" : "psi"}`, fmt(Number(state.calc.jointEfficiency) || null, 2)],
              ["Dish end", state.calc.headMoc || "\u2014", "\u2014", "\u2014"],
              ["Nozzles", state.calc.nozzleMoc || "\u2014", "\u2014", "\u2014"],
            ],
          ));
          bodyBlocks.push(spacer(4));
          break;
        }
        case "shellMinThickness": {
          if (calc.shell) {
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(calc.shell.steps),
            ));
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "dishEndMinThickness": {
          if (calc.dish) {
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(calc.dish.steps),
            ));
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "nozzleMinThickness": {
          for (const nz of calc.nozzles) {
            subHeading(nz.label, 4);
            if (nz.steps.length > 0) {
              bodyBlocks.push(gridTable(
                ["Step", "Formula", "Substitution", "Result", "Reference"],
                CALC_TABLE_COLS,
                calcStepTableRows(nz.steps),
              ));
              bodyBlocks.push(spacer(4));
            }
          }
          break;
        }
      }
    }
    // Applicable code references (RLA Calculation Software.pdf §7).
    if (state.remanentLifeCalculation.enabled) {
      subHeading("Applicable Code References", 8);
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
      bodyBlocks.push(gridTable(["Assessment", "Code reference"], [269, 270], refs));
      bodyBlocks.push(spacer(4));
      const note = "The formulas above are for internal pressure and are subject to the respective code applicability limits. Verify the clause references and formula applicability limits against the controlled copy of the applicable ASME code edition before issuing the final client report.";
      bodyBlocks.push(par(
        [{ text: note, sizeHalfPt: BODY_HALF, color: NOTE_GREY }],
        { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
      ));
    }
  }

  // ── 8 INSPECTION PHOTOGRAPHS — one per page, heading ABOVE, caption BELOW ──
  const photosEntry = take("photos");
  if (photosEntry) {
    const printablePhotos = state.photos
      .map((p) => ({ ...p, resolved: p.path ? resolveStoredFile(p.path) : null }))
      .filter((p) => p.enabled && !!p.resolved && existsSync(p.resolved));
    if (printablePhotos.length > 0) {
      planHeading(photosEntry, 4);
      for (const [pi, photo] of printablePhotos.entries()) {
        const img = await loadDocImage(photo.resolved!);
        if (!img) continue;
        if (pi > 0) bodyBlocks.push(pageBreak());
        const cap = photo.caption.trim();
        const headH = CELL_LINE_H + 6;
        const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
        bodyBlocks.push(par(
          [{ text: `Photograph ${pi + 1}`, bold: true, sizeHalfPt: BODY_HALF }],
          { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
        ));
        bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - headH - capH - 14) - 12));
        if (cap) {
          bodyBlocks.push(par(
            [{ text: cap, sizeHalfPt: BODY_HALF }],
            { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
          ));
        }
      }
    }
  }

  // ═══ CERTIFICATE HELPERS — the closing sections above and the three
  //     Tank-style certificate sections below share these definitions. ═══
  {
    const CERT_SUBHEAD_H = 22;
    const CERT_HEADING_H = 18;
    const CERT_CAPTION_H = 18;
    const CERT_SLOT_OVERHEAD = CERT_SUBHEAD_H + CERT_HEADING_H + CERT_CAPTION_H;
    const certHeadingLabel = (c: RlaCertificate): string => {
      const t = (c.title || "").trim();
      if (c.category === "PERSONNEL") {
        if (t.includes("NDT Level 3")) return "NDT Level 3 Certificate";
        if (t.includes("NDT Level 2")) return "NDT Level 2 Certificate";
        return "Inspector Certificate";
      }
      return "Instrument Calibration Certificate";
    };
    const certCaptionOf = (c: RlaCertificate): string => c.caption.trim();
    const docImageFromBuffer = (buf: Buffer): DocImage | null => {
      try {
        const fmt = imageFormat(buf);
        if (!fmt) return null;
        const dims = imageSize(buf, null as never);
        if (!dims || dims.w <= 0 || dims.h <= 0) return null;
        return { buf, fmt, w: dims.w, h: dims.h };
      } catch {
        return null;
      }
    };
    /** Draw one certificate (heading + caption + image) into the target
        blocks; returns the number of extra full pages a multi-page PDF
        certificate produced (already pushed). */
    const pushCertSlot = async (
      target: Block[],
      cert: RlaCertificate,
      slotH: number,
      sectionHeading: string | null,
    ): Promise<number> => {
      if (sectionHeading) {
        target.push(par(
          [{ text: sectionHeading, bold: true, sizeHalfPt: Math.round(BODY_PT * 2) }],
          { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4), keepNext: true },
        ));
      }
      target.push(par(
        [{ text: certHeadingLabel(cert), bold: true, sizeHalfPt: BODY_HALF }],
        { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2), keepNext: true },
      ));
      const caption = certCaptionOf(cert);
      if (caption) {
        target.push(par(
          [{ text: caption, italics: true, sizeHalfPt: BODY_HALF }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2), keepNext: true },
        ));
      }
      const imgH = Math.max(60, slotH - CERT_SLOT_OVERHEAD);
      const resolved = resolveStoredFile(cert.filePath);
      if (!resolved || !existsSync(resolved)) {
        target.push(par(
          [{ text: `[Certificate file missing on disk: ${cert.fileName} — re-upload it in the editor]`, sizeHalfPt: BODY_HALF, color: "666666" }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
        ));
        return 0;
      }
      const ext = (cert.fileExtension || "").toLowerCase();
      if (ext === ".pdf") {
        const pageBuffers = await rasterizePdfPages(resolved);
        if (pageBuffers.length === 0) {
          target.push(par(
            [{ text: `[Could not rasterize PDF certificate: ${cert.fileName}]`, sizeHalfPt: BODY_HALF, color: "999999" }],
            { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
          ));
          return 0;
        }
        const first = docImageFromBuffer(pageBuffers[0]);
        if (first) target.push(imageFrame(first, USABLE_W - 24, imgH));
        for (let p = 1; p < pageBuffers.length; p++) {
          target.push(pageBreak());
          target.push(par(
            [{ text: certHeadingLabel(cert), bold: true, sizeHalfPt: BODY_HALF }],
            { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2), keepNext: true },
          ));
          if (caption) {
            target.push(par(
              [{ text: caption, italics: true, sizeHalfPt: BODY_HALF }],
              { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2), keepNext: true },
            ));
          }
          const cont = docImageFromBuffer(pageBuffers[p]);
          if (cont) target.push(imageFrame(cont, USABLE_W - 24, Math.max(120, CONTENT_H_PT - 60)));
        }
        return pageBuffers.length - 1;
      }
      if ([".png", ".jpg", ".jpeg"].includes(ext)) {
        const img = await loadDocImage(resolved);
        if (img) {
          target.push(imageFrame(img, USABLE_W - 24, imgH));
        } else {
          target.push(par(
            [{ text: `[Could not embed certificate image: ${cert.fileName}]`, sizeHalfPt: BODY_HALF, color: "999999" }],
            { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
          ));
        }
        return 0;
      }
      target.push(par(
        [{ text: `[${ext.toUpperCase()} certificate: ${cert.fileName} — preview not available]`, sizeHalfPt: BODY_HALF, color: "666666" }],
        { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
      ));
      return 0;
    };

  // ═══ CLOSING SECTIONS (the RLA Tank final pages) — Reference Documents ·
  //     Scope of Work · Equipment Used · Calibration Standards · Personnel
  //     Qualification and Certification, printed after Inspection
  //     Photographs and before the certificates (mirrors the PDF). ═══
  const referenceDocsEntry = take("referenceDocs");
  if (referenceDocsEntry) {
    planHeading(referenceDocsEntry, 4);
    const activeRefs = state.closing.referenceDocs.rows.filter((r) => !r.deleted && r.text.trim() !== "");
    if (activeRefs.length) {
      bodyBlocks.push(gridTable(
        ["Sl.No.", "Reference Document"],
        [10, 90],
        activeRefs.map((r, i) => [String(i + 1), r.text.trim()]),
      ));
    } else {
      bodyBlocks.push(par(
        [{ text: "No reference documents have been listed.", sizeHalfPt: BODY_HALF, color: "6B7280" }],
        { lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(6) },
      ));
    }
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  const scopeOfWorkEntry = take("scopeOfWork");
  if (scopeOfWorkEntry) {
    planHeading(scopeOfWorkEntry, 4);
    const segsSow = richSegs(state.closing.scopeOfWork.value);
    if (segsSow) pushRich(segsSow);
    else bodyBlocks.push(par(
      [{ text: "No scope of work has been entered for this section.", sizeHalfPt: BODY_HALF, color: "6B7280" }],
      { lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(6) },
    ));
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  const equipmentUsedEntry = take("equipmentUsed");
  if (equipmentUsedEntry) {
    planHeading(equipmentUsedEntry, 4);
    const segsEu = richSegs(state.closing.equipmentUsed.value);
    if (segsEu) pushRich(segsEu);
    else bodyBlocks.push(par(
      [{ text: "No equipment details have been entered for this section.", sizeHalfPt: BODY_HALF, color: "6B7280" }],
      { lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(6) },
    ));
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  const calibrationStandardsEntry = take("calibrationStandards");
  if (calibrationStandardsEntry) {
    planHeading(calibrationStandardsEntry, 4);
    const segsCs = richSegs(state.closing.calibrationStandards.value);
    if (segsCs) pushRich(segsCs);
    else bodyBlocks.push(par(
      [{ text: "No calibration standards have been entered for this section.", sizeHalfPt: BODY_HALF, color: "6B7280" }],
      { lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(6) },
    ));
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  const personnelEntry = take("personnel");
  if (personnelEntry) {
    planHeading(personnelEntry, 4);
    const personnel = state.closing.personnel.length
      ? state.closing.personnel
      : [{ id: "e1", name: "", position: "", qualification: "" }];
    bodyBlocks.push(gridTable(
      ["Sl.No.", "Name", "Position", "Qualification"],
      [8, 24, 34, 34],
      personnel.map((p, i) => [String(i + 1), p.name || "\u2014", p.position || "\u2014", p.qualification || "\u2014"]),
    ));
    bodyBlocks.push(spacer(TABLE.blockGap));
  }

  // ═══ CERTIFICATES — the RLA Tank three-section presentation (mirrors the
  // PDF): API 570 Inspector Certificate · ASNT NDT UT Level 2 Certificates ·
  // Inspection UT Instrument Calibration Certificate, two certificates per
  // page in uniform half-page slots, an empty category printing its heading
  // and note inline. ═══
  if (state.certificates.length > 0) {
    const tankCertGroups: Array<{
      entry: RlaSectionPlanEntry | null;
      title: string;
      certs: RlaCertificate[];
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
    for (const g of tankCertGroups) {
      if (!g.entry) continue;
      planHeading(g.entry, 4);
      if (g.certs.length === 0) {
        bodyBlocks.push(par(
          [{ text: "No certificates of this category have been uploaded.", sizeHalfPt: BODY_HALF, color: "6B7280" }],
          { lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(6) },
        ));
        bodyBlocks.push(spacer(TABLE.blockGap));
        continue;
      }
      for (const cert of g.certs) {
        const slotH = Math.floor((CONTENT_H_PT - CERT_SLOT_OVERHEAD) / 2) - 10;
        const extraPages = await pushCertSlot(bodyBlocks, cert, slotH, null);
        if (extraPages > 0 && g.certs.indexOf(cert) < g.certs.length - 1) {
          bodyBlocks.push(pageBreak());
        }
      }
      bodyBlocks.push(pageBreak());
    }
  }
  }
  const hasBody = plan.length > 0;
  // ═══ ToC rows — the SAME entry list the PDF's pushToc collects (hierarchical
  //     plan numbers, indented by level). Fixed row rhythm — when the entries
  //     exceed one page the index continues onto the next page, exactly like
  //     the PDF; fonts and spacing are NEVER reduced. Page numbers come from
  //     tocData (pass two) or stay blank in pass one for the measuring pass. ═══
  const tocEntries: RlaTocEntry[] =
    tocData && tocData.length > 0
      ? tocData.map((t) => ({ num: t.num, title: t.title, level: (t.indent ? 1 : 0) as 0 | 1 | 2, page: t.page }))
      : collected.map((c) => ({ num: c.num, title: c.title, level: c.level, page: 0 }));
  const tocRows: Block[] = [];
  {
    for (const e of tocEntries) {
      const pageStr = e.page > 0 ? String(e.page) : "";
      const pageW = textWidthPt(pageStr, BODY_PT, e.level === 0);
      // Tank numbering shapes: main "N. Title" (dot), subs "N.x Title".
      const label = e.level === 0 ? `${e.num}. ${e.title}` : `${e.num} ${e.title}`;
      // Manual truncation keeps every entry on one line (the PDF's rule).
      const maxLabelW = USABLE_W - pageW - 30 - (e.level > 0 ? e.level * 16 : 0);
      let label2 = label;
      const labelW = textWidthPt(label2, BODY_PT, e.level === 0);
      if (labelW > maxLabelW) {
        const keep = Math.floor((maxLabelW / Math.max(1, labelW)) * label2.length);
        label2 = label2.slice(0, Math.max(1, keep - 1)) + "\u2026";
      }
      tocRows.push({
        kind: "par",
        runs: [
          { text: label2, bold: e.level === 0, sizeHalfPt: BODY_HALF },
          { text: "\t", sizeHalfPt: BODY_HALF },
          { text: pageStr, bold: e.level === 0, sizeHalfPt: BODY_HALF },
        ],
        lineTwip: ptToTwip(CELL_LINE_H),
        afterTwip: ptToTwip(6),
        indentLeftTwip: e.level > 0 ? ptToTwip(e.level * 16) : undefined,
        tabStop: { positionTwip: CONTENT_W - ptToTwip(6), leader: "dot" },
      } as ParBlock);
    }
  }

  // ═══ ASSEMBLY — cover → ToC → body (portrait) → Remaining Life
  //     Calculation in its own LANDSCAPE section (the exact tables the PDF
  //     prints) → the rest of the body + sign-off (portrait). Then validate
  //     & correct each part, then pack. ═══
  const body: Block[] = [
    ...cover,
    pageBreak(),
    par(
      [{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: MAIN_HALF }],
      { lineTwip: ptToTwip(MAIN_PT), afterTwip: ptToTwip(10), keepNext: true },
    ),
    ...tocRows,
  ];
  if (hasBody) body.push(pageBreak());
  const partBefore = rlSliceStart >= 0 ? bodyBlocks.slice(0, rlSliceStart) : bodyBlocks;
  const partRl = rlSliceStart >= 0 ? bodyBlocks.slice(rlSliceStart, rlSliceEnd) : [];
  const partAfter = rlSliceStart >= 0 ? bodyBlocks.slice(rlSliceEnd) : [];
  body.push(...partBefore);

  // (The sign-off moved to the COVER — the RLA Tank structure prints the
  // common three-box sign-off band on the first page, directly below the
  // reference diagram; see the cover blocks above.)

  // Each document part validates and corrects independently — the same IR
  // checks run on the same values, now per section. The LANDSCAPE part uses
  // the landscape content width as its maximum table width (the default
  // portrait width would wrongly shrink the wide transposed calculation
  // table — the exact layout defect this correction removes).
  const docParts: Array<{ blocks: Block[]; landscape: boolean }> = partRl.length > 0
    ? [
        { blocks: body, landscape: false },
        { blocks: partRl, landscape: true },
        { blocks: partAfter, landscape: false },
      ]
    : [{ blocks: [...body, ...partAfter], landscape: false }];
  for (const part of docParts) {
    const validation = validateAndCorrectBlocks(
      part.blocks,
      part.landscape ? { contentWTwipMax: LAND_CONTENT_W_TWIP } : {},
    );
    if (validation.corrections.length > 0) {
      console.warn("[rla-docx] layout corrections applied:", validation.corrections);
    }
  }

  const sectionProps = (landscape: boolean) => ({
    page: landscape
      ? {
          // Landscape A4 — the docx library transposes the given PORTRAIT
          // dimensions itself when the orientation flag is LANDSCAPE.
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip, orientation: PageOrientation.LANDSCAPE },
          margin: {
            top: ptToTwip(PAGE.margin),
            right: DOCX.marginTwip,
            bottom: ptToTwip(62),
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE.margin),
            footer: ptToTwip(11),
          },
        }
      : {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: ptToTwip(PAGE.margin),       // body starts at the PDF's 28 pt margin
            right: DOCX.marginTwip,
            bottom: ptToTwip(62),             // content stops at the RLA PDF's CONTENT_BOTTOM
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE.margin),
            footer: ptToTwip(11),             // "Page N" at the PDF's footer position
          },
        },
  });

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_FAMILY, size: BODY_HALF } } } },
    sections: docParts.map((part) => ({
      properties: sectionProps(part.landscape),
      footers: { default: pageFooter() },
      children: materialise(part.blocks),
    })),
  });

  const packed = Buffer.from(await Packer.toBuffer(doc));

  // Pass two — measure where each heading landed and REGENERATE with real
  // ToC page numbers (only when the caller did not supply them).
  if (!tocData || tocData.length === 0) {
    const measured = measureTocPages(packed, collected.map((c) => c.landmark));
    if (measured.size > 0) {
      // every printed ToC row gets a page: direct landmark hit, or inherit
      // the next measured entry's page. Numbers/levels come from the plan.
      const numbered: RlaTocEntry[] = collected.map((c) => ({
        num: c.num,
        title: c.title,
        level: c.level,
        page: measured.get(c.landmark) ?? 0,
      }));
      for (let i = numbered.length - 1; i >= 0; i--) {
        if (numbered[i].page === 0) numbered[i].page = numbered[i + 1]?.page ?? 0;
      }
      return generateRlaReportWord(reportId, numbered.map((n) => ({ num: n.num, title: n.title, indent: n.level > 0, page: n.page })));
    }
  }
  return packed;
}

// ── The "Page N" footer — the same furniture as the PDF's drawFooter ──
function pageFooter(): Footer {
  return new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 0, line: ptToTwip(PAGE.footerFontSize + 2), lineRule: LineRuleType.EXACT },
      children: [
        new TextRun({ text: "Page ", font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: FOOTER_GREY }),
        new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: FOOTER_GREY }),
      ],
    })],
  });
}
