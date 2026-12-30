// GET  /api/pipeline-inspections/[id]/pdf
//
// Download the PDF for a pipeline inspection report (PORTRAIT — the only
// download option in the app; the orientation parameter was removed).
// - If the report is Approved AND a persisted PDF exists on disk, serve that
//   file directly (the exact bytes that were approved — never re-generated).
//   Persisted PDFs are generated in portrait at approval time.
// - If the report is in Draft/Submitted/Returned state, generate a preview PDF
//   on-the-fly in portrait.
//
// Only the relations the report type actually renders are loaded — the
// thickness tables and the DPT/MPT observation tables are the heaviest
// and are skipped for types that never read them.
//
// The generated PDF includes:
//   Page 1: Report header details
//   Pages 2-N: Engineering drawings (one per page, if attached)
//              — image formats are embedded directly
//              — PDF drawings are rasterized page-by-page via pdftoppm
//   Next page: Measurement table
//   Following pages: Inspection description, findings, photos, sign-off

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { generatePipelineReportPdf } from "@/lib/pdf/pipeline-report";
import type { LinkedDrawing } from "@/lib/pdf/pipeline-report";
import { Writable } from "stream";
import { readFileSync, existsSync } from "fs";
import { createHash } from "crypto";

// Collects the generated PDF bytes in memory. The generator streams the
// document into this sink; "finish" fires when the last page is written.
class BufferWritable extends Writable {
  private chunks: Buffer[] = [];
  _write(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null) => void) {
    this.chunks.push(chunk);
    cb();
  }
  toBuffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

async function generatePdfBuffer(
  report: any,
  linkedDrawings: LinkedDrawing[],
): Promise<Buffer> {
  // Generation runs IN-PROCESS on the Node.js server — the exact mechanism
  // every other report module already uses (the approve route imports this
  // same generatePipelineReportPdf directly, as do the dedicated ECT / RLA /
  // Hardness / Tank RLA PDF routes). The previous implementation spawned an
  // external worker process (bun + src/lib/pdf/gen-worker.ts, compiled at
  // deploy time to <root>/_workers/gen-worker.cjs), which cannot run in the
  // deployed production runtime: the bun binary does not exist there
  // (spawn ENOENT) and the compiled worker file could not resolve its own
  // module graph (./pipeline-report and the transitive @/lib/* imports are
  // never emitted next to the worker file — MODULE_NOT_FOUND from
  // requireStack) before a single byte was rendered. Calling the generator
  // directly removes the worker, its file resolution and its runtime
  // dependency entirely. The rendered document is unchanged: the same
  // two-pass generator, the same payload, the same A4 layout, tables,
  // drawings, photos, certificates, signatures and page order.
  const writable = new BufferWritable();
  await new Promise<void>((resolve, reject) => {
    writable.on("finish", () => resolve());
    writable.on("error", reject);
    generatePipelineReportPdf(
      {
        report,
        measurements: (report.measurements ?? []) as never,
        photos: report.reportPhotos ?? [],
        linkedDrawings,
      },
      writable,
      "portrait",
    ).catch(reject);
  });
  return writable.toBuffer();
}

