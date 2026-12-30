// ─── RLA report shared form model ───
// Fifth main category: Remaining Life Assessment (RLA). This module is
// pure so both the browser bundle and the PDF renderer can use it — the
// same pattern as lib/metro-form.ts.
//
// SCOPE: the RLA FIRST PAGE (header with the two logos + centered report
// title, one large framed main image, three-column sign-off — deliberately
// NO report information table, a confirmed client requirement) plus the
// PAGE-2 sections: the two editable rich-text sections (Result, Observation
// and Summary), the Remanent Life Summary heading and the Remanent Life
// Calculation heading with its seven subheadings (headings only — no
// tables, values or placeholder content until the client approves them).
//
// EVERY optional section carries an `enabled` flag: the editor's remove
// (−) control only clears the flag (entered data is preserved) and a
// restore control brings the section back. Excluded sections never reach
// the PDF. Future RLA sections follow the same shape.

export type RlaReportType = "RLA_FIRST_PAGE";

export const RLA_TYPES: RlaReportType[] = ["RLA_FIRST_PAGE"];

export const RLA_TYPE_LABELS: Record<RlaReportType, string> = {
  RLA_FIRST_PAGE: "RLA First Page",
};

// Report title drawn under the company name on the first page.
export const RLA_REPORT_TITLE = "Remaining Life Assessment Report";

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";
import { PIPING_DEFAULT_SCHEDULES, PIPING_MAX_SCHEDULES } from "./rla-piping-calc";
import {
  emptyRlaReadings,
  RLA_HEAD_TYPES,
  type RlaCalcInput,
  type RlaHeadType,
  type RlaNozzleInput,
  type RlaPressureUnit,
  type RlaLengthUnit,
  type RlaThicknessReadings,
  type RlaVesselOrientation,
} from "./rla-calculations";

// ─── Sign-off ───
// Every signatory carries editable name / designation / date and an
// optional uploaded signature image (stored on disk; only the path is
// persisted here).
export interface RlaSignatory {
  name: string;
  designation: string;
  /** ISO date (yyyy-mm-dd) or "" when not set. */
  date: string;
  /** Absolute server path of the uploaded signature image, or null. */
  signaturePath: string | null;
}

// ─── Page-2 sections ───

/** Editable rich-text section (value uses the shared "RT1:" run model —
    bold / italic / underline / text colour / highlight / justification —
    rendered in the PDF by the same engine as the other reports). */
export interface RlaRichSection {
  /** false → the section is excluded from the report AND the exported PDF;
      the entered value is kept so it can be restored later. */
  enabled: boolean;
  value: string;
}

/** Heading-only section, ready for future development. */
export interface RlaHeadingSection {
  enabled: boolean;
}

/** Keys of the seven Remanent Life Calculation subheadings, in report order. */
export const RLA_CALC_KEYS = [
  "shellLife",
  "dishEndLife",
  "nozzleLife",
  "allowableStress",
  "shellMinThickness",
  "dishEndMinThickness",
  "nozzleMinThickness",
] as const;
export type RlaCalcKey = (typeof RLA_CALC_KEYS)[number];

/** Exact wording, in the exact order the client specified. */
export const RLA_CALC_LABELS: Record<RlaCalcKey, string> = {
  shellLife: "Shell Remanent Life Calculation",
  dishEndLife: "Dish End Remanent Life Calculation",
  nozzleLife: "Nozzle Remanent Life Calculation",
  allowableStress: "Allowable Stress Values",
  shellMinThickness: "Shell Minimum Required Thickness Calculation",
  dishEndMinThickness: "Dish End Minimum Required Thickness Calculation",
  nozzleMinThickness: "Nozzle Minimum Required Thickness Calculation",
};

export const RLA_SECTION_TITLES = {
  result: "Result",
  observationSummary: "Observation and Summary",
  remanentLifeSummary: "Remanent Life Summary",
  remanentLifeCalculation: "Remanent Life Calculation",
} as const;

// ─── Drawing attachments (wizard pages 5 onwards) ───
// One drawing = one editor page = one PDF page. The heading sits ABOVE the
// drawing and the caption BELOW it. Headings are auto-assigned "Drawing 1,
// Drawing 2, …" in sequence and stay editable; removing a drawing renumbers
// the auto-named ones that follow (custom headings are never touched).
export interface RlaDrawing {
  /** Stable id for React keys across renumbering/removal. */
  id: string;
  /** Page heading — auto "Drawing N" pattern or a custom title. */
  heading: string;
  /** Editable caption printed directly below the drawing. */
  caption: string;
  /** Absolute server path of the uploaded drawing image, or null while the
      page is still empty (the upload zone shows). */
  imagePath: string | null;
  /** false → excluded from the report, the TOC and the PDF; data kept. */
  enabled: boolean;
}

/** Drawings that still match the auto pattern exactly are renumbered to
    their position among the ENABLED drawings; custom headings survive. */
const AUTO_HEADING_RE = /^Drawing \d+$/;

export function renumberRlaDrawings(drawings: RlaDrawing[]): RlaDrawing[] {
  let seq = 0;
  return drawings.map((d) => {
    if (!d.enabled) return d;
    seq += 1;
    if (AUTO_HEADING_RE.test(d.heading.trim())) return { ...d, heading: `Drawing ${seq}` };
    return d;
  });
}

/** Same renumbering contract for the Pipeline Corroded Portion drawings
    (auto-named "Drawing N" entries follow their position among the ENABLED
    entries of THIS list; custom headings are never touched). */
export function renumberRlaCorrodedDrawings(drawings: RlaCorrodedDrawing[]): RlaCorrodedDrawing[] {
  let seq = 0;
  return drawings.map((d) => {
    if (!d.enabled) return d;
    seq += 1;
    if (AUTO_HEADING_RE.test(d.heading.trim())) return { ...d, heading: `Drawing ${seq}` };
    return d;
  });
}

const MAX_DRAWINGS = 50;

function normalizeDrawing(raw: unknown, index: number): RlaDrawing {
  const d = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  const p = str(d.imagePath, 512);
  return {
    id: str(d.id, 64) || `d${index}`,
    heading: str(d.heading, 200),
    caption: str(d.caption, 1000),
    imagePath: p && p.includes("/") ? p : null,
    enabled: d.enabled !== false,
  };
}

// ─── Body section numbering (the single source of truth) ───
// The corrected hierarchical structure — the editor headings, the Table of
// Contents and the exported PDF/Word all read the same constants so the
// numbering can never disagree between them.
//
//   1 Equipment Drawing                (one drawing per PDF page)
//   2 Equipment Technical Data
//     2.1 Reference Standard
//     2.2 Scope of Inspection
//   3 Site Observation
//     3.1 API Visual Inspection
//       3.1.1 External Inspection
//       3.1.2 External Inspection Photographs
//       3.1.3 Internal Inspection
//       3.1.4 Internal Inspection Photographs
//     3.2 UT Thickness Measurement       (3.2.1 Parameters · 3.2.2 Readings · 3.2.3 Photographs)
//     3.3 Weld Scan                      (3.3.1 Parameters · 3.3.2 Details · 3.3.3 Photographs)
//     3.4 MPT                            (3.4.1 Parameters · 3.4.2 Details · 3.4.3 Photographs)
//     3.5 DPT                            (3.5.1 Parameters · 3.5.2 Details · 3.5.3 Photographs)
//     3.6 Hardness Testing               (3.6.1 Parameters · 3.6.2 Details · 3.6.3 Photographs)
//   4 Result                             (existing section, renumbered)
//   5 Observation and Summary            (existing section, renumbered)
//   6 Remanent Life Summary              (existing section, renumbered)
//   7 Remanent Life Calculation          (existing section, subs 7.1–7.7)
//   8 Inspection Photographs             (existing section, renumbered)

export const RLA_BODY_TITLES = {
  drawing: "Equipment Drawing",
  // ── Piping sections (client workbook "LNG Line_UT Reading.xlsx") —
  //    inserted after Observation and Summary, before the Remnant Life
  //    Summary heading. Exact wording as the client specified. ──
  pipeSizes: "Pipe Sizes and Thicknesses",
  remainingLife: "Remaining Life Calculation",
  potentialDamage: "Potential Damage Mechanism",
  corrodedPortion: "Pipeline Corroded Portion – Instrumental Drawing and Photograph",
  techData: "Equipment Technical Data",
  refStandard: "Reference Standard",
  scope: "Scope of Inspection",
  siteObservation: "Site Observation",
  apiVisual: "API Visual Inspection",
  externalInspection: "External Inspection",
  externalPhotos: "External Inspection Photographs",
  internalInspection: "Internal Inspection",
  internalPhotos: "Internal Inspection Photographs",
  utThickness: "UT Thickness Measurement",
  utParameters: "UT Thickness Measurement Parameters",
  utReadings: "UT Thickness Measurement Readings",
  utPhotos: "Photographs",
  weldScan: "Weld Scan",
  weldParameters: "Weld Scan Testing Parameters",
  weldDetails: "Weld Scan Testing Details",
  weldPhotos: "Photographs",
  mpt: "MPT",
  mptParameters: "MPT Testing Parameters",
  mptDetails: "MPT Testing Details",
  mptResults: "Observation and Results",
  mptPhotos: "Photographs",
  dpt: "DPT",
  dptParameters: "DPT Testing Parameters",
  dptDetails: "DPT Testing Details",
  dptResults: "Observation and Results",
  dptPhotos: "Photographs",
  hardness: "Hardness Testing",
  hardnessParameters: "Hardness Testing Parameters",
  hardnessDetails: "Hardness Testing Details",
  hardnessPhotos: "Photographs",
  result: "Result and Conclusion",
  observationSummary: RLA_SECTION_TITLES.observationSummary,
  rlSummary: "Remnant Life Summary",
  remanentLifeSummary: RLA_SECTION_TITLES.remanentLifeSummary,
  remanentLifeCalculation: RLA_SECTION_TITLES.remanentLifeCalculation,
  photos: "Inspection Photographs",
  certificates: "Certificates",
  // ── API 570 Suitability for Continued Service Certification — the
  //    RLA Tank front section with the piping standard replacing API 653.
  apiCert: "API 570 Suitability for Continued Service Certification",
  inspectionStatus: "Inspection Status and Inspector Signature",
  // ── Closing sections (RLA Tank final pages, printed after the
  //    Inspection Photographs) ──
  referenceDocs: "Reference Documents",
  scopeOfWork: "Scope of Work",
  equipmentUsed: "Equipment Used",
  calibrationStandards: "Calibration Standards",
  personnel: "Personnel Qualification and Certification",
  // ── Certificate print sections (RLA Tank presentation: three numbered
  //    main sections, API 570 replacing API 653) ──
  certApi570: "API 570 Inspector Certificate",
  certNdt: "ASNT NDT UT Level 2 Certificates",
  certInstrument: "Inspection UT Instrument Calibration Certificate",
} as const;

// ─── Equipment Technical Data — banded parameter table ───
// Four category bands exactly as the client's reference layout: GENERAL,
// DIMENSION, GEOMETRY and DATE MANUFACTURE. `unit` is a FIXED suffix that is
// part of the field format — it renders as non-editable text in the editor
// and as fixed text in the PDF (never typed by the user). DATE rows use
// date inputs in the editor.
export type RlaTechCategory = "GENERAL" | "DIMENSION" | "GEOMETRY" | "DATE";

