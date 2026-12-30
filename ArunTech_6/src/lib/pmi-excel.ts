// ─── PMI Alloy Content table — Excel import (header-name mapping) ───
// Reads an uploaded .xlsx / .xls workbook and maps its columns onto the PMI
// table columns BY HEADER NAME (never by position), so a spreadsheet whose
// columns appear in a different order still fills the correct cells.
//
// Behaviour contract (complete-import spec):
//   · EVERY sheet of the workbook is imported — a workbook whose tables are
//     split across sheets ("Work Shop", "Bearing White Metal", "Stores"…)
//     fills all of the tables, each sheet routed by its own header row;
//   · the mapped columns are Sl. No. / Job No. / Heat / Serial / Description /
//     Cr / Ni / Mo / Mn / Fe / V / Cu / Co / Sn / Sb / Pb / Alloy — matched
//     case-, dot-, space-, underscore- and percent-insensitive ("job no" →
//     Job No., "cr %" → Cr, "ALLOY CONTENT (%)" → Alloy, "Serial Number" →
//     Heat/Serial column);
//   · the header row is LOCATED, not assumed: the first ~15 rows are scored
//     and the row matching the most known headers wins (this also handles
//     sheets with a merged "Alloy Content (%)" band above the element names);
//   · header-information fields ABOVE the table ("Customer: …", "Date: …",
//     "Instrument: …", "Serial Number: …") are parsed into the report
//     information block — the editor fills only its still-empty fields;
//   · Sl. No. is never imported — serial numbers are generated from the row
//     order on every surface, so the column is recognized only to locate
//     the header row (a file column literally named "Serial No./Number" is
//     imported as the component Heat/Serial column instead);
//   · an optional element column that is currently REMOVED from the table
//     still imports into the row's stored values (never into another
//     element) — the values re-appear if the column is restored;
//   · additional text/number columns that the file carries but the standard
//     header set does not cover are imported as EXTRA columns (appended to
//     the table after Alloy), never dropped and never folded into another
//     column — text like descriptions or remarks arrives exactly as typed;
//   · decimal and text values are preserved exactly as stored in the sheet
//     (numbers print via the shortest round-tripping representation, so
//     0.25 stays "0.25" and 84.19 stays "84.19");
//   · nothing is fabricated: a column the file does not contain stays empty
//     in the imported rows;
//   · the caller decides what happens to the table — the import returns the
//     parsed rows + a full mapping summary, and the editor shows the
//     summary with an explicit REPLACE confirmation (no silent duplication
//     of previously imported rows).
//
// The xlsx package is loaded lazily so it stays out of the initial client
// bundle — it is only fetched when the user actually uploads a file.
import type { PmiElement } from "./pmi-form";

export interface PmiExcelRow {
  jobNo: string;
  /** Heat / component serial number — imported from the file when a Heat
      Number / Serial Number column exists. */
  heatNo: string;
  /** Description — imported from the file when the column exists. */
  description: string;
  /** Row-level location when the file carries a Location column — used by
      the editor to route rows into the matching location table. When the
      file has no Location column, the SHEET NAME is used (unless it is a
      generic "Sheet1"-style name) so multi-sheet workbooks land in one
      table per sheet. */
  location: string;
  /** Element + extra-column readings keyed by column label — ALL standard
      elements are present (missing values are ""), and every additional
      file column appears under its own header label, so the result can
      replace the table rows wholesale without losing any imported data. */
  values: Record<PmiElement | string, string>;
  alloy: string;
}

export interface PmiExcelSheetInfo {
  name: string;
  /** 1-based sheet row number where the header row was found. */
  headerRow: number;
  /** Number of data rows imported from this sheet. */
  rowCount: number;
  /** Footer / sign-off rows excluded from this sheet (not imported). */
  footerRowsSkipped: number;
}

