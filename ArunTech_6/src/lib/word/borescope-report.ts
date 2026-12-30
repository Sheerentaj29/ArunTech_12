// ─── Borescope Inspection Report — WORD (.docx) generator ───
// The editable counterpart of generateBorescopeReportPdf
// (src/lib/pdf/borescope-report.ts), built on the SHARED docx toolkit
// (word/docx-kit.ts). The same shared layout source (borescope-layout.ts)
// drives every page, table, grid and spacing measurement, so the Word
// export is the same document as the PDF:
//   • every page: the standard header band [ArunTech logo | company name +
//     Borescope Inspection + BORESCOPE INSPECTION REPORT | client logo] —
//     the SAME three-line arrangement as the Piping / Vessel / Tank / VBT
//     reports — and the "Page N" footer.
//   • page 1: cover — the information table, the Primary Inspection Image
//     band (ONLY the dedicated PRIMARY image — never a gallery photograph)
//     and the standard family Sign-Off block: three bordered boxes
//     (Inspected By | Reviewed By | Approved By) with the signature scans,
//     names, designations and dates.
//   • page 2+: TABLE OF CONTENTS — every main section
//     with dot-leader rows and page numbers measured from a rendered pass
//     (soffice + pdftotext, the same technique as the UT (GOV) Word export).
//   • sections 1-6: rich-text narratives, the two FIXED-label tables (Tube
//     Length printed with its fixed "m" unit), the tube layout photograph,
//     and the general Inspection Photographs gallery with the family's
//     6-per-page 2×3 image grid and automatic "Figure N" captions. The
//     former per-tube "Borescope Report — Tube Sections" section was
//     REMOVED at the client's request (2026-12-21) — no blank section or
//     ToC gap remains where it used to print.
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  imageSize,
  findServiceLogo,
  parseRt1,
  sanitizeRt1Segs,
  type PdfRtSeg,
} from "@/lib/pdf/pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  fmtReportDateDMY,
} from "@/lib/report-frontpage";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
// The SHARED docx toolkit — IR block model, validation/correction pass and
// the docx materialiser live in word/docx-kit.ts (used by every report's
// Word generator).
import {
  type Block,
  type ParBlock,
  type ImageBlock,
  type CellSpec,
  type RowSpec,
  type RunSpec,
  type Align,
  type DocImage,
  imageFormat,
  safeParse,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
  materialise,
  par,
  pageBreak,
  spacer,
  keepWhole,
  textParCell,
  wrapLinesPt,
  validateAndCorrectBlocks,
  commonSignOffWordBlocks,
} from "./docx-kit";

// Result-cell colour (client requirement): Accepted → green, Rejected →
// red — exact words only; every other value stays the standard black.
function borescopeResultColourW(value: unknown): string {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "accepted" || v === "accept") return "#16A34A";
  if (v === "rejected" || v === "reject") return "#DC2626";
  return "000000";
}
// The SHARED layout definition — the same numbers the PDF generator uses.
import {
  PAGE,
  HEADER,
  FONTS,
  TABLE,
  COVER,
  PHOTO_GRID,
  TOC,
  REPORT_EQUIPMENT_HEADING as BORESCOPE_EQUIPMENT_HEADING_W,
  photoGridGeometry,
  DOCX,
  ptToTwip,
  ptToPx,
  fitBox as layoutFitBox,
} from "@/lib/borescope-layout";
import {
  normalizeBorescopeFormState,
  BORESCOPE_TUBE_DETAIL_FIELDS,
  BORESCOPE_INSTRUMENT_FIELDS,
  type BorescopeFormState,
} from "@/lib/borescope-form";

const BORESCOPE_REPORT_TITLE = "BORESCOPE INSPECTION REPORT";
const CONTENT_W_TW = DOCX.contentWTwip;

// ── ToC page-number measurement: render the pass-one docx with soffice and
// locate each section heading's page via pdftotext landmarks. Falls back to
// blank numbers when the renderer is unavailable. (The same technique the
// UT (GOV) Word export uses.)
function measureTocPages(docx: Buffer, landmarks: string[]): Map<string, number> {
  const out = new Map<string, number>();
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), "borescope-word-toc-"));
    const docxPath = join(dir, "measure.docx");
    const pdfPath = join(dir, "measure.pdf");
    writeFileSync(docxPath, docx);
    const r = spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, docxPath], { timeout: 90_000 });
    if (r.status !== 0 || !existsSync(pdfPath)) return out;
    const text = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (text.status !== 0) return out;
    const pages = (text.stdout as string).split("\f");
    const tocIdx = pages.findIndex((p) => p.includes("TABLE OF CONTENTS"));
    if (tocIdx < 0) return out;
    // scan only the pages AFTER the ToC — every heading also appears as a
    // ToC row, which would otherwise match its own entry.
    for (const lm of landmarks) {
      for (let i = tocIdx + 1; i < pages.length; i++) {
        if (pages[i].includes(lm)) { out.set(lm, i + 1); break; }
      }
    }
  } catch {
    // no renderer available — ToC prints without page numbers
  } finally {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
  return out;
}