export interface RlaTechRow {
  id: string;
  category: RlaTechCategory;
  label: string;
  /** Fixed unit suffix ("" = free-format field, e.g. Equipment Dimensions). */
  unit: string;
  /** Typed value; DATE rows carry yyyy-mm-dd strings. */
  value: string;
}

const TECH_ROW_SOURCE: Array<{ c: RlaTechCategory; label: string; unit?: string }> = [
  { c: "GENERAL", label: "Equipment Name / Number" },
  { c: "GENERAL", label: "Equipment / Item Type" },
  { c: "GENERAL", label: "Design Code" },
  { c: "GENERAL", label: "Design Pressure", unit: "kg/cm\u00b2(g)" },
  { c: "GENERAL", label: "Operating Pressure", unit: "kg/cm\u00b2(g)" },
  { c: "GENERAL", label: "Design Temperature", unit: "\u00b0C" },
  { c: "GENERAL", label: "Operating Temperature", unit: "\u00b0C" },
  { c: "GENERAL", label: "Shell Material" },
  { c: "GENERAL", label: "Dishend / Head Material" },
  { c: "GENERAL", label: "Joint Efficiency" },
  { c: "GENERAL", label: "Corrosion Allowance", unit: "mm" },
  { c: "DIMENSION", label: "Equipment Dimensions" },
  { c: "DIMENSION", label: "Shell Inside Diameter", unit: "mm" },
  { c: "DIMENSION", label: "Length (T/T)", unit: "m" },
  { c: "DIMENSION", label: "Capacity / Volume", unit: "m\u00b3" },
  { c: "DIMENSION", label: "Minimum Wall Thickness", unit: "mm" },
  { c: "GEOMETRY", label: "Head Type (dish end)" },
  { c: "GEOMETRY", label: "Crown Radius", unit: "mm" },
  { c: "GEOMETRY", label: "Knuckle Radius", unit: "mm" },
  { c: "GEOMETRY", label: "Vessel Orientation" },
  { c: "DATE", label: "Year Built" },
  { c: "DATE", label: "Year Commissioned" },
];

export function defaultRlaTechRows(): RlaTechRow[] {
  return TECH_ROW_SOURCE.map((r, i) => ({
    id: `t${i + 1}`,
    category: r.c,
    label: r.label,
    unit: r.unit ?? "",
    value: "",
  }));
}

export const RLA_TECH_CATEGORIES: RlaTechCategory[] = ["GENERAL", "DIMENSION", "GEOMETRY", "DATE"];

/** Band display names — the fourth band prints as DATE MANUFACTURE (the
    client's reference wording); the stored category value stays "DATE". */
export const RLA_TECH_CATEGORY_LABELS: Record<RlaTechCategory, string> = {
  GENERAL: "GENERAL",
  DIMENSION: "DIMENSION",
  GEOMETRY: "GEOMETRY",
  DATE: "DATE MANUFACTURE",
};

// ─── Reference Standard — S.No | Standard / Code | Description ───
// Initial content is the previously approved standard set. Rows can be
// added, edited and deleted; deleted rows move to `removed` so they can be
// restored individually. The S.No column is ALWAYS the row's position — it
// is computed at render / save time, never stored.
export interface RlaRefStdRow {
  id: string;
  code: string;
  description: string;
}

const REF_STD_SOURCE: Array<[string, string]> = [
  ["ASME Section VIII, Division 1", "Pressure vessel design and construction rules (UG-27 / UG-32 / UG-34 / UG-45 thickness basis)"],
  ["ASME Section II, Part D", "Maximum allowable stress values at design temperature (Table 1A)"],
  ["ASME Section V, Article 4", "Ultrasonic examination methods for thickness measurement and weld scanning"],
  ["ASME Section V, Article 9", "Visual examination"],
  ["API 510, 11th Edition", "Pressure-vessel inspection code \u2014 corrosion rates, remaining life and inspection intervals"],
  ["API 579-1 / ASME FFS-1", "Fitness-for-service assessment (general / local metal loss) where applicable"],
  ["ASME Section V, Article 6", "Liquid penetrant examination (when DPT is part of the scope)"],
  ["ASME Section V, Article 7", "Magnetic particle examination (when MPT is part of the scope)"],
  ["ASTM E110", "Standard hardness conversion tables for metals (portable hardness testing)"],
];

export function defaultRefStandards(): RlaRefStdRow[] {
  return REF_STD_SOURCE.map(([code, description], i) => ({
    id: `s${i + 1}`,
    code,
    description,
  }));
}

// ─── Scope of Inspection — editable description + Inspection Type | Purpose
export interface RlaScopeRow {
  id: string;
  inspectionType: string;
  purpose: string;
}

const SCOPE_ROW_SOURCE: Array<[string, string]> = [
  ["Visual Inspection (API)", "External and internal visual examination of the equipment surfaces, supports and coatings."],
  ["UT Thickness Measurement", "Ultrasonic wall-thickness readings at designated locations to establish corrosion rates and remaining life."],
  ["Weld Scan (UT)", "Ultrasonic scanning of the selected weld joints for internal discontinuities."],
  ["MPT", "Magnetic particle examination of the selected weld joints and surfaces for surface and near-surface indications."],
  ["DPT", "Liquid penetrant examination of the selected surfaces for surface-breaking indications."],
  ["Hardness Testing", "Portable hardness readings on parent material and welds, compared against the applicable acceptance criteria."],
];

export function defaultScopeRows(): RlaScopeRow[] {
  return SCOPE_ROW_SOURCE.map(([inspectionType, purpose], i) => ({
    id: `sc${i + 1}`,
    inspectionType,
    purpose,
  }));
}

// ─── Site Observation subsection models ───
/** Editable Parameter | Value row (one parameter table per test method). */
export interface RlaParamRow {
  id: string;
  parameter: string;
  value: string;
}

/** UT thickness reading row — Avg. (mm) is computed from R1–R3, never typed. */
export interface RlaUtReading {
  id: string;
  component: string;
  location: string;
  r1: string;
  r2: string;
  r3: string;
}

/** Weld-scan details row — the approved Item | Description layout. */
export interface RlaDetailRow {
  id: string;
  item: string;
  description: string;
}

/** Hardness reading row (3.6.2). */
export interface RlaHardnessReading {
  id: string;
  location: string;
  v1: string;
  v2: string;
  v3: string;
  remarks: string;
}

function uid(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
}

const PARAM_SOURCE: Record<"ut" | "weld" | "mpt" | "dpt" | "hardness", string[]> = {
  ut: ["Standard / procedure", "Instrument", "Probe type", "Couplant", "Surface temperature"],
  weld: ["Standard / procedure", "Instrument", "Probe angle"],
  mpt: ["Standard / procedure", "Instrument", "Current type", "Particle type"],
  dpt: ["Standard / procedure", "Instrument", "Penetrant type", "Developer"],
  hardness: ["Standard / procedure", "Instrument", "Scale"],
};

const PARAM_DEFAULT_VALUE: Record<string, string> = {
  "Standard / procedure (ut)": "ASME Sec. V Art. 4",
  "Standard / procedure (weld)": "ASME Sec. V Art. 4",
  "Standard / procedure (mpt)": "ASME Sec. V Art. 7",
  "Standard / procedure (dpt)": "ASME Sec. V Art. 6",
  "Standard / procedure (hardness)": "ASTM E110",
};

export function defaultParamRows(kind: keyof typeof PARAM_SOURCE): RlaParamRow[] {
  return PARAM_SOURCE[kind].map((p, i) => ({
    id: `${kind}p${i + 1}`,
    parameter: p,
    value: PARAM_DEFAULT_VALUE[`${p} (${kind})`] ?? "",
  }));
}

export function newParamRow(): RlaParamRow {
  return { id: uid("pr"), parameter: "", value: "" };
}

/** One Site Observation test-method group (3.2 – 3.6). */
export interface RlaTestMethodGroup {
  enabled: boolean;
  parameters: RlaParamRow[];
  /** UT thickness readings (3.2.2) — empty for the other methods. */
  readings: RlaUtReading[];
  /** Weld-scan Item | Description rows (3.3.2) — empty otherwise. */
  details: RlaDetailRow[];
  /** Hardness readings (3.6.2) — empty otherwise. */
  hardnessReadings: RlaHardnessReading[];
  /** MPT / DPT "Observation and Results" block — empty otherwise. */
  results: RlaRichSection;
  /** Hardness "Acceptance Criteria" block (inside 3.6.2). */
  acceptance: RlaRichSection;
  /** Rich-text details for MPT / DPT (3.4.2 / 3.5.2). */
  narrative: RlaRichSection;
  /** Photographs subsection (3.x.3) — captioned, one per PDF page. */
  photos: RlaPhoto[];
}

export function defaultTestMethodGroup(kind: keyof typeof PARAM_SOURCE): RlaTestMethodGroup {
  return {
    enabled: true,
    parameters: defaultParamRows(kind),
    readings: [],
    details: [],
    hardnessReadings: [],
    results: { enabled: true, value: "" },
    acceptance: { enabled: true, value: "" },
    narrative: { enabled: true, value: "" },
    photos: [],
  };
}

/** 3.1 API Visual Inspection — the four subsections the client specified. */
export interface RlaApiVisual {
  enabled: boolean;
  external: RlaRichSection;       // 3.1.1 External Inspection
  externalPhotos: RlaPhoto[];     // 3.1.2 External Inspection Photographs
  internal: RlaRichSection;       // 3.1.3 Internal Inspection
  internalPhotos: RlaPhoto[];     // 3.1.4 Internal Inspection Photographs
}

export function defaultApiVisual(): RlaApiVisual {
  return {
    enabled: true,
    external: { enabled: true, value: "" },
    externalPhotos: [],
    internal: { enabled: true, value: "" },
    internalPhotos: [],
  };
}

export interface RlaSiteObservation {
  enabled: boolean;
  apiVisual: RlaApiVisual;
  utThickness: RlaTestMethodGroup;   // 3.2
  weldScan: RlaTestMethodGroup;      // 3.3
  mpt: RlaTestMethodGroup;           // 3.4
  dpt: RlaTestMethodGroup;           // 3.5
  hardness: RlaTestMethodGroup;      // 3.6
}

export function defaultSiteObservation(): RlaSiteObservation {
  return {
    enabled: true,
    apiVisual: defaultApiVisual(),
    utThickness: defaultTestMethodGroup("ut"),
    weldScan: defaultTestMethodGroup("weld"),
    mpt: defaultTestMethodGroup("mpt"),
    dpt: defaultTestMethodGroup("dpt"),
    hardness: defaultTestMethodGroup("hardness"),
  };
}

/** UT average: mean of the provided readings at 2 dp — computed, never
    typed ("Do not invent values" — empty inputs print an em dash). */
export function utAverage(r: Pick<RlaUtReading, "r1" | "r2" | "r3">): string {
  const vals = [r.r1, r.r2, r.r3]
    .map((v) => v.trim())
    .filter((v) => v !== "" && Number.isFinite(Number(v)))
    .map((v) => Number(v));
  if (!vals.length) return "";
  return (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2);
}

// ─── Reference-standards group (2.1) — active rows + restore tray ───
export interface RlaRefStandards {
  enabled: boolean;
  rows: RlaRefStdRow[];
  /** Deleted entries — restorable one by one from the editor. */
  removed: RlaRefStdRow[];
}