// ═══════════════════════════════════════════════════════════════════
// Generated-PDF cache (non-approved reports).
// KEY: report id + a content fingerprint — report.updatedAt (bumps on any
// field edit), status, and for every photo / certificate / drawing link
// the identity + order + manual caption of the row. Any change that can
// alter the PDF changes the key; an unchanged report re-downloads
// instantly instead of re-reading every image and re-rendering twice.
// Bounded to 8 entries (oldest evicted) — buffers are a few hundred KB.
// Approved reports bypass this entirely: they serve the frozen bytes
// persisted at approval time.
// ═══════════════════════════════════════════════════════════════════
const generatedPdfCache = new Map<string, Buffer>();
const GENERATED_PDF_CACHE_MAX = 8;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;

  // Lightweight first query: the report type decides which heavy relations
  // are actually rendered by the PDF generator, so we skip the rest
  // (fewer queries per download — measurements+standards and the
  // observation tables are the most expensive ones).
  const meta = await db.pipelineInspection.findUnique({
    where: { id },
    select: { reportType: true },
  });
  if (!meta) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const t = meta.reportType;
  // Thickness tables are rendered only for the thickness report; DPT/MPT
  // observation tables only for those types (plus the legacy types, kept
  // for compatibility with old rows).
  const usesMeasurements = t === "PIPELINE_THICKNESS";
  const usesDptObservations =
    t === "PIPELINE_DPT" || t === "VESSEL_DPT" || t === "PIPELINE_MPT" ||
    t === "PIPELINE_VISUAL" || t === "PIPELINE_CONDITION" || t === "RLE" ||
    // TANK_RLA mirrors RLE (its excluded sections simply contribute no
    // observation rows).
    t === "TANK_RLA";
  const usesVisualObservations = t === "PIPELINE_VISUAL" || t === "PIPELINE_CONDITION";

  const include: Prisma.PipelineInspectionInclude = {
    // Contact/address fields feed the Client Details row of the
    // Tank / Vessel first-page information table.
    client: { select: { id: true, name: true, logoPath: true, contactName: true, contactPhone: true, contactEmail: true, address: true } },
    plant: { select: { id: true, name: true, location: true, address: true } },
    // Tank RLA — the selected provider (logo LEFT on the cover).
    provider: { select: { id: true, name: true, logoPath: true, active: true } },
    inspector: { select: { id: true, name: true, email: true } },
    approver: { select: { id: true, name: true, email: true } },
    reportPhotos: { orderBy: { sortOrder: "asc" } },
    // Inspection certificates (equipment + personnel)
    certificates: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    // Linked engineering drawings with their revisions — we resolve the
    // correct revision (the one referenced by the link, else the active
    // revision, else the latest) into a flat LinkedDrawing[] for the
    // PDF generator.
    drawingLinks: {
      include: {
        drawing: {
          include: {
            client: { select: { id: true, name: true } },
            plant: { select: { id: true, name: true } },
            equipment: { select: { id: true, name: true } },
            revisions: { orderBy: { createdAt: "desc" } },
          },
        },
      },
    },
  };
  if (usesMeasurements) {
    include.measurements = {
      orderBy: { sortOrder: "asc" },
      include: {
        componentType: { select: { id: true, code: true, label: true } },
        standard: {
          select: {
            id: true, standard: true, edition: true, nominalSizeInch: true,
            schedule: true, wallThicknessMm: true, isVerified: true,
          },
        },
      },
    };
  }
  if (usesDptObservations) include.dptObservations = { orderBy: { sortOrder: "asc" } };
  if (usesVisualObservations) include.visualObservations = { orderBy: { sortOrder: "asc" } };

  // Load the report with exactly the relations this type renders.
  const report = await db.pipelineInspection.findUnique({ where: { id }, include });

  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // PERMISSION: employees can only download their own reports
  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin && report.inspectorId !== session.id) {
    return NextResponse.json(
      { error: "Forbidden — you can only download your own reports" },
      { status: 403 },
    );
  }

  // Resolve linked drawings into a flat array. Prisma's dynamic include
  // (built at runtime per report type) does not preserve nested payload
  // types, so the resolved shapes are declared explicitly here.
  type IncludedDrawingLink = {
    id: string;
    drawingRevisionId: string | null;
    caption?: string | null;
    drawing: {
      id: string; title: string; drawingNumber: string; drawingType: string;
      client?: { name: string } | null;
      plant?: { name: string } | null;
      revisions: Array<{
        id: string; revisionNumber: string; isActive: boolean;
        fileName: string; filePath: string; fileExtension: string; mimeType: string;
      }>;
    };
  };
  const links = (report.drawingLinks ?? []) as unknown as IncludedDrawingLink[];
  const resolveLink = (link: IncludedDrawingLink): LinkedDrawing | null => {
    const drawing = link.drawing;
    const activeRev = link.drawingRevisionId
      ? drawing.revisions.find((r) => r.id === link.drawingRevisionId)
      : drawing.revisions.find((r) => r.isActive) ?? drawing.revisions[0];
    if (!activeRev) return null;
    return {
      id: drawing.id,
      title: drawing.title,
      drawingNumber: drawing.drawingNumber,
      drawingType: drawing.drawingType,
      revisionNumber: activeRev.revisionNumber,
      fileName: activeRev.fileName,
      filePath: activeRev.filePath,
      fileExtension: activeRev.fileExtension,
      mimeType: activeRev.mimeType,
      clientName: drawing.client?.name,
      plantName: drawing.plant?.name,
      caption: link.caption ?? null,
    };
  };
  const linkedDrawings: LinkedDrawing[] = [];
  for (const link of links) {
    const resolved = resolveLink(link);
    if (resolved) linkedDrawings.push(resolved);
  }
  // ── Tank RLA (TANK_RLA): the Tank Drawing section's DISPLAY order is the
  // drawingOrder list persisted inside the report's tankRlaData blob (the
  // editor's reorder controls maintain it). Known link ids render in that
  // order; unknown (newly uploaded, not yet in the list) drawings follow in
  // upload order. Every other report type keeps its existing order.
  if (report.reportType === "TANK_RLA" && typeof report.tankRlaData === "string" && report.tankRlaData) {
    try {
      const parsedBlob = JSON.parse(report.tankRlaData) as { drawingOrder?: unknown };
      const order = Array.isArray(parsedBlob?.drawingOrder)
        ? parsedBlob.drawingOrder.map((x) => String(x ?? "")).filter(Boolean)
        : [];
      if (order.length > 0) {
        const byLink = new Map(links.map((l) => [l.id, l]));
        const ordered: LinkedDrawing[] = [];
        for (const lid of order) {
          const link = byLink.get(lid);
          if (!link) continue;
          const resolved = resolveLink(link);
          if (resolved) ordered.push(resolved);
          byLink.delete(lid);
        }
        for (const link of byLink.values()) {
          const resolved = resolveLink(link);
          if (resolved) ordered.push(resolved);
        }
        linkedDrawings.length = 0;
        linkedDrawings.push(...ordered);
      }
    } catch { /* malformed blob — keep the default order */ }
  }

  // ── Tank RLA (TANK_RLA) — UT Thickness Measurement Proof source ──
  // The proof section displays the shell measurement tables of the linked
  // Tank UT Thickness (TANK_UTM) report. Load that report's readings here
  // so the generator receives them as report.utmProofSource.
  let utmProofUpdatedAt: Date | null = null;
  if (report.reportType === "TANK_RLA" && typeof report.tankRlaData === "string" && report.tankRlaData) {
    try {
      const blob = JSON.parse(report.tankRlaData) as { utmProofSourceId?: unknown };
      const srcId = String(blob?.utmProofSourceId ?? "").trim();
      if (srcId) {
        const src = await db.pipelineInspection.findUnique({
          where: { id: srcId },
          select: { reportNumber: true, tutmPlateRows: true, updatedAt: true },
        });
        if (src && src.tutmPlateRows) {
          let plateRows: Array<Record<string, unknown>> = [];
          try {
            const parsed = JSON.parse(src.tutmPlateRows);
            if (Array.isArray(parsed)) plateRows = parsed as Array<Record<string, unknown>>;
          } catch { /* malformed rows — render as empty */ }
          (report as unknown as { utmProofSource: unknown }).utmProofSource = {
            reportNumber: src.reportNumber,
            plateRows,
          };
          utmProofUpdatedAt = src.updatedAt;
        }
      }
    } catch { /* malformed blob — the proof section shows its fallback note */ }
  }

  let buf: Buffer;
  let sourceLabel: string;

  if (report.status === "Approved" && report.pdfPath && existsSync(report.pdfPath)) {
    // Approved report: serve the persisted PDF from disk.
    // This is the EXACT bytes that were approved — frozen at approval time
    // (generated in portrait by the approve route).
    buf = readFileSync(report.pdfPath);
    sourceLabel = `persisted (${report.pdfPath})`;
  } else {
    // Content fingerprint: everything that can change the rendered PDF.
    const fingerprint = JSON.stringify([
      report.updatedAt,
      report.status,
      report.tankRlaData ?? "", // Tank RLA new-sections blob (cert/status/tech/nozzles)
      utmProofUpdatedAt, // Tank RLA UT-proof source report (readings can change)
      // Client record fields shown on the first page (name + logo + the
      // Client Details contact composition) — editing the client's contact
      // data must invalidate the cached front page.
      report.client,
      (report.reportPhotos ?? []).map((p: { id: string; sortOrder: number; caption: string | null; fileName: string }) =>
        [p.id, p.sortOrder, p.caption, p.fileName]),
      (report.certificates ?? []).map((c: { id: string; sortOrder: number; caption: string | null; title: string; fileName: string }) =>
        [c.id, c.sortOrder, c.caption, c.title, c.fileName]),
      links.map((l) => [l.drawing.id, l.drawingRevisionId, l.caption ?? "", l.drawing.revisions.map((r) => r.id)]),
    ]);
    const cacheKey = `${id}#${createHash("md5").update(fingerprint).digest("hex")}`;
    const cached = generatedPdfCache.get(cacheKey);
    if (cached) {
      generatedPdfCache.delete(cacheKey);
      generatedPdfCache.set(cacheKey, cached); // refresh recency
      buf = cached;
      sourceLabel = `cached (fingerprint match, ${buf.length} bytes)`;
    } else {
    // Generate a fresh portrait PDF
    try {
      buf = await generatePdfBuffer(report, linkedDrawings);
      sourceLabel =
        `generated portrait (${buf.length} bytes, ${linkedDrawings.length} drawings)`;
    } catch (err) {
      console.error("[PDF] Generation failed:", err);
      return NextResponse.json(
        {
          error:
            `PDF generation failed: ${(err as Error).message}. ` +
            `Check server logs for details.`,
        },
        { status: 500 },
      );
    }
    generatedPdfCache.set(cacheKey, buf);
    while (generatedPdfCache.size > GENERATED_PDF_CACHE_MAX) {
      const oldest = generatedPdfCache.keys().next().value as string;
      generatedPdfCache.delete(oldest);
    }
    }
  }

  await recordAudit({
    userId: session.id, userName: session.name,
    action: "EXPORT", entity: "PipelineInspection", entityId: report.id,
    details: `Downloaded PDF (portrait) for ${report.reportNumber} (${sourceLabel})`,
  });

  const safeReportNumber = report.reportNumber.replace(/[^a-zA-Z0-9-]/g, "_");
  const filename = `Inspection_Report_${safeReportNumber}.pdf`;

  // Note: Buffer is a valid BodyInit at runtime in the Node.js runtime,
  // but the DOM lib type doesn't include Buffer in BodyInit. Cast to
  // BodyInit to satisfy TypeScript without changing runtime behavior.
  return new NextResponse(buf as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(buf.length),
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
    },
  });
}