// ═══ Entry point ═══
export async function generateBorescopeReportWord(reportId: string): Promise<Buffer> {
  const report = await db.borescopeInspection.findUnique({
    where: { id: reportId },
    include: {
      client: {
        select: {
          id: true, name: true, logoPath: true,
          contactName: true, contactPhone: true, contactEmail: true, address: true,
        },
      },
      plant: { select: { id: true, name: true, location: true } },
      inspector: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`Borescope report not found: ${reportId}`);

  const state: BorescopeFormState = normalizeBorescopeFormState(safeParse(report.formState));

  const loadDocImage = async (filePath: string): Promise<DocImage | null> => {
    const buf = await loadEmbeddableImage(filePath);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  };
  const loadPhotoById = async (id: string): Promise<DocImage | null> => {
    const rec = report.photos.find((p) => p.id === id);
    if (!rec) return null;
    try { return await loadDocImage(rec.filePath); } catch { return null; }
  };
  const photosIn = (category: string) =>
    report.photos.filter((p) => p.category === category).sort((a, b) => a.sortOrder - b.sortOrder);

  const serviceLogo = await (async (): Promise<DocImage | null> => {
    const p = findServiceLogo();
    return p ? loadDocImage(p) : null;
  })();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mapped = resolveClientLogo(report.client.name);
    clientLogoPath = mapped ? join(CLIENT_LOGO_DIR, mapped) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const clientLogo = clientLogoPath ? await loadDocImage(clientLogoPath) : null;

  // ── SHARED geometry (the same numbers the PDF generator uses) ──
  const usableWPt = PAGE.w - 2 * PAGE.margin;
  const headerTop = HEADER.contentTop;
  const contentBottom = PAGE.contentBottom;
  const grid = photoGridGeometry(usableWPt, headerTop, contentBottom);
  const logoBoxWPt = HEADER.logoBoxW;
  const logoBoxHPt = HEADER.logoBoxH;

  // ═══ PAGE HEADER — logo | company + equipment heading + title | logo, NO
  //     borders (the PDF band has none), the exact shared font sizes, the
  //     band row exactly logoBoxH tall so the body starts at
  //     HEADER.contentTop. The SAME three centred text lines as the Piping /
  //     Vessel / Tank / VBT Word reports: company name (blue), equipment
  //     heading (#1F2937) and the report title (black). ═══
  const logoBoxWPx = ptToPx(logoBoxWPt) - 8;
  const logoBoxHPx = ptToPx(logoBoxHPt) - 8;
  const logoPar = (img: DocImage | null, fallback: string): Paragraph => {
    if (!img) {
      return new Paragraph({
        children: [new TextRun({ text: fallback, font: FONT_FAMILY, size: 14, color: "999999" })],
        alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
      });
    }
    const fit = layoutFitBox(img.w, img.h, logoBoxWPx, logoBoxHPx);
    return new Paragraph({
      children: [new ImageRun({ data: img.buf, type: img.fmt, transformation: { width: Math.round(fit.w), height: Math.round(fit.h) } })],
      alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    });
  };
  const logoBand = new Table({
    width: { size: DOCX.contentWTwip, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [ptToTwip(logoBoxWPt), DOCX.contentWTwip - 2 * ptToTwip(logoBoxWPt), ptToTwip(logoBoxWPt)],
    borders: {
      top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER,
      insideHorizontal: NO_BORDER, insideVertical: NO_BORDER,
    },
    rows: [new TableRow({
      height: { value: ptToTwip(logoBoxHPt), rule: "exact" as never },
      cantSplit: true,
      children: [
        new TableCell({
          children: [logoPar(serviceLogo, "ARUNTECH\nLogo")],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: serviceLogo ? noBorders : { top: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, bottom: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, left: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, right: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" } },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [
            new Paragraph({
              children: [new TextRun({ text: REPORT_COMPANY_NAME, font: FONT_FAMILY, size: Math.round(REPORT_COMPANY_FONT_PT * 2), bold: true, color: REPORT_COMPANY_BLUE.replace("#", "").toUpperCase() })],
              alignment: AlignmentType.CENTER,
              spacing: { after: ptToTwip(2), line: ptToTwip(REPORT_COMPANY_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
            new Paragraph({
              children: [new TextRun({ text: BORESCOPE_EQUIPMENT_HEADING_W, font: FONT_FAMILY, size: Math.round(REPORT_COMPANY_FONT_PT * 2), bold: true, color: "1F2937" })],
              alignment: AlignmentType.CENTER,
              spacing: { after: ptToTwip(2), line: ptToTwip(REPORT_COMPANY_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
            new Paragraph({
              children: [new TextRun({ text: BORESCOPE_REPORT_TITLE, font: FONT_FAMILY, size: Math.round(REPORT_TITLE_FONT_PT * 2), bold: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(REPORT_TITLE_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
          ],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: DOCX.contentWTwip - 2 * ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: noBorders,
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [logoPar(clientLogo, `${report.client.name.slice(0, 24)}\nClient Logo`)],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: clientLogo ? noBorders : { top: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, bottom: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, left: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, right: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" } },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
      ],
    })],
  });
  const pageHeader = new Header({ children: [logoBand] });
  const pageFooter = new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 0, line: ptToTwip(PAGE.footerFontSize + 2), lineRule: LineRuleType.EXACT },
      children: [
        new TextRun({ text: "Page ", font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
        new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
      ],
    })],
  });

  // ═══ BODY — block list, then validate & correct, then materialise ═══
  // Built twice: pass 1 with blank ToC page numbers (measured via soffice),
  // pass 2 with the measured numbers. The body layout is identical in both
  // passes, so the measured numbers stay exact.
  const buildBody = async (pageMap: Map<string, number>): Promise<{ body: Block[]; landmarks: string[] }> => {
    const body: Block[] = [];
    const landmarks: string[] = [];

    const sectionHeading = (num: string, title: string): void => {
      body.push(par(
        [{ text: `${num}. ${title}`, bold: true, sizeHalfPt: Math.round(FONTS.sub * 2) }],
        { lineTwip: ptToTwip(FONTS.sub), afterTwip: ptToTwip(9), keepNext: true },
      ));
      landmarks.push(`${num}. ${title}`);
    };
    const italicNote = (text: string): void => {
      body.push(par(
        [{ text, italics: true, sizeHalfPt: Math.round(FONTS.body * 2), color: "2B2B2B" }],
        { lineTwip: ptToTwip(FONTS.body * 1.28), afterTwip: ptToTwip(12) },
      ));
    };

    // ── Rich text — the PDF's drawRichText twin (RT1 segments preserved,
    //    justified like the PDF, list markers with the hanging indent) ──
    const pushRichText = (value: string): void => {
      const plain = (value ?? "").trim();
      if (!plain) return;
      const segs: PdfRtSeg[] | null = parseRt1(value);
      const rich = segs && segs.length > 0 ? sanitizeRt1Segs(segs) : null;
      if (rich) {
        let paraRuns: RunSpec[] = [];
        let currentAlign: Align = "both";
        let listCounter = 0;
        // The kind of list the CURRENT paragraph carries — drives the
        // hanging indent so wrapped lines align with the text start and
        // never fall back underneath the bullet / number symbol.
        let curList: "ul" | "ol" | null = null;
        const flush = () => {
          if (paraRuns.length === 0) return;
          body.push(par(paraRuns, {
            align: currentAlign,
            lineTwip: ptToTwip(FONTS.body * 1.28),
            afterTwip: 0,
            ...(curList ? { indentLeftTwip: ptToTwip(18), indentHangingTwip: ptToTwip(18) } : {}),
          }));
          paraRuns = [];
          curList = null;
        };
        for (const seg of rich) {
          // "\n" runs / embedded line breaks are paragraph boundaries —
          // every paragraph (bullet or plain) starts on a new line.
          const chunks = (seg.t ?? "").split("\n");
          chunks.forEach((chunk, ci) => {
            if (ci > 0) flush();
            if (chunk === "" && ci > 0) return;
            if (paraRuns.length === 0) {
              // Paragraph start — resolve the marker + alignment from the
              // paragraph's first run (the same rule the PDF renderer uses).
              if (seg.lb === "ol") { listCounter += 1; curList = "ol"; paraRuns = [{ text: `${listCounter}. ` }]; }
              else if (seg.lb === "ul") { listCounter = 0; curList = "ul"; paraRuns = [{ text: "• " }]; }
              else curList = null;
              currentAlign = seg.j === true ? "both"
                : seg.j === false ? "left"
                : seg.j === "center" ? "center"
                : seg.j === "right" ? "right"
                : "both";
            }
            if (chunk) {
              paraRuns.push({
                text: chunk,
                bold: seg.b, italics: seg.i, underline: seg.u,
                color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
                highlight: seg.h,
                sizeHalfPt: seg.s && seg.s > 0 ? Math.max(14, Math.round(FONTS.body * 2 * seg.s)) : Math.round(FONTS.body * 2),
              });
            }
          });
        }
        flush();
        body.push(spacer(10));
      } else {
        for (const paraText of plain.split(/\n+/)) {
          const lines = wrapLinesPt(paraText, usableWPt, FONTS.body);
          for (const ln of lines) {
            body.push(par([{ text: ln }], { align: "both", lineTwip: ptToTwip(FONTS.body * 1.28), afterTwip: 0 }));
          }
        }
        body.push(spacer(10));
      }
    };

    // ── Fixed-label two-column table — the same table builder the PDF
    //    draws (label cells light-blue and bold, values regular) ──
    const twoColTable = (rows: Array<[string, string]>, labelWpt: number): void => {
      const labelW = ptToTwip(labelWpt);
      const valueW = CONTENT_W_TW - labelW;
      const rowsSpec: RowSpec[] = rows.map(([l, v]) => {
        const lines = Math.max(
          wrapLinesPt(l, labelWpt - 2 * TABLE.cellPad, FONTS.table, true).length,
          wrapLinesPt(v, usableWPt - labelWpt - 2 * TABLE.cellPad, FONTS.table).length,
        );
        const h = Math.max(TABLE.minRowH, lines * FONTS.cellLineH + 2 * TABLE.cellPad);
        return {
          exactHeightTwip: ptToTwip(h),
          cells: [
            textParCell(l, { wTwip: labelW, fill: "F1F4F9", bold: true }),
            textParCell(v, { wTwip: valueW }),
          ],
        };
      });
      body.push({ kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowsSpec), borders: "grid" });
      body.push(spacer(14));
    };

    // ═══ COVER — information table + sign-off ═══
    {
      const dash = (v: string | null | undefined) =>
        (v ?? "").trim() ? String(v).trim() : "—";
      // CLIENT CORRECTION: the separate "Location" row is gone — the header
      // keeps a single "Plant Location" row (plant name · plant location),
      // exactly matching the editor's Plant Location select.
      const plantLocation = [report.plant?.name, report.plant?.location]
        .map((s) => (s ?? "").trim())
        .filter(Boolean)
        .join(" · ");
      // CLIENT LAYOUT CORRECTION (2026-12-30, second pass) — same as the
      // PDF cover: the six key details print as a 4-COLUMN × 3-ROW table,
      // two label|value pairs per row, columns aligned across all rows —
      //   Row 1: Report No. | <value> | Date | <value>
      //   Row 2: Client | <value> | Plant Location | <value>
      //   Row 3: Equipment No. | <value> | Equipment Description | <value>
      // Column widths sized for the longer values (Client, Equipment
      // Description); long values wrap inside their own cells and row
      // heights adjust automatically. Values keep their existing sources,
      // so the filling form, the review screen and both exports stay in
      // step.
      {
        // Column widths (pt): label1 | value1 | label2 | value2 — value2 is
        // the widest so long Equipment Description values wrap readably.
        const colL1pt = 100;
        const colV1pt = 135;
        const colL2pt = 105;
        const colV2pt = usableWPt - colL1pt - colV1pt - colL2pt;
        const colWidthsPt = [colL1pt, colV1pt, colL2pt, colV2pt];
        const gridRows: Array<Array<[string, string]>> = [
          [
            ["Report No.", dash(report.reportNumber)],
            ["Date", fmtReportDateDMY(report.inspectionDate)],
          ],
          [
            ["Client", dash(report.client.name)],
            ["Plant Location", dash(plantLocation)],
          ],
          [
            ["Equipment No.", dash(state.tubeDetails.equipmentNo)],
            ["Equipment Description", dash(state.tubeDetails.equipmentDescription)],
          ],
        ];
        const rowsSpec: RowSpec[] = gridRows.map((pairs) => {
          const lines = Math.max(
            ...pairs.map(([l, v], p) =>
              Math.max(
                wrapLinesPt(l, colWidthsPt[p * 2] - 2 * TABLE.cellPad, FONTS.table, true).length,
                wrapLinesPt(v, colWidthsPt[p * 2 + 1] - 2 * TABLE.cellPad, FONTS.table).length,
              ),
            ),
          );
          const h = Math.max(COVER.rowH, lines * FONTS.cellLineH + 2 * TABLE.cellPad);
          return {
            exactHeightTwip: ptToTwip(h),
            cells: pairs.flatMap(([l, v], p) => [
              textParCell(l, { wTwip: ptToTwip(colWidthsPt[p * 2]), fill: "F1F4F9", bold: true }),
              textParCell(v, { wTwip: ptToTwip(colWidthsPt[p * 2 + 1]) }),
            ]),
          };
        });
        body.push({
          kind: "table",
          colWidths: colWidthsPt.map((w) => ptToTwip(w)),
          rows: keepWhole(rowsSpec),
          borders: "grid",
        });
      }

      // ── PRIMARY INSPECTION IMAGE — the dedicated primary-image location on
      // the Word cover (the PDF band's twin). ONLY an image explicitly
      // uploaded as the Primary Inspection Image (category PRIMARY) prints
      // here — never a general Inspection Photographs gallery photograph,
      // and the primary image itself never appears inside that gallery (the
      // gallery prints only its own PHOTO-category photographs). The
      // user-entered caption prints in the label strip when one was typed;
      // a bordered placeholder keeps the cover balanced when none exists.
      {
        const primaryRec = photosIn("PRIMARY")[0] ?? null;
        const primaryImg = primaryRec ? await loadDocImage(primaryRec.filePath).catch(() => null) : null;
        const primaryCaption = (primaryRec?.caption ?? "").trim();
        // Clear, balanced spacing between the details table and this section
        // (client layout correction, 2026-12-30).
        body.push(spacer(18));
        const BAND_H = 238;
        const bandKids: (ParBlock | ImageBlock)[] = [
          par(
            [{ text: primaryCaption || "Primary Inspection Image", bold: true, sizeHalfPt: Math.round(FONTS.table * 2) }],
            { align: "center", lineTwip: ptToTwip(FONTS.table * 1.2), afterTwip: ptToTwip(4) },
          ),
        ];
        if (primaryImg) {
          bandKids.push({
            kind: "image",
            img: primaryImg,
            maxWPt: usableWPt - 24,
            maxHPt: BAND_H - 40,
            align: "center",
          } as ImageBlock);
        } else {
          bandKids.push(par(
            [{ text: "No primary inspection image uploaded yet.", italics: true, sizeHalfPt: Math.round(FONTS.table * 2), color: "9CA3AF" }],
            { align: "center", lineTwip: ptToTwip(FONTS.table * 1.2) },
          ));
        }
        body.push({
          kind: "table",
          colWidths: [CONTENT_W_TW],
          borders: "none",
          rows: [{
            exactHeightTwip: ptToTwip(BAND_H),
            cantSplit: true,
            cells: [{ wTwip: CONTENT_W_TW, borderHex: "CBD5E1", children: bandKids }],
          }],
        });
      }

      // ── Sign-Off — the SAME three-box bordered block as every report's
      // Word export: the "Sign-Off" heading and three boxes (Inspected By |
      // Reviewed By | Approved By), each with the uploaded signature scan
      // above the name, the designation and the date — the SHARED
      // commonSignOffWordBlocks builder. The Borescope sign-off data is
      // unchanged — the step-1 names / designations / dates with their
      // established fallbacks (the inspection record, the company-fixed
      // Reviewed By standard and the approver record) and the SIGN_*
      // signature scans.
      body.push(spacer(12));
      const so = state.signOff;
      const signDateStr = (raw: string): string => {
        const v = (raw ?? "").trim();
        return v ? fmtReportDateDMY(v) : "—";
      };
      const signBlocks = [
        {
          label: "Inspected By",
          name: so.prepared.name.trim() || report.inspectorName || "—",
          designation: so.prepared.designation,
          dateVal: signDateStr(so.prepared.date),
          signCategory: "SIGN_PREPARED",
        },
        {
          label: "Reviewed By",
          name: so.reviewed.name.trim() || REVIEWED_BY_NAME,
          designation: so.reviewed.designation.trim() || REVIEWED_BY_DESIGNATION,
          dateVal: signDateStr(so.reviewed.date),
          signCategory: "SIGN_REVIEWED",
        },
        {
          label: "Approved By",
          name: so.approved.name.trim() || report.approvedBy?.name || "—",
          designation: so.approved.designation,
          dateVal: signDateStr(so.approved.date),
          signCategory: "SIGN_APPROVED",
        },
      ];
      const scanImg = async (category: string): Promise<DocImage | null> => {
        const rec = photosIn(category)[0];
        if (!rec) return null;
        try { return await loadDocImage(rec.filePath); } catch { return null; }
      };
      const scans: Array<DocImage | null> = [];
      for (const r of signBlocks) scans.push(await scanImg(r.signCategory));
      body.push(...commonSignOffWordBlocks({
        roles: signBlocks.map((b, i) => ({
          label: b.label, name: b.name, designation: b.designation, date: b.dateVal, scan: scans[i],
        })),
        contentWTwip: CONTENT_W_TW,
        sizeHalfPt: Math.round(FONTS.body * 2),
      }));
      body.push(pageBreak());
    }

    // ═══ TABLE OF CONTENTS — generated automatically ═══
    // Sections are numbered dynamically: a rich-text section the user has
    // cleared/deleted (Result and Conclusion, Observation) is skipped
    // entirely — heading, body AND ToC entry — and the numbering closes up
    // (deleted content stays deleted, no numbering gaps).
    // Removed sections (editor "remove" feature): a hidden section prints
    // NOTHING — heading, body AND ToC entry — and the numbering closes up.
    const hiddenSections = new Set(state.hiddenSections ?? []);
    const showResult = !hiddenSections.has("resultConclusion") && state.resultConclusion.trim().length > 0;
    const showObservation = !hiddenSections.has("observation") && state.observation.trim().length > 0;
    let secNo = 0;
    const nResult = showResult ? ++secNo : null;
    const nObservation = showObservation ? ++secNo : null;
    const nTubeDetails = hiddenSections.has("tubeDetails") ? null : ++secNo;
    const nInstrument = hiddenSections.has("instrumentUsed") ? null : ++secNo;
    const nLayout = hiddenSections.has("tubeLayoutPhotos") ? null : ++secNo;
    // §6 general Inspection Photographs gallery (only when photos exist) —
    // conditional so the numbering and ToC stay correct for every report.
    // (The former §6 per-tube "Borescope Report — Tube Sections" chapter was
    // removed at the client's request, 2026-12-21 — the numbering closes up.)
    const galleryRecs = photosIn("PHOTO");
    const nGallery = galleryRecs.length > 0 ? ++secNo : null;
    // Certificates section (client requirement) — sits between the photo
    // gallery and the legacy appendix; numbering closes up when empty.
    const certRecs = photosIn("CERTIFICATE");
    const nCerts = certRecs.length > 0 ? ++secNo : null;
    const entries: Array<{ num: string; title: string; level: 1 | 2 }> = [
      ...(nResult !== null ? [{ num: String(nResult), title: "Result and Conclusion", level: 1 as const }] : []),
      ...(nObservation !== null ? [{ num: String(nObservation), title: "Observation", level: 1 as const }] : []),
      ...(nTubeDetails !== null ? [{ num: String(nTubeDetails), title: "Tube Details", level: 1 as const }] : []),
      ...(nInstrument !== null ? [{ num: String(nInstrument), title: "Inspection Instrument Used", level: 1 as const }] : []),
      ...(nLayout !== null ? [{ num: String(nLayout), title: "Photographs – Tube Layout", level: 1 as const }] : []),
      ...(nGallery !== null ? [{ num: String(nGallery), title: "Inspection Photographs", level: 1 as const }] : []),
      ...(nCerts !== null ? [{ num: String(nCerts), title: "Certificates", level: 1 as const }] : []),
    ];
    {
      body.push(par(
        [{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: Math.round(FONTS.main * 2) }],
        { lineTwip: ptToTwip(FONTS.main), afterTwip: ptToTwip(14) },
      ));
      for (const e of entries) {
        const label = e.level === 1 ? `${e.num}. ${e.title}` : `${e.num}  ${e.title}`;
        const pageStr = String(pageMap.get(label) ?? "");
        body.push(par(
          [
            { text: label, bold: e.level === 1, sizeHalfPt: Math.round((e.level === 1 ? TOC.mainPt : TOC.subPt) * 2) },
            { text: `\t${pageStr}`, bold: e.level === 1, sizeHalfPt: Math.round((e.level === 1 ? TOC.mainPt : TOC.subPt) * 2) },
          ],
          {
            lineTwip: ptToTwip((e.level === 1 ? TOC.mainPt : TOC.subPt) * TOC.lineFactor),
            afterTwip: ptToTwip(4),
            indentLeftTwip: e.level === 2 ? ptToTwip(18) : undefined,
            tabStop: { positionTwip: CONTENT_W_TW - ptToTwip(6), leader: "dot" },
          } as Partial<ParBlock>,
        ));
      }
      // The index never shares its page with report content — section 1
      // always starts on a fresh page after the Table of Contents.
      body.push(pageBreak());
    }

    // ═══ 1. RESULT AND CONCLUSION ═══
    if (nResult !== null) {
      sectionHeading(String(nResult), "Result and Conclusion");
      pushRichText(state.resultConclusion);
    }

    // ═══ 2. OBSERVATION ═══
    if (nObservation !== null) {
      sectionHeading(String(nObservation), "Observation");
      pushRichText(state.observation);
    }

    // ═══ 3. TUBE DETAILS — FIXED labels + editable values ═══
    if (nTubeDetails !== null) {
    sectionHeading(String(nTubeDetails), "Tube Details");
    twoColTable(
      BORESCOPE_TUBE_DETAIL_FIELDS.map((f) => {
        // Tube Length — the fixed "m" unit is presentation-only: the stored
        // value is the bare number and the unit is printed beside it.
        const raw = (state.tubeDetails[f.key] ?? "").trim();
        const value = f.key === "tubeLength" && raw ? `${raw} m` : (state.tubeDetails[f.key] ?? "");
        return [f.label, value] as [string, string];
      }),
      200,
    );
    }

    // ═══ 4. INSPECTION INSTRUMENT USED — FIXED labels + editable values ═══
    if (nInstrument !== null) {
    sectionHeading(String(nInstrument), "Inspection Instrument Used");
    twoColTable(
      BORESCOPE_INSTRUMENT_FIELDS.map((f) => {
        // Instrument Length — the fixed "m" (metres) unit is printed beside
        // the value; the stored value stays the bare number.
        const raw = (state.instrument[f.key] ?? "").trim();
        const value = f.key === "length" && raw ? `${raw} m` : (state.instrument[f.key] ?? "");
        return [f.label, value] as [string, string];
      }),
      200,
    );
    }

    // ═══ 5. PHOTOGRAPHS – TUBE LAYOUT ═══
    if (nLayout !== null) {
    sectionHeading(String(nLayout), "Photographs – Tube Layout");
    {
      const layoutRec = report.photos.find(
        (p) => p.category === "TUBE_LAYOUT" && (state.tubeLayoutPhotoId ? p.id === state.tubeLayoutPhotoId : true),
      ) ?? photosIn("TUBE_LAYOUT")[0];
      const img = layoutRec ? await loadDocImage(layoutRec.filePath).catch(() => null) : null;
      if (!img) {
        italicNote("No tube layout photograph uploaded yet.");
      } else {
        // Aspect-preserving fit inside the page content width (never
        // stretched or distorted); capped to leave the page clean.
        const maxWPt = usableWPt - 8;
        const maxHPt = Math.min(430, contentBottom - headerTop - 60);
        body.push({
          kind: "image",
          img,
          maxWPt,
          maxHPt,
          align: "center",
          afterTwip: ptToTwip(12),
        } as ImageBlock);
      }
    }

    // ═══ 6. INSPECTION PHOTOGRAPHS — general gallery (six per page, 2×3, smaller) ═══
    // (The former per-tube "Borescope Report — Tube Sections" chapter was
    // REMOVED at the client's request, 2026-12-21 — nothing prints in its
    // place and the numbering closes up.)
    let figNo = 0; // continuous automatic "Figure N" numbering
    if (nGallery !== null) {
      sectionHeading(String(nGallery), "Inspection Photographs");
      // Smaller reference cell size (not the legacy full-page grid): a fixed
      // row height well below the page-distributed maximum so the photographs
      // read at the reference size, two per row, three rows per page.
      const GAL_GAP_X = 14;
      const GAL_GAP_Y = 16;
      const GAL_CAPTION_PT = 14;
      const GAL_ROW_PT = 168;
      const galCellWpt = Math.floor((usableWPt - GAL_GAP_X) / 2);
      const galCellW = ptToTwip(galCellWpt);
      const galGapW = ptToTwip(GAL_GAP_X);
      const galBoxH = GAL_ROW_PT - GAL_CAPTION_PT - 6;
      const galPhotoCell = (img: DocImage | null, figure: number): CellSpec => ({
        wTwip: galCellW,
        borderHex: PHOTO_GRID.borderColor.replace("#", "").toUpperCase(),
        children: [
          par(
            [{ text: `Figure ${figure}`, bold: true, sizeHalfPt: Math.round(FONTS.body * 2), color: PHOTO_GRID.captionColor.replace("#", "").toUpperCase() }],
            { align: "center", lineTwip: ptToTwip(FONTS.body * 1.2), afterTwip: ptToTwip(2) },
          ),
          img
            ? ({ kind: "image", img, maxWPt: galCellWpt - 16, maxHPt: galBoxH - 12, align: "center" } as ImageBlock)
            : par([{ text: "" }], { afterTwip: 0 }),
        ],
      });
      const galImgs: Array<DocImage | null> = [];
      for (const rec of galleryRecs) {
        galImgs.push(await loadDocImage(rec.filePath).catch(() => null));
      }
      for (let i = 0; i < galImgs.length; i += 2) {
        const cells: CellSpec[] = [galPhotoCell(galImgs[i], ++figNo)];
        if (i + 1 < galImgs.length) cells.push(galPhotoCell(galImgs[i + 1], ++figNo));
        else cells.push({ wTwip: galCellW, children: [par([{ text: "" }], { afterTwip: 0 })] });
        body.push({ kind: "table", colWidths: [galCellW, galGapW, galCellW], rows: [{ cells }], borders: "none" });
        body.push(spacer(GAL_GAP_Y));
        const rowInPage = Math.floor(i / 2);
        if (i + 2 < galImgs.length && rowInPage % 3 === 2) {
          body.push(pageBreak());
        }
      }
      body.push(spacer(8));
    }
    }

    // ═══ CERTIFICATES — uploaded certificate images, two per row, automatic
    // "Certificate N" labels (the same gallery layout as the photographs).
    // Nothing prints when no certificate was uploaded. ───
    if (nCerts !== null) {
      sectionHeading(String(nCerts), "Certificates");
      const CERT_GAP_X = 14;
      const CERT_GAP_Y = 16;
      const CERT_CAPTION_PT = 14;
      const CERT_ROW_PT = 190;
      const certCellWpt = Math.floor((usableWPt - CERT_GAP_X) / 2);
      const certCellW = ptToTwip(certCellWpt);
      const certGapW = ptToTwip(CERT_GAP_X);
      const certBoxH = CERT_ROW_PT - CERT_CAPTION_PT - 6;
      const certPhotoCell = (img: DocImage | null, no: number): CellSpec => ({
        wTwip: certCellW,
        borderHex: PHOTO_GRID.borderColor.replace("#", "").toUpperCase(),
        children: [
          par(
            [{ text: `Certificate ${no}`, bold: true, sizeHalfPt: Math.round(FONTS.body * 2), color: PHOTO_GRID.captionColor.replace("#", "").toUpperCase() }],
            { align: "center", lineTwip: ptToTwip(FONTS.body * 1.2), afterTwip: ptToTwip(2) },
          ),
          img
            ? ({ kind: "image", img, maxWPt: certCellWpt - 16, maxHPt: certBoxH - 12, align: "center" } as ImageBlock)
            : par([{ text: "" }], { afterTwip: 0 }),
        ],
      });
      const certImgs: Array<DocImage | null> = [];
      for (const rec of certRecs) {
        certImgs.push(await loadDocImage(rec.filePath).catch(() => null));
      }
      let certNo = 0;
      for (let i = 0; i < certImgs.length; i += 2) {
        const cells: CellSpec[] = [certPhotoCell(certImgs[i], ++certNo)];
        if (i + 1 < certImgs.length) cells.push(certPhotoCell(certImgs[i + 1], ++certNo));
        else cells.push({ wTwip: certCellW, children: [par([{ text: "" }], { afterTwip: 0 })] });
        body.push({ kind: "table", colWidths: [certCellW, certGapW, certCellW], rows: [{ cells }], borders: "none" });
        body.push(spacer(CERT_GAP_Y));
        const rowInPage = Math.floor(i / 2);
        if (i + 2 < certImgs.length && rowInPage % 2 === 1) {
          body.push(pageBreak());
        }
      }
      body.push(spacer(8));
    }


    return { body, landmarks };
  };

  // ── Pass 1 — build with blank page numbers, measure, rebuild ──
  const pass1 = await buildBody(new Map());
  const validation1 = validateAndCorrectBlocks(pass1.body);
  const buildDocx = (body: Block[]): Promise<Buffer> => {
    const doc = new Document({
      styles: {
        default: { document: { run: { font: FONT_FAMILY, size: Math.round(FONTS.body * 2) } } },
      },
      sections: [{
        properties: {
          page: {
            size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
            margin: {
              top: ptToTwip(headerTop),       // body starts exactly at HEADER.contentTop
              right: DOCX.marginTwip,
              bottom: DOCX.bottomMarginTwip,  // content stops at PAGE.bottomMargin
              left: DOCX.marginTwip,
              header: ptToTwip(PAGE.margin),  // header band starts at the margin line
              footer: ptToTwip(20),           // "Page N" at the shared footer position
            },
          },
        },
        headers: { default: pageHeader },
        footers: { default: pageFooter },
        children: materialise(body),
      }],
    });
    return Packer.toBuffer(doc).then((b) => Buffer.from(b));
  };

  const docx1 = await buildDocx(pass1.body);
  const pageMap = measureTocPages(docx1, pass1.landmarks);

  // ── Pass 2 — the final document with the measured ToC page numbers ──
  const pass2 = await buildBody(pageMap);
  const validation2 = validateAndCorrectBlocks(pass2.body);
  if (validation2.corrections.length > 0) {
    console.warn("[BORESCOPE WORD] layout corrections:", validation2.corrections);
  }
  return buildDocx(pass2.body);
}