// ─── Scope-of-inspection group (2.2) — text + table ───
export interface RlaScopeOfInspection {
  enabled: boolean;
  /** Rich-text description (RT1 — same engine as the other narratives). */
  text: RlaRichSection;
  /** Inspection Type | Purpose table. */
  rows: RlaScopeRow[];
}

// ─── Equipment-technical-data group (2) ───
export interface RlaEquipmentTechData {
  enabled: boolean;
  rows: RlaTechRow[];
}

/** Wizard page model (mirrors the PDF): 1 Cover, 2 Table of Contents,
    3+ one page per Equipment Drawing (report section 1), then Equipment
    Technical Data (2), Site Observation (3), Result & Summary (4–5), the
    four piping sections (Pipe Sizes and Thicknesses · Remaining Life
    Calculation · Potential Damage Mechanism · Pipeline Corroded Portion),
    Remanent Life Calculation and Inspection Photographs. */
export function rlaWizardPages(enabledDrawingCount: number): Array<{ num: number; label: string }> {
  // RLA Piping — the RLA Tank main-step order: cover, ToC, the API 570
  // certification (front section + 1.1 Inspection Status and Inspector
  // Signature), the findings, then the piping interior and the Tank-style
  // closing/certificate pages.
  const pages: Array<{ num: number; label: string }> = [
    { num: 1, label: "Cover Page" },
    { num: 2, label: "Table of Contents" },
    { num: 3, label: "API 570 Certification" },
    { num: 4, label: "Result & Summary" },
  ];
  for (let i = 0; i < enabledDrawingCount; i += 1) {
    pages.push({ num: 5 + i, label: `Drawing ${i + 1}` });
  }
  const next = 5 + enabledDrawingCount;
  pages.push(
    { num: next, label: "Equipment Technical Data" },
    { num: next + 1, label: "Site Observation" },
    { num: next + 2, label: "Pipe Sizes & Thicknesses" },
    { num: next + 3, label: "Remaining Life Calculation" },
    { num: next + 4, label: "Potential Damage Mechanism" },
    { num: next + 5, label: "Pipeline Corroded Portion" },
    { num: next + 6, label: "Remanent Life Calculation" },
    { num: next + 7, label: "Inspection Photographs" },
    // Closing sections — the RLA Tank final pages (Reference Documents ·
    // Scope of Work · Equipment Used · Calibration Standards · Personnel
    // Qualification and Certification).
    { num: next + 8, label: "Closing Sections" },
    // Certificates — the RLA Tank-style three-section certificate flow.
    { num: next + 9, label: "Certificates" },
  );
  return pages;
}

export function defaultDrawing(id: string): RlaDrawing {
  return { id, heading: "Drawing 1", caption: "", imagePath: null, enabled: true };
}

// ─── RLA calculation input (design data / head geometry / components) ──

const HEAD_TYPE_VALUES = RLA_HEAD_TYPES.map((h) => h.value) as RlaHeadType[];
const PRESSURE_UNITS: RlaPressureUnit[] = ["MPa", "KGF_CM2", "PSI", "BAR"];
const LENGTH_UNITS: RlaLengthUnit[] = ["mm", "cm", "m", "in"];
/** Whitelist a stored length unit — legacy blobs default to mm. */
const lengthUnit = (v: unknown): RlaLengthUnit =>
  LENGTH_UNITS.includes(v as RlaLengthUnit) ? (v as RlaLengthUnit) : "mm";

export function defaultRlaCalcInput(): RlaCalcInput {
  return {
    vesselOrientation: "HORIZONTAL",
    headType: "ELL_2_1",
    designPressure: "",
    pressureUnit: "KGF_CM2",
    allowableStress: "",
    stressUnit: "PSI",
    jointEfficiency: "",
    corrosionAllowance: "",
    corrosionAllowanceUnit: "mm",
    shellMoc: "",
    headMoc: "",
    nozzleMoc: "",
    shellDiameterMm: "",
    shellDiameterUnit: "mm",
    shellDesignThicknessMm: "",
    shellDesignThicknessUnit: "mm",
    readingsShell: emptyRlaReadings(),
    dishDiameterMm: "",
    dishDiameterUnit: "mm",
    dishCrownRadiusMm: "",
    dishKnuckleRadiusMm: "",
    dishEllipsoidK: "",
    dishFlatC: "",
    dishApexAngleDeg: "",
    dishDesignThicknessMm: "",
    dishDesignThicknessUnit: "mm",
    nextInspectionMonth: "",
    readingsDish: emptyRlaReadings(),
    nozzles: [],
  };
}

const MAX_NOZZLES = 30;

function normalizeReadings(raw: unknown): RlaThicknessReadings {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v.slice(0, 100) : "");
  const d = (v: unknown) => {
    // ISO date strings only (yyyy-mm-dd) — anything else is dropped so the
    // interval derivation never sees a malformed date.
    const t = typeof v === "string" ? v.trim() : "";
    return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : "";
  };
  return {
    tInitial: s(r.tInitial),
    tPrevious: s(r.tPrevious),
    tActual: s(r.tActual),
    intervalLt: s(r.intervalLt),
    intervalSt: s(r.intervalSt),
    dateInitial: d(r.dateInitial),
    datePrevious: d(r.datePrevious),
    dateCurrent: d(r.dateCurrent),
  };
}

function normalizeNozzle(raw: unknown, index: number): RlaNozzleInput {
  const n = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap = 200) => (typeof v === "string" ? v.slice(0, cap) : "");
  return {
    id: s(n.id, 64) || `n${index}`,
    label: s(n.label, 120),
    odMm: s(n.odMm, 100),
    designThickness: s(n.designThickness, 100),
    tb3: s(n.tb3, 100),
    tb2: s(n.tb2, 100),
    readings: normalizeReadings(n.readings),
  };
}

export function normalizeRlaCalcInput(raw: unknown): RlaCalcInput {
  const def = defaultRlaCalcInput();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return def;
  const r = raw as Record<string, unknown>;
  const s = (v: unknown, cap = 100) => (typeof v === "string" ? v.slice(0, cap) : "");
  return {
    vesselOrientation: r.vesselOrientation === "VERTICAL" ? "VERTICAL" : "HORIZONTAL",
    headType: HEAD_TYPE_VALUES.includes(r.headType as RlaHeadType)
      ? (r.headType as RlaHeadType)
      : def.headType,
    designPressure: s(r.designPressure),
    pressureUnit: PRESSURE_UNITS.includes(r.pressureUnit as RlaPressureUnit)
      ? (r.pressureUnit as RlaPressureUnit)
      : def.pressureUnit,
    allowableStress: s(r.allowableStress),
    stressUnit: PRESSURE_UNITS.includes(r.stressUnit as RlaPressureUnit)
      ? (r.stressUnit as RlaPressureUnit)
      : def.stressUnit,
    jointEfficiency: s(r.jointEfficiency),
    corrosionAllowance: s(r.corrosionAllowance),
    corrosionAllowanceUnit: lengthUnit(r.corrosionAllowanceUnit),
    shellMoc: s(r.shellMoc, 200),
    headMoc: s(r.headMoc, 200),
    nozzleMoc: s(r.nozzleMoc, 200),
    shellDiameterMm: s(r.shellDiameterMm),
    shellDiameterUnit: lengthUnit(r.shellDiameterUnit),
    shellDesignThicknessMm: s(r.shellDesignThicknessMm),
    shellDesignThicknessUnit: lengthUnit(r.shellDesignThicknessUnit),
    readingsShell: normalizeReadings(r.readingsShell),
    dishDiameterMm: s(r.dishDiameterMm),
    dishDiameterUnit: lengthUnit(r.dishDiameterUnit),
    dishCrownRadiusMm: s(r.dishCrownRadiusMm),
    dishKnuckleRadiusMm: s(r.dishKnuckleRadiusMm),
    dishEllipsoidK: s(r.dishEllipsoidK),
    dishFlatC: s(r.dishFlatC),
    dishApexAngleDeg: s(r.dishApexAngleDeg),
    dishDesignThicknessMm: s(r.dishDesignThicknessMm),
    dishDesignThicknessUnit: lengthUnit(r.dishDesignThicknessUnit),
    nextInspectionMonth: s(r.nextInspectionMonth, 7),
    readingsDish: normalizeReadings(r.readingsDish),
    nozzles: Array.isArray(r.nozzles)
      ? (r.nozzles as unknown[]).slice(0, MAX_NOZZLES).map(normalizeNozzle)
      : [],
  };
}

// ─── Inspection photographs (page 5; one caption + order per photo) ──
export interface RlaPhoto {
  /** Stable id for React keys and upload replace/delete calls. */
  id: string;
  /** Absolute server path of the uploaded photograph file. */
  path: string;
  /** Editable caption printed below the photo. */
  caption: string;
  /** false → excluded from the report and the PDF; data kept. */
  enabled: boolean;
}

// ─── Piping sections (after Observation and Summary) ───
// The four client-specified piping sections: Pipe Sizes and Thicknesses,
// Remaining Life Calculation (five 3-entry calculation-table blocks from
// the workbook's "10 Inch" sheet), Potential Damage Mechanism and the
// Pipeline Corroded Portion drawings-and-photographs chapter. Every value
// is stored as the typed string — the calculation engine (rla-piping-calc.ts)
// derives t / tm / CR / Remaining life at render time, so a source change
// always recomputes the dependents and nothing stale is ever stored.

/** One row of the "Pipe Sizes and Thicknesses" table. Serial numbers are
    the row's position (auto-numbered, never stored). */
export interface RlaPipeSizeRow {
  id: string;
  /** Nominal pipe size in inches — chart suggestion list + manual entry. */
  pipeSize: string;
  /** Pipe schedule — chart suggestion list + manual entry ("Sch.30", "XS"…). */
  schedule: string;
  /** Nominal pipe wall thickness in mm — auto-fetched from the reference
      chart for the selected size+schedule combination; blank (and manual)
      when the combination is not tabulated. */
  wallThickness: string;
}

export interface RlaPipeSizesSection {
  enabled: boolean;
  rows: RlaPipeSizeRow[];
}

/** One schedule entry of a Remaining Life Calculation table (the workbook
    lays three of these side by side per table — three editable rows here). */
export interface RlaRlEntry {
  id: string;
  /** Schedule identification, e.g. `10"-Sch.20` / `N Schedule 20` — when it
      parses as size+schedule the Design Thickness and Outside Diameter
      auto-fill from the reference chart. */
  scheduleId: string;
  /** Alphabetical notation of the entry (a / b / c — auto-shown, editable). */
  notation: string;
  /** Material of construction. */
  moc: string;
  designThickness: string;
  designPressure: string;
  outsideDiameter: string;
  stressValue: string;
  qualityFactor: string;
  weldJointFactor: string;
  coeffY: string;
  designTemperature: string;
  corrosionAllowance: string;
  tInitial: string;
  tPrevious: string;
  tActual: string;
  intervalYears: string;
  /** Schedule identification the Design Thickness / Outside Diameter were
      auto-fetched FOR — lets the editor know the two fields are lookup
      values (safe to overwrite/clear on the next schedule change) instead
      of manual entries. Never printed. */
  autoKey: string;
}

/** One calculation-table block: the broad group heading above its schedule
    entries. Each entry is one schedule COLUMN of the transposed Process
    Piping table — the number of entries (columns) is DYNAMIC: the user
    enters the required number of schedules and exactly that many columns
    are generated. Nothing schedule-specific is hardcoded. */