export interface PmiExcelSummary {
  fileName: string;
  /** Name of the first imported sheet (kept for the older summary UI). */
  sheetName: string;
  /** 1-based sheet row number where the header row was found (first sheet). */
  headerRow: number;
  /** Every imported sheet in workbook order. */
  sheets: PmiExcelSheetInfo[];
  /** Report-information fields parsed from the header area above the
      tables — keys are form-state field names (customerName, date,
      instrumentModel, serialNumber, …), values are the parsed strings. */
  headerFields: Record<string, string>;
  /** Mapped PMI columns actually found in the file (display labels). */
  mappedColumns: string[];
  /** Known PMI columns (excluding auto-numbered Sl. No.) that the file
      does not contain — reported to the user, never fabricated. */
  missingColumns: string[];
  /** File headers that could not be mapped at all — reported as skipped
      (empty when every column was mapped, incl. extra columns). */
  unknownColumns: string[];
  /** Additional file columns imported as EXTRA table columns (labels). */
  extraColumns: string[];
  /** Element columns whose values were imported while the column is
      currently removed from the table (values kept, hidden until restore). */
  removedColumnHits: string[];
  /** True when rows carry a location (Location column or per-sheet names)
      and will be routed into location tables by the editor. */
  locationMapped: boolean;
  /** Sheet rows NOT imported because they belong to the footer / sign-off
      block below the table (Verified By, Approved By, signatures, stamps,
      page footers). The sign-off section of the report is never filled
      from these — it stays separate and unchanged. */
  footerRowsSkipped: number;
  rows: PmiExcelRow[];
}

/** User-facing parse failure (shown verbatim in the editor). */
export class PmiExcelError extends Error {}

// ── Header recognition ────────────────────────────────────────────────────
// Normalized key: lowercase, dots / spaces / underscores / hyphens /
// percent signs / parentheses stripped. Aliases map onto the table fields.
const ELEMENTS = ["Cr", "Ni", "Mo", "Mn", "Fe", "V", "Cu", "Co", "Sn", "Sb", "Pb"] as const;

function normHeader(h: unknown): string {
  return String(h ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s._\-()%]/g, "");
}

// Located-only: genuine row-counter columns (1, 2, 3 …) that stay generated
// on every surface. "Serial No./Serial Number" is NOT here — see HEATNO.
const SLNO_ALIASES = new Set(["slno", "sno", "srno", "sl", "sln"]);
const JOBNO_ALIASES = new Set([
  "jobno",
  "job",
  "jobnumber",
  "jobcardno",
  "jobno1",
  "workorder",
  "workorderno",
  "wono",
]);
// "Heat / Serial" is the component-identity column: files label it Heat
// Number, Heat Code, Serial Number, Serial No. … — all import.
const HEATNO_ALIASES = new Set([
  "heatno",
  "heat",
  "heatnumber",
  "heatno1",
  "heatcodes",
  "serialnumber",
  "serialno",
  "serial",
  "serialnos",
  "componentserialno",
  "equipmentserialno",
]);
const DESC_ALIASES = new Set([
  "description",
  "desc",
  "componentdescription",
  "componentdesc",
  "itemdescription",
  "descriptionofcomponent",
  "descriptionofitem",
  "partdescription",
  "particulars",
  "itemname",
  "component",
  "details",
]);
const LOCATION_ALIASES = new Set([
  "location",
  "loc",
  "locationofcomponent",
  "tablelocation",
  "workshop",
  "workshoplocation",
  "shop",
  "table",
  "tablename",
  "section",
  "tablesection",
  "group",
  "tablegroup",
  "area",
]);
// The merged "ALLOY CONTENT (%)" band normalizes to "alloycontent" — it is
// the Alloy identification column, not an element.
const ALLOY_ALIASES = new Set([
  "alloy",
  "al",
  "alloytype",
  "alloyidentification",
  "alloygrade",
  "alloycontent",
  "alloyid",
]);

/** One known table field the sheet header can match. */
type FieldKey =
  | "slno"
  | "jobno"
  | "heatno"
  | "description"
  | "location"
  | "alloy"
  | (typeof ELEMENTS)[number];

function matchField(header: unknown): FieldKey | null {
  const n = normHeader(header);
  if (n === "") return null;
  if (JOBNO_ALIASES.has(n)) return "jobno";
  if (HEATNO_ALIASES.has(n)) return "heatno";
  if (DESC_ALIASES.has(n)) return "description";
  if (LOCATION_ALIASES.has(n)) return "location";
  if (ALLOY_ALIASES.has(n)) return "alloy";
  if (SLNO_ALIASES.has(n)) return "slno";
  for (const el of ELEMENTS) if (n === el.toLowerCase()) return el;
  return null;
}