export interface RlaRlBlock {
  id: string;
  /** Broad group heading above the entries (piping category / NMOS
      grouping). Free text — never defaulted to a sample value. */
  groupHeading: string;
  /** One entry per schedule column (1 … PIPING_MAX_SCHEDULES). */
  entries: RlaRlEntry[];
}

export interface RlaRemainingLifeSection {
  enabled: boolean;
  /** Five blocks are generated initially; more can be added. Each block
      carries a DYNAMIC number of schedule columns. */
  blocks: RlaRlBlock[];
}

/** One photograph inside a corroded-portion drawing entry (same shape as
    the inspection photographs — caption + order live here). */
export interface RlaCorrodedPhoto {
  id: string;
  path: string;
  caption: string;
  enabled: boolean;
}

/** One "Pipeline Corroded Portion" entry: the instrumental drawing (ONE
    complete page in the report) plus ITS OWN photograph collection (six
    photographs per page, never mixed between drawings). */
export interface RlaCorrodedDrawing {
  id: string;
  /** Page heading — auto "Drawing N" pattern or a custom title. */
  heading: string;
  /** Editable caption printed directly below the drawing. */
  caption: string;
  imagePath: string | null;
  /** This drawing's photographs, in order. */
  photos: RlaCorrodedPhoto[];
  enabled: boolean;
}

export interface RlaCorrodedPortionSection {
  enabled: boolean;
  /** "Number of Drawings" = this array's length; changing the count
      generates / trims entries exactly to the requested number. */
  drawings: RlaCorrodedDrawing[];
}

// ── Defaults (never carry sample values — empty inputs stay empty) ──

export function emptyPipeSizeRow(id: string): RlaPipeSizeRow {
  return { id, pipeSize: "", schedule: "", wallThickness: "" };
}

export function emptyRlEntry(id: string): RlaRlEntry {
  return {
    id,
    scheduleId: "",
    notation: "",
    moc: "",
    designThickness: "",
    designPressure: "",
    outsideDiameter: "",
    stressValue: "",
    qualityFactor: "",
    weldJointFactor: "",
    coeffY: "",
    designTemperature: "",
    corrosionAllowance: "",
    tInitial: "",
    tPrevious: "",
    tActual: "",
    intervalYears: "",
    autoKey: "",
  };
}

/** Default number of schedule entries per NEW calculation table (the
    workbook's three side-by-side column groups) — the user can change it
    to any number 1 … PIPING_MAX_SCHEDULES via "Number of Schedules". */
export const RLA_RL_ENTRIES_PER_BLOCK = PIPING_DEFAULT_SCHEDULES;

export function emptyRlBlock(id: string, count: number = RLA_RL_ENTRIES_PER_BLOCK): RlaRlBlock {
  const n = Math.max(1, Math.min(PIPING_MAX_SCHEDULES, Math.floor(count) || RLA_RL_ENTRIES_PER_BLOCK));
  return {
    id,
    groupHeading: "",
    entries: Array.from({ length: n }, (_, i) => emptyRlEntry(`${id}-e${i + 1}`)),
  };
}

/** Five calculation-table blocks are generated initially (client spec). */
export const RLA_INITIAL_RL_BLOCKS = 5;

export function defaultRlBlocks(): RlaRlBlock[] {
  return Array.from({ length: RLA_INITIAL_RL_BLOCKS }, (_, i) => emptyRlBlock(`rlb${i + 1}`));
}

export function emptyCorrodedDrawing(id: string, heading: string): RlaCorrodedDrawing {
  return { id, heading, caption: "", imagePath: null, photos: [], enabled: true };
}

const MAX_RL_BLOCKS = 40;
const MAX_PIPE_ROWS = 100;
const MAX_CORRODED_DRAWINGS = 50;
const MAX_CORRODED_PHOTOS = 60;

const uid10 = (prefix: string, index: number): string => {
  const raw = typeof index === "number" ? `${prefix}${index + 1}` : `${prefix}${index}`;
  return raw.slice(0, 64);
};

function normalizePipeSizeRow(raw: unknown, index: number): RlaPipeSizeRow {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap = 100) => (typeof v === "string" ? v.slice(0, cap) : "");
  return {
    id: s(r.id, 64) || uid10("ps", index),
    pipeSize: s(r.pipeSize, 50),
    schedule: s(r.schedule, 50),
    wallThickness: s(r.wallThickness, 50),
  };
}

function normalizePipeSizes(raw: unknown): RlaPipeSizesSection {
  if (!raw || typeof raw !== "object") return { enabled: true, rows: [] };
  const r = raw as Record<string, unknown>;
  return {
    enabled: r.enabled !== false,
    rows: Array.isArray(r.rows)
      ? (r.rows as unknown[]).slice(0, MAX_PIPE_ROWS).map(normalizePipeSizeRow)
      : [],
  };
}

function normalizeRlEntry(raw: unknown, index: number): RlaRlEntry {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap = 100) => (typeof v === "string" ? v.slice(0, cap) : "");
  return {
    id: s(r.id, 64) || uid10("rle", index),
    scheduleId: s(r.scheduleId, 120),
    notation: s(r.notation, 20),
    moc: s(r.moc, 200),
    designThickness: s(r.designThickness, 50),
    designPressure: s(r.designPressure, 50),
    outsideDiameter: s(r.outsideDiameter, 50),
    stressValue: s(r.stressValue, 50),
    qualityFactor: s(r.qualityFactor, 50),
    weldJointFactor: s(r.weldJointFactor, 50),
    coeffY: s(r.coeffY, 50),
    designTemperature: s(r.designTemperature, 50),
    corrosionAllowance: s(r.corrosionAllowance, 50),
    tInitial: s(r.tInitial, 50),
    tPrevious: s(r.tPrevious, 50),
    tActual: s(r.tActual, 50),
    intervalYears: s(r.intervalYears, 50),
    autoKey: s(r.autoKey, 120),
  };
}

function normalizeRlBlock(raw: unknown, index: number): RlaRlBlock {
  const r = (raw ?? {}) as Record<string, unknown>;
  const def = emptyRlBlock(uid10("rlb", index));
  // The schedule count is DYNAMIC: keep exactly the stored entries (capped
  // for layout safety) instead of forcing the old three-entry contract —
  // older reports saved three entries keep three columns; a report saved
  // with four, five or N schedule columns keeps N.
  const entries = Array.isArray(r.entries)
    ? (r.entries as unknown[]).slice(0, PIPING_MAX_SCHEDULES).map((e, i) => normalizeRlEntry(e, i))
    : [];
  // A table always shows at least ONE schedule column (empty entries print
  // nothing, so a single empty column is harmless; zero columns would leave
  // the editor's table without any schedule field to type into).
  if (entries.length === 0) entries.push(def.entries[0]);
  return {
    id: typeof r.id === "string" && r.id.slice(0, 64) ? r.id.slice(0, 64) : def.id,
    groupHeading: typeof r.groupHeading === "string" ? r.groupHeading.slice(0, 200) : "",
    entries,
  };
}

function normalizeRemainingLife(raw: unknown): RlaRemainingLifeSection {
  if (!raw || typeof raw !== "object") return { enabled: true, blocks: defaultRlBlocks() };
  const r = raw as Record<string, unknown>;
  const blocks = Array.isArray(r.blocks)
    ? (r.blocks as unknown[]).slice(0, MAX_RL_BLOCKS).map(normalizeRlBlock)
    : [];
  return { enabled: r.enabled !== false, blocks };
}

function normalizeCorrodedPhoto(raw: unknown, index: number): RlaCorrodedPhoto {
  const p = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  const path = s(p.path, 512);
  return {
    id: s(p.id, 64) || uid10("cp", index),
    path: path && path.includes("/") ? path : "",
    caption: s(p.caption, 1000),
    enabled: p.enabled !== false,
  };
}

function normalizeCorrodedDrawing(raw: unknown, index: number): RlaCorrodedDrawing {
  const d = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  const p = s(d.imagePath, 512);
  return {
    id: s(d.id, 64) || uid10("cd", index),
    heading: s(d.heading, 200),
    caption: s(d.caption, 1000),
    imagePath: p && p.includes("/") ? p : null,
    photos: Array.isArray(d.photos)
      ? (d.photos as unknown[]).slice(0, MAX_CORRODED_PHOTOS).map(normalizeCorrodedPhoto).filter((x) => x.path)
      : [],
    enabled: d.enabled !== false,
  };
}

function normalizeCorrodedPortion(raw: unknown): RlaCorrodedPortionSection {
  if (!raw || typeof raw !== "object") return { enabled: true, drawings: [] };
  const r = raw as Record<string, unknown>;
  const drawings = Array.isArray(r.drawings)
    ? renumberRlaCorrodedDrawings(
        (r.drawings as unknown[]).slice(0, MAX_CORRODED_DRAWINGS).map(normalizeCorrodedDrawing),
      )
    : [];
  return { enabled: r.enabled !== false, drawings };
}

/** True when the Pipe Sizes table carries any entered value (an empty
    table prints nothing — the same rule the other sections follow). */
export function pipeSizesHasContent(s: RlaPipeSizesSection): boolean {
  return s.rows.some((r) => r.pipeSize.trim() || r.schedule.trim() || r.wallThickness.trim());
}

/** True when any schedule entry of any calculation block carries a value. */
export function remainingLifeHasContent(s: RlaRemainingLifeSection): boolean {
  return s.blocks.some((b) => b.entries.some((e) => pipingEntryHasContent(e)));
}

function pipingEntryHasContent(e: RlaRlEntry): boolean {
  return [
    e.scheduleId, e.notation, e.moc, e.designThickness, e.designPressure, e.outsideDiameter,
    e.stressValue, e.qualityFactor, e.weldJointFactor, e.coeffY, e.designTemperature,
    e.corrosionAllowance, e.tInitial, e.tPrevious, e.tActual, e.intervalYears,
  ].some((v) => v.trim() !== "");
}

/** True when the corroded-portion chapter has anything to print (a drawing
    file or photographs belonging to any of its entries). */
export function corrodedPortionHasContent(s: RlaCorrodedPortionSection): boolean {
  return s.drawings.some(
    (d) => d.enabled && ((d.imagePath !== null && d.imagePath !== "") || d.photos.some((p) => p.enabled && p.path)),
  );
}

const MAX_PHOTOS = 30;

function normalizePhoto(raw: unknown, index: number): RlaPhoto {
  const p = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  const path = s(p.path, 512);
  return {
    id: s(p.id, 64) || `p${index}`,
    path: path && path.includes("/") ? path : "",
    caption: s(p.caption, 1000),
    enabled: p.enabled !== false,
  };
}

// ─── Certificates (RLA Tank-style certificate section) ───
// The SAME structure and functionality as the Tank RLA report's certificate
// section: an "Instrument Calibration" group (EQUIPMENT) and an "Inspector
// Certificates" group (PERSONNEL — NDT Level 3 optional, NDT Level 2),
// uploaded files stored through the module's upload endpoint and the
// metadata persisted as complete structured rows inside formState (never
// screen state). PDF / image files are supported — the same accepted
// formats the Tank RLA upload zones allow.
export type RlaCertificateCategory = "EQUIPMENT" | "PERSONNEL";

export interface RlaCertificate {
  /** Stable id for React keys and replace/remove calls. */
  id: string;
  /** EQUIPMENT = Instrument Calibration · PERSONNEL = Inspector Certificates. */
  category: RlaCertificateCategory;
  /** Upload-section title ("NDT Level 3", "NDT Level 2", or the plain
      file name for Instrument Calibration) — drives the printed heading;
      uploaded filenames are never printed as headings. */
  title: string;
  /** Optional manual caption printed under the certificate heading. */
  caption: string;
  /** Original file name of the uploaded document. */
  fileName: string;
  /** Absolute server path of the stored certificate file. */
  filePath: string;
  /** Lowercase extension with dot (".pdf", ".png", …). */
  fileExtension: string;
  /** Stored MIME type ("application/pdf", "image/png", …). */
  mimeType: string;
  /** Upload order inside the category (0-based, renumbered on remove). */
  sortOrder: number;
}

const MAX_CERTIFICATES = 40;

function normalizeCertificate(raw: unknown, index: number): RlaCertificate | null {
  const c = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  const filePath = s(c.filePath, 512);
  if (!filePath || !filePath.includes("/")) return null;
  const category: RlaCertificateCategory = c.category === "PERSONNEL" ? "PERSONNEL" : "EQUIPMENT";
  const fileName = s(c.fileName, 200) || filePath.split("/").pop() || "certificate";
  const ext = (fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")) : s(c.fileExtension, 10)).toLowerCase();
  return {
    id: s(c.id, 64) || `cert${index}`,
    category,
    title: s(c.title, 200),
    caption: s(c.caption, 1000),
    fileName,
    filePath,
    fileExtension: ext || ".pdf",
    mimeType: s(c.mimeType, 100) || (ext === ".pdf" ? "application/pdf" : "image/png"),
    sortOrder: Number.isFinite(c.sortOrder) ? Math.max(0, Math.floor(c.sortOrder as number)) : index,
  };
}

function normalizeCertificates(raw: unknown): RlaCertificate[] {
  if (!Array.isArray(raw)) return [];
  const rows = raw
    .slice(0, MAX_CERTIFICATES)
    .map((r, i) => normalizeCertificate(r, i))
    .filter((c): c is RlaCertificate => c !== null);
  // Renumber the stored order per category so removes leave no gaps.
  const seen: Record<RlaCertificateCategory, number> = { EQUIPMENT: 0, PERSONNEL: 0 };
  for (const c of rows) c.sortOrder = seen[c.category]++;
  return rows;
}

// ─── API 570 Suitability for Continued Service Certification ───
// The RLA Tank report's front certification section with the piping
// standard replacing API 653: the formal "To whom so ever it may concern"
// letter with the Date of Certification, the locked information fields
// plus user-added fields, the free rich-text certification body, and —
// as subsection 1.1 — the Inspection Status and Inspector Signature with
// the Particulars/Details table and the signature/stamp area.
export interface RlaCertInfoField {
  id: string;
  label: string;
  value: string;
  /** Locked template fields always print (label even when the value is empty). */
  locked?: boolean;
}

/** The nine locked certification information lines — the RLA Tank field
 *  set with the two tank-specific labels replaced by their piping
 *  equivalents (Piping Client Number / Piping Drawing Number). */
export const RLA_API_CERT_DEFAULT_FIELDS: Array<{ label: string; value: string }> = [
  { label: "Asset Number", value: "" },
  { label: "Asset Division", value: "" },
  { label: "Asset Description", value: "" },
  { label: "Asset Serial Number", value: "" },
  { label: "Piping Client Number", value: "" },
  { label: "Piping Drawing Number", value: "" },
  { label: "Service", value: "" },
  { label: "Location", value: "" },
  { label: "Owner", value: "" },
];

export interface RlaApiCertSection {
  /** Prints with the report (the formal template always carries the
      section) — the flag exists so the editor's remove/restore tray can
      hide it; entered data is always preserved. */
  enabled: boolean;
  /** ISO date (yyyy-mm-dd) or free text. */
  dateOfCertification: string;
  /** Locked defaults + user-added information fields, printed in order. */
  infoFields: RlaCertInfoField[];
  /** Free rich-text certification body (RT1 runs preserved verbatim). */
  body: RlaRichSection;
}

export interface RlaStatusRow {
  id: string;
  particulars: string;
  details: string;
  /** Locked template rows always print (bold label even when empty). */
  locked?: boolean;
}

/** The four locked Particulars rows — the RLA Tank set with "Tank"
 *  replaced by "Piping" in the remaining-life row. */
export const RLA_STATUS_DEFAULT_ROWS: Array<{ particulars: string; details: string }> = [
  { particulars: "Present Inspection Status", details: "" },
  { particulars: "Next Inspection Interval", details: "" },
  { particulars: "One Year Follow-up UT Inspection", details: "" },
  { particulars: "Remaining Life of Piping (Minimum)", details: "" },
];

export interface RlaCertSignature {
  inspectorName: string;
  designation: string;
  certificateNumber: string;
  /** Absolute server path of the uploaded signature image, or null. */
  signaturePath: string | null;
  /** Absolute server path of the uploaded stamp image, or null. */
  stampPath: string | null;
  /** Proportional signature scale (clamped 0.3–1.6 by the renderers). */
  sigScale: number;
  /** Proportional stamp scale (clamped 0.3–1.6 by the renderers). */
  stampScale: number;
}

export interface RlaInspectionStatusSection {
  enabled: boolean;
  /** Free rich-text status statement above the table. */
  statement: RlaRichSection;
  /** Locked defaults + user-added Particulars/Details rows. */
  rows: RlaStatusRow[];
  /** Inspector details + the uploaded signature/stamp images. */
  signature: RlaCertSignature;
}

function ridPrefix(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

function normalizeCertInfoFields(raw: unknown): RlaCertInfoField[] {
  const source = Array.isArray(raw) && raw.length ? raw : RLA_API_CERT_DEFAULT_FIELDS;
  const rows = source.slice(0, 40).map((r, i) => {
    const f = (r ?? {}) as Record<string, unknown>;
    const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
    return {
      id: s(f.id, 64) || `info${i}`,
      label: s(f.label, 200),
      value: s(f.value, 500),
      locked: f.locked === true || undefined,
    };
  });
  return rows;
}

function normalizeStatusRows(raw: unknown): RlaStatusRow[] {
  const source = Array.isArray(raw) && raw.length ? raw : RLA_STATUS_DEFAULT_ROWS;
  const rows = source.slice(0, 40).map((r, i) => {
    const f = (r ?? {}) as Record<string, unknown>;
    const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
    return {
      id: s(f.id, 64) || `stat${i}`,
      particulars: s(f.particulars, 300),
      details: s(f.details, 500),
      locked: f.locked === true || undefined,
    };
  });
  return rows;
}

function normalizeCertSignature(raw: unknown): RlaCertSignature {
  const f = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  const p = (v: unknown) => (typeof v === "string" && v.includes("/") ? v : null);
  const num = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(1.6, Math.max(0.3, n)) : 1;
  };
  return {
    inspectorName: s(f.inspectorName, 200),
    designation: s(f.designation, 200),
    certificateNumber: s(f.certificateNumber, 200),
    signaturePath: p(f.signaturePath),
    stampPath: p(f.stampPath),
    sigScale: num(f.sigScale),
    stampScale: num(f.stampScale),
  };
}

// ─── Closing sections (RLA Tank final pages) ───
// The five Tank RLA closing sections, printed after Inspection Photographs
// and before the certificates: Reference Documents (Sl.No. table), Scope of
// Work, Equipment Used, Calibration Standards (rich text each) and the
// Personnel Qualification and Certification table.

export interface RlaRefDocRow {
  id: string;
  text: string;
  /** Soft-deleted rows stay restorable through the editor's tray. */
  deleted?: boolean;
}

/** The default reference document set — the Tank RLA list with the tank
 *  inspection standard replaced by the piping standard API 570. */
export const RLA_REF_DOC_DEFAULTS: string[] = [
  "API 570 — Piping Inspection",
  "ASME Section V, Article 4 — Ultrasonic Examination",
  "ANSI B36.10M — Welded and Seamless Wrought Steel Pipe",
  "ANSI B36.19M — Stainless Steel Pipe",
];

export interface RlaReferenceDocsSection {
  enabled: boolean;
  rows: RlaRefDocRow[];
}

export interface RlaPersonnelRow {
  id: string;
  name: string;
  position: string;
  qualification: string;
}

export interface RlaClosingSections {
  referenceDocs: RlaReferenceDocsSection;
  scopeOfWork: RlaRichSection;
  equipmentUsed: RlaRichSection;
  calibrationStandards: RlaRichSection;
  personnel: RlaPersonnelRow[];
}

function normalizeRefDocRows(raw: unknown): RlaRefDocRow[] {
  const source = Array.isArray(raw) && raw.length ? raw : RLA_REF_DOC_DEFAULTS.map((t) => ({ text: t }));
  const rows = source.slice(0, 40).map((r, i) => {
    const f = (r ?? {}) as Record<string, unknown>;
    const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
    return {
      id: s(f.id, 64) || `ref${i}`,
      text: s(f.text, 500),
      deleted: f.deleted === true || undefined,
    };
  });
  return rows;
}

function normalizePersonnelRows(raw: unknown): RlaPersonnelRow[] {
  if (!Array.isArray(raw)) return [];
  const rows = raw.slice(0, 40).map((r, i) => {
    const f = (r ?? {}) as Record<string, unknown>;
    const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
    return {
      id: s(f.id, 64) || `per${i}`,
      name: s(f.name, 300),
      position: s(f.position, 300),
      qualification: s(f.qualification, 500),
    };
  });
  return rows;
}

export interface RlaFormState {
  /** Equipment name printed on the cover (e.g. "CSA Horizontal Storage Tank"). */
  equipmentName: string;
  /** Absolute server path of the uploaded main first-page image, or null. */
  mainImagePath: string | null;
  /** Cover reference-diagram container orientation (RLA Tank "Reference
      diagram image layout" toggle). The image itself is always aspect-fit
      — never stretched or cropped. */
  mainImageLayout: "LANDSCAPE" | "PORTRAIT";
  inspectedBy: RlaSignatory;
  reviewedBy: RlaSignatory;
  approvedBy: RlaSignatory;
  // ── API 570 Suitability for Continued Service Certification (front
  //    section + 1.1 Inspection Status and Inspector Signature) ──
  apiCert: RlaApiCertSection;
  inspectionStatus: RlaInspectionStatusSection;
  // ── Page-3 sections ──
  result: RlaRichSection;
  observationSummary: RlaRichSection;
  remanentLifeSummary: RlaHeadingSection;
  // ── Piping sections (after Observation and Summary, per the client's
  //    calculation workbook) ──
  /** Pipe Sizes and Thicknesses — Number-of-Rows table with the wall
      thickness auto-lookup. */
  pipeSizes: RlaPipeSizesSection;
  /** Remaining Life Calculation — five 3-entry calculation-table blocks
      (more can be added), workbook formulas computed at render time. */
  remainingLife: RlaRemainingLifeSection;
  /** Potential Damage Mechanism — editable rich-text content area. */
  potentialDamage: RlaRichSection;
  /** Pipeline Corroded Portion – Instrumental Drawing and Photograph. */
  corrodedPortion: RlaCorrodedPortionSection;
  // ── Page-4 calculation (design data, head geometry, components) ──
  calc: RlaCalcInput;
  remanentLifeCalculation: {
    enabled: boolean;
    subs: Record<RlaCalcKey, RlaHeadingSection>;
  };
  // ── Page-5 inspection photographs (caption + order live in formState) ──
  photos: RlaPhoto[];
  // ── Certificates (RLA Tank-style section: Instrument Calibration +
  //    Inspector Certificates) — files stored through the upload endpoint,
  //    metadata persisted as complete structured rows. ──
  certificates: RlaCertificate[];
  // ── Pages 6+: one entry per drawing page ──
  drawings: RlaDrawing[];
  // ── Closing sections (RLA Tank final pages) ──
  closing: RlaClosingSections;
  // ── Corrected report body (sections 1–3) ──
  /** 1 Equipment Drawing is `drawings` (moved to the front of the report). */
  /** 2 Equipment Technical Data — banded parameter table. */
  equipmentTechData: RlaEquipmentTechData;
  /** 2.1 Reference Standard — editable rows + restore tray. */
  referenceStandards: RlaRefStandards;
  /** 2.2 Scope of Inspection — description text + inspection types table. */
  scopeOfInspection: RlaScopeOfInspection;
  /** 3 Site Observation — API Visual + the five test-method groups. */
  siteObservation: RlaSiteObservation;
  /** First page — the two editable caption lines printed ABOVE the
      equipment image (rich text: bold / italic / colour / gold highlight /
      alignment). Line 1 is the Equipment Name, line 2 the equipment
      description / title. */
  frontCaption1: RlaRichSection;
  frontCaption2: RlaRichSection;
}

export function emptyRlaSignatory(): RlaSignatory {
  return { name: "", designation: "", date: "", signaturePath: null };
}

/** Reviewed By is company-fixed (see reviewed-by.ts): empty stored values
 *  fall back to the standard reviewer; non-empty historical values pass
 *  through so approved reports keep their record. */
function normalizeReviewedSignatory(raw: unknown): RlaSignatory {
  const s = normalizeSignatory(raw);
  return {
    ...s,
    name: s.name || REVIEWED_BY_NAME,
    designation: s.designation || REVIEWED_BY_DESIGNATION,
  };
}

export function defaultRlaFormState(_type?: RlaReportType): RlaFormState {
  return {
    equipmentName: "",
    mainImagePath: null,
    mainImageLayout: "PORTRAIT",
    inspectedBy: emptyRlaSignatory(),
    reviewedBy: { name: REVIEWED_BY_NAME, designation: REVIEWED_BY_DESIGNATION, date: "", signaturePath: null },
    approvedBy: emptyRlaSignatory(),
    // ── API 570 Suitability for Continued Service Certification ──
    apiCert: {
      enabled: true,
      dateOfCertification: "",
      infoFields: RLA_API_CERT_DEFAULT_FIELDS.map((f, i) => ({
        id: `info${i}`,
        label: f.label,
        value: "",
        locked: true,
      })),
      body: { enabled: true, value: "" },
    },
    inspectionStatus: {
      enabled: true,
      statement: { enabled: true, value: "" },
      rows: RLA_STATUS_DEFAULT_ROWS.map((f, i) => ({
        id: `stat${i}`,
        particulars: f.particulars,
        details: "",
        locked: true,
      })),
      signature: {
        inspectorName: "",
        designation: "",
        certificateNumber: "",
        signaturePath: null,
        stampPath: null,
        sigScale: 1,
        stampScale: 1,
      },
    },
    result: { enabled: true, value: "" },
    observationSummary: { enabled: true, value: "" },
    remanentLifeSummary: { enabled: true },
    // One editable row is present the moment the section opens — serial 1
    // is ready for immediate entry (the user never has to click Add Row
    // just to create the first entry). More rows via Add Row / Number of Rows.
    pipeSizes: { enabled: true, rows: [emptyPipeSizeRow("ps1")] },
    remainingLife: { enabled: true, blocks: defaultRlBlocks() },
    potentialDamage: { enabled: true, value: "" },
    corrodedPortion: { enabled: true, drawings: [] },
    calc: defaultRlaCalcInput(),
    remanentLifeCalculation: {
      enabled: true,
      subs: Object.fromEntries(RLA_CALC_KEYS.map((k) => [k, { enabled: true }])) as Record<
        RlaCalcKey,
        RlaHeadingSection
      >,
    },
    photos: [],
    certificates: [],
    // Page 6 always exists in the wizard: one empty Drawing page waiting
    // for its upload.
    drawings: [defaultDrawing("d1")],
    // ── Closing sections (RLA Tank final pages) ──
    closing: {
      referenceDocs: {
        enabled: true,
        rows: RLA_REF_DOC_DEFAULTS.map((t, i) => ({ id: `ref${i}`, text: t })),
      },
      scopeOfWork: { enabled: true, value: "" },
      equipmentUsed: { enabled: true, value: "" },
      calibrationStandards: { enabled: true, value: "" },
      personnel: [],
    },
    equipmentTechData: { enabled: true, rows: defaultRlaTechRows() },
    referenceStandards: { enabled: true, rows: defaultRefStandards(), removed: [] },
    scopeOfInspection: { enabled: true, text: { enabled: true, value: "" }, rows: defaultScopeRows() },
    siteObservation: defaultSiteObservation(),
    frontCaption1: { enabled: true, value: "" },
    frontCaption2: { enabled: true, value: "" },
  };
}

function normalizeSignatory(raw: unknown): RlaSignatory {
  const s = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => String(v ?? "").trim();
  const sig = str(s.signaturePath);
  return {
    name: str(s.name),
    designation: str(s.designation),
    // Accept any date-ish string; the editor sends yyyy-mm-dd.
    date: str(s.date),
    signaturePath: sig && sig.length < 512 ? sig : null,
  };
}

// Rich values can grow large (long narrative text); 300 KB comfortably
// exceeds any real report while capping abuse.
const MAX_RICH_VALUE = 300_000;

function normalizeRichSection(raw: unknown, def: RlaRichSection): RlaRichSection {
  const s = (raw ?? {}) as Record<string, unknown>;
  const value = typeof s.value === "string" ? s.value.slice(0, MAX_RICH_VALUE) : "";
  return { enabled: s.enabled !== false, value };
}

function normalizeHeadingSection(raw: unknown, def: RlaHeadingSection): RlaHeadingSection {
  const s = (raw ?? {}) as Record<string, unknown>;
  return { enabled: s.enabled !== false };
}

// ─── Normalizers for the corrected body sections (additive — older reports
//     without these fields load with the approved defaults, so no existing
//     report data or uploaded file is ever touched) ───

function normalizeTechRows(raw: unknown): RlaTechRow[] {
  const def = defaultRlaTechRows();
  if (!Array.isArray(raw)) return def;
  const byId = new Map<string, Record<string, unknown>>();
  for (const r of raw as unknown[]) {
    const rec = (r ?? {}) as Record<string, unknown>;
    if (typeof rec.id === "string") byId.set(rec.id, rec);
  }
  // Keep the canonical row ORDER and fixed units; values survive by id.
  return def.map((d) => {
    const rec = byId.get(d.id);
    if (!rec) return d;
    return { ...d, value: typeof rec.value === "string" ? rec.value.slice(0, 200) : "" };
  });
}

function normalizeRefStdRow(raw: unknown, index: number, prefix: string): RlaRefStdRow {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  return {
    id: s(r.id, 64) || `${prefix}${index}`,
    code: s(r.code, 200),
    description: s(r.description, 500),
  };
}

function normalizeRefStandards(raw: unknown): RlaRefStandards {
  const def = defaultRefStandards();
  if (!raw || typeof raw !== "object") return { enabled: true, rows: def, removed: [] };
  const r = raw as Record<string, unknown>;
  const rows = Array.isArray(r.rows)
    ? (r.rows as unknown[]).slice(0, 60).map((x, i) => normalizeRefStdRow(x, i, "s"))
    : def;
  const removed = Array.isArray(r.removed)
    ? (r.removed as unknown[]).slice(0, 60).map((x, i) => normalizeRefStdRow(x, i, "sr"))
    : [];
  return { enabled: r.enabled !== false, rows, removed };
}

function normalizeScopeRows(raw: unknown): RlaScopeRow[] {
  const def = defaultScopeRows();
  if (!Array.isArray(raw)) return def;
  const byId = new Map<string, Record<string, unknown>>();
  for (const r of raw as unknown[]) {
    const rec = (r ?? {}) as Record<string, unknown>;
    if (typeof rec.id === "string") byId.set(rec.id, rec);
  }
  // Same contract as the reference standards: approved rows stay in order;
  // user-added rows (ids not in the default set) append at the end.
  const extra = (raw as unknown[])
    .map((x, i) => ({ rec: (x ?? {}) as Record<string, unknown>, i }))
    .filter(({ rec }) => typeof rec.id === "string" && !def.some((d) => d.id === rec.id))
    .map(({ rec, i }) => normalizeScopeRow(rec, i));
  return [
    ...def.map((d) => {
      const rec = byId.get(d.id);
      return rec
        ? {
            ...d,
            inspectionType: typeof rec.inspectionType === "string" ? rec.inspectionType.slice(0, 200) : d.inspectionType,
            purpose: typeof rec.purpose === "string" ? rec.purpose.slice(0, 500) : d.purpose,
          }
        : d;
    }),
    ...extra.slice(0, 20),
  ];
}

function normalizeScopeRow(raw: unknown, index: number): RlaScopeRow {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  return {
    id: s(r.id, 64) || `scx${index}`,
    inspectionType: s(r.inspectionType, 200),
    purpose: s(r.purpose, 500),
  };
}

function normalizeParamRows(raw: unknown, kind: keyof typeof PARAM_SOURCE): RlaParamRow[] {
  const def = defaultParamRows(kind);
  if (!Array.isArray(raw)) return def;
  const normalized = (raw as unknown[]).slice(0, 40).map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
    return {
      id: s(r.id, 64) || `pr${i}`,
      parameter: s(r.parameter, 200),
      value: s(r.value, 200),
    };
  });
  // Approved parameter names keep their fixed order; extra rows (user-added)
  // keep their own order and position as saved.
  return normalized;
}