/** Human-readable display labels for the summary messages. */
const FIELD_LABEL: Record<FieldKey, string> = {
  slno: "Sl. No.",
  jobno: "Job Number",
  heatno: "Heat Number",
  description: "Description",
  location: "Location",
  alloy: "Alloy",
  Cr: "Cr",
  Ni: "Ni",
  Mo: "Mo",
  Mn: "Mn",
  Fe: "Fe",
  V: "V",
  Cu: "Cu",
  Co: "Co",
  Sn: "Sn",
  Sb: "Sb",
  Pb: "Pb",
};

/** Number → string with the shortest round-tripping representation
    (0.25 → "0.25", 84.19 → "84.19", 2 → "2") — no float noise, no
    scientific notation for the magnitudes PMI readings use. */
function numToStr(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  if (Math.abs(n) >= 1e-6 && Math.abs(n) < 1e15) return String(n);
  return n.toExponential(6).replace(/\.?0+e/, "e");
}

function cellToStr(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return numToStr(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

const HEADER_SCAN_ROWS = 15;
/** Generic sheet names never become a location table on their own. */
const GENERIC_SHEET_NAME = /^sheet\s*\d*$/i;

// ── Sign-off / footer rows below the table ───────────────────────────────
// The PMI table's data area ENDS at the first sign-off line. Everything
// from that line down — names, designations, dates, stamps, page footers —
// is footer / verification information and must NEVER become a table row,
// even when the block sits immediately below the last genuine data row.
const SIGNOFF_LABELS = new Set([
  "verifiedby",
  "authorisedby",
  "authorizedby",
  "approvedby",
  "inspectedby",
  "testedby",
  "checkedby",
  "witnessedby",
  "reviewedby",
  "signedby",
  "examinedby",
  "countersignedby",
  "countersigned",
  "authorisedsignature",
  "authorizedsignature",
  "authorisedsignatory",
  "authorizedsignatory",
  "signatory",
  "signature",
  "signatures",
  "signed",
  "stamp",
  "companystamp",
  "rubberstamp",
  "initials",
  "seal",
  "certifiedby",
  "certification",
]);

/** Normalized sign-off key — like normHeader plus colons (fullwidth too)
    and ampersands, so "Verified By:" → "verifiedby". */
function normSignOff(h: unknown): string {
  return String(h ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s._\-()%:：&/|]/g, "");
}

/** True when ONE cell looks like a sign-off / footer label: an exact
    "… By" / signature / stamp label (optionally with an inline value after
    a colon or dash — "Verified By: John"), a "Signature of …" phrasing, or
    a page footer ("Page 1 of 2"). Genuine table values (job numbers,
    descriptions, alloy readings) never match. */
function isSignOffCell(v: unknown): boolean {
  const s = String(v ?? "").trim();
  if (s === "" || s.length > 120) return false;
  // Page footer — "Page 1 of 2" / "1 / 2" / "Page 3/5".
  if (/^(page\s*)?\d+\s*(of|\/)\s*\d+$/i.test(s)) return true;
  const n = normSignOff(s);
  if (n === "") return false;
  if (SIGNOFF_LABELS.has(n)) return true;
  if (n.startsWith("signatureof") || n.startsWith("signof")) return true;
  // "Label: value" / "Label – value" / "Signature / Name" — test each
  // candidate label part (before a colon, dash, slash or pipe).
  const cutAt = [s.indexOf(":"), s.indexOf("–"), s.indexOf("—"), s.indexOf("/"), s.indexOf("|")].filter(
    (i) => i > 0,
  );
  for (const i of cutAt) {
    const label = normSignOff(s.slice(0, i));
    if (label !== "" && SIGNOFF_LABELS.has(label)) return true;
    if (label.startsWith("signatureof") || label.startsWith("signof")) return true;
  }
  return false;
}

/** True when ANY cell of the row is a sign-off / footer label — the row
    marks the END of the importable table data. */
function isSignOffRow(row: unknown[]): boolean {
  for (const c of row) if (isSignOffCell(c)) return true;
  return false;
}

// ── Report-information fields above the table ────────────────────────────
// "Label: value" / "Label — value" / "Label value" rows above the located
// header row fill the report information block. Keys are form-state field
// names; the editor applies them ONLY to its still-empty fields.
type HeaderFieldKey =
  | "customerName"
  | "customerAddress"
  | "date"
  | "reportNumber"
  | "jobNumber"
  | "location"
  | "instrumentModel"
  | "serialNumber"
  | "calibrationDueDate"
  | "approverName"
  | "approverDesignation";

const HEADER_FIELD_ALIASES: Array<{ key: HeaderFieldKey; re: RegExp }> = [
  { key: "customerName", re: /^(customer|client|customername|clientname|company|companyname)$/ },
  { key: "customerAddress", re: /^(customeraddress|clientaddress|address|siteaddress)$/ },
  { key: "date", re: /^(date|reportdate|inspectiondate|dateofinspection)$/ },
  { key: "reportNumber", re: /^(reportno|reportnumber|reportnumber1|report)$/ },
  { key: "jobNumber", re: /^(jobno|jobnumber|job|jobcardno|workorder|workorderno|wono)$/ },
  { key: "location", re: /^(location|plant|plantlocation|plantname|unit|unitname|site|area)$/ },
  {
    key: "instrumentModel",
    re: /^(instrument|instrumentmodel|instrumenttype|model|modelno|equipment|devicename|make)$/,
  },
  {
    key: "serialNumber",
    re: /^(serialno|serialnumber|instrumentserialno|instrumentserialnumber|slnoofinstrument)$/i,
  },
  {
    key: "calibrationDueDate",
    re: /^(calibrationdue|calibrationduedate|calibrationvalidupto|calibrationuntil|caldue)$/,
  },
  { key: "approverName", re: /^(approvedby|approvername|approvedbyname)$/ },
  {
    key: "approverDesignation",
    re: /^(designation|approverdesignation|approvedbydesignation|approvedbydesgn)$/,
  },
];

/** Parse "Label: value" / "Label value" pairs from the rows above a table
    header. Cells are scanned pairwise; a label cell followed (same cell
    after a colon, or the next non-empty cell) by a value fills the mapped
    form field when a value is actually present. */
function parseHeaderFields(grid: unknown[][], uptoRow: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (let r = 0; r < uptoRow && r < grid.length; r++) {
    const row = grid[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const raw = String(row[c] ?? "").trim();
      if (raw === "" || raw.length > 120) continue;
      let label = raw;
      let inlineValue = "";
      const colon = raw.indexOf(":");
      const dash = raw.indexOf("–") >= 0 ? raw.indexOf("–") : raw.indexOf("—");
      const splitAt = colon >= 0 ? colon : dash >= 0 ? dash : -1;
      if (splitAt >= 0) {
        label = raw.slice(0, splitAt).trim();
        inlineValue = raw.slice(splitAt + 1).trim();
      }
      const norm = normHeader(label);
      if (norm === "" || norm.length > 40) continue;
      const field = HEADER_FIELD_ALIASES.find((f) => f.re.test(norm));
      if (!field) continue;
      let value = inlineValue;
      if (value === "") {
        // value in the NEXT non-empty cell of the row (merged "Label | value")
        for (let c2 = c + 1; c2 < row.length; c2++) {
          const nv = cellToStr(row[c2]);
          if (nv !== "") {
            value = nv;
            break;
          }
        }
      }
      if (value === "") continue;
      if (out[field.key] === undefined || out[field.key] === "") out[field.key] = value.slice(0, 300);
    }
  }
  return out;
}

/** One per-sheet parse result used to build the merged summary. */
interface SheetParse {
  name: string;
  headerIdx: number;
  rows: PmiExcelRow[];
  mappedColumns: string[];
  extraColumns: string[];
  removedColumnHits: string[];
  locationMapped: boolean;
  footerRowsSkipped: number;
}

/** Field matches of ONE row: column → field, INCLUDING repeated field
    labels (uniqueness is resolved later, so a second "ALLOY" column can
    still bind when a merged band gave away the first binding). */
function rowFieldMap(row: unknown[]): Map<number, FieldKey> {
  const map = new Map<number, FieldKey>();
  for (let c = 0; c < row.length; c++) {
    const f = matchField(row[c]);
    if (f) map.set(c, f);
  }
  return map;
}

/** Keep only the FIRST binding of each field (column order). Columns whose
    field was already bound stay unbound → they become extra columns. */
function resolveUnique(map: Map<number, FieldKey>): Map<number, FieldKey> {
  const out = new Map<number, FieldKey>();
  for (const [c, f] of [...map.entries()].sort((a, b) => a[0] - b[0])) {
    if (![...out.values()].includes(f)) out.set(c, f);
  }
  return out;
}

/** Union of two consecutive header rows (merged "ALLOY CONTENT (%)" band
    above the element names): the DEEPER row wins a contested column (the
    band cell only fills the top-left of the merged region, so "Cr %" below
    the band overrides the band for that column); otherwise the first
    non-empty mapping applies. Field uniqueness is applied across the union,
    which lets a later dedicated "ALLOY" column bind even though the band
    normalized to the same field. */
function mergeHeaderRows(
  top: Map<number, FieldKey>,
  bottom: Map<number, FieldKey>,
): Map<number, FieldKey> {
  const cols = new Set<number>([...top.keys(), ...bottom.keys()]);
  const perColumn = new Map<number, FieldKey>();
  for (const c of [...cols].sort((a, b) => a - b)) {
    const f = bottom.get(c) ?? top.get(c);
    if (f) perColumn.set(c, f);
  }
  return resolveUnique(perColumn);
}

function mapScore(map: Map<number, FieldKey>): number {
  return [...map.values()].filter((f) => f !== "slno").length;
}

/** Parse ONE sheet: locate the header row, bind columns by name and read
    every data row below (text, decimals and mixed cells alike). */
function parseSheet(grid: unknown[][], activeElements: string[]): SheetParse | null {
  // ── Locate the header row: score the first rows by known-header hits.
  //    Single rows AND two-row bands (merged "ALLOY CONTENT (%)" above the
  //    element names) are considered; the binding with the most known
  //    fields wins.
  let headerIdx = -1;
  let bestScore = 0;
  let bestMap: Map<number, FieldKey> | null = null;
  /** 1 = single header row, 2 = merged band (header spans two rows). */
  let headerRowsUsed = 1;
  const scanLimit = Math.min(HEADER_SCAN_ROWS, grid.length);
  for (let r = 0; r < scanLimit; r++) {
    const rowMap = rowFieldMap(grid[r] ?? []);
    const candidates: Array<{ map: Map<number, FieldKey>; rows: number }> = [
      { map: resolveUnique(rowMap), rows: 1 },
    ];
    if (r + 1 < grid.length) {
      // A band candidate is only considered when its TOP row actually
      // binds a known header field (the merged "ALLOY CONTENT (%)" cell
      // does). Rows that bind nothing are report-information lines
      // ("Customer:", "Date:" …) — never a header band. Without this
      // guard a label row directly above the header merges into the band
      // candidate and steals the header position, losing the header-info
      // parsing of that row.
      if (rowMap.size > 0) {
        candidates.push({ map: mergeHeaderRows(rowMap, rowFieldMap(grid[r + 1] ?? [])), rows: 2 });
      }
    }
    for (const cand of candidates) {
      const score = mapScore(cand.map);
      if (score > bestScore) {
        bestScore = score;
        bestMap = cand.map;
        headerIdx = r;
        headerRowsUsed = cand.rows;
      }
    }
  }
  // A header row must map at least Job No., Alloy, Heat/Serial or ONE
  // element column — otherwise nothing can be placed correctly and the
  // sheet is skipped (the caller refuses the import only when NO sheet
  // qualifies).
  if (!bestMap || bestScore < 1) return null;

  // ── Column map + reporting lists ──
  const colByField = new Map<FieldKey, number>();
  for (const [c, f] of bestMap) if (!colByField.has(f)) colByField.set(f, c);

  // Extra columns: every header cell that is NOT the first binding of a
  // standard field — unknown headers (Remarks, Thickness, WPS…) AND second
  // occurrences of an already-bound field — is imported verbatim under its
  // own header label. Text columns are never dropped and never folded into
  // another column. With a merged two-row band, BOTH header rows are
  // scanned for labels.
  const extraCols: Array<{ col: number; label: string }> = [];
  for (let hr = headerIdx; hr < headerIdx + headerRowsUsed; hr++) {
    const headerRowArr = grid[hr] ?? [];
    for (let c = 0; c < headerRowArr.length; c++) {
      const raw = String(headerRowArr[c] ?? "").trim();
      if (raw === "") continue;
      const f = bestMap.get(c) ?? null;
      const isPrimaryBinding = f !== null && colByField.get(f) === c;
      if (!isPrimaryBinding && !extraCols.some((e) => e.col === c)) {
        extraCols.push({ col: c, label: raw });
      }
    }
  }

  const extraLabels = extraCols.map((e) => e.label);

  const mappedColumns: string[] = [];
  for (const el of ELEMENTS) if (colByField.has(el)) mappedColumns.push(FIELD_LABEL[el]);
  if (colByField.has("jobno")) mappedColumns.unshift("Job Number");
  if (colByField.has("heatno")) mappedColumns.splice(1, 0, "Heat / Serial Number");
  if (colByField.has("description")) mappedColumns.push("Description");
  if (colByField.has("location")) mappedColumns.push("Location");
  if (colByField.has("alloy")) mappedColumns.push("Alloy");
  mappedColumns.push(...extraLabels);

  // Element columns whose values will be stored while the column is
  // currently removed (never shown until the user restores it).
  const removedColumnHits = [...colByField.keys()].filter(
    (f) => (ELEMENTS as readonly string[]).includes(f) && !activeElements.includes(f),
  );

  // ── Data rows below the header (both rows of a merged band) ──
  const rows: PmiExcelRow[] = [];
  let footerRowsSkipped = 0;
  for (let r = headerIdx + headerRowsUsed; r < grid.length; r++) {
    const row = grid[r] ?? [];
    // ── Sign-off / footer STOP: the first verification line below the
    //    table ("Verified By", "Approved By", "Tested By", "Inspected By",
    //    a signature / stamp line, a page footer …) marks the END of the
    //    genuine table data. The whole block — labels, names,
    //    designations, sign-off dates, stamps — is excluded from the
    //    import; no empty or unwanted rows are created for it. The PMI
    //    Sign-Off section of the report stays separate and unchanged. ──
    if (isSignOffRow(row)) {
      footerRowsSkipped = grid.length - r;
      break;
    }
    const jobNo = colByField.has("jobno") ? cellToStr(row[colByField.get("jobno") as number]) : "";
    const heatNo = colByField.has("heatno") ? cellToStr(row[colByField.get("heatno") as number]) : "";
    const description =
      colByField.has("description") ? cellToStr(row[colByField.get("description") as number]) : "";
    const location =
      colByField.has("location") ? cellToStr(row[colByField.get("location") as number]) : "";
    const alloy = colByField.has("alloy") ? cellToStr(row[colByField.get("alloy") as number]) : "";
    const values: Record<string, string> = {};
    for (const el of ELEMENTS) {
      values[el] = colByField.has(el) ? cellToStr(row[colByField.get(el) as number]) : "";
    }
    // Extra columns land under their own header label — text preserved.
    for (const e of extraCols) {
      const v = cellToStr(row[e.col]);
      if (v !== "" || values[e.label] === undefined) values[e.label] = v;
    }
    // Skip rows with no data at all in the mapped columns (blank / spacer
    // rows) — they must not become empty table rows. Extra-column data
    // counts, so a remarks-only row still imports.
    const hasData =
      jobNo !== "" ||
      heatNo !== "" ||
      description !== "" ||
      alloy !== "" ||
      extraCols.some((e) => (values[e.label] ?? "") !== "") ||
      Object.values(values).some((v) => v !== "");
    if (!hasData) continue;
    rows.push({ jobNo, heatNo, description, location, values, alloy });
  }

  if (rows.length === 0) return null;

  return {
    name: "",
    headerIdx,
    rows,
    mappedColumns,
    extraColumns: extraLabels,
    removedColumnHits,
    locationMapped: colByField.has("location"),
    footerRowsSkipped,
  };
}

/** Parse an uploaded Excel file into mapped PMI rows + a full summary.
    EVERY sheet with a recognizable PMI header row is imported. Throws
    PmiExcelError with a user-facing message when nothing can be imported
    correctly (unreadable file, no header row anywhere, no mappable
    columns). */
export async function importPmiExcelFile(
  file: File,
  /** The element columns currently shown — used only to report which
      imported columns are hidden (removed) in the table. */
  activeElements: string[],
): Promise<PmiExcelSummary> {
  // Lazy-load SheetJS — the parser only travels to the browser when an
  // import actually happens.
  const XLSX = await import("xlsx");

  let wb: ReturnType<typeof XLSX.read>;
  try {
    const buf = await file.arrayBuffer();
    wb = XLSX.read(buf, { type: "array" });
  } catch {
    throw new PmiExcelError(
      "The file could not be read as an Excel workbook. Please upload a valid .xlsx or .xls file.",
    );
  }
  if (wb.SheetNames.length === 0) {
    throw new PmiExcelError("The workbook contains no sheets — there is nothing to import.");
  }

  // ── Import every sheet that carries a recognizable PMI header row. ──
  const parsed: SheetParse[] = [];
  const skippedSheets: string[] = [];
  let headerFields: Record<string, string> = {};
  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: "",
      blankrows: false,
    });
    if (grid.length === 0) continue;
    const probe = parseSheet(grid, activeElements);
    if (!probe) {
      skippedSheets.push(sheetName);
      continue;
    }
    // Report-information rows ABOVE the located header ("Customer: …",
    // "Date: …", "Instrument: …") — merged across sheets, first hit wins.
    const hf = parseHeaderFields(grid, probe.headerIdx);
    for (const [k, v] of Object.entries(hf)) {
      if (headerFields[k] === undefined || headerFields[k] === "") headerFields[k] = v;
    }
    probe.name = sheetName;
    parsed.push(probe);
  }

  if (parsed.length === 0) {
    throw new PmiExcelError(
      "No PMI header row could be found in the file. Expected column headers: " +
        "Sl. No., Job Number, Heat/Serial Number, Description, Cr, Ni, Mo, Mn, Fe, V, Cu, Co, Alloy" +
        " (Location and extra text columns are optional and import as their own columns). " +
        "Please check the sheet and try again.",
    );
  }

  // ── Merge the per-sheet results into the workbook-level summary. ──
  const rows: PmiExcelRow[] = [];
  const sheets: PmiExcelSheetInfo[] = [];
  const mappedColumns: string[] = [];
  const unknownColumns: string[] = [];
  const extraColumns: string[] = [];
  let removedColumnHits: string[] = [];
  let anyLocationMapped = false;
  let footerRowsSkipped = 0;

  for (const p of parsed) {
    // Sheet name becomes the row location when the sheet itself has no
    // Location column and the tab is not a generic "Sheet1" — a workbook
    // with Work Shop / Stores / Bearing tabs fills the matching tables.
    const sheetAsLocation = !p.locationMapped && !GENERIC_SHEET_NAME.test(p.name) ? p.name : "";
    for (const r of p.rows) {
      rows.push({ ...r, location: r.location.trim() !== "" ? r.location : sheetAsLocation });
    }
    footerRowsSkipped += p.footerRowsSkipped;
    sheets.push({
      name: p.name,
      headerRow: p.headerIdx + 1,
      rowCount: p.rows.length,
      footerRowsSkipped: p.footerRowsSkipped,
    });
    for (const mc of p.mappedColumns) if (!mappedColumns.includes(mc)) mappedColumns.push(mc);
    for (const ec of p.extraColumns) if (!extraColumns.includes(ec)) extraColumns.push(ec);
    for (const rc of p.removedColumnHits) if (!removedColumnHits.includes(rc)) removedColumnHits.push(rc);
    if (p.locationMapped || sheetAsLocation !== "") anyLocationMapped = true;
  }

  void skippedSheets;

  const first = parsed[0];
  const missingColumns: string[] = [];
  const allBound = new Set<string>();
  for (const p of parsed) {
    for (const mc of p.mappedColumns) {
      const n = normHeader(mc);
      if (JOBNO_ALIASES.has(n) || mc === "Job Number") allBound.add("jobno");
      if (mc === "Heat / Serial Number") allBound.add("heatno");
      if (mc === "Description") allBound.add("description");
      if (mc === "Alloy") allBound.add("alloy");
      if ((ELEMENTS as readonly string[]).includes(mc)) allBound.add(mc);
    }
  }
  if (!allBound.has("jobno")) missingColumns.push("Job Number");
  if (!allBound.has("heatno")) missingColumns.push("Heat Number");
  if (!allBound.has("description")) missingColumns.push("Description");
  for (const el of ELEMENTS) if (!allBound.has(el)) missingColumns.push(FIELD_LABEL[el]);
  if (!allBound.has("alloy")) missingColumns.push("Alloy");

  return {
    fileName: file.name,
    sheetName: first.name,
    headerRow: first.headerIdx + 1,
    sheets,
    headerFields,
    mappedColumns,
    missingColumns,
    unknownColumns,
    extraColumns,
    removedColumnHits,
    locationMapped: anyLocationMapped,
    footerRowsSkipped,
    rows,
  };
}