function normalizeUtReadings(raw: unknown): RlaUtReading[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[]).slice(0, 200).map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const s = (v: unknown, cap = 200) => (typeof v === "string" ? v.slice(0, cap) : "");
    return {
      id: s(r.id, 64) || `utr${i}`,
      component: s(r.component),
      location: s(r.location, 300),
      r1: s(r.r1, 50),
      r2: s(r.r2, 50),
      r3: s(r.r3, 50),
    };
  });
}

function normalizeDetailRows(raw: unknown): RlaDetailRow[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[]).slice(0, 60).map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const s = (v: unknown, cap = 300) => (typeof v === "string" ? v.slice(0, cap) : "");
    return {
      id: s(r.id, 64) || `dr${i}`,
      item: s(r.item),
      description: s(r.description),
    };
  });
}

function normalizeHardnessReadings(raw: unknown): RlaHardnessReading[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[]).slice(0, 200).map((x, i) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const s = (v: unknown, cap = 200) => (typeof v === "string" ? v.slice(0, cap) : "");
    return {
      id: s(r.id, 64) || `hr${i}`,
      location: s(r.location),
      v1: s(r.v1, 50),
      v2: s(r.v2, 50),
      v3: s(r.v3, 50),
      remarks: s(r.remarks, 300),
    };
  });
}

function normalizeEquipmentTechData(raw: unknown): RlaEquipmentTechData {
  if (!raw || typeof raw !== "object") return { enabled: true, rows: defaultRlaTechRows() };
  const r = raw as Record<string, unknown>;
  return { enabled: r.enabled !== false, rows: normalizeTechRows(r.rows) };
}

function normalizeScopeOfInspection(raw: unknown): RlaScopeOfInspection {
  const def: RlaScopeOfInspection = { enabled: true, text: { enabled: true, value: "" }, rows: defaultScopeRows() };
  if (!raw || typeof raw !== "object") return def;
  const r = raw as Record<string, unknown>;
  return {
    enabled: r.enabled !== false,
    text: normalizeRichSection(r.text, def.text),
    rows: normalizeScopeRows(r.rows),
  };
}

function normalizeTestMethodGroup(raw: unknown, kind: keyof typeof PARAM_SOURCE): RlaTestMethodGroup {
  const def = defaultTestMethodGroup(kind);
  if (!raw || typeof raw !== "object") return def;
  const r = raw as Record<string, unknown>;
  return {
    enabled: r.enabled !== false,
    parameters: normalizeParamRows(r.parameters, kind),
    readings: normalizeUtReadings(r.readings),
    details: normalizeDetailRows(r.details),
    hardnessReadings: normalizeHardnessReadings(r.hardnessReadings),
    results: normalizeRichSection(r.results, def.results),
    acceptance: normalizeRichSection(r.acceptance, def.acceptance),
    narrative: normalizeRichSection(r.narrative, def.narrative),
    photos: Array.isArray(r.photos)
      ? (r.photos as unknown[]).slice(0, MAX_PHOTOS).map(normalizePhoto).filter((p) => p.path)
      : [],
  };
}

function normalizeApiVisual(raw: unknown): RlaApiVisual {
  const def = defaultApiVisual();
  if (!raw || typeof raw !== "object") return def;
  const r = raw as Record<string, unknown>;
  const photos = (v: unknown) =>
    Array.isArray(v)
      ? (v as unknown[]).slice(0, MAX_PHOTOS).map(normalizePhoto).filter((p) => p.path)
      : [];
  return {
    enabled: r.enabled !== false,
    external: normalizeRichSection(r.external, def.external),
    externalPhotos: photos(r.externalPhotos),
    internal: normalizeRichSection(r.internal, def.internal),
    internalPhotos: photos(r.internalPhotos),
  };
}

function normalizeSiteObservation(raw: unknown): RlaSiteObservation {
  const def = defaultSiteObservation();
  if (!raw || typeof raw !== "object") return def;
  const r = raw as Record<string, unknown>;
  return {
    enabled: r.enabled !== false,
    apiVisual: normalizeApiVisual(r.apiVisual),
    utThickness: normalizeTestMethodGroup(r.utThickness, "ut"),
    weldScan: normalizeTestMethodGroup(r.weldScan, "weld"),
    mpt: normalizeTestMethodGroup(r.mpt, "mpt"),
    dpt: normalizeTestMethodGroup(r.dpt, "dpt"),
    hardness: normalizeTestMethodGroup(r.hardness, "hardness"),
  };
}

/** Parse + sanitize an unknown formState payload. Returns null when it is
    not an object (the API then rejects the request). Older reports whose
    formState predates the page-2 sections are merged with the defaults —
    every section starts enabled with empty content. */
export function normalizeRlaFormState(
  _type: RlaReportType,
  raw: unknown,
): RlaFormState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const def = defaultRlaFormState();
  const calcRaw = (r.remanentLifeCalculation ?? {}) as Record<string, unknown>;
  const subsRaw = (calcRaw.subs ?? {}) as Record<string, unknown>;
  return {
    equipmentName:
      typeof r.equipmentName === "string" ? r.equipmentName.trim().slice(0, 200) : "",
    mainImagePath:
      typeof r.mainImagePath === "string" && r.mainImagePath.trim() && r.mainImagePath.length < 512
        ? r.mainImagePath.trim()
        : null,
    mainImageLayout: r.mainImageLayout === "LANDSCAPE" ? "LANDSCAPE" : "PORTRAIT",
    inspectedBy: normalizeSignatory(r.inspectedBy),
    reviewedBy: normalizeReviewedSignatory(r.reviewedBy),
    approvedBy: normalizeSignatory(r.approvedBy),
    // ── API 570 certification (additive: reports saved before the section
    //    existed default to the locked template fields, empty values) ──
    apiCert: (() => {
      const raw = (r.apiCert ?? {}) as Record<string, unknown>;
      const body = normalizeRichSection(raw.body, { enabled: true, value: "" });
      return {
        enabled: raw.enabled !== false,
        dateOfCertification: typeof raw.dateOfCertification === "string" ? raw.dateOfCertification.slice(0, 40) : "",
        infoFields: normalizeCertInfoFields(raw.infoFields),
        body,
      };
    })(),
    inspectionStatus: (() => {
      const raw = (r.inspectionStatus ?? {}) as Record<string, unknown>;
      return {
        enabled: raw.enabled !== false,
        statement: normalizeRichSection(raw.statement, { enabled: true, value: "" }),
        rows: normalizeStatusRows(raw.rows),
        signature: normalizeCertSignature(raw.signature),
      };
    })(),
    result: normalizeRichSection(r.result, def.result),
    observationSummary: normalizeRichSection(r.observationSummary, def.observationSummary),
    remanentLifeSummary: normalizeHeadingSection(r.remanentLifeSummary, def.remanentLifeSummary),
    pipeSizes: normalizePipeSizes(r.pipeSizes),
    remainingLife: normalizeRemainingLife(r.remainingLife),
    potentialDamage: normalizeRichSection(r.potentialDamage, { enabled: true, value: "" }),
    corrodedPortion: normalizeCorrodedPortion(r.corrodedPortion),
    calc: normalizeRlaCalcInput(r.calc),
    remanentLifeCalculation: {
      enabled: calcRaw.enabled !== false,
      subs: Object.fromEntries(
        RLA_CALC_KEYS.map((k) => [k, normalizeHeadingSection(subsRaw[k], { enabled: true })]),
      ) as Record<RlaCalcKey, RlaHeadingSection>,
    },
    photos: Array.isArray(r.photos)
      ? (r.photos as unknown[]).slice(0, MAX_PHOTOS).map(normalizePhoto).filter((p) => p.path)
      : [],
    certificates: normalizeCertificates(r.certificates),
    // Older reports saved before the drawings pages existed get one empty
    // drawing page so the wizard's page 5 is present. Reports WITH a
    // drawings array keep exactly what was saved (an explicit empty array
    // means the user removed every drawing page).
    drawings: Array.isArray(r.drawings)
      ? renumberRlaDrawings((r.drawings as unknown[]).slice(0, MAX_DRAWINGS).map(normalizeDrawing))
      : [defaultDrawing("d1")],
    // ── Closing sections (additive: reports saved before they existed
    //    get the default reference documents and empty rich sections) ──
    closing: (() => {
      const raw = (r.closing ?? {}) as Record<string, unknown>;
      const refRaw = (raw.referenceDocs ?? {}) as Record<string, unknown>;
      return {
        referenceDocs: {
          enabled: refRaw.enabled !== false,
          rows: normalizeRefDocRows(refRaw.rows),
        },
        scopeOfWork: normalizeRichSection(raw.scopeOfWork, { enabled: true, value: "" }),
        equipmentUsed: normalizeRichSection(raw.equipmentUsed, { enabled: true, value: "" }),
        calibrationStandards: normalizeRichSection(raw.calibrationStandards, { enabled: true, value: "" }),
        personnel: normalizePersonnelRows(raw.personnel),
      };
    })(),
    equipmentTechData: normalizeEquipmentTechData(r.equipmentTechData),
    referenceStandards: normalizeRefStandards(r.referenceStandards),
    scopeOfInspection: normalizeScopeOfInspection(r.scopeOfInspection),
    siteObservation: normalizeSiteObservation(r.siteObservation),
    frontCaption1: normalizeRichSection(r.frontCaption1, { enabled: true, value: "" }),
    frontCaption2: normalizeRichSection(r.frontCaption2, { enabled: true, value: "" }),
  };
}

/** Kind keys used by the upload endpoint ("drawing" pages and "photo"
    entries upload/replace image files; the entry metadata itself is
    persisted through formState). "cert-sig"/"cert-stamp" are the API 570
    certification inspector signature and stamp (RLA Tank-style 1.1 area). */
export const RLA_UPLOAD_KINDS = [
  "main",
  "sig-inspected",
  "sig-reviewed",
  "sig-approved",
  "cert-sig",
  "cert-stamp",
  "drawing",
  "photo",
  "certificate",
] as const;
export type RlaUploadKind = (typeof RLA_UPLOAD_KINDS)[number];

/** Which signatory a signature upload kind belongs to (null for "main",
    "drawing", "photo", "certificate", "cert-sig" and "cert-stamp" — those
    are handled by their own formState branches). */
export function signatoryKeyForKind(kind: RlaUploadKind): keyof Omit<RlaFormState, "result" | "observationSummary" | "remanentLifeSummary" | "remanentLifeCalculation" | "drawings" | "calc" | "photos" | "certificates" | "equipmentName"> | null {
  if (kind === "main" || kind === "drawing" || kind === "photo" || kind === "certificate" || kind === "cert-sig" || kind === "cert-stamp") return null;
  if (kind === "sig-inspected") return "inspectedBy";
  if (kind === "sig-reviewed") return "reviewedBy";
  return "approvedBy";
}

// ─── Section plan — the numbered printing order shared by the editor's
//     Table-of-Contents estimate, the exported PDF and the Word export ───
//     This is what makes the report body and the index use the SAME numbers:
//     every renderer consumes this plan in order, so a removed section
//     renumbers everything after it identically everywhere.

export interface RlaSectionPlanEntry {
  /** Stable key the renderers match against ("techData", "ut.params", …). */
  key: string;
  /** "1", "2.1", "3.2.1", … — the printed section number. */
  num: string;
  title: string;
  /** 0 = main section, 1 = subsection, 2 = sub-subsection (drives the TOC
      indent and font, and the body heading sizes). */
  level: 0 | 1 | 2;
}

/** True when a rich-text value carries any visible text (RT1 payloads are
    parsed; legacy plain values are trimmed). Mirrors the PDF's
    parseRt1-based emptiness check without importing the pdf module. */
export function rt1HasText(v: string): boolean {
  const s = (v ?? "").trim();
  if (!s) return false;
  if (!s.startsWith("RT1:")) return s.length > 0;
  try {
    const parsed = JSON.parse(s.slice(4)) as { segs?: Array<{ t?: unknown }> } | null;
    return Array.isArray(parsed?.segs) && parsed.segs.some((g) => typeof g?.t === "string" && g.t.trim().length > 0);
  } catch {
    return false;
  }
}

function photosPresent(list: unknown): list is Array<{ path?: unknown; enabled?: unknown }> {
  return Array.isArray(list) && list.some((p) => {
    const r = (p ?? {}) as Record<string, unknown>;
    return typeof r.path === "string" && r.path.includes("/") && r.enabled !== false;
  });
}

function techGroupHasContent(
  g: {
    parameters: RlaParamRow[];
    readings: RlaUtReading[];
    details: RlaDetailRow[];
    hardnessReadings: RlaHardnessReading[];
    results: RlaRichSection;
    acceptance: RlaRichSection;
    narrative: RlaRichSection;
    photos: RlaPhoto[];
  },
  /** false for the UT group — its Probe Details (parameters) table no
      longer prints, so default parameter rows are not content. */
  countParams = true,
): boolean {
  return (
    (countParams && g.parameters.length > 0) ||
    g.readings.length > 0 ||
    g.details.length > 0 ||
    g.hardnessReadings.length > 0 ||
    rt1HasText(g.results.value) ||
    rt1HasText(g.acceptance.value) ||
    rt1HasText(g.narrative.value) ||
    photosPresent(g.photos)
  );
}

/** Build the numbered plan for what will actually print. Content rules here
    MUST match the PDF renderers (they consume the plan sequentially). */
export function buildRlaSectionPlan(s: RlaFormState): RlaSectionPlanEntry[] {
  const out: RlaSectionPlanEntry[] = [];
  let main = 0;
  let sub = 0;
  let subsub = 0;
  const m = () => { main += 1; sub = 0; subsub = 0; return String(main); };
  const s1 = () => { sub += 1; subsub = 0; return `${main}.${sub}`; };
  const s2 = () => `${main}.${sub}.${(subsub += 1)}`;

  // ── RLA Piping — the RLA Tank first-page-to-conclusion order:
  //    1 API 570 Suitability for Continued Service Certification (with
  //      1.1 Inspection Status and Inspector Signature)
  //    2 Result and Conclusion
  //    3 Observation and Summary
  //    then the piping interior and the Tank-style closing sections. ──
  if (s.apiCert.enabled) {
    out.push({ key: "apiCert", num: m(), title: RLA_BODY_TITLES.apiCert, level: 0 });
    if (s.inspectionStatus.enabled) {
      out.push({ key: "inspectionStatus", num: s1(), title: RLA_BODY_TITLES.inspectionStatus, level: 1 });
    }
  }
  if (s.result.enabled) {
    out.push({ key: "result", num: m(), title: RLA_BODY_TITLES.result, level: 0 });
  }
  if (s.observationSummary.enabled) {
    out.push({ key: "observationSummary", num: m(), title: RLA_BODY_TITLES.observationSummary, level: 0 });
  }
  // ── Piping interior — Equipment Drawing first (one numbered main
  //    section; each drawing prints its own page). ──
  if (s.drawings.some((d) => d.enabled && d.imagePath)) {
    out.push({ key: "drawing", num: m(), title: RLA_BODY_TITLES.drawing, level: 0 });
  }
  // 2 Equipment Technical Data (2.1 Reference Standard · 2.2 Scope of
  // Inspection — the scope sits immediately BEFORE Site Observation).
  if (s.equipmentTechData.enabled) {
    out.push({ key: "techData", num: m(), title: RLA_BODY_TITLES.techData, level: 0 });
    if (s.referenceStandards.enabled && s.referenceStandards.rows.length > 0) {
      out.push({ key: "refStandard", num: s1(), title: RLA_BODY_TITLES.refStandard, level: 1 });
    }
    if (s.scopeOfInspection.enabled && (rt1HasText(s.scopeOfInspection.text.value) || s.scopeOfInspection.rows.length > 0)) {
      out.push({ key: "scope", num: s1(), title: RLA_BODY_TITLES.scope, level: 1 });
    }
  }
  // 3 Site Observation
  const so = s.siteObservation;
  const av = so.apiVisual;
  const avContent =
    av.enabled &&
    (rt1HasText(av.external.value) ||
      rt1HasText(av.internal.value) ||
      photosPresent(av.externalPhotos) ||
      photosPresent(av.internalPhotos));
  const utContent = so.utThickness.enabled && techGroupHasContent(so.utThickness, false);
  const weldContent = so.weldScan.enabled && techGroupHasContent(so.weldScan);
  const mptContent = so.mpt.enabled && techGroupHasContent(so.mpt);
  const dptContent = so.dpt.enabled && techGroupHasContent(so.dpt);
  const hardContent = so.hardness.enabled && techGroupHasContent(so.hardness);
  if (so.enabled && (avContent || utContent || weldContent || mptContent || dptContent || hardContent)) {
    out.push({ key: "siteObservation", num: m(), title: RLA_BODY_TITLES.siteObservation, level: 0 });
    if (avContent) {
      out.push({ key: "apiVisual", num: s1(), title: RLA_BODY_TITLES.apiVisual, level: 1 });
      if (rt1HasText(av.external.value)) out.push({ key: "av.external", num: s2(), title: RLA_BODY_TITLES.externalInspection, level: 2 });
      if (photosPresent(av.externalPhotos)) out.push({ key: "av.externalPhotos", num: s2(), title: RLA_BODY_TITLES.externalPhotos, level: 2 });
      if (rt1HasText(av.internal.value)) out.push({ key: "av.internal", num: s2(), title: RLA_BODY_TITLES.internalInspection, level: 2 });
      if (photosPresent(av.internalPhotos)) out.push({ key: "av.internalPhotos", num: s2(), title: RLA_BODY_TITLES.internalPhotos, level: 2 });
    }
    const group = (
      key: string,
      title: string,
      g: RlaTestMethodGroup,
      paramsKey: string | null,
      detailsKey: string,
      detailsTitle: string,
      hasDetails: boolean,
    ) => {
      if (!g.enabled || !techGroupHasContent(g, paramsKey !== null)) return;
      out.push({ key, num: s1(), title, level: 1 });
      if (paramsKey && g.parameters.length > 0) out.push({ key: paramsKey, num: s2(), title: paramsTitleOf(key), level: 2 });
      if (hasDetails && (g.details.length > 0 || rt1HasText(g.narrative.value) || rt1HasText(g.results.value) || g.hardnessReadings.length > 0 || rt1HasText(g.acceptance.value))) {
        out.push({ key: detailsKey, num: s2(), title: detailsTitle, level: 2 });
      }
      if (photosPresent(g.photos)) out.push({ key: `${key}.photos`, num: s2(), title: "Photographs", level: 2 });
    };
    const paramsTitleOf = (key: string): string =>
      key === "ut" ? RLA_BODY_TITLES.utParameters
      : key === "weld" ? RLA_BODY_TITLES.weldParameters
      : key === "mpt" ? RLA_BODY_TITLES.mptParameters
      : key === "dpt" ? RLA_BODY_TITLES.dptParameters
      : RLA_BODY_TITLES.hardnessParameters;
    // UT: the Probe Details (parameters) table is REMOVED — readings and
    // photographs only.
    group("ut", RLA_BODY_TITLES.utThickness, so.utThickness, null, "ut.readings", RLA_BODY_TITLES.utReadings, false);
    group("weld", RLA_BODY_TITLES.weldScan, so.weldScan, "weld.params", "weld.details", RLA_BODY_TITLES.weldDetails, true);
    group("mpt", RLA_BODY_TITLES.mpt, so.mpt, "mpt.params", "mpt.details", RLA_BODY_TITLES.mptDetails, true);
    group("dpt", RLA_BODY_TITLES.dpt, so.dpt, "dpt.params", "dpt.details", RLA_BODY_TITLES.dptDetails, true);
    group("hardness", RLA_BODY_TITLES.hardness, so.hardness, "hardness.params", "hardness.details", RLA_BODY_TITLES.hardnessDetails, true);
  }
  // ── Piping sections (client workbook "LNG Line_UT Reading.xlsx") —
  //    inserted directly after Observation and Summary, in the exact order
  //    the client specified. Each prints only when it carries content (the
  //    calculation tables print when any schedule entry has data; a drawing
  //    entry prints its page when the file exists, its photographs follow at
  //    six per page). ──
  if (s.pipeSizes.enabled && pipeSizesHasContent(s.pipeSizes)) {
    out.push({ key: "pipeSizes", num: m(), title: RLA_BODY_TITLES.pipeSizes, level: 0 });
  }
  if (s.remainingLife.enabled && remainingLifeHasContent(s.remainingLife)) {
    out.push({ key: "remainingLife", num: m(), title: RLA_BODY_TITLES.remainingLife, level: 0 });
  }
  if (s.potentialDamage.enabled && rt1HasText(s.potentialDamage.value)) {
    out.push({ key: "potentialDamage", num: m(), title: RLA_BODY_TITLES.potentialDamage, level: 0 });
  }
  if (s.corrodedPortion.enabled && corrodedPortionHasContent(s.corrodedPortion)) {
    out.push({ key: "corrodedPortion", num: m(), title: RLA_BODY_TITLES.corrodedPortion, level: 0 });
  }
  out.push({ key: "rlSummary", num: m(), title: RLA_BODY_TITLES.rlSummary, level: 0 });
  // 7 Remanent Life Calculation (the old Remanent Life Summary section is
  // replaced by the always-printed Remnant Life Summary heading above).
  const calcAny = s.remanentLifeCalculation.enabled || RLA_CALC_KEYS.some((k) => s.remanentLifeCalculation.subs[k].enabled);
  if (calcAny) {
    out.push({ key: "remanentLifeCalculation", num: m(), title: RLA_BODY_TITLES.remanentLifeCalculation, level: 0 });
    for (const k of RLA_CALC_KEYS) {
      if (s.remanentLifeCalculation.subs[k].enabled) {
        out.push({ key: `calc.${k}`, num: s1(), title: RLA_CALC_LABELS[k], level: 1 });
      }
    }
  }
  if (s.photos.some((p) => p.enabled && p.path)) {
    out.push({ key: "photos", num: m(), title: RLA_BODY_TITLES.photos, level: 0 });
  }
  // ── Closing sections (RLA Tank final pages) — all five always print
  //    while enabled (the rich-text ones carry an inline "no content" note
  //    in the renderers, exactly like the Tank report). ──
  if (s.closing.referenceDocs.enabled) {
    out.push({ key: "referenceDocs", num: m(), title: RLA_BODY_TITLES.referenceDocs, level: 0 });
  }
  if (s.closing.scopeOfWork.enabled) {
    out.push({ key: "scopeOfWork", num: m(), title: RLA_BODY_TITLES.scopeOfWork, level: 0 });
  }
  if (s.closing.equipmentUsed.enabled) {
    out.push({ key: "equipmentUsed", num: m(), title: RLA_BODY_TITLES.equipmentUsed, level: 0 });
  }
  if (s.closing.calibrationStandards.enabled) {
    out.push({ key: "calibrationStandards", num: m(), title: RLA_BODY_TITLES.calibrationStandards, level: 0 });
  }
  if (s.closing.personnel.length >= 0) {
    out.push({ key: "personnel", num: m(), title: RLA_BODY_TITLES.personnel, level: 0 });
  }
  // ── Certificates — the RLA Tank three-section presentation (API 570
  //    replacing API 653): the sections print when at least one certificate
  //    file is stored; empty categories print their heading + inline note,
  //    and every certificate renders in the shared fixed half-page slot,
  //    at most two per page. ──
  if (s.certificates.length > 0) {
    out.push({ key: "certApi570", num: m(), title: RLA_BODY_TITLES.certApi570, level: 0 });
    out.push({ key: "certNdt", num: m(), title: RLA_BODY_TITLES.certNdt, level: 0 });
    out.push({ key: "certInstrument", num: m(), title: RLA_BODY_TITLES.certInstrument, level: 0 });
  }
  return out;
}
