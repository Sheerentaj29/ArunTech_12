"use client";

// ─── RLA report form view ───
// Fifth main category (Remaining Life Assessment). Independent editor for
// the RLA FIRST PAGE: Step-1 creation (client / report number / location)
// and then the first-page editor — main image manager, three-column
// sign-off, save, and PDF export. The report information table is
// deliberately NOT part of the RLA first page.
import { ClickableSteps } from "@/components/step-indicator";
import { ReportBottomActions } from "@/components/report-bottom-actions";
import { extractUploadableFiles, pasteZoneHandlers, BrowseFilesButton } from "@/components/paste-upload";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  ImagePlus,
  Loader2,
  Minus,
  PenTool,
  Plus,
  RefreshCcw,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SuggestInput } from "@/components/ui/suggest-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { AuthImage } from "@/components/auth-image";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import { readAutosaveBackup } from "@/hooks/use-autosave";
import { toast } from "sonner";
import { RichTextArea, RichTextDisplay, parseRich, richPlainOf } from "@/components/rich-text";
import {
  defaultDrawing,
  defaultRlaFormState,
  defaultRlaTechRows,
  defaultRefStandards,
  defaultScopeRows,
  defaultRlBlocks,
  emptyPipeSizeRow,
  emptyRlEntry,
  emptyRlBlock,
  emptyCorrodedDrawing,
  normalizeRlaFormState,
  rlaWizardPages,
  buildRlaSectionPlan,
  renumberRlaCorrodedDrawings,
  utAverage,
  RLA_BODY_TITLES,
  RLA_CALC_KEYS,
  RLA_CALC_LABELS,
  RLA_INITIAL_RL_BLOCKS,
  RLA_SECTION_TITLES,
  RLA_TECH_CATEGORIES,
  RLA_TECH_CATEGORY_LABELS,
  renumberRlaDrawings,
  type RlaCalcKey,
  type RlaCertificate,
  type RlaCorrodedDrawing,
  type RlaCorrodedPhoto,
  type RlaDrawing,
  type RlaFormState,
  type RlaHardnessReading,
  type RlaParamRow,
  type RlaPhoto,
  type RlaPipeSizeRow,
  type RlaRefStdRow,
  type RlaRlBlock,
  type RlaRlEntry,
  type RlaScopeRow,
  type RlaSignatory,
  type RlaTechRow,
  type RlaUploadKind,
  type RlaUtReading,
} from "@/lib/rla-form";
import {
  computePipingEntry,
  lookupPipeOdMm,
  lookupPipeWallMm,
  parseScheduleId,
  PIPING_DEFAULT_SCHEDULES,
  PIPING_LIFE_ROWS,
  PIPING_MAX_SCHEDULES,
  PIPING_PARAM_ROWS,
  PIPING_SCHEDULE_OPTIONS,
  PIPING_SIZE_OPTIONS,
  pipingNotationFor,
} from "@/lib/rla-piping-calc";
import {
  computeRla,
  derivedRlaIntervals,
  fmt,
  RLA_HEAD_LABEL,
  RLA_HEAD_TYPES,
  RLA_PRESSURE_UNITS,
  RLA_DIAMETER_UNITS,
  RLA_THICKNESS_UNITS,
  type RlaCalcInput,
  type RlaNozzleInput,
  type RlaLengthUnit,
  type RlaThicknessReadings,
} from "@/lib/rla-calculations";

interface RlaReportRecord {
  id: string;
  reportNumber: string;
  reportType: string;
  clientId: string;
  location?: string | null;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  formState: string | null;
  reviewComments?: string | null;
  providerId?: string | null;
  client?: { id: string; name: string; logoPath?: string | null };
  provider?: { id: string; name: string; logoPath?: string | null } | null;
}

interface ClientItem { id: string; name: string; logoPath?: string | null }
interface ProviderItem { id: string; name: string; logoPath?: string | null; active?: boolean }

// ── Process Piping calculation table (transposed) ── the calculation
// parameters are FIXED row headings on the left (client-specified names in
// the exact order below); every schedule the user adds is one more column
// on the right. Each row maps to the entry field its schedule column
// stores the value in, or to a live-computed result. Nothing schedule-
// specific is hardcoded — schedule designations, MOC and values are all
// user-entered per column.
type PipingRowComputed = "tPressure" | "tm" | "crLt" | "crSt" | "crGoverning" | "remainingLife" | "halfLife";
type PipingRowField = { label: string; field?: keyof RlaRlEntry; placeholder?: string; computed?: PipingRowComputed };
const PIPING_PARAM_ROW_FIELDS: PipingRowField[] = [
  { label: PIPING_PARAM_ROWS[0], field: "designThickness", placeholder: "mm" },
  { label: PIPING_PARAM_ROWS[1], field: "designPressure", placeholder: "MPa" },
  { label: PIPING_PARAM_ROWS[2], field: "outsideDiameter", placeholder: "mm" },
  { label: PIPING_PARAM_ROWS[3], field: "stressValue", placeholder: "MPa" },
  { label: PIPING_PARAM_ROWS[4], field: "qualityFactor" },
  { label: PIPING_PARAM_ROWS[5], field: "weldJointFactor" },
  { label: PIPING_PARAM_ROWS[6], field: "coeffY" },
  { label: PIPING_PARAM_ROWS[7], field: "designTemperature", placeholder: "°C" },
  { label: PIPING_PARAM_ROWS[8], field: "corrosionAllowance", placeholder: "mm" },
  { label: PIPING_PARAM_ROWS[9], computed: "tPressure" },
  { label: PIPING_PARAM_ROWS[10], computed: "tm" },
];
const PIPING_LIFE_ROW_FIELDS: PipingRowField[] = [
  { label: PIPING_LIFE_ROWS[0], field: "tInitial" },
  { label: PIPING_LIFE_ROWS[1], field: "tPrevious" },
  { label: PIPING_LIFE_ROWS[2], field: "tActual" },
  { label: PIPING_LIFE_ROWS[3], field: "intervalYears" },
  { label: PIPING_LIFE_ROWS[4], computed: "crLt" },
  { label: PIPING_LIFE_ROWS[5], computed: "crSt" },
  { label: PIPING_LIFE_ROWS[6], computed: "crGoverning" },
  { label: PIPING_LIFE_ROWS[7], computed: "remainingLife" },
  { label: PIPING_LIFE_ROWS[8], computed: "halfLife" },
];

const SIGNATORY_KEYS = ["inspectedBy", "reviewedBy", "approvedBy"] as const;
const SIGNATORY_LABELS: Record<(typeof SIGNATORY_KEYS)[number], string> = {
  inspectedBy: "Inspected By",
  reviewedBy: "Reviewed By",
  approvedBy: "Approved By",
};
const SIGNATORY_KINDS: Record<(typeof SIGNATORY_KEYS)[number], RlaUploadKind> = {
  inspectedBy: "sig-inspected",
  reviewedBy: "sig-reviewed",
  approvedBy: "sig-approved",
};

// ── Automatic nozzle section (client request) ──
// The nozzle sections must show a complete Nozzle Details and Design Data
// entry immediately when opened — no "Add Nozzle" click required, exactly
// like the Shell and Dish End calculation sections. When the report has no
// nozzle records yet, the sections render one DEFAULT row (below). It
// materializes into a real, persisted record on the FIRST edit, so merely
// opening or refreshing the report never creates nozzle records, and
// existing nozzle records are always loaded and preserved as-is.
const VIRTUAL_NOZZLE_ID = "nozzle-default-row";

function emptyNozzleRow(id: string, label: string): RlaNozzleInput {
  return {
    id,
    label,
    odMm: "",
    designThickness: "",
    tb3: "",
    tb2: "0",
    readings: { tInitial: "", tPrevious: "", tActual: "", intervalLt: "", intervalSt: "" },
  };
}

function parseFormState(raw: string | null): RlaFormState {
  if (!raw) return defaultRlaFormState();
  try {
    // The shared normalizer (rla-form.ts) is the SINGLE parse path — the
    // editor, the PDF and the Word export all see exactly the same merged
    // state, including the corrected body sections and the older reports
    // that predate them (every section loads enabled with its defaults, so
    // no existing report data or uploaded file is ever touched).
    return normalizeRlaFormState("RLA_FIRST_PAGE", JSON.parse(raw)) ?? defaultRlaFormState();
  } catch {
    return defaultRlaFormState();
  }
}

/** Small − control beside every optional RLA section heading. Removing a
    section only clears its `enabled` flag — entered data is preserved and
    the section can be restored from the "Removed sections" panel. Excluded
    sections never appear in the exported PDF. */
function RemoveSectionButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 w-7 shrink-0 p-0 text-zinc-400 hover:bg-red-50 hover:text-red-600"
      title={`Remove "${label}" from the report — its content is kept and can be restored`}
      aria-label={`Remove section ${label}`}
      onClick={onClick}
    >
      <Minus className="h-4 w-4" />
    </Button>
  );
}

// ─── Calculation display helpers (page 4) ──────────────────────────────
// The breakdown table prints the symbolic formula, the substitution with the
// real inputs and the result for every step, so an inspector can verify each
// number — the same table the PDF renders from the same engine output.

function CalcStepsTable({
  steps,
  dp = 2,
}: {
  steps: Array<{ label: string; formula: string; substitution: string; value: number | null; unit: string; reference: string }>;
  /** Maximum two decimals for every displayed value (client request) — the
      engine keeps full internal precision. */
  dp?: number;
}) {
  if (!steps.length) return null;
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[640px] border-collapse text-xs">
        <thead>
          <tr className="bg-zinc-100 text-left">
            <th className="border border-zinc-300 px-2 py-1.5">Step</th>
            <th className="border border-zinc-300 px-2 py-1.5">Formula</th>
            <th className="border border-zinc-300 px-2 py-1.5">Substitution</th>
            <th className="border border-zinc-300 px-2 py-1.5 text-right">Value</th>
            <th className="border border-zinc-300 px-2 py-1.5">Reference</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((st, i) => (
            <tr key={i} className={st.value !== null && st.value !== undefined ? "" : "text-zinc-500"}>
              <td className="border border-zinc-300 px-2 py-1.5 font-medium">{st.label}</td>
              <td className="border border-zinc-300 px-2 py-1.5 font-mono text-[11px]">{st.formula}</td>
              <td className="border border-zinc-300 px-2 py-1.5 font-mono text-[11px]">{st.substitution}</td>
              <td className="border border-zinc-300 px-2 py-1.5 text-right font-semibold tabular-nums whitespace-nowrap">
                {fmt(st.value, dp)} <span className="font-normal text-zinc-500">{st.unit}</span>
              </td>
              <td className="border border-zinc-300 px-2 py-1.5 text-zinc-600">{st.reference}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NumField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  className,
  tone,
  title,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  /** pale = user input — subtle yellow highlight, editor only (never in
      the PDF or Word export); linked = auto-populated from another field
      (subtle blue, read-only). Calculated fields stay neutral grey. */
  tone?: "pale" | "linked";
  title?: string;
}) {
  const toneCls =
    tone === "linked"
      ? "border-sky-300 bg-[#EAF3FB]"
      : tone === "pale"
        ? "border-amber-300 bg-[#FCF7E3]"
        : "";
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs">{label}</Label>
      <Input
        inputMode="decimal"
        className={toneCls}
        value={value}
        disabled={disabled || tone === "linked"}
        placeholder={placeholder}
        title={title}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

const RLA_MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
/** "2034-11" → "November 2034" (client-requested display, day not shown). */
function fmtMonthYearLabel(ym: string): string {
  const m = ym.trim().match(/^(\d{4})-(\d{2})$/);
  return m ? `${RLA_MONTHS[Number(m[2]) - 1]} ${m[1]}` : ym;
}

function ReadingsGrid({
  readings,
  onChange,
  disabled,
  linkedInitial,
}: {
  readings: RlaThicknessReadings;
  onChange: (patch: Partial<RlaThicknessReadings>) => void;
  disabled?: boolean;
  /** Shell only (client request): t initial auto-follows the shell design
      thickness — never entered twice. Dish/nozzle keep manual t initial. */
  linkedInitial?: boolean;
}) {
  // Intervals derived from the inspection dates (client request: the rates
  // are calculated using the respective inspection dates). When a valid
  // date pair drives an interval it is shown read-only (linked blue); the
  // manually typed value is only editable when no dates are present.
  const derived = derivedRlaIntervals(readings);
  const dateCls = "border-amber-300 bg-[#FCF7E3]";
  const dateField = (key: "dateInitial" | "datePrevious" | "dateCurrent", label: string, title: string) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input
        type="date"
        className={`h-8 text-xs ${dateCls}`}
        value={readings[key] ?? ""}
        disabled={disabled}
        title={title}
        onChange={(e) => onChange({ [key]: e.target.value })}
      />
    </div>
  );
  const intervalField = (key: "intervalLt" | "intervalSt", label: string, derivedValue: number | null) => {
    const fromDates = derivedValue !== null;
    return (
      <div className="space-y-1">
        <Label className="text-xs">{label}</Label>
        <Input
          inputMode="decimal"
          className={`h-8 text-xs ${fromDates ? "border-sky-300 bg-[#EAF3FB]" : "border-amber-300 bg-[#FCF7E3]"}`}
          value={fromDates ? derivedValue.toFixed(2) : readings[key]}
          disabled={disabled || fromDates}
          title={fromDates
            ? "Derived automatically from the inspection dates — clear a date to type the interval manually"
            : undefined}
          placeholder="e.g. 6"
          onChange={(e) => onChange({ [key]: e.target.value })}
        />
      </div>
    );
  };
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
      <NumField
        label="t initial (mm)"
        value={readings.tInitial}
        disabled={disabled}
        tone={linkedInitial ? "linked" : "pale"}
        title={linkedInitial ? "Automatically linked to the shell design thickness" : undefined}
        onChange={(v) => onChange({ tInitial: v })}
      />
      <NumField label="t previous (mm)" value={readings.tPrevious} disabled={disabled} tone="pale"
        onChange={(v) => onChange({ tPrevious: v })} />
      <NumField label="t actual (mm)" value={readings.tActual} disabled={disabled} tone="pale"
        onChange={(v) => onChange({ tActual: v })} />
      {intervalField("intervalLt", "Interval LT (yr)", derived.lt)}
      {intervalField("intervalSt", "Interval ST (yr)", derived.st)}
      {dateField("dateInitial", "Initial inspection date", "Date of the t initial measurement — drives the long-term interval")}
      {dateField("datePrevious", "Previous inspection date", "Date of the t previous measurement — drives the short-term interval")}
      {dateField("dateCurrent", "Current inspection date", "Date of the t actual measurement — shared by both intervals")}
    </div>
  );
}

function RatesSummary({
  result,
  dp = 2,
}: {
  result: { rateLt: number | null; rateSt: number | null; rate: number | null; remainingLife: number | null; halfLife: number | null };
  /** Maximum two decimals for every derived value (client request) — the
      full internal precision stays in the engine. */
  dp?: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {[
        { l: "CR long-term", v: result.rateLt, u: "mm/yr" },
        { l: "CR short-term", v: result.rateSt, u: "mm/yr" },
        { l: "CR governing", v: result.rate, u: "mm/yr" },
        { l: "Full remaining life", v: result.remainingLife, u: "yr" },
        { l: "½ remaining life", v: result.halfLife, u: "yr" },
      ].map((it) => (
        <div key={it.l} className="rounded-md border bg-zinc-50 px-2.5 py-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-500">{it.l}</p>
          <p className="text-sm font-bold tabular-nums">{fmt(it.v, dp)} <span className="text-[10px] font-normal text-zinc-500">{it.u}</span></p>
        </div>
      ))}
    </div>
  );
}

// ─── Editors for the corrected report body (sections 1–3) ─────────────────

/** 2 Equipment Technical Data — banded parameter table. Units are FIXED
    (part of the field format, never typed); DATE rows use date inputs. */
function TechDataEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: RlaTechRow[];
  disabled?: boolean;
  onChange: (rows: RlaTechRow[]) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[640px] border-collapse text-xs">
        <thead>
          <tr className="bg-zinc-100 text-left">
            <th className="w-[42%] border border-zinc-300 px-2 py-1.5">Parameter</th>
            <th className="border border-zinc-300 px-2 py-1.5">Value</th>
          </tr>
        </thead>
        <tbody>
          {RLA_TECH_CATEGORIES.map((cat) => {
            const catRows = rows.filter((r) => r.category === cat);
            if (!catRows.length) return null;
            return (
              <Fragment key={cat}>
                <tr className="bg-zinc-50">
                  <td colSpan={2} className="border border-zinc-300 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wide text-zinc-600">
                    {RLA_TECH_CATEGORY_LABELS[cat]}
                  </td>
                </tr>
                {catRows.map((r) => (
                  <tr key={r.id}>
                    <td className="border border-zinc-300 px-2 py-1.5 font-medium">{r.label}</td>
                    <td className="border border-zinc-300 px-1.5 py-1">
                      <div className="flex items-center gap-1.5">
                        <Input
                          type={cat === "DATE" ? "date" : "text"}
                          className="h-7 text-xs"
                          value={r.value}
                          disabled={disabled}
                          placeholder={cat === "DATE" ? "" : "Enter value"}
                          onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, value: e.target.value } : x)))}
                        />
                        {r.unit && (
                          <span className="shrink-0 text-[11px] font-semibold text-zinc-500" title="Fixed unit — part of the field format">
                            {r.unit}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 2.1 Reference Standard — S.No is always the position (auto-numbered);
    deleted entries move to the restore tray; "Restore standard set" puts
    back the approved defaults. */
function RefStandardsEditor({
  rows,
  removed,
  disabled,
  onChange,
}: {
  rows: RlaRefStdRow[];
  removed: RlaRefStdRow[];
  disabled?: boolean;
  onChange: (next: { rows: RlaRefStdRow[]; removed: RlaRefStdRow[] }) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[680px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-12 border border-zinc-300 px-2 py-1.5">S.No</th>
              <th className="w-[30%] border border-zinc-300 px-2 py-1.5">Standard / Code</th>
              <th className="border border-zinc-300 px-2 py-1.5">Description</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-2 py-1 text-center tabular-nums">{i + 1}</td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.code} disabled={disabled}
                    onChange={(e) => onChange({ rows: rows.map((x) => (x.id === r.id ? { ...x, code: e.target.value } : x)), removed })} />
                </td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  {/* CLIENT REQUEST: Shift+Enter inserts a line break in the
                      same Description cell; breaks print in the PDF/Word. */}
                  <textarea
                    className="w-full min-h-[28px] resize-y rounded border border-zinc-300 px-2 py-1 text-xs disabled:opacity-60"
                    value={r.description}
                    disabled={disabled}
                    onChange={(e) => onChange({ rows: rows.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)), removed })}
                    rows={1}
                  />
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Delete this entry — it can be restored below"
                    onClick={() => onChange({ rows: rows.filter((x) => x.id !== r.id), removed: [...removed, r] })}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="outline" disabled={disabled}
          onClick={() => onChange({ rows: [...rows, { id: `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, code: "", description: "" }], removed })}>
          <Plus className="mr-1.5 h-4 w-4" /> Add Standard
        </Button>
        <Button size="sm" variant="outline" disabled={disabled}
          title="Put the approved standard reference set back"
          onClick={() => onChange({ rows: defaultRefStandards(), removed })}>
          <RefreshCcw className="mr-1.5 h-4 w-4" /> Restore standard set
        </Button>
      </div>
      {removed.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5">
          <p className="mb-1.5 text-xs font-semibold text-amber-800">Deleted entries — restore any of them:</p>
          <div className="flex flex-wrap gap-2">
            {removed.map((r) => (
              <Button key={r.id} size="sm" variant="outline" className="h-7 text-xs" disabled={disabled}
                onClick={() => onChange({ rows: [...rows, r], removed: removed.filter((x) => x.id !== r.id) })}>
                <Plus className="mr-1 h-3 w-3" /> Restore &ldquo;{r.code || "entry"}&rdquo;
              </Button>
            ))}
          </div>
        </div>
      )}
      <p className="text-[10px] text-zinc-500">S.No renumbers automatically after every add or delete.</p>
    </div>
  );
}

/** 2.2 Scope of Inspection — editable description + Inspection Type / Purpose
    table (the approved rows stay editable; extra rows can be added). */
function ScopeEditor({
  text,
  rows,
  disabled,
  onText,
  onRows,
}: {
  text: string;
  rows: RlaScopeRow[];
  disabled?: boolean;
  onText: (v: string) => void;
  onRows: (rows: RlaScopeRow[]) => void;
}) {
  return (
    <div className="space-y-3">
      {disabled ? (
        <div className="min-h-[90px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
          <RichTextDisplay value={text} defaultJustify />
        </div>
      ) : (
        <RichTextArea value={text} onChange={onText} rows={6} defaultJustify
          placeholder="Type the scope description here — objectives, equipment boundaries, methods and limitations (formatting toolbar available)" />
      )}
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[640px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-[32%] border border-zinc-300 px-2 py-1.5">Inspection Type</th>
              <th className="border border-zinc-300 px-2 py-1.5">Purpose</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.inspectionType} disabled={disabled}
                    onChange={(e) => onRows(rows.map((x) => (x.id === r.id ? { ...x, inspectionType: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.purpose} disabled={disabled}
                    onChange={(e) => onRows(rows.map((x) => (x.id === r.id ? { ...x, purpose: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled || rows.length <= 1}
                    title="Remove this row"
                    onClick={() => onRows(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onRows([...rows, { id: `sc${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, inspectionType: "", purpose: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Row
          </Button>
        </div>
      )}
    </div>
  );
}

/** Parameter | Value rows (3.2.1 / 3.3.1 / 3.4.1 / 3.5.1 / 3.6.1). */
function ParamsEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: RlaParamRow[];
  disabled?: boolean;
  onChange: (rows: RlaParamRow[]) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[560px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-[40%] border border-zinc-300 px-2 py-1.5">Parameter</th>
              <th className="border border-zinc-300 px-2 py-1.5">Value</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.parameter} disabled={disabled}
                    onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, parameter: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.value} disabled={disabled} placeholder="Enter value"
                    onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, value: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Remove this row"
                    onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onChange([...rows, { id: `pr${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, parameter: "", value: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Parameter
          </Button>
        </div>
      )}
    </div>
  );
}

/** UT thickness readings — Avg. (mm) is computed from R1–R3, never typed. */
function UtReadingsEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: RlaUtReading[];
  disabled?: boolean;
  onChange: (rows: RlaUtReading[]) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[720px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-10 border border-zinc-300 px-2 py-1.5">Sl.</th>
              <th className="border border-zinc-300 px-2 py-1.5">Component</th>
              <th className="border border-zinc-300 px-2 py-1.5">Location</th>
              <th className="w-20 border border-zinc-300 px-2 py-1.5">R1 (mm)</th>
              <th className="w-20 border border-zinc-300 px-2 py-1.5">R2 (mm)</th>
              <th className="w-20 border border-zinc-300 px-2 py-1.5">R3 (mm)</th>
              <th className="w-20 border border-zinc-300 px-2 py-1.5">Avg. (mm)</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-2 py-1 text-center tabular-nums">{i + 1}</td>
                {(["component", "location", "r1", "r2", "r3"] as const).map((f) => (
                  <td key={f} className="border border-zinc-300 px-1 py-1">
                    <Input className="h-7 text-xs" value={r[f]} disabled={disabled}
                      onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, [f]: e.target.value } : x)))} />
                  </td>
                ))}
                <td className="border border-zinc-300 px-2 py-1 text-center font-semibold tabular-nums">
                  {utAverage(r) || <span className="text-zinc-400">—</span>}
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Remove this row"
                    onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onChange([...rows, { id: `utr${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, component: "", location: "", r1: "", r2: "", r3: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Reading
          </Button>
        </div>
      )}
      <p className="text-[10px] text-zinc-500">Avg. (mm) is computed automatically from the provided R1–R3 readings.</p>
    </div>
  );
}

/** Weld-scan details — the approved Item | Description layout. */
function WeldDetailsEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: Array<{ id: string; item: string; description: string }>;
  disabled?: boolean;
  onChange: (rows: Array<{ id: string; item: string; description: string }>) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[560px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-[35%] border border-zinc-300 px-2 py-1.5">Item</th>
              <th className="border border-zinc-300 px-2 py-1.5">Description</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-1.5 py-1">
                  <Input className="h-7 text-xs" value={r.item} disabled={disabled}
                    onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, item: e.target.value } : x)))} />
                </td>
                <td className="border border-zinc-300 px-1.5 py-1">
                  {/* CLIENT REQUEST: Shift+Enter inserts a line break in the
                      same Description cell; breaks print in the PDF/Word. */}
                  <textarea
                    className="w-full min-h-[28px] resize-y rounded border border-zinc-300 px-2 py-1 text-xs disabled:opacity-60"
                    value={r.description}
                    disabled={disabled}
                    onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)))}
                    rows={1}
                  />
                </td>
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Remove this row"
                    onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onChange([...rows, { id: `dr${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, item: "", description: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Row
          </Button>
        </div>
      )}
    </div>
  );
}

/** Hardness readings (3.6.2). */
function HardnessReadingsEditor({
  rows,
  disabled,
  onChange,
}: {
  rows: RlaHardnessReading[];
  disabled?: boolean;
  onChange: (rows: RlaHardnessReading[]) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[680px] border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-100 text-left">
              <th className="w-10 border border-zinc-300 px-2 py-1.5">Sl.</th>
              <th className="border border-zinc-300 px-2 py-1.5">Location / Component</th>
              <th className="w-24 border border-zinc-300 px-2 py-1.5">Value 1</th>
              <th className="w-24 border border-zinc-300 px-2 py-1.5">Value 2</th>
              <th className="w-24 border border-zinc-300 px-2 py-1.5">Value 3</th>
              <th className="border border-zinc-300 px-2 py-1.5">Remarks</th>
              <th className="w-10 border border-zinc-300 px-1 py-1.5" aria-label="Delete" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td className="border border-zinc-300 px-2 py-1 text-center tabular-nums">{i + 1}</td>
                {(["location", "v1", "v2", "v3", "remarks"] as const).map((f) => (
                  <td key={f} className="border border-zinc-300 px-1 py-1">
                    <Input className="h-7 text-xs" value={r[f]} disabled={disabled}
                      onChange={(e) => onChange(rows.map((x) => (x.id === r.id ? { ...x, [f]: e.target.value } : x)))} />
                  </td>
                ))}
                <td className="border border-zinc-300 px-1 py-1 text-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-red-600 hover:bg-red-50" disabled={disabled}
                    title="Remove this row"
                    onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                    −
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline"
            onClick={() => onChange([...rows, { id: `hr${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, location: "", v1: "", v2: "", v3: "", remarks: "" }])}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Reading
          </Button>
        </div>
      )}
    </div>
  );
}

/** Photographs of one subsection — the same upload / caption / reorder
    behaviour as the Inspection Photographs page, scoped to the group. */
function SubsectionPhotos({
  photos,
  disabled,
  busyId,
  srcPrefix,
  bust,
  onUpload,
  onRemove,
  onCaption,
  onMove,
}: {
  photos: RlaPhoto[];
  disabled?: boolean;
  busyId: string | null;
  /** e.g. `/api/rla/<id>/upload?kind=photo` — the parent owns the report id. */
  srcPrefix: string;
  bust: number;
  onUpload: (entry: RlaPhoto | null, file: File) => void;
  onRemove: (entry: RlaPhoto) => void;
  onCaption: (id: string, caption: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}) {
  return (
    // Paste-ready photos area: Ctrl+V with this block focused adds a new
    // photograph via the SAME onUpload flow as the Add Photograph picker
    // (never another subsection — paste lands where focus is).
    <div
      className="space-y-3"
      tabIndex={disabled ? -1 : 0}
      onPaste={(e) => {
        if (disabled) return;
        const files = extractUploadableFiles(e.clipboardData);
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        const f = files[0];
        if (f) onUpload(null, f);
      }}
    >
      {photos.length === 0 ? (
        <div className="rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 p-5 text-center">
          <ImagePlus className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">No photographs added yet — each photograph prints on its own page.</p>
        </div>
      ) : null}
      {photos.map((ph, idx) => (
        <div key={ph.id} className="space-y-2.5 rounded-md border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold">Photograph {idx + 1}</p>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" className="h-7 px-2" title="Move earlier"
                disabled={idx === 0 || disabled || busyId !== null}
                onClick={() => onMove(ph.id, -1)}>↑</Button>
              <Button size="sm" variant="outline" className="h-7 px-2" title="Move later"
                disabled={idx === photos.length - 1 || disabled || busyId !== null}
                onClick={() => onMove(ph.id, 1)}>↓</Button>
            </div>
          </div>
          <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-2" style={{ minHeight: 160 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`${srcPrefix}&path=${encodeURIComponent(ph.path)}&v=${bust}`}
              alt={ph.caption || `Photograph ${idx + 1}`}
              className="max-h-[300px] max-w-full object-contain"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Caption (printed directly below the photograph)</Label>
            <Input value={ph.caption} disabled={disabled} className="h-8 text-xs"
              placeholder="e.g. General view of the external surface"
              onChange={(e) => onCaption(ph.id, e.target.value.slice(0, 1000))} />
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <label className="cursor-pointer">
              <input type="file" accept="image/*" className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUpload(ph, f);
                  e.target.value = "";
                }} />
              <Button size="sm" variant="outline" disabled={disabled || busyId !== null} asChild>
                <span><RefreshCcw className="mr-2 h-3.5 w-3.5" /> Replace</span>
              </Button>
            </label>
            <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
              disabled={disabled || busyId !== null}
              onClick={() => onRemove(ph)}>
              <Trash2 className="mr-2 h-3.5 w-3.5" /> Remove
            </Button>
          </div>
        </div>
      ))}
      {!disabled && (
        <div className="flex justify-end">
          <label className="cursor-pointer">
            <input type="file" accept="image/*" className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUpload(null, f);
                e.target.value = "";
              }} />
            <Button size="sm" variant="outline" disabled={busyId === "new"} asChild>
              <span>
                {busyId === "new" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
                Add Photograph
              </span>
            </Button>
          </label>
        </div>
      )}
    </div>
  );
}

// ─── RLA dynamic logo banner (client correction) ─── the SAME arrangement
// the Tank RLA / Vessel RLA reports use: LEFT → the SELECTED PROVIDER's
// logo (admin-managed provider record), RIGHT → the SELECTED CLIENT's logo
// (exact-name map → uploaded logoPath → placeholder). Nothing is hardcoded
// or pre-selected — an empty selection shows a plain placeholder box, and
// changing Provider / Client updates the corresponding logo immediately.
// The PDF and Word generators resolve the same two sources, so the editor
// banner, the review preview and the downloaded files always match. The
// former fixed TQ/TUV banner (which displayed logos before any selection)
// was REMOVED.
function RlaDynamicLogosHeader({
  provider,
  client,
}: {
  provider?: { id: string; name: string; logoPath?: string | null } | null;
  client?: { id: string; name: string; logoPath?: string | null } | null;
}) {
  // DYNAMIC LOGO BANNER (client correction) — the LEFT box shows the
  // SELECTED PROVIDER's logo (admin-managed provider record) and the RIGHT
  // box the SELECTED CLIENT's logo (exact-name map → uploaded logoPath →
  // placeholder). Nothing is hardcoded or pre-selected: an empty selection
  // shows a plain placeholder box, and changing Provider / Client updates
  // the corresponding logo immediately. The former fixed TQ/TUV banner
  // (which displayed logos before any selection) was REMOVED.
  return (
    <div className="flex items-center justify-between gap-4 rounded-md border bg-white p-3">
      <div
        className="flex items-center justify-center overflow-hidden"
        style={{ width: 160, height: 64 }}
        title={provider?.name ?? ""}
      >
        {provider?.logoPath ? (
          <AuthImage
            src={`/api/providers/${provider.id}/logo`}
            alt={`${provider.name} Logo`}
            className="max-w-full max-h-full w-auto h-auto object-contain"
          />
        ) : (
          <span className="text-center text-[10px] text-zinc-500">
            {provider?.name
              ? `${provider.name} — no logo uploaded`
              : (
                <>
                  Select a provider
                  <br />
                  to preview logo
                </>
              )}
          </span>
        )}
      </div>
      <div
        className="flex items-center justify-center overflow-hidden"
        style={{ width: 160, height: 64 }}
        title={client?.name ?? ""}
      >
        {(() => {
          if (!client) {
            return (
              <span className="text-center text-[10px] text-zinc-500">
                Select a client
                <br />
                to preview logo
              </span>
            );
          }
          const mappedFile = resolveClientLogo(client.name);
          if (mappedFile) {
            return (
              <AuthImage
                src={`/api/client-logo/${mappedFile}`}
                alt={`${client.name} Logo`}
                className="max-w-full max-h-full w-auto h-auto object-contain"
              />
            );
          }
          if (client.logoPath) {
            return (
              <AuthImage
                src={`/api/clients/${client.id}/logo`}
                alt={`${client.name} Logo`}
                className="max-w-full max-h-full w-auto h-auto object-contain"
              />
            );
          }
          return (
            <span className="text-center text-[10px] text-zinc-500">
              {client.name.slice(0, 24)}
              <br />
              Client Logo
            </span>
          );
        })()}
      </div>
    </div>
  );
}

export function RlaReportFormView() {
  const { selectedRlaReportId, openRlaReport, setView, goToMyDashboard, refresh, user } = useAppStore();
  // The report number is typed manually (automatic numbering removed 2026-12-16).
  const isAdminUser = user?.dashboardRole === "ADMIN";
  const [report, setReport] = useState<RlaReportRecord | null>(null);
  const [state, setState] = useState<RlaFormState>(defaultRlaFormState());
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [imgBust, setImgBust] = useState(0);
  // ── Wizard navigation — page-by-page editing, the same workflow as the
  // Piping / Vessel / Tank forms: one page visible at a time, circular
  // progress indicator on top, Previous / Save & Next at the bottom. Pages
  // 1-4 are fixed; page 5 onwards is one page per drawing.
  const [step, setStep] = useState(1);
  const [drawingBusy, setDrawingBusy] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);
  // Pipeline Corroded Portion — busy key: `${drawingId}` for the drawing
  // file itself, `${drawingId}:${photoId}` for one of its photographs.
  const [corrodedBusy, setCorrodedBusy] = useState<string | null>(null);
  // Certificates — busy key: the certificate id (or "new" while the first
  // upload of a section is in flight).
  const [certBusy, setCertBusy] = useState<string | null>(null);

  // Step-1 (new report) fields
  const [newClientId, setNewClientId] = useState("");
  const [newProviderId, setNewProviderId] = useState("");
  const [newReportNumber, setNewReportNumber] = useState("");
  const [newLocation, setNewLocation] = useState("");
  const [newInspectorName, setNewInspectorName] = useState("");
  const [creating, setCreating] = useState(false);
  // Provider selection of the OPEN report — edited in the header, persisted
  // through the normal save round-trip (the same admin-managed provider
  // configuration the Tank RLA / Vessel RLA reports use).
  const [providerId, setProviderId] = useState("");

  const mainFileRef = useRef<HTMLInputElement | null>(null);
  const sigFileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const loadReport = useCallback(async (id: string) => {
    setLoading(true);
    setError("");
    try {
      const rec = await apiFetch<RlaReportRecord>(`/api/rla/${id}`);
      setReport(rec);
      setProviderId(rec.providerId ?? "");
      const loadedState = parseFormState(rec.formState);
      setState(loadedState);
      // Autosave baseline: the just-loaded state counts as already saved —
      // opening the report never triggers a write, and the empty initial
      // state can never overwrite the stored data.
      autoSavedJsonRef.current = JSON.stringify(loadedState);
      // ── GLOBAL CORRECTION: crash / offline recovery ──
      // If the local autosave backup is NEWER than the server record (the
      // browser crashed / the connection dropped before the latest changes
      // reached the server), restore it — entered values are never silently
      // discarded. The baseline is NOT updated, so the restored values
      // register as dirty and are persisted by the autosave right away.
      try {
        const backup = readAutosaveBackup(`aruntech:autosave:rla:${id}`);
        const serverUpdatedAt = Date.parse((rec as { updatedAt?: string }).updatedAt ?? "");
        if (backup && backup.ts > serverUpdatedAt) {
          const recovered = parseFormState(backup.snapshot);
          setState(recovered);
          toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
        }
      } catch { /* corrupted backup — ignore */ }
      autoLoadedRef.current = true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the RLA report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void apiFetch<{ items: ClientItem[] }>("/api/clients")
      .then((r) => setClients(r.items))
      .catch(() => {});
  }, []);

  // Providers — the shared admin-managed configuration (filtered to active
  // records; a deactivated provider disappears from the dropdown while its
  // saved selection keeps printing its logo).
  const [providers, setProviders] = useState<ProviderItem[]>([]);
  useEffect(() => {
    void apiFetch<{ items: ProviderItem[] }>("/api/providers")
      .then((r) => setProviders((r.items ?? []).filter((p) => p.active !== false)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (selectedRlaReportId) void loadReport(selectedRlaReportId);
  }, [selectedRlaReportId, loadReport]);

  async function createReport() {
    setError("");
    if (!newReportNumber.trim()) {
      setError("Report number is required — please enter a report number.");
      return;
    }
    if (!newClientId || !newLocation.trim()) {
      setError("Client and location are required.");
      return;
    }
    if (!newProviderId) {
      setError("Provider is required — please select the inspection provider.");
      return;
    }
    setCreating(true);
    try {
      const created = await apiFetch<RlaReportRecord>("/api/rla", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType: "RLA_FIRST_PAGE",
          clientId: newClientId,
          providerId: newProviderId,
          reportNumber: newReportNumber.trim(),
          location: newLocation.trim(),
          inspectorName: newInspectorName.trim(),
        }),
      });
      toast.success(`RLA report ${created.reportNumber} created`);
      setNewClientId(""); setNewProviderId(""); setNewReportNumber(""); setNewLocation("");
      refresh();
      await loadReport(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the RLA report.");
    } finally {
      setCreating(false);
    }
  }

  function patchSignatory(key: (typeof SIGNATORY_KEYS)[number], patch: Partial<RlaSignatory>) {
    setState((s) => ({ ...s, [key]: { ...s[key], ...patch } }));
  }

  async function uploadImage(kind: RlaUploadKind, file: File) {
    if (!report) return;
    setUploading(kind);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", kind);
      const res = await apiFetch<{ ok: boolean; formState: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      setState(parseFormState(res.formState));
      setImgBust((b) => b + 1);
      toast.success(kind === "main" ? "Main image uploaded" : "Signature uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(null);
    }
  }

  async function removeImage(kind: RlaUploadKind) {
    if (!report) return;
    setUploading(kind);
    setError("");
    try {
      const res = await apiFetch<{ ok: boolean; formState: string }>(
        `/api/rla/${report.id}/upload?kind=${kind}`,
        { method: "DELETE" },
      );
      setState(parseFormState(res.formState));
      setImgBust((b) => b + 1);
      toast.success("Image removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the image.");
    } finally {
      setUploading(null);
    }
  }

  async function saveAll(thenPreview = false, override?: RlaFormState, providerOverride?: string): Promise<boolean> {
    if (!report) return false;
    setSaving(true);
    setError("");
    try {
      const updated = await apiFetch<RlaReportRecord>(`/api/rla/${report.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inspectorName: report.inspectorName,
          location: report.location ?? "",
          providerId: providerOverride ?? providerId,
          // override lets same-tick state changes (e.g. addDrawing) persist
          // the NEW array instead of the render-time closure snapshot.
          formState: override ?? state,
        }),
      });
      // The PUT response does not include the client relation — keep the
      // loaded one so the header keeps showing the client name after a save.
      setReport({ ...updated, client: report.client ?? updated.client });
      setState(parseFormState(updated.formState));
      refresh();
      // GLOBAL CORRECTION: no success pop-up — saves happen silently in the
      // background; the inline autosave status reports the state.
      if (thenPreview) openRlaReport(report.id);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the RLA report.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  // ── Wizard navigation — Save & Next persists the CURRENT page's data
  // before moving forward; Previous saves before going back. Nothing is
  // lost when navigating, refreshing or reopening the draft because every
  // move round-trips through the server.
  async function proceedToNext() {
    if (step >= lastStep) return;
    const ok = await saveAll();
    if (!ok) return; // stay on the page when the save failed
    setStep(step + 1);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function goPrevious() {
    if (step <= 1) return;
    void saveAll(); // persist before navigating back
    setStep(step - 1);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ── Drawing pages (5 onwards) — handlers are keyed by the drawing's
  // stable id, so removing/renumbering never re-points an edit at the
  // wrong entry. ──
  function updateDrawing(id: string, patch: Partial<RlaDrawing>) {
    setState((s) => ({
      ...s,
      drawings: s.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    }));
  }

  async function addDrawing() {
    if (!report || !editable) return;
    const seq = state.drawings.length + 1;
    // (wizard page numbering: 2 fixed pages + one page per drawing)
    const entry: RlaDrawing = {
      id: `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
      heading: `Drawing ${seq}`,
      caption: "",
      imagePath: null,
      enabled: true,
    };
    const nextDrawings = [...state.drawings, entry];
    setState((s) => ({ ...s, drawings: nextDrawings }));
    setStep(drawingStart + seq - 1); // the new page becomes the wizard's last drawing page
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
    // Persist the NEW array explicitly — the plain saveAll would send the
    // render-time closure snapshot without the appended drawing.
    await saveAll(false, { ...state, drawings: nextDrawings });
  }

  /** Excluding a drawing keeps its data and file; the drawing's wizard page
      disappears and auto-named headings that follow are renumbered (custom
      headings are never touched). */
  function removeDrawing(id: string) {
    setState((s) => ({
      ...s,
      drawings: renumberRlaDrawings(
        s.drawings.map((d) => (d.id === id ? { ...d, enabled: false } : d)),
      ),
    }));
  }

  function restoreDrawing(id: string) {
    setState((s) => ({
      ...s,
      drawings: renumberRlaDrawings(
        s.drawings.map((d) => (d.id === id ? { ...d, enabled: true } : d)),
      ),
    }));
  }

  async function uploadDrawingImage(id: string, file: File) {
    if (!report) return;
    const drawing = state.drawings.find((d) => d.id === id);
    if (!drawing) return;
    setDrawingBusy(id);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "drawing");
      // Replace semantics: the previous stored file is deleted server-side.
      if (drawing.imagePath) form.append("replacePath", drawing.imagePath);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      updateDrawing(id, { imagePath: res.path });
      setImgBust((b) => b + 1);
      toast.success("Drawing uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drawing upload failed.");
    } finally {
      setDrawingBusy(null);
    }
  }

  async function clearDrawingImage(id: string) {
    if (!report) return;
    const drawing = state.drawings.find((d) => d.id === id);
    if (!drawing) return;
    setDrawingBusy(id);
    try {
      if (drawing.imagePath) {
        await apiFetch(
          `/api/rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(drawing.imagePath)}`,
          { method: "DELETE" },
        );
      }
      updateDrawing(id, { imagePath: null });
      toast.success("Drawing removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the drawing.");
    } finally {
      setDrawingBusy(null);
    }
  }

  // ── Pipe Sizes and Thicknesses (client workbook) ── serial numbers are
  // the row position (auto-renumbered); the wall thickness auto-fills from
  // the reference chart whenever the size or schedule changes and stays
  // blank + manually enterable when the combination is not tabulated.
  const newLocalId = (prefix: string): string =>
    `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

  /** Generate / trim the rows to EXACTLY the requested count. */
  function setPipeRowCount(count: number) {
    if (!editable) return;
    const n = Math.max(0, Math.min(100, Math.floor(count) || 0));
    setState((s) => {
      const rows = [...s.pipeSizes.rows];
      while (rows.length < n) rows.push(emptyPipeSizeRow(newLocalId("ps")));
      if (rows.length > n) rows.length = n;
      return {
        ...s,
        pipeSizes: { ...s.pipeSizes, rows },
        // Keep the calculation tables' schedule columns in step with the
        // pipe rows (non-destructive — manual columns are never touched).
        remainingLife: { ...s.remainingLife, blocks: syncBlocksFromPipeRows(rows, s.remainingLife.blocks) },
      };
    });
  }

  function addPipeRow() {
    if (!editable) return;
    setState((s) => ({
      ...s,
      pipeSizes: { ...s.pipeSizes, rows: [...s.pipeSizes.rows, emptyPipeSizeRow(newLocalId("ps"))] },
    }));
  }

  function deletePipeRow(id: string) {
    if (!editable) return;
    // The remaining rows keep their stable ids and renumber automatically
    // (the serial column is the row's position, never stored data).
    setState((s) => {
      const rows = s.pipeSizes.rows.filter((r) => r.id !== id);
      return {
        ...s,
        pipeSizes: { ...s.pipeSizes, rows },
        remainingLife: { ...s.remainingLife, blocks: syncBlocksFromPipeRows(rows, s.remainingLife.blocks) },
      };
    });
  }

  function updatePipeRow(id: string, patch: Partial<RlaPipeSizeRow>) {
    if (!editable) return;
    setState((s) => {
      const rows = s.pipeSizes.rows.map((r) => {
        if (r.id !== id) return r;
        const next = { ...r, ...patch };
        // Selection changed → re-fetch the nominal wall thickness for the
        // NEW combination (a miss leaves the cell blank for manual entry;
        // a hit fills the chart value — never an invented number).
        if (patch.pipeSize !== undefined || patch.schedule !== undefined) {
          const wall = lookupPipeWallMm(next.pipeSize, next.schedule);
          next.wallThickness = wall !== null ? String(wall) : "";
        }
        return next;
      });
      return {
        ...s,
        pipeSizes: { ...s.pipeSizes, rows },
        // The calculation tables pick up the changed schedule automatically:
        // pristine auto-fetched columns follow the table, manual columns stay.
        remainingLife: { ...s.remainingLife, blocks: syncBlocksFromPipeRows(rows, s.remainingLife.blocks) },
      };
    });
  }

  // ── Remaining Life Calculation (client workbook "10 Inch" sheet) ── five
  // three-entry blocks initially; each entry computes t / tm / CR (LT, ST,
  // governing) / remaining life / ½ life live from the workbook formulas.
  function updateRlBlock(blockId: string, patch: Partial<Pick<RlaRlBlock, "groupHeading">>) {
    if (!editable) return;
    setState((s) => ({
      ...s,
      remainingLife: {
        ...s.remainingLife,
        blocks: s.remainingLife.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
      },
    }));
  }

  function updateRlEntry(blockId: string, entryId: string, patch: Partial<RlaRlEntry>) {
    if (!editable) return;
    setState((s) => ({
      ...s,
      remainingLife: {
        ...s.remainingLife,
        blocks: s.remainingLife.blocks.map((b) =>
          b.id !== blockId
            ? b
            : {
                ...b,
                entries: b.entries.map((e) => {
                  if (e.id !== entryId) return e;
                  const next = { ...e, ...patch };
                  if (patch.scheduleId !== undefined) {
                    const parsed = parseScheduleId(patch.scheduleId);
                    if (parsed) {
                      // Size + schedule recognised → auto-fetch the nominal
                      // wall thickness (Design Thickness) and the Outside
                      // Diameter from the reference chart; a miss leaves the
                      // cell blank for manual entry.
                      const wall = lookupPipeWallMm(parsed.size, parsed.schedule);
                      const od = lookupPipeOdMm(parsed.size);
                      next.designThickness = wall !== null ? String(wall) : "";
                      next.outsideDiameter = od !== null ? String(od) : "";
                      next.autoKey = patch.scheduleId;
                    } else if (e.autoKey && e.autoKey !== patch.scheduleId) {
                      // The previous values were lookup results for another
                      // schedule text — clear them instead of showing stale
                      // numbers. Manual entries (autoKey empty) survive.
                      next.designThickness = "";
                      next.outsideDiameter = "";
                      next.autoKey = "";
                    }
                  }
                  return next;
                }),
              },
        ),
      },
    }));
  }

  function addRlBlock() {
    if (!editable) return;
    setState((s) => ({
      ...s,
      remainingLife: { ...s.remainingLife, blocks: [...s.remainingLife.blocks, emptyRlBlock(newLocalId("rlb"))] },
    }));
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** Generate / trim the schedule COLUMNS of one calculation table to
      EXACTLY the requested count (1 … PIPING_MAX_SCHEDULES). Each column
      keeps its own schedule designation, MOC and parameter values; a
      trimmed column is removed with its values (the count input states the
      exact number the user wants). */
  function setRlScheduleCount(blockId: string, count: number) {
    if (!editable) return;
    const n = Math.max(1, Math.min(PIPING_MAX_SCHEDULES, Math.floor(count) || PIPING_DEFAULT_SCHEDULES));
    setState((s) => ({
      ...s,
      remainingLife: {
        ...s.remainingLife,
        blocks: s.remainingLife.blocks.map((b) => {
          if (b.id !== blockId) return b;
          const entries = [...b.entries];
          while (entries.length < n) entries.push(emptyRlEntry(newLocalId("rle")));
          if (entries.length > n) entries.length = n;
          return { ...b, entries };
        }),
      },
    }));
  }

  /** Delete ONE schedule column (keeps the other columns and their values;
      the remaining columns renumber automatically — notations are shown by
      position, never stored as data). */
  function deleteRlScheduleColumn(blockId: string, entryId: string) {
    if (!editable) return;
    setState((s) => ({
      ...s,
      remainingLife: {
        ...s.remainingLife,
        blocks: s.remainingLife.blocks.map((b) => {
          if (b.id !== blockId) return b;
          const entries = b.entries.filter((e) => e.id !== entryId);
          if (entries.length === 0) entries.push(emptyRlEntry(newLocalId("rle")));
          return { ...b, entries };
        }),
      },
    }));
  }

  // ── Automatic schedule sync from the Pipe Sizes and Thicknesses table ──
  // The Pipe Sizes table is the calculation tables' upstream source: every
  // row that carries BOTH a pipe size and a schedule becomes one schedule
  // column of each calculation table, in row order, pre-filled with its
  // schedule designation, nominal wall thickness (Design Thickness) and the
  // chart's Outside Diameter — the user never re-types information the
  // earlier table already holds.
  //
  // NON-DESTRUCTIVE RULES (user data always wins):
  //   • an EMPTY column takes the table's values;
  //   • a column whose values are still the pristine auto-fetched lookup for
  //     its own schedule designation (autoKey === scheduleId and the wall /
  //     OD cells still equal the chart values, or are blank) is updated to
  //     the new table row;
  //   • a column the user typed or customised by hand (manual schedule text,
  //     edited thickness / OD, an entered MOC) is NEVER overwritten;
  //   • extra columns beyond the number of pipe rows are kept;
  //   • removing a pipe row never deletes a schedule column.
  function rlColumnIsSyncable(e: RlaRlEntry): boolean {
    if (!e.scheduleId.trim()) return true; // unused column
    if (!e.autoKey || e.autoKey !== e.scheduleId.trim()) return false; // manual text
    const p = parseScheduleId(e.scheduleId);
    const w = p ? lookupPipeWallMm(p.size, p.schedule) : null;
    const o = p ? lookupPipeOdMm(p.size) : null;
    const wPristine =
      e.designThickness.trim() === "" ||
      (w !== null && e.designThickness.trim() === String(w)) ||
      w === null;
    const oPristine =
      e.outsideDiameter.trim() === "" ||
      (o !== null && e.outsideDiameter.trim() === String(o)) ||
      o === null;
    return wPristine && oPristine;
  }

  /** Pure sync — derives the updated blocks from the given pipe rows. */
  function syncBlocksFromPipeRows(rows: RlaPipeSizeRow[], blocks: RlaRlBlock[]): RlaRlBlock[] {
    const sources = rows
      .filter((r) => r.pipeSize.trim() && r.schedule.trim())
      .map((r) => `${r.pipeSize.trim()}-Sch.${r.schedule.trim()}`);
    if (!sources.length) return blocks;
    return blocks.map((b) => {
      const entries = [...b.entries];
      sources.slice(0, PIPING_MAX_SCHEDULES).forEach((sid, i) => {
        const parsed = parseScheduleId(sid);
        const wall = parsed ? lookupPipeWallMm(parsed.size, parsed.schedule) : null;
        const od = parsed ? lookupPipeOdMm(parsed.size) : null;
        const design = wall !== null ? String(wall) : "";
        const outside = od !== null ? String(od) : "";
        const cur = entries[i];
        if (!cur) {
          entries[i] = {
            ...emptyRlEntry(`${b.id}-sync${i + 1}-${newLocalId("rle")}`),
            scheduleId: sid,
            designThickness: design,
            outsideDiameter: outside,
            autoKey: sid,
          };
          return;
        }
        if (!rlColumnIsSyncable(cur)) return;
        entries[i] = { ...cur, scheduleId: sid, designThickness: design, outsideDiameter: outside, autoKey: sid };
      });
      return { ...b, entries };
    });
  }

  /** Sync ONE calculation table (per-table button) or ALL of them. */
  function syncRlFromPipeRows(blockId?: string) {
    if (!editable) return;
    setState((s) => ({
      ...s,
      remainingLife: {
        ...s.remainingLife,
        blocks: s.remainingLife.blocks.map((b) =>
          !blockId || b.id === blockId ? syncBlocksFromPipeRows(s.pipeSizes.rows, [b])[0] : b,
        ),
      },
    }));
    toast.success("Schedule columns synced from the Pipe Sizes table — manually entered columns were preserved");
  }

  // ── Pipeline Corroded Portion – Instrumental Drawing and Photograph ──
  // "Number of Drawings" generates / trims the entries to exactly the
  // requested number; each entry keeps its own drawing page and its own
  // photograph collection.
  function setCorrodedDrawingCount(count: number) {
    if (!editable) return;
    const n = Math.max(0, Math.min(50, Math.floor(count) || 0));
    setState((s) => {
      const drawings = [...s.corrodedPortion.drawings];
      while (drawings.length < n) {
        drawings.push(emptyCorrodedDrawing(newLocalId("cd"), `Drawing ${drawings.length + 1}`));
      }
      if (drawings.length > n) drawings.length = n;
      return {
        ...s,
        corrodedPortion: { ...s.corrodedPortion, drawings: renumberRlaCorrodedDrawings(drawings) },
      };
    });
  }

  function addCorrodedDrawing() {
    if (!editable) return;
    setState((s) => ({
      ...s,
      corrodedPortion: {
        ...s.corrodedPortion,
        drawings: renumberRlaCorrodedDrawings([
          ...s.corrodedPortion.drawings,
          emptyCorrodedDrawing(newLocalId("cd"), `Drawing ${s.corrodedPortion.drawings.length + 1}`),
        ]),
      },
    }));
  }

  /** Removing a corroded drawing EXCLUDES it (data + files kept, restorable
      from the Removed sections panel) and renumbers the auto-named entries
      that follow — the same contract as the Equipment Drawing pages. */
  function removeCorrodedDrawing(id: string) {
    if (!editable) return;
    setState((s) => ({
      ...s,
      corrodedPortion: {
        ...s.corrodedPortion,
        drawings: renumberRlaCorrodedDrawings(
          s.corrodedPortion.drawings.map((d) => (d.id === id ? { ...d, enabled: false } : d)),
        ),
      },
    }));
  }

  function updateCorrodedDrawing(id: string, patch: Partial<RlaCorrodedDrawing>) {
    if (!editable) return;
    setState((s) => ({
      ...s,
      corrodedPortion: {
        ...s.corrodedPortion,
        drawings: s.corrodedPortion.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d)),
      },
    }));
  }

  async function uploadCorrodedImage(drawingId: string, file: File) {
    if (!report || !editable) return;
    const drawing = state.corrodedPortion.drawings.find((d) => d.id === drawingId);
    if (!drawing) return;
    setCorrodedBusy(drawingId);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "drawing");
      if (drawing.imagePath) form.append("replacePath", drawing.imagePath);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      updateCorrodedDrawing(drawingId, { imagePath: res.path });
      setImgBust((b) => b + 1);
      toast.success("Drawing uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drawing upload failed.");
    } finally {
      setCorrodedBusy(null);
    }
  }

  async function clearCorrodedImage(drawingId: string) {
    if (!report || !editable) return;
    const drawing = state.corrodedPortion.drawings.find((d) => d.id === drawingId);
    if (!drawing) return;
    setCorrodedBusy(drawingId);
    try {
      if (drawing.imagePath) {
        await apiFetch(
          `/api/rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(drawing.imagePath)}`,
          { method: "DELETE" },
        );
      }
      updateCorrodedDrawing(drawingId, { imagePath: null });
      toast.success("Drawing removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the drawing.");
    } finally {
      setCorrodedBusy(null);
    }
  }

  function updateCorrodedPhoto(drawingId: string, photoId: string, patch: Partial<RlaCorrodedPhoto>) {
    if (!editable) return;
    setState((s) => ({
      ...s,
      corrodedPortion: {
        ...s.corrodedPortion,
        drawings: s.corrodedPortion.drawings.map((d) =>
          d.id !== drawingId
            ? d
            : { ...d, photos: d.photos.map((p) => (p.id === photoId ? { ...p, ...patch } : p)) },
        ),
      },
    }));
  }

  async function uploadCorrodedPhoto(drawingId: string, photo: RlaCorrodedPhoto | null, file: File) {
    if (!report || !editable) return;
    const drawing = state.corrodedPortion.drawings.find((d) => d.id === drawingId);
    if (!drawing) return;
    const busyKey = `${drawingId}:${photo?.id ?? "new"}`;
    setCorrodedBusy(busyKey);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "photo");
      if (photo?.path) form.append("replacePath", photo.path);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      let nextDrawings: RlaCorrodedDrawing[];
      if (photo) {
        nextDrawings = state.corrodedPortion.drawings.map((d) =>
          d.id !== drawingId
            ? d
            : { ...d, photos: d.photos.map((p) => (p.id === photo.id ? { ...p, path: res.path } : p)) },
        );
      } else {
        nextDrawings = state.corrodedPortion.drawings.map((d) =>
          d.id !== drawingId
            ? d
            : {
                ...d,
                photos: [
                  ...d.photos,
                  { id: newLocalId("cp"), path: res.path, caption: "", enabled: true },
                ],
              },
        );
      }
      setState((s0) => ({ ...s0, corrodedPortion: { ...s0.corrodedPortion, drawings: nextDrawings } }));
      setImgBust((b) => b + 1);
      toast.success(photo ? "Photograph replaced" : "Photograph added");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photograph upload failed.");
    } finally {
      setCorrodedBusy(null);
    }
  }

  async function removeCorrodedPhoto(drawingId: string, photo: RlaCorrodedPhoto) {
    if (!report || !editable) return;
    setCorrodedBusy(`${drawingId}:${photo.id}`);
    try {
      await apiFetch(
        `/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(photo.path)}`,
        { method: "DELETE" },
      );
      setState((s) => ({
        ...s,
        corrodedPortion: {
          ...s.corrodedPortion,
          drawings: s.corrodedPortion.drawings.map((d) =>
            d.id !== drawingId ? d : { ...d, photos: d.photos.filter((p) => p.id !== photo.id) },
          ),
        },
      }));
      toast.success("Photograph removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the photograph.");
    } finally {
      setCorrodedBusy(null);
    }
  }

  // ── RLA calculation wiring ──
  // The engine is pure and runs live on every keystroke (client + PDF share
  // the exact same code path — the report can never disagree with the
  // editor). Incomplete inputs surface as validation messages, never as
  // assumed numbers.
  const calcResult = useMemo(
    () => computeRla(state.calc, report?.inspectionDate ?? ""),
    [state.calc, report?.inspectionDate],
  );

  // Rows shown by the nozzle sections (client request): the saved records,
  // or one default entry when the report has no nozzles yet — the section
  // is never empty. The default row is virtual: it only becomes a persisted
  // record when the engineer edits it, so refreshes never duplicate rows.
  const nozzleRows: RlaNozzleInput[] = state.calc.nozzles.length > 0
    ? state.calc.nozzles
    : [emptyNozzleRow(VIRTUAL_NOZZLE_ID, "N1")];

  // Next inspection due (Shell, client request): ½ remaining life capped at
  // 10 years from the inspection date, displayed as "November 2034". The
  // approved Month/Year override takes precedence in the UI.
  const shellNextDue = useMemo(() => {
    const half = calcResult.shell?.halfLife ?? null;
    if (half === null || half <= 0 || !report?.inspectionDate) return null;
    const base = new Date(report.inspectionDate);
    if (Number.isNaN(base.getTime())) return null;
    const due = new Date(base.getTime() + Math.min(half, 10) * 365.25 * 86_400_000);
    return {
      label: `${RLA_MONTHS[due.getUTCMonth()]} ${due.getUTCFullYear()}`,
      basis: "½ Remaining life (max 10 years) from the inspection date — API 510",
    };
  }, [calcResult.shell, report?.inspectionDate]);

  // ── Continuous automatic saving (client request) ── every change in the
  // calculation screen persists after a short debounce — Save is no longer
  // the only way to save. "Saved" shows only after the database confirmed
  // the PUT; a failure keeps every entry and offers an unobtrusive retry.
  // The dirty-check against the last-saved snapshot prevents extra writes.
  // NOTE: these hooks live ABOVE the `if (!report)` early return so the
  // hook order stays identical whether or not a report is open.
  const [autoSaveStatus, setAutoSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const autoSavedJsonRef = useRef<string>("");
  const autoLoadedRef = useRef(false);
  const [autoRetryTick, setAutoRetryTick] = useState(0);
  useEffect(() => {
    if (!autoLoadedRef.current || !report) return;
    const editableNow = ["Draft", "Returned for Revision", "Changes Pending Review"].includes(report.status);
    if (!editableNow) return;
    const json = JSON.stringify(state);
    if (json === autoSavedJsonRef.current) return;
    // GLOBAL CORRECTION: crash backup — the exact state is written to
    // localStorage on EVERY change (synchronously, before the debounced
    // network save), so a power cut / crash / offline period can never
    // silently discard entered values. Removed once the server confirmed.
    try {
      window.localStorage.setItem(
        `aruntech:autosave:rla:${report.id}`,
        JSON.stringify({ snapshot: json, ts: Date.now() }),
      );
    } catch { /* quota / private mode — best-effort only */ }
    const timer = setTimeout(async () => {
      setAutoSaveStatus("saving");
      try {
        const res = await fetch(`/api/rla/${report.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          // providerId travels with every autosave so the selected provider
          // (and its cover logo) is never lost between saves.
          body: JSON.stringify({ formState: state, providerId }),
        });
        if (!res.ok) throw new Error(`auto-save failed (${res.status})`);
        autoSavedJsonRef.current = json;
        setAutoSaveStatus("saved");
        try { window.localStorage.removeItem(`aruntech:autosave:rla:${report.id}`); } catch { /* ignore */ }
      } catch {
        // Entered data stays in state (and in the local backup) — retried
        // automatically below / on reconnect, or via the Retry button.
        setAutoSaveStatus("error");
      }
    }, 1200);
    return () => clearTimeout(timer);
  }, [state, autoRetryTick, report]);
  // GLOBAL CORRECTION: offline queueing — while a save has failed, retry
  // automatically every 8 s and immediately when the connection returns.
  useEffect(() => {
    if (autoSaveStatus !== "error" || !report) return;
    const t = setTimeout(() => setAutoRetryTick((x) => x + 1), 8000);
    const onOnline = () => setAutoRetryTick((x) => x + 1);
    window.addEventListener("online", onOnline);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", onOnline);
    };
  }, [autoSaveStatus, autoRetryTick, report]);
  function retryAutoSave() { setAutoRetryTick((t) => t + 1); }

  // ── Pipe Sizes & Thicknesses: ONE editable row appears automatically the
  //    moment the section is opened — serial number 1 is populated and the
  //    user can type immediately (never forced to click Add Row just to
  //    create the first entry). Extra rows come from Add Row / Number of
  //    Rows; rows renumber automatically after a deletion. ──
  useEffect(() => {
    if (!autoLoadedRef.current || !report) return;
    if (!["Draft", "Returned for Revision", "Changes Pending Review"].includes(report.status)) return;
    const pages = rlaWizardPages(state.drawings.filter((d) => d.enabled).length);
    const page = pages[Math.min(step, pages.length) - 1];
    if (!page || page.label !== "Pipe Sizes & Thicknesses") return;
    setState((s) => {
      if (!s.pipeSizes.enabled || s.pipeSizes.rows.length > 0) return s;
      return {
        ...s,
        pipeSizes: {
          ...s.pipeSizes,
          rows: [emptyPipeSizeRow(`ps${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`)],
        },
      };
    });
  }, [step, report, state.drawings]);


  function patchCalc(patch: Partial<RlaCalcInput>) {
    setState((s0) => {
      const calc: RlaCalcInput = { ...s0.calc, ...patch };
      // Automatic Initial Thickness (client request): the shell design
      // thickness populates the Long-Term "t initial" — never entered
      // twice, and it follows the design value whenever it changes.
      if (patch.shellDesignThicknessMm !== undefined) {
        calc.readingsShell = { ...s0.calc.readingsShell, tInitial: patch.shellDesignThicknessMm };
      }
      return { ...s0, calc };
    });
  }

  function patchCalcReadings(key: "readingsShell" | "readingsDish", patch: Partial<RlaCalcInput["readingsShell"]>) {
    setState((s0) => ({ ...s0, calc: { ...s0.calc, [key]: { ...s0.calc[key], ...patch } } }));
  }

  async function patchNozzle(id: string, patch: Partial<RlaNozzleInput>) {
    // The default (virtual) row becomes a real, persisted record on the
    // first edit — opening/refreshing the section alone never writes one.
    if (id === VIRTUAL_NOZZLE_ID && state.calc.nozzles.length === 0) {
      const entry: RlaNozzleInput = {
        ...emptyNozzleRow(`n${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, "N1"),
        ...patch,
      };
      const next = [entry];
      setState((s0) => ({ ...s0, calc: { ...s0.calc, nozzles: next } }));
      await saveAll(false, { ...state, calc: { ...state.calc, nozzles: next } });
      return;
    }
    setState((s0) => ({
      ...s0,
      calc: { ...s0.calc, nozzles: s0.calc.nozzles.map((n) => (n.id === id ? { ...n, ...patch } : n)) },
    }));
  }

  async function patchNozzleReadings(id: string, patch: Partial<RlaNozzleInput["readings"]>) {
    // Same default-row materialization as patchNozzle above.
    if (id === VIRTUAL_NOZZLE_ID && state.calc.nozzles.length === 0) {
      const entry = emptyNozzleRow(`n${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, "N1");
      entry.readings = { ...entry.readings, ...patch };
      const next = [entry];
      setState((s0) => ({ ...s0, calc: { ...s0.calc, nozzles: next } }));
      await saveAll(false, { ...state, calc: { ...state.calc, nozzles: next } });
      return;
    }
    setState((s0) => ({
      ...s0,
      calc: {
        ...s0.calc,
        nozzles: s0.calc.nozzles.map((n) =>
          n.id === id ? { ...n, readings: { ...n.readings, ...patch } } : n,
        ),
      },
    }));
  }

  async function removeNozzle(id: string) {
    const next = state.calc.nozzles.filter((n) => n.id !== id);
    setState((s0) => ({ ...s0, calc: { ...s0.calc, nozzles: next } }));
    await saveAll(false, { ...state, calc: { ...state.calc, nozzles: next } });
  }

  // ── Inspection photographs (page 5) — add / replace / remove / caption /
  // reorder. Files upload through the photo kind (pass-through store); the
  // entry metadata persists with formState like the drawings. ──
  async function uploadPhoto(photo: RlaPhoto | null, file: File) {
    if (!report) return;
    const busyKey = photo?.id ?? "new";
    setPhotoBusy(busyKey);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "photo");
      if (photo?.path) form.append("replacePath", photo.path);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      if (photo) {
        const next = state.photos.map((ph) => (ph.id === photo.id ? { ...ph, path: res.path } : ph));
        setState((s0) => ({ ...s0, photos: next }));
        await saveAll(false, { ...state, photos: next });
      } else {
        const entry: RlaPhoto = {
          id: `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
          path: res.path,
          caption: "",
          enabled: true,
        };
        const next = [...state.photos, entry];
        setState((s0) => ({ ...s0, photos: next }));
        await saveAll(false, { ...state, photos: next });
      }
      setImgBust((b) => b + 1);
      toast.success(photo ? "Photograph replaced" : "Photograph added");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photograph upload failed.");
    } finally {
      setPhotoBusy(null);
    }
  }

  async function removePhoto(photo: RlaPhoto) {
    if (!report) return;
    setPhotoBusy(photo.id);
    try {
      await apiFetch(
        `/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(photo.path)}`,
        { method: "DELETE" },
      );
      const next = state.photos.filter((ph) => ph.id !== photo.id);
      setState((s0) => ({ ...s0, photos: next }));
      await saveAll(false, { ...state, photos: next });
      toast.success("Photograph removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the photograph.");
    } finally {
      setPhotoBusy(null);
    }
  }

  function movePhoto(id: string, dir: -1 | 1) {
    const idx = state.photos.findIndex((ph) => ph.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= state.photos.length) return;
    const next = [...state.photos];
    [next[idx], next[target]] = [next[target], next[idx]];
    setState((s0) => ({ ...s0, photos: next }));
    void saveAll(false, { ...state, photos: next });
  }

  // ── Certificates (the RLA Tank-style certificate section) ──
  // upload / replace / remove. Files go through the module's upload
  // endpoint (kind "certificate" — PDF / PNG / JPG up to 50 MB, the same
  // accepted formats the Tank RLA certificate zones allow); the metadata
  // row is persisted as COMPLETE STRUCTURED DATA inside formState.
  // certificates through the normal save round-trip (never screen state).
  // Re-numbering per category happens on every change, so removals leave
  // no gaps and the printed order matches the editor's list.
  async function uploadCertificate(
    category: "EQUIPMENT" | "PERSONNEL",
    titlePrefix: string | null,
    file: File,
    replaceId?: string,
  ) {
    if (!report) return;
    const busyKey = replaceId ?? "new";
    setCertBusy(busyKey);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "certificate");
      const previous = replaceId ? state.certificates.find((c) => c.id === replaceId) : undefined;
      if (previous?.filePath) form.append("replacePath", previous.filePath);
      const res = await apiFetch<{
        ok: boolean;
        kind: string;
        path: string;
        fileName: string;
        fileExtension: string;
        mimeType: string;
        fileSize: number;
      }>(`/api/rla/${report.id}/upload`, { method: "POST", body: form });
      const baseName = (res.fileName || "certificate").replace(/\.[^.]+$/, "").trim();
      const row: RlaCertificate = {
        id: replaceId ?? `cert${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
        category,
        // The upload-section title drives the PRINTED heading (never the
        // uploaded filename): "NDT Level 3 — <name>" / plain name for
        // Instrument Calibration — the same convention the Tank RLA uses.
        title: titlePrefix ? `${titlePrefix} — ${baseName}` : baseName,
        caption: previous?.caption ?? "",
        fileName: res.fileName,
        filePath: res.path,
        fileExtension: res.fileExtension,
        mimeType: res.mimeType,
        sortOrder: 0,
      };
      setState((s0) => {
        const rows = replaceId
          ? s0.certificates.map((c) => (c.id === replaceId ? { ...row, sortOrder: c.sortOrder } : c))
          : [...s0.certificates, row];
        const seen: Record<string, number> = { EQUIPMENT: 0, PERSONNEL: 0 };
        const next = rows.map((c) => ({ ...c, sortOrder: seen[c.category]++ }));
        void saveAll(false, { ...s0, certificates: next });
        return { ...s0, certificates: next };
      });
      setImgBust((b) => b + 1);
      toast.success(replaceId ? "Certificate replaced" : "Certificate uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Certificate upload failed.");
    } finally {
      setCertBusy(null);
    }
  }

  async function removeCertificate(cert: RlaCertificate) {
    if (!report) return;
    setCertBusy(cert.id);
    setError("");
    try {
      await apiFetch(
        `/api/rla/${report.id}/upload?kind=certificate&path=${encodeURIComponent(cert.filePath)}`,
        { method: "DELETE" },
      );
      const next = state.certificates
        .filter((c) => c.id !== cert.id)
        .map((c, i, arr) => {
          const before = arr.slice(0, i).filter((x) => x.category === c.category).length;
          return { ...c, sortOrder: before };
        });
      setState((s0) => ({ ...s0, certificates: next }));
      await saveAll(false, { ...state, certificates: next });
      toast.success("Certificate removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the certificate.");
    } finally {
      setCertBusy(null);
    }
  }

  function updateCertificateCaption(id: string, caption: string) {
    setState((s0) => ({
      ...s0,
      certificates: s0.certificates.map((c) => (c.id === id ? { ...c, caption } : c)),
    }));
  }

  // ── Corrected body sections (2 Equipment Technical Data · 2.1 Reference
  //    Standard · 2.2 Scope of Inspection · 3 Site Observation) — every
  //    change persists through the same saveAll path as the older sections,
  //    and removing a section only clears its `enabled` flag (data kept). ──

  /** Pure state rewriter for a Site-Observation photo group — used by both
      setState and the saveAll override (same-tick persistence). */
  function withSitePhotos(
    s: RlaFormState,
    group: SitePhotoGroupKey,
    next: RlaPhoto[],
  ): RlaFormState {
    if (group === "av.externalPhotos") {
      return { ...s, siteObservation: { ...s.siteObservation, apiVisual: { ...s.siteObservation.apiVisual, externalPhotos: next } } };
    }
    if (group === "av.internalPhotos") {
      return { ...s, siteObservation: { ...s.siteObservation, apiVisual: { ...s.siteObservation.apiVisual, internalPhotos: next } } };
    }
    return {
      ...s,
      siteObservation: {
        ...s.siteObservation,
        [group]: { ...s.siteObservation[group], photos: next },
      },
    };
  }

  function sitePhotos(group: SitePhotoGroupKey): RlaPhoto[] {
    if (group === "av.externalPhotos") return state.siteObservation.apiVisual.externalPhotos;
    if (group === "av.internalPhotos") return state.siteObservation.apiVisual.internalPhotos;
    return state.siteObservation[group].photos;
  }

  function moveSitePhoto(group: SitePhotoGroupKey, id: string, dir: -1 | 1) {
    const list = sitePhotos(group);
    const idx = list.findIndex((ph) => ph.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const next = [...list];
    [next[idx], next[target]] = [next[target], next[idx]];
    setState((s) => withSitePhotos(s, group, next));
    void saveAll(false, withSitePhotos(state, group, next));
  }

  async function uploadSitePhoto(group: SitePhotoGroupKey, entry: RlaPhoto | null, file: File) {
    if (!report) return;
    const busyKey = entry?.id ?? "new";
    setPhotoBusy(busyKey);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "photo");
      if (entry?.path) form.append("replacePath", entry.path);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      const list = sitePhotos(group);
      let next: RlaPhoto[];
      if (entry) {
        next = list.map((ph) => (ph.id === entry.id ? { ...ph, path: res.path } : ph));
      } else {
        next = [
          ...list,
          { id: `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, path: res.path, caption: "", enabled: true },
        ];
      }
      setState((s) => withSitePhotos(s, group, next));
      await saveAll(false, withSitePhotos(state, group, next));
      setImgBust((b) => b + 1);
      toast.success(entry ? "Photograph replaced" : "Photograph added");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photograph upload failed.");
    } finally {
      setPhotoBusy(null);
    }
  }

  async function removeSitePhoto(group: SitePhotoGroupKey, entry: RlaPhoto) {
    if (!report) return;
    setPhotoBusy(entry.id);
    try {
      await apiFetch(
        `/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(entry.path)}`,
        { method: "DELETE" },
      );
      const next = sitePhotos(group).filter((ph) => ph.id !== entry.id);
      setState((s) => withSitePhotos(s, group, next));
      await saveAll(false, withSitePhotos(state, group, next));
      toast.success("Photograph removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the photograph.");
    } finally {
      setPhotoBusy(null);
    }
  }

  // Generic row patches for the new tables — each save round-trips so
  // nothing is lost on navigation or refresh.
  function patchTechRows(rows: RlaTechRow[]) {
    setState((s) => ({ ...s, equipmentTechData: { ...s.equipmentTechData, rows } }));
    void saveAll(false, { ...state, equipmentTechData: { ...state.equipmentTechData, rows } });
  }

  function patchRefStandards(next: { rows: RlaRefStdRow[]; removed: RlaRefStdRow[] }) {
    setState((s) => ({ ...s, referenceStandards: { ...s.referenceStandards, ...next } }));
    void saveAll(false, { ...state, referenceStandards: { ...state.referenceStandards, ...next } });
  }

  function patchScopeRows(rows: RlaScopeRow[]) {
    setState((s) => ({ ...s, scopeOfInspection: { ...s.scopeOfInspection, rows } }));
    void saveAll(false, { ...state, scopeOfInspection: { ...state.scopeOfInspection, rows } });
  }

  function patchScopeText(value: string) {
    setState((s) => ({ ...s, scopeOfInspection: { ...s.scopeOfInspection, text: { ...s.scopeOfInspection.text, value } } }));
  }

  type MethodGroupKey = "utThickness" | "weldScan" | "mpt" | "dpt" | "hardness";

  function patchMethod(
    key: MethodGroupKey,
    patch: Partial<RlaFormState["siteObservation"]["utThickness"]>,
  ) {
    setState((s) => ({
      ...s,
      siteObservation: {
        ...s.siteObservation,
        [key]: { ...s.siteObservation[key], ...patch },
      },
    }));
  }

  function patchApiVisual(patch: Partial<RlaFormState["siteObservation"]["apiVisual"]>) {
    setState((s) => ({
      ...s,
      siteObservation: { ...s.siteObservation, apiVisual: { ...s.siteObservation.apiVisual, ...patch } },
    }));
  }

  // Photo-group keys used by the Site Observation subsections.
  type SitePhotoGroupKey =
    | "av.externalPhotos"
    | "av.internalPhotos"
    | "utThickness"
    | "weldScan"
    | "mpt"
    | "dpt"
    | "hardness";

  // ── Table of Contents estimate (editor preview of PDF page 2+) ──
  // Numbers and titles come from the SAME section plan the exported PDF
  // prints (buildRlaSectionPlan) — the index can never disagree with the
  // report body. Page numbers here are a realistic ESTIMATE (multi-page
  // index included); the exported PDF computes them EXACTLY with its
  // multi-pass layout. Sections without content stay hidden, exactly like
  // the PDF.
  function estimateToc(): Array<{ num: string; title: string; page: number }> {
    const LINES_PER_PAGE = 44; // ≈ printable height / (12pt × 1.28)
    const charsPerLine = 90;
    const estLines = (value: string): number => {
      const segs = parseRich(value);
      const text = segs ? segs.map((s) => s.t).join("") : value;
      if (!text.trim()) return 0;
      return text.split("\n").reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
    };
    const groupCount = (list: Array<{ enabled: boolean; path: string }>): number =>
      list.filter((p) => p.enabled && p.path).length;
    const drawingCount = state.drawings.filter((d) => d.enabled && d.imagePath).length;
    const so = state.siteObservation;
    const av = so.apiVisual;
    const plan = buildRlaSectionPlan(state);
    // Reserve the index pages first (fixed row heights, ~21 entries per
    // page) — the PDF does the same reservation, so the estimates line up.
    const tocPages = Math.max(1, Math.ceil(plan.length / 21));
    let pageNo = 1 + tocPages; // cover + reserved index pages
    let used = Number.POSITIVE_INFINITY; // forces the first section onto a fresh page
    const place = (lines: number): number => {
      if (used + lines > LINES_PER_PAGE) {
        pageNo += 1;
        used = 0;
      }
      used += lines;
      return pageNo;
    };
    const out: Array<{ num: string; title: string; page: number }> = [];
    for (const e of plan) {
      let lines = 2;
      switch (e.key) {
        case "drawing":
          // One page per drawing; the entry points at the first one.
          lines = Math.max(1, drawingCount) * 38;
          break;
        case "techData": lines = 26; break;
        case "refStandard": lines = state.referenceStandards.rows.length + 3; break;
        case "scope": lines = estLines(state.scopeOfInspection.text.value) + state.scopeOfInspection.rows.length + 3; break;
        case "siteObservation": lines = 3; break;
        case "apiVisual": lines = 2; break;
        case "av.external": lines = estLines(av.external.value) + 2; break;
        case "av.externalPhotos": lines = Math.max(1, groupCount(av.externalPhotos)) * 38; break;
        case "av.internal": lines = estLines(av.internal.value) + 2; break;
        case "av.internalPhotos": lines = Math.max(1, groupCount(av.internalPhotos)) * 38; break;
        case "ut.readings": lines = so.utThickness.readings.length + estLines(so.utThickness.narrative.value) + 3; break;
        case "ut.photos": lines = Math.max(1, groupCount(so.utThickness.photos)) * 38; break;
        case "weld.params": lines = so.weldScan.parameters.length + 3; break;
        case "weld.details": lines = so.weldScan.details.length + estLines(so.weldScan.narrative.value) + 3; break;
        case "weld.photos": lines = Math.max(1, groupCount(so.weldScan.photos)) * 38; break;
        case "mpt.params": lines = so.mpt.parameters.length + 3; break;
        case "mpt.details": lines = estLines(so.mpt.narrative.value) + estLines(so.mpt.results.value) + 3; break;
        case "mpt.photos": lines = Math.max(1, groupCount(so.mpt.photos)) * 38; break;
        case "dpt.params": lines = so.dpt.parameters.length + 3; break;
        case "dpt.details": lines = estLines(so.dpt.narrative.value) + estLines(so.dpt.results.value) + 3; break;
        case "dpt.photos": lines = Math.max(1, groupCount(so.dpt.photos)) * 38; break;
        case "hardness.params": lines = so.hardness.parameters.length + 3; break;
        case "hardness.details": lines = so.hardness.hardnessReadings.length + estLines(so.hardness.acceptance.value) + 3; break;
        case "hardness.photos": lines = Math.max(1, groupCount(so.hardness.photos)) * 38; break;
        case "result": lines = estLines(state.result.value) + 2; break;
        case "observationSummary": lines = estLines(state.observationSummary.value) + 2; break;
        case "rlSummary": lines = 3; break;
        case "remanentLifeCalculation": lines = 34; break; // own fresh page + tables
        case "photos": lines = Math.max(1, groupCount(state.photos)) * 38; break;
        default: lines = 6; break; // calc sub-tables
      }
      out.push({ num: e.num, title: e.title, page: place(lines) });
    }
    return out;
  }

  async function exportPdf() {
    if (!report) return;
    try {
      const res = await apiFetch<Blob>(`/api/rla/${report.id}/pdf`);
      const url = URL.createObjectURL(res);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "PDF export failed.");
    }
  }

  // ── STEP 1: create ──
  if (!report) {
    const newClient = clients.find((c) => c.id === newClientId) ?? null;
    const newProvider = providers.find((p) => p.id === newProviderId) ?? null;
    return (
      <div className="space-y-6">
        {/* DYNAMIC logo banner — the selected provider's logo LEFT and the
            selected client's logo RIGHT, each appearing only after its
            selection (never a default or unrelated logo). The same sources
            the PDF / Word covers print. */}
        <RlaDynamicLogosHeader provider={newProvider} client={newClient} />
        <div>
          <Button variant="ghost" size="sm" onClick={() => { setView(selectedRlaReportId ? "rla-report-detail" : "pipeline-reports"); }}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back
          </Button>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">New RLA Report — First Page</h1>
          <p className="text-sm text-muted-foreground">
            Remaining Life Assessment (fifth module). The report number cannot be changed later
            without editing the report.
          </p>
        </div>
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        <Card>
          <CardHeader><CardTitle>Report identification</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Client *</Label>
              <Select value={newClientId} onValueChange={setNewClientId}>
                <SelectTrigger><SelectValue placeholder="Select client" /></SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Provider *</Label>
              <Select value={newProviderId} onValueChange={setNewProviderId}>
                <SelectTrigger><SelectValue placeholder="Select inspection provider" /></SelectTrigger>
                <SelectContent>
                  {providers.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">
                The selected provider's logo prints on the report cover (admin-managed in My Dashboard → Provider Management).
              </p>
            </div>
            <div className="space-y-1.5">
              <Label>Report Number *</Label>
              <Input value={newReportNumber} onChange={(e) => setNewReportNumber(e.target.value)}
                placeholder="e.g. RLA/001 — type your own report number" />
            </div>
            <div className="space-y-1.5">
              <Label>Location / Plant / Unit *</Label>
              <SuggestInput field="location" value={newLocation} onChange={(v) => setNewLocation(v)}
                placeholder="e.g. Chennai Plant — Unit 2" />
            </div>
            <div className="space-y-1.5">
              <Label>Inspector Name</Label>
              <SuggestInput field="inspectorName" value={newInspectorName} onChange={(v) => setNewInspectorName(v)}
                placeholder="Defaults to your account name" />
            </div>
            <div className="md:col-span-2 flex justify-end">
              <Button onClick={createReport} disabled={creating}>
                {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Create &amp; Open Editor
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const editable = ["Draft", "Returned for Revision", "Changes Pending Review"].includes(report.status) || false;

  // ── Wizard pages — the PDF follows this exact structure ──
  // 1 Cover · 2 Table of Contents · 3+ one page per Equipment Drawing
  // (report section 1, one drawing per PDF page) · Equipment Technical
  // Data (2) · Site Observation (3) · Result & Summary (4–5) · Remanent
  // Life Calculation (6) · Inspection Photographs (7). Excluded drawings
  // do not occupy a wizard page (their data stays restorable) — the same
  // way they never reach the PDF or the TOC.
  const enabledDrawings = state.drawings.filter((d) => d.enabled);
  const wizardPages = rlaWizardPages(enabledDrawings.length);
  // RLA Tank main-step order: Cover (1) · ToC (2) · API 570 Certification
  // (3) · Result & Summary (4) · Drawing pages (5…) · Equipment Technical
  // Data · Site Observation · the four piping pages · Remanent Life
  // Calculation · Inspection Photographs · Closing Sections · Certificates.
  const apiCertStep = 3;
  const resultStep = 4;
  const drawingStart = 5;
  const techDataStep = drawingStart + enabledDrawings.length;
  const siteObsStep = techDataStep + 1;
  // ── Piping pages (client workbook) — in the exact section order: after
  //    Equipment Technical Data / Site Observation, before the vessel
  //    Remanent Life Calculation page. ──
  const pipeSizesStep = siteObsStep + 1;
  const rlStep = pipeSizesStep + 1;
  const damageStep = rlStep + 1;
  const corrodedStep = damageStep + 1;
  const calcStep = corrodedStep + 1;
  const photosStep = calcStep + 1;
  const closingStep = photosStep + 1;
  const certificatesStep = closingStep + 1;
  // The numbered section plan — the SAME builder the PDF and the Word
  // export use, so the editor headings, the index and the printed report
  // always carry the same numbers. Plain computation (NOT useMemo) — these
  // run below the `!report` early return, so hooks must not appear here.
  const plan = buildRlaSectionPlan(state);
  const planByKey = new Map(plan.map((e) => [e.key, e]));
  const numbered = (key: string, fallback: string): string => {
    const e = planByKey.get(key);
    return e ? `${e.num}. ${e.title}` : fallback;
  };
  // Component rows for the Remanent Life Summary (page 3 + PDF): only
  // components whose required thickness actually computed are listed.
  const summaryRows: Array<{ name: string; nominal: string; actual: string; required: string; rate: string; life: string; half: string }> = [];
  for (const c of [calcResult.shell, calcResult.dish, ...calcResult.nozzles]) {
    if (!c || c.tRequired === null) continue;
    summaryRows.push({
      name: c.name,
      nominal: c.tInitial !== null ? fmt(c.tInitial) : "—",
      actual: fmt(c.tActual),
      required: fmt(c.tRequired),
      rate: fmt(c.rate, 4),
      life: c.remainingLife !== null ? fmt(c.remainingLife, 1) : "—",
      half: c.halfLife !== null ? fmt(c.halfLife, 1) : "—",
    });
  }
  const lastStep = wizardPages.length;
  // A removed drawing shrinks the page list — clamp the visible step so the
  // wizard never shows an empty page (step state itself is kept, so
  // restoring the drawing brings the user right back to it).
  const currentStep = Math.min(step, lastStep);

  // Sections currently excluded (enabled=false) — shown in the restore
  // panel. Removing a section never touches its saved data, so restoring
  // brings back exactly what was typed.
  const removedSections: Array<{ key: string; label: string; restore: () => void }> = [];
  if (!state.apiCert.enabled) {
    removedSections.push({
      key: "apiCert",
      label: RLA_BODY_TITLES.apiCert,
      restore: () => setState((s) => ({ ...s, apiCert: { ...s.apiCert, enabled: true } })),
    });
  }
  if (state.apiCert.enabled && !state.inspectionStatus.enabled) {
    removedSections.push({
      key: "inspectionStatus",
      label: RLA_BODY_TITLES.inspectionStatus,
      restore: () => setState((s) => ({ ...s, inspectionStatus: { ...s.inspectionStatus, enabled: true } })),
    });
  }
  if (!state.closing.referenceDocs.enabled) {
    removedSections.push({
      key: "referenceDocs",
      label: RLA_BODY_TITLES.referenceDocs,
      restore: () => setState((s) => ({ ...s, closing: { ...s.closing, referenceDocs: { ...s.closing.referenceDocs, enabled: true } } })),
    });
  }
  if (!state.closing.scopeOfWork.enabled) {
    removedSections.push({
      key: "scopeOfWork",
      label: RLA_BODY_TITLES.scopeOfWork,
      restore: () => setState((s) => ({ ...s, closing: { ...s.closing, scopeOfWork: { ...s.closing.scopeOfWork, enabled: true } } })),
    });
  }
  if (!state.closing.equipmentUsed.enabled) {
    removedSections.push({
      key: "equipmentUsed",
      label: RLA_BODY_TITLES.equipmentUsed,
      restore: () => setState((s) => ({ ...s, closing: { ...s.closing, equipmentUsed: { ...s.closing.equipmentUsed, enabled: true } } })),
    });
  }
  if (!state.closing.calibrationStandards.enabled) {
    removedSections.push({
      key: "calibrationStandards",
      label: RLA_BODY_TITLES.calibrationStandards,
      restore: () => setState((s) => ({ ...s, closing: { ...s.closing, calibrationStandards: { ...s.closing.calibrationStandards, enabled: true } } })),
    });
  }
  if (!state.result.enabled) {
    removedSections.push({
      key: "result",
      label: RLA_SECTION_TITLES.result,
      restore: () => setState((s) => ({ ...s, result: { ...s.result, enabled: true } })),
    });
  }
  if (!state.observationSummary.enabled) {
    removedSections.push({
      key: "observationSummary",
      label: RLA_SECTION_TITLES.observationSummary,
      restore: () => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, enabled: true } })),
    });
  }
  if (!state.remanentLifeCalculation.enabled) {
    removedSections.push({
      key: "remanentLifeCalculation",
      label: RLA_SECTION_TITLES.remanentLifeCalculation,
      restore: () => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, enabled: true } })),
    });
  }
  // ── Piping sections (removed → restorable, data kept) ──
  if (!state.pipeSizes.enabled) {
    removedSections.push({
      key: "pipeSizes",
      label: RLA_BODY_TITLES.pipeSizes,
      restore: () => setState((s) => ({ ...s, pipeSizes: { ...s.pipeSizes, enabled: true } })),
    });
  }
  if (!state.remainingLife.enabled) {
    removedSections.push({
      key: "remainingLife",
      label: RLA_BODY_TITLES.remainingLife,
      restore: () => setState((s) => ({ ...s, remainingLife: { ...s.remainingLife, enabled: true } })),
    });
  }
  if (!state.potentialDamage.enabled) {
    removedSections.push({
      key: "potentialDamage",
      label: RLA_BODY_TITLES.potentialDamage,
      restore: () => setState((s) => ({ ...s, potentialDamage: { ...s.potentialDamage, enabled: true } })),
    });
  }
  if (!state.corrodedPortion.enabled) {
    removedSections.push({
      key: "corrodedPortion",
      label: RLA_BODY_TITLES.corrodedPortion,
      restore: () => setState((s) => ({ ...s, corrodedPortion: { ...s.corrodedPortion, enabled: true } })),
    });
  }
  for (const d of state.corrodedPortion.drawings) {
    if (!d.enabled) {
      removedSections.push({
        key: `corroded-${d.id}`,
        label: d.heading.trim() || "Corroded Drawing",
        restore: () =>
          setState((s) => ({
            ...s,
            corrodedPortion: {
              ...s.corrodedPortion,
              drawings: renumberRlaCorrodedDrawings(
                s.corrodedPortion.drawings.map((x) => (x.id === d.id ? { ...x, enabled: true } : x)),
              ),
            },
          })),
      });
    }
  }
  for (const key of RLA_CALC_KEYS) {
    if (!state.remanentLifeCalculation.subs[key].enabled) {
      removedSections.push({
        key,
        label: RLA_CALC_LABELS[key],
        restore: () =>
          setState((s) => ({
            ...s,
            remanentLifeCalculation: {
              ...s.remanentLifeCalculation,
              subs: { ...s.remanentLifeCalculation.subs, [key]: { enabled: true } },
            },
          })),
      });
    }
  }
  for (const d of state.drawings) {
    if (!d.enabled) {
      removedSections.push({
        key: d.id,
        label: d.heading.trim() || "Drawing",
        restore: () => restoreDrawing(d.id),
      });
    }
  }
  if (!state.equipmentTechData.enabled) {
    removedSections.push({
      key: "equipmentTechData",
      label: RLA_BODY_TITLES.techData,
      restore: () => setState((s) => ({ ...s, equipmentTechData: { ...s.equipmentTechData, enabled: true } })),
    });
  }
  if (!state.referenceStandards.enabled) {
    removedSections.push({
      key: "referenceStandards",
      label: RLA_BODY_TITLES.refStandard,
      restore: () => setState((s) => ({ ...s, referenceStandards: { ...s.referenceStandards, enabled: true } })),
    });
  }
  if (!state.scopeOfInspection.enabled) {
    removedSections.push({
      key: "scopeOfInspection",
      label: RLA_BODY_TITLES.scope,
      restore: () => setState((s) => ({ ...s, scopeOfInspection: { ...s.scopeOfInspection, enabled: true } })),
    });
  }
  if (!state.siteObservation.enabled) {
    removedSections.push({
      key: "siteObservation",
      label: RLA_BODY_TITLES.siteObservation,
      restore: () => setState((s) => ({ ...s, siteObservation: { ...s.siteObservation, enabled: true } })),
    });
  }
  if (!state.siteObservation.apiVisual.enabled) {
    removedSections.push({
      key: "apiVisual",
      label: RLA_BODY_TITLES.apiVisual,
      restore: () => patchApiVisual({ enabled: true }),
    });
  }
  for (const [gKey, label] of [
    ["utThickness", RLA_BODY_TITLES.utThickness],
    ["weldScan", RLA_BODY_TITLES.weldScan],
    ["mpt", RLA_BODY_TITLES.mpt],
    ["dpt", RLA_BODY_TITLES.dpt],
    ["hardness", RLA_BODY_TITLES.hardness],
  ] as Array<[MethodGroupKey, string]>) {
    if (!state.siteObservation[gKey].enabled) {
      removedSections.push({
        key: gKey,
        label,
        restore: () => patchMethod(gKey, { enabled: true }),
      });
    }
  }

  // ── EDITOR ──
  const currentProvider = providers.find((p) => p.id === providerId)
    ?? (report.provider ? { id: report.provider.id, name: report.provider.name, logoPath: report.provider.logoPath } : null);
  return (
    <div className="space-y-6">
      {/* DYNAMIC logo banner — the selected provider's logo LEFT and the
          selected client's logo RIGHT on every wizard page while filling
          (the same sources the PDF / Word covers print; no default or
          unrelated logo can appear). */}
      <RlaDynamicLogosHeader provider={currentProvider} client={report.client ?? null} />
      <div>
        <Button variant="ghost" size="sm" onClick={() => openRlaReport(report.id)}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to preview
        </Button>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">RLA First Page — {report.reportNumber}</h1>
          <Badge variant="outline" className="border-rose-400 text-rose-700 text-[10px]">RLA</Badge>
          <Badge variant="outline" className="text-[10px]">{report.status}</Badge>
        </div>
        <div className="mt-1 flex flex-wrap items-end gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <span>
            Client: <span className="font-medium text-foreground">{report.client?.name ?? "—"}</span>
          </span>
          <span>
            <Label className="mb-1 block text-[10px] uppercase tracking-wide text-zinc-500">Provider</Label>
            <Select
              value={providerId}
              onValueChange={(v) => {
                setProviderId(v);
                // Persist the selection immediately (the banner, the review
                // preview and the PDF cover all read the saved provider) —
                // the same background save path every section uses.
                void saveAll(false, state, v);
              }}
              disabled={!editable}
            >
              <SelectTrigger className="h-8 w-56"><SelectValue placeholder="Select inspection provider" /></SelectTrigger>
              <SelectContent>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                ))}
                {/* A deactivated provider that is still saved on the report
                    stays visible so the selection is never silently lost. */}
                {report.provider && !providers.some((p) => p.id === report.provider!.id) ? (
                  <SelectItem key={report.provider.id} value={report.provider.id}>
                    {report.provider.name} (inactive)
                  </SelectItem>
                ) : null}
              </SelectContent>
            </Select>
          </span>
          <span>Location: <span className="font-medium text-foreground">{report.location || "—"}</span></span>
        </div>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {/* ─── Page indicator — circular numbered steps, same visual style and
          interaction as the Piping / Vessel / Tank report workflows:
          amber = current page, emerald ✓ = completed, grey = upcoming. ─── */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {/* Clickable page indicator (client request): jump directly to any
            page — the CURRENT page is saved first (the same save-before-move
            contract as Next/Previous), so nothing is ever lost. */}
        <ClickableSteps
          steps={wizardPages}
          step={currentStep}
          onSelect={(n) => {
            if (n === currentStep) return;
            void saveAll().then((ok) => {
              if (!ok) return; // stay when the save failed — data preserved
              setStep(n);
              if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
            });
          }}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          Page {currentStep} of {lastStep} — {wizardPages[currentStep - 1]?.label ?? ""}
        </span>
      </div>

      {/* ═══ PAGE 1 — COVER ═══ */}
      {currentStep === 1 && (
      <>
      {/* ── First-page title boxes + reference-diagram layout (RLA Tank
             cover structure): two bordered rich-text boxes above the
             equipment image and the LANDSCAPE/PORTRAIT container toggle. ── */}
      <Card>
        <CardHeader>
          <CardTitle>First-Page Title Boxes &amp; Reference Diagram</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Box 1 — Equipment Name</Label>
            {editable ? (
              <RichTextArea value={state.frontCaption1.value} rows={2}
                placeholder="Equipment Name — bold, italic, colour, gold highlighting and alignment all supported"
                onChange={(v) => setState((st) => ({ ...st, frontCaption1: { ...st.frontCaption1, value: v } }))} />
            ) : (
              <div className="min-h-[44px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.frontCaption1.value} />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Box 2 — Equipment Description / Title</Label>
            {editable ? (
              <RichTextArea value={state.frontCaption2.value} rows={2}
                placeholder="Additional equipment description / title — formatted independently of Box 1"
                onChange={(v) => setState((st) => ({ ...st, frontCaption2: { ...st.frontCaption2, value: v } }))} />
            ) : (
              <div className="min-h-[44px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.frontCaption2.value} />
              </div>
            )}
          </div>
          {/* Reference diagram image layout — the fixed standard container
              the primary photo is aspect-fit inside on the cover. */}
          <div className="space-y-1.5">
            <Label className="text-xs">Reference diagram image layout</Label>
            <div className="flex gap-2">
              {(["LANDSCAPE", "PORTRAIT"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  disabled={!editable}
                  onClick={() => setState((st) => ({ ...st, mainImageLayout: mode }))}
                  className={`rounded-md border px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                    state.mainImageLayout === mode
                      ? "border-amber-500 bg-amber-50 text-amber-800"
                      : "border-zinc-300 bg-white text-zinc-600 hover:border-amber-300"
                  } ${!editable ? "pointer-events-none opacity-60" : ""}`}
                >
                  {mode}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              The primary inspection photo is aspect-fit inside the selected standard container
              (Landscape spans the page width; Portrait is the centred A4-proportioned column) —
              never stretched or cropped.
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            The first page prints the header, the two bordered title boxes, the equipment image
            and the sign-off band.
          </p>
        </CardContent>
      </Card>

      {/* ── Main image ── */}
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>Main Image (first page)</CardTitle>
          <div className="flex items-center gap-2">
            <input ref={mainFileRef} type="file" accept="image/*" className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadImage("main", f);
                e.target.value = "";
              }} />
            <Button size="sm" variant="outline" disabled={!editable || uploading === "main"}
              onClick={() => mainFileRef.current?.click()}>
              {uploading === "main" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                : state.mainImagePath ? <RefreshCcw className="mr-2 h-4 w-4" /> : <ImagePlus className="mr-2 h-4 w-4" />}
              {state.mainImagePath ? "Replace Image" : "Upload Image"}
            </Button>
            {state.mainImagePath && (
              <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                disabled={!editable || uploading === "main"} onClick={() => void removeImage("main")}>
                <Trash2 className="mr-2 h-4 w-4" /> Remove
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {/* Paste-ready preview: Ctrl+V with the image box focused uploads a
              new/replacement main image via the same flow as the picker. */}
          <div
            tabIndex={!editable || uploading === "main" ? -1 : 0}
            onPaste={(e) => {
              if (!editable || uploading === "main") return;
              const files = extractUploadableFiles(e.clipboardData);
              if (!files.length) return;
              e.preventDefault();
              e.stopPropagation();
              const f = files[0];
              if (f) void uploadImage("main", f);
            }}
            title="Click here, then press Ctrl+V / ⌘V to paste the main image"
            className="flex cursor-pointer items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
            style={{ minHeight: 300 }}
          >
            {state.mainImagePath ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/rla/${report.id}/upload?kind=main&v=${imgBust}`}
                alt="RLA main image preview"
                className="max-h-[520px] max-w-full object-contain"
              />
            ) : (
              <div className="py-16 text-center text-sm text-muted-foreground">
                No image uploaded yet. Click <strong>Upload Image</strong> to choose one from your
                desktop — it is shown here immediately and placed on the first page of the PDF.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── First-page Sign-Off — Reviewed By name and designation are
          TYPEABLE free text (per the client's correction: never fixed,
          never a dropdown). The same values print in the report's
          first-page sign-off block; empty fields keep the company default
          from rla-form.ts. ── */}
      <Card>
        <CardHeader>
          <CardTitle>Sign-Off (printed on the first page)</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          {SIGNATORY_KEYS.map((sk) => (
            <div key={sk} className="flex flex-col space-y-2 rounded-md border p-3">
              {/* Role heading top-left + Upload Signature control top-right;
                  the scan appears ONLY here — never under Inspection
                  Photographs (separate storage kind, separate API call). */}
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold">{SIGNATORY_LABELS[sk]}</Label>
                <label
                  className={`shrink-0 cursor-pointer rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 ${!editable ? "pointer-events-none opacity-50" : ""}`}
                  title={`Upload the ${SIGNATORY_LABELS[sk]} signature scan`}
                  tabIndex={0}
                  onPaste={(e) => {
                    // Paste-ready signature slot: Ctrl+V with the label focused
                    // uploads THIS signature scan via the same flow as the
                    // file input below (the API replaces the previous scan).
                    if (!editable || uploading === SIGNATORY_KINDS[sk]) return;
                    const files = extractUploadableFiles(e.clipboardData);
                    if (!files.length) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const f = files[0];
                    if (f) void uploadImage(SIGNATORY_KINDS[sk], f);
                  }}
                >
                  {uploading === SIGNATORY_KINDS[sk]
                    ? "Uploading…"
                    : state[sk].signaturePath
                      ? "Replace"
                      : "Upload Signature"}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadImage(SIGNATORY_KINDS[sk], f);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
              </div>
              {state[sk].signaturePath && report ? (
                <div className="relative flex h-20 items-center justify-center overflow-hidden rounded border bg-white">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/rla/${report.id}/upload?kind=${SIGNATORY_KINDS[sk]}&v=${imgBust}`}
                    alt={`${SIGNATORY_LABELS[sk]} signature`}
                    className="max-h-full max-w-full object-contain"
                  />
                  <button
                    type="button"
                    title="Remove signature"
                    className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-zinc-600 shadow hover:text-red-600"
                    disabled={!editable || uploading === SIGNATORY_KINDS[sk]}
                    onClick={() => void removeImage(SIGNATORY_KINDS[sk])}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex h-20 items-center justify-center rounded border border-dashed text-xs text-zinc-400">
                  No signature uploaded
                </div>
              )}
              <div className="space-y-1">
                <Label className="text-xs">Name</Label>
                <Input
                  value={state[sk].name}
                  onChange={(e) => patchSignatory(sk, { name: e.target.value })}
                  placeholder={sk === "reviewedBy" ? "e.g. Rahul Sharma" : "Name"}
                  className="text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Designation</Label>
                <Input
                  value={state[sk].designation}
                  onChange={(e) => patchSignatory(sk, { designation: e.target.value })}
                  placeholder="e.g. Senior Inspector"
                  className="text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Date</Label>
                <Input
                  type="date"
                  value={state[sk].date}
                  onChange={(e) => patchSignatory(sk, { date: e.target.value })}
                  className="text-sm"
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      </>
      )}

      {/* ═══ PAGE 2 — TABLE OF CONTENTS (generated automatically) ═══ */}
      {currentStep === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Table of Contents</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border bg-white px-6 py-5">
              <p className="text-center text-base font-bold tracking-wide">TABLE OF CONTENTS</p>
              <div className="mb-3 mt-2 border-t border-zinc-400" />
              {estimateToc().length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  No sections are included in the report yet — the list builds automatically from
                  the pages you fill in.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {estimateToc().map((e, i) => {
                    const level = e.num.split(".").length - 1;
                    return (
                      <div key={`${e.num}-${i}`} className={`flex items-baseline gap-2 text-sm ${level === 0 ? "font-semibold" : "text-zinc-700"}`} style={level > 0 ? { paddingLeft: level * 18 } : undefined}>
                        <span className={level === 0 ? "font-semibold" : ""}>{e.num}. {e.title}</span>
                        <span className="flex-1 border-b border-dotted border-zinc-300" aria-hidden />
                        <span className="tabular-nums text-zinc-700">{e.page}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Generated automatically from the sections currently included in the report — removed
              sections disappear from this list and the hierarchical numbering updates instantly.
              When the entries exceed one page the index continues onto the next page (fonts and
              spacing are never reduced). Page numbers are finalized exactly in the exported PDF
              and always match the printed pages.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ═══ EQUIPMENT TECHNICAL DATA PAGE (2 · 2.1 Reference Standard · 2.2 Scope) ═══ */}
      {currentStep === techDataStep && (
      <>
      {state.equipmentTechData.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("techData", RLA_BODY_TITLES.techData)}</CardTitle>
            <RemoveSectionButton
              label={RLA_BODY_TITLES.techData}
              onClick={() => setState((s) => ({ ...s, equipmentTechData: { ...s.equipmentTechData, enabled: false } }))}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Structured technical data printed directly after the Equipment Drawing. Units shown
              beside a field are FIXED (part of the field format — kg/cm², °C, mm, m, m³); date
              fields use date pickers. Values are editable.
            </p>
            <TechDataEditor rows={state.equipmentTechData.rows} disabled={!editable} onChange={patchTechRows} />
          </CardContent>
        </Card>
      ) : null}

      {state.referenceStandards.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("refStandard", RLA_BODY_TITLES.refStandard)}</CardTitle>
            <RemoveSectionButton
              label={RLA_BODY_TITLES.refStandard}
              onClick={() => setState((s) => ({ ...s, referenceStandards: { ...s.referenceStandards, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            <RefStandardsEditor
              rows={state.referenceStandards.rows}
              removed={state.referenceStandards.removed}
              disabled={!editable}
              onChange={patchRefStandards}
            />
          </CardContent>
        </Card>
      ) : null}

      {state.scopeOfInspection.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("scope", RLA_BODY_TITLES.scope)}</CardTitle>
            <RemoveSectionButton
              label={RLA_BODY_TITLES.scope}
              onClick={() => setState((s) => ({ ...s, scopeOfInspection: { ...s.scopeOfInspection, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            <ScopeEditor
              text={state.scopeOfInspection.text.value}
              rows={state.scopeOfInspection.rows}
              disabled={!editable}
              onText={patchScopeText}
              onRows={patchScopeRows}
            />
          </CardContent>
        </Card>
      ) : null}
      </>
      )}

      {/* ═══ SITE OBSERVATION PAGE (3 · 3.1 API Visual · 3.2–3.6 test methods) ═══ */}
      {currentStep === siteObsStep && state.siteObservation.enabled && (
      <>
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>{numbered("siteObservation", RLA_BODY_TITLES.siteObservation)}</CardTitle>
          <RemoveSectionButton
            label={RLA_BODY_TITLES.siteObservation}
            onClick={() => setState((s) => ({ ...s, siteObservation: { ...s.siteObservation, enabled: false } }))}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">
            The Site Observation chapter: 3.1 API Visual Inspection (External / Internal and their
            photographs), 3.2 UT Thickness Measurement, 3.3 Weld Scan, 3.4 MPT, 3.5 DPT and
            3.6 Hardness Testing — each with Parameters, Details and Photographs subsections.
          </p>

          {/* ── 3.1 API Visual Inspection ── */}
          {state.siteObservation.apiVisual.enabled ? (
          <div className="space-y-3 rounded-md border p-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold">{numbered("apiVisual", RLA_BODY_TITLES.apiVisual)}</p>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                title={`Remove "${RLA_BODY_TITLES.apiVisual}" from the report — its content is kept and can be restored`}
                onClick={() => patchApiVisual({ enabled: false })}>
                <Minus className="h-4 w-4" />
              </Button>
            </div>
            {(() => {
              const av = state.siteObservation.apiVisual;
              const photoBlock = (group: SitePhotoGroupKey, entryKey: string, title: string) => (
                <div className="rounded-md border bg-zinc-50/50 p-2.5">
                  <p className="mb-2 text-xs font-semibold">{numbered(entryKey, title)}</p>
                  <SubsectionPhotos
                    photos={sitePhotos(group)}
                    disabled={!editable}
                    busyId={photoBusy}
                    srcPrefix={`/api/rla/${report.id}/upload?kind=photo`}
                    bust={imgBust}
                    onUpload={(entry, file) => void uploadSitePhoto(group, entry, file)}
                    onRemove={(entry) => void removeSitePhoto(group, entry)}
                    onCaption={(id, caption) => {
                      const next = sitePhotos(group).map((ph) => (ph.id === id ? { ...ph, caption } : ph));
                      setState((s) => withSitePhotos(s, group, next));
                    }}
                    onMove={(id, dir) => moveSitePhoto(group, id, dir)}
                  />
                </div>
              );
              return (
                <>
                  <div className="rounded-md border bg-zinc-50/50 p-2.5">
                    <p className="mb-2 text-xs font-semibold">{numbered("av.external", RLA_BODY_TITLES.externalInspection)}</p>
                    {editable ? (
                      <RichTextArea value={av.external.value} rows={5} defaultJustify
                        placeholder="Record the external visual inspection findings here"
                        onChange={(v) => patchApiVisual({ external: { ...av.external, value: v } })} />
                    ) : (
                      <div className="min-h-[60px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                        <RichTextDisplay value={av.external.value} defaultJustify />
                      </div>
                    )}
                  </div>
                  {photoBlock("av.externalPhotos", "av.externalPhotos", RLA_BODY_TITLES.externalPhotos)}
                  <div className="rounded-md border bg-zinc-50/50 p-2.5">
                    <p className="mb-2 text-xs font-semibold">{numbered("av.internal", RLA_BODY_TITLES.internalInspection)}</p>
                    {editable ? (
                      <RichTextArea value={av.internal.value} rows={5} defaultJustify
                        placeholder="Record the internal visual inspection findings here"
                        onChange={(v) => patchApiVisual({ internal: { ...av.internal, value: v } })} />
                    ) : (
                      <div className="min-h-[60px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                        <RichTextDisplay value={av.internal.value} defaultJustify />
                      </div>
                    )}
                  </div>
                  {photoBlock("av.internalPhotos", "av.internalPhotos", RLA_BODY_TITLES.internalPhotos)}
                </>
              );
            })()}
          </div>
          ) : (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              3.1 API Visual Inspection is excluded — restore it from the Removed sections panel below.
            </p>
          )}

          {/* ── 3.2–3.6 test-method groups ── */}
          {([
            ["utThickness", "ut", "ut.params", "ut.readings", "ut.photos", RLA_BODY_TITLES.utThickness, RLA_BODY_TITLES.utParameters, RLA_BODY_TITLES.utReadings],
            ["weldScan", "weld", "weld.params", "weld.details", "weld.photos", RLA_BODY_TITLES.weldScan, RLA_BODY_TITLES.weldParameters, RLA_BODY_TITLES.weldDetails],
            ["mpt", "mpt", "mpt.params", "mpt.details", "mpt.photos", RLA_BODY_TITLES.mpt, RLA_BODY_TITLES.mptParameters, RLA_BODY_TITLES.mptDetails],
            ["dpt", "dpt", "dpt.params", "dpt.details", "dpt.photos", RLA_BODY_TITLES.dpt, RLA_BODY_TITLES.dptParameters, RLA_BODY_TITLES.dptDetails],
            ["hardness", "hardness", "hardness.params", "hardness.details", "hardness.photos", RLA_BODY_TITLES.hardness, RLA_BODY_TITLES.hardnessParameters, RLA_BODY_TITLES.hardnessDetails],
          ] as Array<[MethodGroupKey, string, string, string, string, string, string, string]>).map(([gKey, pfx, pKey, dKey, phKey, gTitle, pTitle, dTitle]) => {
            const g = state.siteObservation[gKey];
            return (
              <div key={gKey} className="space-y-3 rounded-md border p-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold">{numbered(pfx, gTitle)}</p>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    title={`Remove "${gTitle}" from the report — its content is kept and can be restored`}
                    onClick={() => patchMethod(gKey, { enabled: false })}>
                    <Minus className="h-4 w-4" />
                  </Button>
                </div>
                {/* UT: the Probe Details (parameters) table is REMOVED —
                    readings and photographs only. Other methods keep their
                    parameter tables. */}
                {gKey !== "utThickness" ? (
                  <div className="rounded-md border bg-zinc-50/50 p-2.5">
                    <p className="mb-2 text-xs font-semibold">{numbered(pKey, pTitle)}</p>
                    <ParamsEditor rows={g.parameters} disabled={!editable}
                      onChange={(rows) => patchMethod(gKey, { parameters: rows })} />
                  </div>
                ) : null}
                <div className="rounded-md border bg-zinc-50/50 p-2.5">
                  <p className="mb-2 text-xs font-semibold">{numbered(dKey, dTitle)}</p>
                  {gKey === "utThickness" ? (
                    <>
                      <UtReadingsEditor rows={g.readings} disabled={!editable}
                        onChange={(rows) => patchMethod(gKey, { readings: rows })} />
                      {editable ? (
                        <div className="mt-2">
                          <RichTextArea value={g.narrative.value} rows={4} defaultJustify
                            placeholder="Thickness measurement observations (optional)"
                            onChange={(v) => patchMethod(gKey, { narrative: { ...g.narrative, value: v } })} />
                        </div>
                      ) : (
                        <div className="mt-2 min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.narrative.value} defaultJustify />
                        </div>
                      )}
                    </>
                  ) : gKey === "weldScan" ? (
                    <>
                      <WeldDetailsEditor rows={g.details} disabled={!editable}
                        onChange={(rows) => patchMethod(gKey, { details: rows })} />
                      {editable ? (
                        <div className="mt-2">
                          <RichTextArea value={g.narrative.value} rows={4} defaultJustify
                            placeholder="Weld scan details narrative (optional)"
                            onChange={(v) => patchMethod(gKey, { narrative: { ...g.narrative, value: v } })} />
                        </div>
                      ) : (
                        <div className="mt-2 min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.narrative.value} defaultJustify />
                        </div>
                      )}
                    </>
                  ) : gKey === "hardness" ? (
                    <>
                      <HardnessReadingsEditor rows={g.hardnessReadings} disabled={!editable}
                        onChange={(rows) => patchMethod(gKey, { hardnessReadings: rows })} />
                      {editable ? (
                        <div className="mt-2">
                          <RichTextArea value={g.acceptance.value} rows={4} defaultJustify
                            placeholder="Acceptance criteria"
                            onChange={(v) => patchMethod(gKey, { acceptance: { ...g.acceptance, value: v } })} />
                        </div>
                      ) : (
                        <div className="mt-2 min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.acceptance.value} defaultJustify />
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      {editable ? (
                        <RichTextArea value={g.narrative.value} rows={4} defaultJustify
                          placeholder="Testing details"
                          onChange={(v) => patchMethod(gKey, { narrative: { ...g.narrative, value: v } })} />
                      ) : (
                        <div className="min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.narrative.value} defaultJustify />
                        </div>
                      )}
                      <p className="mt-3 mb-1.5 text-xs font-semibold">Observation and Results</p>
                      {editable ? (
                        <RichTextArea value={g.results.value} rows={4} defaultJustify
                          placeholder="e.g. Accept — no reportable indications"
                          onChange={(v) => patchMethod(gKey, { results: { ...g.results, value: v } })} />
                      ) : (
                        <div className="min-h-[40px] whitespace-pre-wrap rounded-md border bg-white px-3 py-2 text-sm">
                          <RichTextDisplay value={g.results.value} defaultJustify />
                        </div>
                      )}
                    </>
                  )}
                </div>
                <div className="rounded-md border bg-zinc-50/50 p-2.5">
                  <p className="mb-2 text-xs font-semibold">{numbered(phKey, "Photographs")}</p>
                  <SubsectionPhotos
                    photos={sitePhotos(gKey)}
                    disabled={!editable}
                    busyId={photoBusy}
                    srcPrefix={`/api/rla/${report.id}/upload?kind=photo`}
                    bust={imgBust}
                    onUpload={(entry, file) => void uploadSitePhoto(gKey, entry, file)}
                    onRemove={(entry) => void removeSitePhoto(gKey, entry)}
                    onCaption={(id, caption) => {
                      const next = sitePhotos(gKey).map((ph) => (ph.id === id ? { ...ph, caption } : ph));
                      setState((s) => withSitePhotos(s, gKey, next));
                    }}
                    onMove={(id, dir) => moveSitePhoto(gKey, id, dir)}
                  />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
      </>
      )}

      {/* ═══ 1. API 570 SUITABILITY FOR CONTINUED SERVICE CERTIFICATION +
             1.1 INSPECTION STATUS AND INSPECTOR SIGNATURE ═══
          The RLA Tank front certification section with the piping standard:
          the formal "To whom so ever it may concern" letter (Date of
          Certification, the locked information fields plus user-added
          fields, the free rich-text certification body), then the status
          statement, the Particulars/Details table and the inspector
          signature/stamp area. */}
      {currentStep === apiCertStep && (
      <>
      {state.apiCert.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("apiCert", RLA_BODY_TITLES.apiCert)}</CardTitle>
            <RemoveSectionButton
              label={RLA_BODY_TITLES.apiCert}
              onClick={() => setState((s) => ({ ...s, apiCert: { ...s.apiCert, enabled: false } }))}
            />
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm font-semibold">To whom so ever it may concern</p>
            <div className="max-w-xs space-y-1">
              <Label className="text-xs">Date of Certification</Label>
              <Input
                type="date"
                value={state.apiCert.dateOfCertification}
                onChange={(e) => setState((s) => ({ ...s, apiCert: { ...s.apiCert, dateOfCertification: e.target.value } }))}
                disabled={!editable}
                className="text-sm"
              />
            </div>
            {/* Information fields — the locked template labels (always
                printed) plus user-added rows. */}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                    <th className="w-10 px-2 py-2">#</th>
                    <th className="w-[38%] px-2 py-2">Field</th>
                    <th className="px-2 py-2">Value</th>
                    <th className="w-24 px-2 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {state.apiCert.infoFields.map((f, i) => (
                    <tr key={f.id} className="border-b last:border-0">
                      <td className="px-2 py-1.5 text-xs text-zinc-400">{i + 1}</td>
                      <td className="px-2 py-1.5">
                        {f.locked ? (
                          <span className="font-medium">{f.label}</span>
                        ) : (
                          <Input
                            value={f.label}
                            placeholder="Field label"
                            disabled={!editable}
                            className="text-sm"
                            onChange={(e) =>
                              setState((s) => ({
                                ...s,
                                apiCert: {
                                  ...s.apiCert,
                                  infoFields: s.apiCert.infoFields.map((x) =>
                                    x.id === f.id ? { ...x, label: e.target.value } : x,
                                  ),
                                },
                              }))
                            }
                          />
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          value={f.value}
                          placeholder="Value"
                          disabled={!editable}
                          className="text-sm"
                          onChange={(e) =>
                            setState((s) => ({
                              ...s,
                              apiCert: {
                                ...s.apiCert,
                                infoFields: s.apiCert.infoFields.map((x) =>
                                  x.id === f.id ? { ...x, value: e.target.value } : x,
                                ),
                              },
                            }))
                          }
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        {f.locked ? (
                          <span className="text-[10px] uppercase text-zinc-400">Fixed</span>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0 text-zinc-500 hover:text-red-600"
                            title="Delete field"
                            disabled={!editable}
                            onClick={() =>
                              setState((s) => ({
                                ...s,
                                apiCert: {
                                  ...s.apiCert,
                                  infoFields: s.apiCert.infoFields.filter((x) => x.id !== f.id),
                                },
                              }))
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {editable ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setState((s) => ({
                    ...s,
                    apiCert: {
                      ...s.apiCert,
                      infoFields: [
                        ...s.apiCert.infoFields,
                        { id: `info-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, label: "", value: "", locked: false },
                      ],
                    },
                  }))
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Field
              </Button>
            ) : null}
            <div className="space-y-1">
              <Label className="text-xs">Certification content</Label>
              {editable ? (
                <RichTextArea
                  value={state.apiCert.body.value}
                  onChange={(v) => setState((s) => ({ ...s, apiCert: { ...s.apiCert, body: { ...s.apiCert.body, value: v } } }))}
                  rows={16}
                  defaultJustify={false}
                  placeholder={"This is to certify that the piping system has been inspected in accordance with API 570…"}
                />
              ) : (
                <div className="min-h-[120px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                  <RichTextDisplay value={state.apiCert.body.value} />
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* 1.1 Inspection Status and Inspector Signature */}
      {state.apiCert.enabled && state.inspectionStatus.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("inspectionStatus", RLA_BODY_TITLES.inspectionStatus)}</CardTitle>
            <RemoveSectionButton
              label={RLA_BODY_TITLES.inspectionStatus}
              onClick={() => setState((s) => ({ ...s, inspectionStatus: { ...s.inspectionStatus, enabled: false } }))}
            />
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1">
              <Label className="text-xs">Status statement</Label>
              {editable ? (
                <RichTextArea
                  value={state.inspectionStatus.statement.value}
                  onChange={(v) => setState((s) => ({ ...s, inspectionStatus: { ...s.inspectionStatus, statement: { ...s.inspectionStatus.statement, value: v } } }))}
                  rows={2}
                  defaultJustify={false}
                  placeholder="Status recorded after the inspection…"
                />
              ) : (
                <div className="min-h-[60px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                  <RichTextDisplay value={state.inspectionStatus.statement.value} />
                </div>
              )}
            </div>
            {/* Particulars / Details table — locked rows + user rows. */}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                    <th className="w-[42%] px-2 py-2">Particulars</th>
                    <th className="px-2 py-2">Details</th>
                    <th className="w-16 px-2 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {state.inspectionStatus.rows.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="px-2 py-1.5">
                        {r.locked ? (
                          <span className="font-medium">{r.particulars}</span>
                        ) : (
                          <Input
                            value={r.particulars}
                            placeholder="Particulars"
                            disabled={!editable}
                            className="text-sm"
                            onChange={(e) =>
                              setState((s) => ({
                                ...s,
                                inspectionStatus: {
                                  ...s.inspectionStatus,
                                  rows: s.inspectionStatus.rows.map((x) =>
                                    x.id === r.id ? { ...x, particulars: e.target.value } : x,
                                  ),
                                },
                              }))
                            }
                          />
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          value={r.details}
                          placeholder="Details"
                          disabled={!editable}
                          className="text-sm"
                          onChange={(e) =>
                            setState((s) => ({
                              ...s,
                              inspectionStatus: {
                                ...s.inspectionStatus,
                                rows: s.inspectionStatus.rows.map((x) =>
                                  x.id === r.id ? { ...x, details: e.target.value } : x,
                                ),
                              },
                            }))
                          }
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        {r.locked ? (
                          <span className="text-[10px] uppercase text-zinc-400">Fixed</span>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0 text-zinc-500 hover:text-red-600"
                            title="Delete row"
                            disabled={!editable}
                            onClick={() =>
                              setState((s) => ({
                                ...s,
                                inspectionStatus: {
                                  ...s.inspectionStatus,
                                  rows: s.inspectionStatus.rows.filter((x) => x.id !== r.id),
                                },
                              }))
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {editable ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setState((s) => ({
                    ...s,
                    inspectionStatus: {
                      ...s.inspectionStatus,
                      rows: [
                        ...s.inspectionStatus.rows,
                        { id: `stat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, particulars: "", details: "", locked: false },
                      ],
                    },
                  }))
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Row
              </Button>
            ) : null}
            {/* Inspector signature — typeable details + signature/stamp
                uploads with proportional scale sliders. */}
            <div className="space-y-3 rounded-md border p-3">
              <h4 className="text-sm font-semibold">Inspector Signature</h4>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-xs">Inspector Name</Label>
                  <Input
                    value={state.inspectionStatus.signature.inspectorName}
                    placeholder="Inspector name"
                    disabled={!editable}
                    className="text-sm"
                    onChange={(e) =>
                      setState((s) => ({
                        ...s,
                        inspectionStatus: {
                          ...s.inspectionStatus,
                          signature: { ...s.inspectionStatus.signature, inspectorName: e.target.value },
                        },
                      }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Designation</Label>
                  <Input
                    value={state.inspectionStatus.signature.designation}
                    placeholder="e.g. Senior Inspector"
                    disabled={!editable}
                    className="text-sm"
                    onChange={(e) =>
                      setState((s) => ({
                        ...s,
                        inspectionStatus: {
                          ...s.inspectionStatus,
                          signature: { ...s.inspectionStatus.signature, designation: e.target.value },
                        },
                      }))
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Certificate No.</Label>
                  <Input
                    value={state.inspectionStatus.signature.certificateNumber}
                    placeholder="e.g. ASNT-12345"
                    disabled={!editable}
                    className="text-sm"
                    onChange={(e) =>
                      setState((s) => ({
                        ...s,
                        inspectionStatus: {
                          ...s.inspectionStatus,
                          signature: { ...s.inspectionStatus.signature, certificateNumber: e.target.value },
                        },
                      }))
                    }
                  />
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {([
                  { kind: "cert-sig" as const, label: "Signature", path: state.inspectionStatus.signature.signaturePath, scale: state.inspectionStatus.signature.sigScale, scaleKey: "sigScale" as const },
                  { kind: "cert-stamp" as const, label: "Stamp", path: state.inspectionStatus.signature.stampPath, scale: state.inspectionStatus.signature.stampScale, scaleKey: "stampScale" as const },
                ]).map((slot) => (
                  <div key={slot.kind} className="space-y-2 rounded-md border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs font-semibold">{slot.label}</Label>
                      <label
                        className={`shrink-0 cursor-pointer rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 ${!editable ? "pointer-events-none opacity-50" : ""}`}
                        title={`Upload the inspector ${slot.label.toLowerCase()}`}
                        tabIndex={0}
                        onPaste={(e) => {
                          if (!editable || uploading === slot.kind) return;
                          const files = extractUploadableFiles(e.clipboardData);
                          if (!files.length) return;
                          e.preventDefault();
                          e.stopPropagation();
                          const f = files[0];
                          if (f) void uploadImage(slot.kind, f);
                        }}
                      >
                        {uploading === slot.kind ? "Uploading…" : slot.path ? "Replace" : `Upload ${slot.label}`}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void uploadImage(slot.kind, f);
                            e.currentTarget.value = "";
                          }}
                        />
                      </label>
                    </div>
                    {slot.path && report ? (
                      <div className="relative flex h-24 items-center justify-center overflow-hidden rounded border bg-white">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/rla/${report.id}/upload?kind=${slot.kind}&v=${imgBust}`}
                          alt={`Inspector ${slot.label.toLowerCase()}`}
                          className="max-h-full max-w-full object-contain"
                        />
                        <button
                          type="button"
                          title={`Remove ${slot.label.toLowerCase()}`}
                          className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-zinc-600 shadow hover:text-red-600"
                          disabled={!editable || uploading === slot.kind}
                          onClick={() => void removeImage(slot.kind)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex h-24 items-center justify-center rounded border border-dashed text-xs text-zinc-400">
                        No {slot.label.toLowerCase()} uploaded
                      </div>
                    )}
                    <div className="space-y-1">
                      <Label className="text-xs">{slot.label} scale: {Math.round(slot.scale * 100)}%</Label>
                      <input
                        type="range"
                        min={30}
                        max={160}
                        step={5}
                        value={Math.round(slot.scale * 100)}
                        disabled={!editable}
                        className="w-full accent-amber-600"
                        onChange={(e) => {
                          const pct = Number(e.target.value) / 100;
                          setState((s) => ({
                            ...s,
                            inspectionStatus: {
                              ...s.inspectionStatus,
                              signature: { ...s.inspectionStatus.signature, [slot.scaleKey]: pct },
                            },
                          }));
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}
      </>
      )}

      {/* ═══ RESULT & SUMMARY PAGE (2 Result and Conclusion · 3 Observation
          and Summary · Remnant Life Summary heading — RLA Tank order: the
          findings follow the API 570 certification) ═══ */}
      {currentStep === resultStep && (
      <>
      {/* Result — large rich-text area with the shared formatting toolbar */}
      {state.result.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("result", RLA_SECTION_TITLES.result)}</CardTitle>
            <RemoveSectionButton
              label={RLA_SECTION_TITLES.result}
              onClick={() => setState((s) => ({ ...s, result: { ...s.result, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            {editable ? (
              <RichTextArea
                value={state.result.value}
                onChange={(v) => setState((s) => ({ ...s, result: { ...s.result, value: v } }))}
                rows={10}
                defaultJustify
                placeholder="Type the result here — select text to open the formatting toolbar (bold, italic, underline, text colour, highlight, justify, undo/redo)"
              />
            ) : (
              <div className="min-h-[120px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.result.value} defaultJustify />
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Observation and Summary — same rich-text behaviour as Result */}
      {state.observationSummary.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{numbered("observationSummary", RLA_SECTION_TITLES.observationSummary)}</CardTitle>
            <RemoveSectionButton
              label={RLA_SECTION_TITLES.observationSummary}
              onClick={() => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            {editable ? (
              <RichTextArea
                value={state.observationSummary.value}
                onChange={(v) => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, value: v } }))}
                rows={10}
                defaultJustify
                placeholder="Type the observations and summary here — same formatting toolbar as the other reports"
              />
            ) : (
              <div className="min-h-[120px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.observationSummary.value} defaultJustify />
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* 2.3 Remnant Life Summary — the heading ALWAYS prints in the report
          (immediately after 2.2 Observation and Summary); the table content
          will be provided by the client in a later round, so the editor
          intentionally shows NO table, columns or sample values here. */}
      <Card>
        <CardHeader>
          <CardTitle>{numbered("rlSummary", RLA_BODY_TITLES.rlSummary)}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground">
            This heading always prints in the report, after the four piping sections (Pipe Sizes
            and Thicknesses · Remaining Life Calculation · Potential Damage Mechanism · Pipeline
            Corroded Portion). No table, columns, rows or sample values are created for now — the
            table content will be added when provided.
          </p>
        </CardContent>
      </Card>
      </>
      )}

      {/* ═══ PIPE SIZES AND THICKNESSES PAGE (client workbook) ═══ */}
      {currentStep === pipeSizesStep && state.pipeSizes.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>{numbered("pipeSizes", RLA_BODY_TITLES.pipeSizes)}</CardTitle>
          <RemoveSectionButton
            label={RLA_BODY_TITLES.pipeSizes}
            onClick={() => setState((s) => ({ ...s, pipeSizes: { ...s.pipeSizes, enabled: false } }))}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Number of Rows</Label>
              <Input
                type="number"
                min={0}
                max={100}
                className="w-28 border-amber-300 bg-[#FCF7E3]"
                value={String(state.pipeSizes.rows.length)}
                disabled={!editable}
                onChange={(e) => {
                  // Ignore the transient empty/partial state while typing —
                  // only an explicit number resizes the rows (0 = remove all).
                  const raw = e.target.value.trim();
                  if (raw === "") return;
                  const n = Number(raw);
                  if (Number.isFinite(n)) setPipeRowCount(n);
                }}
              />
            </div>
            <p className="max-w-xl pb-2 text-xs text-muted-foreground">
              Rows generate to the exact count entered and renumber automatically after a
              deletion. Selecting a Pipe Size + Pipe Schedule fetches the nominal wall thickness
              from the reference chart; a combination the chart does not tabulate stays blank for
              manual entry.
            </p>
            {editable ? (
              <Button size="sm" variant="outline" className="ml-auto" onClick={addPipeRow}>
                <Plus className="mr-1.5 h-4 w-4" /> Add Row
              </Button>
            ) : null}
          </div>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-100 text-left">
                  <th className="w-16 border border-zinc-300 px-2 py-1.5 text-center">Sl. No.</th>
                  <th className="border border-zinc-300 px-2 py-1.5">Pipe Size (inch)</th>
                  <th className="border border-zinc-300 px-2 py-1.5">Pipe Schedule</th>
                  <th className="border border-zinc-300 px-2 py-1.5">Pipe Wall Thickness (mm)</th>
                  {editable ? <th className="w-12 border border-zinc-300 px-2 py-1.5"><span className="sr-only">Delete</span></th> : null}
                </tr>
              </thead>
              <tbody>
                {state.pipeSizes.rows.map((row, i) => (
                  <tr key={row.id}>
                    <td className="border border-zinc-300 px-2 py-1.5 text-center font-medium tabular-nums">{i + 1}</td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        list="rla-pipe-size-options"
                        className="h-8 border-amber-300 bg-[#FCF7E3]"
                        value={row.pipeSize}
                        disabled={!editable}
                        placeholder="e.g. 10"
                        onChange={(e) => updatePipeRow(row.id, { pipeSize: e.target.value })}
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        list="rla-pipe-schedule-options"
                        className="h-8 border-amber-300 bg-[#FCF7E3]"
                        value={row.schedule}
                        disabled={!editable}
                        placeholder="e.g. Sch.30"
                        onChange={(e) => updatePipeRow(row.id, { schedule: e.target.value })}
                      />
                    </td>
                    <td className="border border-zinc-300 p-1">
                      <Input
                        inputMode="decimal"
                        className="h-8 border-sky-300 bg-[#EAF3FB]"
                        value={row.wallThickness}
                        disabled={!editable}
                        placeholder={lookupPipeWallMm(row.pipeSize, row.schedule) !== null ? "auto" : "manual entry"}
                        onChange={(e) => updatePipeRow(row.id, { wallThickness: e.target.value })}
                      />
                    </td>
                    {editable ? (
                      <td className="border border-zinc-300 px-1 py-1 text-center">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-red-600 hover:text-red-700"
                          title={`Delete row ${i + 1} — the remaining rows renumber automatically`}
                          onClick={() => deletePipeRow(row.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
                {state.pipeSizes.rows.length === 0 ? (
                  <tr>
                    <td colSpan={editable ? 5 : 4} className="border border-zinc-300 px-2 py-3 text-center text-zinc-500">
                      Set the Number of Rows to generate the table (each row: Sl. No. · Pipe Size · Pipe Schedule · Pipe Wall Thickness).
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <datalist id="rla-pipe-size-options">
            {PIPING_SIZE_OPTIONS.map((s) => <option key={s} value={s} />)}
          </datalist>
          <datalist id="rla-pipe-schedule-options">
            {PIPING_SCHEDULE_OPTIONS.map((s) => {
              const m = /^SCH (\d+)$/.exec(s);
              return <option key={s} value={m ? `Sch.${m[1]}` : s} />;
            })}
          </datalist>
        </CardContent>
      </Card>
      ) : null}

      {/* ═══ REMAINING LIFE CALCULATION PAGE (client workbook "10 Inch" sheet) ═══ */}
      {currentStep === rlStep && state.remainingLife.enabled ? (
      <>
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>{numbered("remainingLife", RLA_BODY_TITLES.remainingLife)}</CardTitle>
          <RemoveSectionButton
            label={RLA_BODY_TITLES.remainingLife}
            onClick={() => setState((s) => ({ ...s, remainingLife: { ...s.remainingLife, enabled: false } }))}
          />
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground">
            The calculation parameters are fixed row headings on the left; every schedule entered
            becomes one more column on the right, carrying its own schedule designation, MOC and
            parameter values. Set the required Number of Schedules per table — exactly that many
            schedule columns are generated (no schedule is a permanent default). Formulas per the
            calculation workbook / ASME B31.3 / API 570 (2024):&nbsp;
            <span className="font-mono">t = PD / 2(SEW+PY)</span> ·&nbsp;
            <span className="font-mono">tm = t + CA</span> ·&nbsp;
            <span className="font-mono">CR (LT) = (t initial − t actual) / interval</span> ·&nbsp;
            <span className="font-mono">CR (ST) = (t previous − t actual) / interval</span> ·&nbsp;
            <span className="font-mono">Remaining life = (t actual − tm) / governing CR</span>.
            A schedule designation like <span className="font-mono">10&quot;-Sch.20</span>{" "}
            auto-fills Design Thickness (Pipe) and Outside Diameter from the reference chart; every
            dependent result recomputes live and stays blank while an input is missing.
          </p>
        </CardContent>
      </Card>

      {state.remainingLife.blocks.map((block, bi) => {
        const blockResults = block.entries.map((e) => computePipingEntry(e));
        const colCount = Math.max(1, block.entries.length);
        return (
          <Card key={block.id}>
            <CardHeader className="!flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">Calculation Table {bi + 1} of {state.remainingLife.blocks.length}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[280px] flex-1 space-y-1">
                  <Label className="text-xs">Group heading (piping category / NMOS grouping, shown above the schedule columns)</Label>
                  <Input
                    className="border-amber-300 bg-[#FCF7E3]"
                    value={block.groupHeading}
                    disabled={!editable}
                    placeholder="e.g. Process Piping"
                    onChange={(e) => updateRlBlock(block.id, { groupHeading: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Number of Schedules</Label>
                  <Input
                    type="number"
                    min={1}
                    max={PIPING_MAX_SCHEDULES}
                    className="w-28 border-amber-300 bg-[#FCF7E3]"
                    value={String(colCount)}
                    disabled={!editable}
                    onChange={(e) => {
                      // Ignore the transient empty/partial state while typing —
                      // only an explicit number resizes the schedule columns.
                      const raw = e.target.value.trim();
                      if (raw === "") return;
                      const n = Number(raw);
                      if (Number.isFinite(n)) setRlScheduleCount(block.id, n);
                    }}
                  />
                </div>
                {editable ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9"
                    title="Fill the schedule columns from the Pipe Sizes and Thicknesses table — every size+schedule row becomes one column with its Design Thickness and Outside Diameter. Manually entered columns are never overwritten."
                    onClick={() => syncRlFromPipeRows(block.id)}
                  >
                    <RefreshCcw className="mr-1.5 h-4 w-4" /> Sync from Pipe Sizes table
                  </Button>
                ) : null}
                <p className="max-w-md pb-2 text-xs text-muted-foreground">
                  Exactly this many schedule columns are generated. Each column carries its own
                  schedule designation, MOC and parameter values, and its thickness results are
                  calculated independently with the same formulas. Columns sync automatically from
                  the Pipe Sizes table above; manually entered columns are preserved.
                </p>
              </div>

              {/* ONE transposed calculation table — fixed calculation rows on
                  the left, one column per schedule on the right. Typography
                  matches the report's other tables: standard label size,
                  comfortable row height, wider schedule columns. */}
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full border-collapse text-sm" style={{ minWidth: `${430 + colCount * 180}px` }}>
                  <thead>
                    <tr className="bg-zinc-100 text-left">
                      <th className="w-[240px] border border-zinc-300 px-2 py-2 align-top">
                        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-600">Calculation Parameter</span>
                      </th>
                      {block.entries.map((e, ei) => (
                        <th key={e.id} className="min-w-[180px] border border-zinc-300 p-2 align-top">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold uppercase tracking-wide text-zinc-600">Schedule {ei + 1}</span>
                            {editable && block.entries.length > 1 ? (
                              <button
                                type="button"
                                className="text-red-600 hover:text-red-700"
                                title={`Remove Schedule ${ei + 1} — the remaining schedule columns keep their values and renumber automatically`}
                                onClick={() => deleteRlScheduleColumn(block.id, e.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </div>
                          <Input
                            className="mt-1 h-9 border-amber-300 bg-[#FCF7E3]"
                            value={e.scheduleId}
                            disabled={!editable}
                            placeholder="Schedule designation"
                            onChange={(ev) => updateRlEntry(block.id, e.id, { scheduleId: ev.target.value })}
                          />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {/* Alphabetical Notation — positional caption (a), (b), … per column. */}
                    <tr>
                      <th className="w-[240px] border border-zinc-300 bg-zinc-50 px-2 py-2 text-left align-middle text-xs font-semibold text-zinc-700">Alphabetical Notation</th>
                      {block.entries.map((e, ei) => (
                        <td key={e.id} className="border border-zinc-300 p-1">
                          <Input className="h-9 border-amber-300 bg-[#FCF7E3]" value={e.notation} disabled={!editable}
                            placeholder={pipingNotationFor(ei)}
                            onChange={(ev) => updateRlEntry(block.id, e.id, { notation: ev.target.value })} />
                        </td>
                      ))}
                    </tr>
                    {/* MOC — one field per schedule column. */}
                    <tr>
                      <th className="w-[240px] border border-zinc-300 bg-zinc-50 px-2 py-2 text-left align-middle text-xs font-semibold text-zinc-700">MOC</th>
                      {block.entries.map((e, ei) => (
                        <td key={e.id} className="border border-zinc-300 p-1">
                          <Input className="h-9 border-amber-300 bg-[#FCF7E3]" value={e.moc} disabled={!editable}
                            placeholder="e.g. ASTM A106 Gr.B"
                            onChange={(ev) => updateRlEntry(block.id, e.id, { moc: ev.target.value })} />
                        </td>
                      ))}
                    </tr>
                    {/* The fixed calculation rows — exact client order. */}
                    {PIPING_PARAM_ROW_FIELDS.map((row) => (
                      <tr key={row.label}>
                        <th className="w-[240px] border border-zinc-300 bg-zinc-50 px-2 py-2 text-left align-middle text-xs font-semibold text-zinc-700">{row.label}</th>
                        {block.entries.map((e, ei) => row.computed ? (
                          <td key={e.id} className="border border-zinc-300 bg-sky-50 px-2 py-1 text-center font-semibold tabular-nums">
                            {fmt(blockResults[ei][row.computed], 2)}
                          </td>
                        ) : (
                          <td key={e.id} className="border border-zinc-300 p-1">
                            <Input inputMode="decimal" className="h-9 border-amber-300 bg-[#FCF7E3]" value={e[row.field as keyof RlaRlEntry] as string} disabled={!editable}
                              placeholder={row.placeholder}
                              onChange={(ev) => updateRlEntry(block.id, e.id, { [row.field as string]: ev.target.value } as Partial<RlaRlEntry>)} />
                          </td>
                        ))}
                      </tr>
                    ))}
                    {/* Corrosion rates and remaining life — the preserved
                        working calculations, one column per schedule. */}
                    {PIPING_LIFE_ROW_FIELDS.map((row) => (
                      <tr key={row.label}>
                        <th className="w-[240px] border border-zinc-300 bg-zinc-50 px-2 py-2 text-left align-middle text-xs font-semibold text-zinc-700">{row.label}</th>
                        {block.entries.map((e, ei) => row.computed ? (
                          <td key={e.id} className="border border-zinc-300 bg-sky-50 px-2 py-1 text-center font-semibold tabular-nums">
                            {fmt(blockResults[ei][row.computed], 2)}
                          </td>
                        ) : (
                          <td key={e.id} className="border border-zinc-300 p-1">
                            <Input inputMode="decimal" className="h-9 border-amber-300 bg-[#FCF7E3]" value={e[row.field as keyof RlaRlEntry] as string} disabled={!editable}
                              onChange={(ev) => updateRlEntry(block.id, e.id, { [row.field as string]: ev.target.value } as Partial<RlaRlEntry>)} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        );
      })}

      {editable ? (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={addRlBlock}>
            <Plus className="mr-1.5 h-4 w-4" /> Add Calculation Table
          </Button>
        </div>
      ) : null}
      </>
      ) : null}

      {/* ═══ POTENTIAL DAMAGE MECHANISM PAGE ═══ */}
      {currentStep === damageStep && state.potentialDamage.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>{numbered("potentialDamage", RLA_BODY_TITLES.potentialDamage)}</CardTitle>
          <RemoveSectionButton
            label={RLA_BODY_TITLES.potentialDamage}
            onClick={() => setState((s) => ({ ...s, potentialDamage: { ...s.potentialDamage, enabled: false } }))}
          />
        </CardHeader>
        <CardContent>
          {editable ? (
            <RichTextArea
              value={state.potentialDamage.value}
              onChange={(v) => setState((s) => ({ ...s, potentialDamage: { ...s.potentialDamage, value: v } }))}
              rows={10}
              defaultJustify
              placeholder="Enter the potential damage mechanisms and observations here — same formatting toolbar as the other report sections"
            />
          ) : (
            <div className="min-h-[120px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
              <RichTextDisplay value={state.potentialDamage.value} defaultJustify />
            </div>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* ═══ PIPELINE CORRODED PORTION – INSTRUMENTAL DRAWING AND PHOTOGRAPH PAGE ═══ */}
      {currentStep === corrodedStep && state.corrodedPortion.enabled ? (
      <>
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>{numbered("corrodedPortion", RLA_BODY_TITLES.corrodedPortion)}</CardTitle>
          <RemoveSectionButton
            label={RLA_BODY_TITLES.corrodedPortion}
            onClick={() => setState((s) => ({ ...s, corrodedPortion: { ...s.corrodedPortion, enabled: false } }))}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Number of Drawings</Label>
              <Input
                type="number"
                min={0}
                max={50}
                className="w-28 border-amber-300 bg-[#FCF7E3]"
                value={String(state.corrodedPortion.drawings.length)}
                disabled={!editable}
                onChange={(e) => {
                  // Same transient-input guard as the Pipe Sizes counter.
                  const raw = e.target.value.trim();
                  if (raw === "") return;
                  const n = Number(raw);
                  if (Number.isFinite(n)) setCorrodedDrawingCount(n);
                }}
              />
            </div>
            <p className="max-w-xl pb-2 text-xs text-muted-foreground">
              Entries generate to the exact count entered and are numbered Drawing 1, Drawing 2, …
              Each drawing occupies ONE complete page in the report and carries its OWN photograph
              collection beneath it — photographs never mix between drawings and print six per page.
            </p>
            {editable ? (
              <Button size="sm" variant="outline" className="ml-auto" onClick={addCorrodedDrawing}>
                <Plus className="mr-1.5 h-4 w-4" /> Add Drawing
              </Button>
            ) : null}
          </div>

          {state.corrodedPortion.drawings.filter((d) => d.enabled).length === 0 ? (
            <p className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-3 text-center text-xs text-zinc-500">
              Set the Number of Drawings to generate the drawing entries.
            </p>
          ) : null}

          {state.corrodedPortion.drawings.map((drawing, di) => {
            if (!drawing.enabled) return null;
            return (
              <div key={drawing.id} className="rounded-md border border-zinc-300">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-3 py-2">
                  <p className="text-sm font-semibold">
                    {numbered("corrodedPortion", RLA_BODY_TITLES.corrodedPortion)} — {drawing.heading.trim() || `Drawing ${di + 1}`}
                  </p>
                  {editable ? (
                    <RemoveSectionButton
                      label={drawing.heading.trim() || `Drawing ${di + 1}`}
                      onClick={() => removeCorrodedDrawing(drawing.id)}
                    />
                  ) : null}
                </div>
                <div className="space-y-4 px-3 py-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Drawing heading (auto-numbered, editable)</Label>
                      <Input
                        value={drawing.heading}
                        disabled={!editable}
                        placeholder={`Drawing ${di + 1}`}
                        onChange={(e) => updateCorrodedDrawing(drawing.id, { heading: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Caption (shown directly below the drawing)</Label>
                      <Input
                        value={drawing.caption}
                        disabled={!editable}
                        placeholder="e.g. Corroded portion — instrumental drawing"
                        onChange={(e) => updateCorrodedDrawing(drawing.id, { caption: e.target.value })}
                      />
                    </div>
                  </div>

                  {/* Instrumental drawing — ONE complete page in the report */}
                  {drawing.imagePath ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3" style={{ minHeight: 220 }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(drawing.imagePath)}&v=${imgBust}`}
                          alt={drawing.heading}
                          className="max-h-[420px] max-w-full object-contain"
                        />
                      </div>
                      {corrodedBusy === drawing.id ? (
                        <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading…
                        </p>
                      ) : null}
                      <div className="flex justify-center gap-2">
                        <label className="cursor-pointer">
                          <input type="file" accept="image/*" className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void uploadCorrodedImage(drawing.id, f);
                              e.target.value = "";
                            }} />
                          <Button size="sm" variant="outline" disabled={!editable || corrodedBusy === drawing.id} asChild>
                            <span>
                              <RefreshCcw className="mr-2 h-4 w-4" /> Replace Drawing
                            </span>
                          </Button>
                        </label>
                        <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                          disabled={!editable || corrodedBusy === drawing.id}
                          onClick={() => void clearCorrodedImage(drawing.id)}>
                          <Trash2 className="mr-2 h-4 w-4" /> Remove Drawing
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div
                      {...pasteZoneHandlers(
                        (files) => {
                          const f = files[0];
                          if (f && editable) void uploadCorrodedImage(drawing.id, f);
                        },
                        !editable,
                      )}
                      className="border-2 border-dashed border-zinc-300 rounded-md p-6 text-center cursor-pointer hover:border-amber-400 transition-colors"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const f = e.dataTransfer.files?.[0];
                        if (f && editable) void uploadCorrodedImage(drawing.id, f);
                      }}
                    >
                      <ImagePlus className="mx-auto h-7 w-7 text-muted-foreground mb-2" />
                      <p className="text-sm text-muted-foreground">
                        Click here, then press Ctrl+V / ⌘V to paste — or drag and drop the instrumental drawing here
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        One complete page per drawing in the final report · original aspect ratio preserved · up to 20 MB
                      </p>
                      <div className="mt-2 flex items-center justify-center gap-2">
                        <BrowseFilesButton
                          disabled={!editable}
                          onPick={(btn) =>
                            btn
                              .closest("[data-paste-zone]")
                              ?.querySelector<HTMLInputElement>("input[data-zone-picker]")
                              ?.click()
                          }
                        />
                      </div>
                      <input
                        data-zone-picker="1"
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f && editable) void uploadCorrodedImage(drawing.id, f);
                        }}
                      />
                    </div>
                  )}

                  {/* Photographs belonging to THIS drawing (six per page) */}
                  <div className="space-y-2 rounded-md border border-zinc-200 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label className="text-xs font-semibold">
                        Photographs — {drawing.heading.trim() || `Drawing ${di + 1}`} (six photographs per page, this drawing only)
                      </Label>
                      {editable ? (
                        <label className="cursor-pointer">
                          <input type="file" accept="image/*" multiple className="hidden"
                            onChange={(e) => {
                              const fs = Array.from(e.target.files ?? []);
                              e.target.value = "";
                              for (const f of fs) void uploadCorrodedPhoto(drawing.id, null, f);
                            }} />
                          <Button size="sm" variant="outline" disabled={!editable} asChild>
                            <span>
                              <ImagePlus className="mr-2 h-4 w-4" /> Add Photographs
                            </span>
                          </Button>
                        </label>
                      ) : null}
                    </div>
                    {drawing.photos.length === 0 ? (
                      <p className="rounded-md border border-dashed border-zinc-200 px-3 py-2 text-center text-xs text-zinc-500">
                        No photographs uploaded for this drawing yet.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {drawing.photos.map((photo, pi) => (
                          <div key={photo.id} className="space-y-1.5 rounded-md border border-zinc-200 p-2">
                            <div className="flex items-center justify-center rounded border border-zinc-200 bg-zinc-50 p-2" style={{ minHeight: 120 }}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={`/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(photo.path)}&v=${imgBust}`}
                                alt={`Photograph ${pi + 1}`}
                                className="max-h-[200px] max-w-full object-contain"
                              />
                            </div>
                            {corrodedBusy === `${drawing.id}:${photo.id}` ? (
                              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                                <Loader2 className="h-3 w-3 animate-spin" /> Uploading…
                              </p>
                            ) : null}
                            <Input
                              className="h-8"
                              value={photo.caption}
                              disabled={!editable}
                              placeholder={`Caption for photograph ${pi + 1}`}
                              onChange={(e) => updateCorrodedPhoto(drawing.id, photo.id, { caption: e.target.value })}
                            />
                            <div className="flex justify-between gap-2">
                              <label className="cursor-pointer">
                                <input type="file" accept="image/*" className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) void uploadCorrodedPhoto(drawing.id, photo, f);
                                    e.target.value = "";
                                  }} />
                                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!editable || corrodedBusy === `${drawing.id}:${photo.id}`} asChild>
                                  <span>
                                    <RefreshCcw className="mr-1 h-3 w-3" /> Replace
                                  </span>
                                </Button>
                              </label>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs text-red-600 hover:text-red-700"
                                disabled={!editable || corrodedBusy === `${drawing.id}:${photo.id}`}
                                onClick={() => void removeCorrodedPhoto(drawing.id, photo)}
                              >
                                <Trash2 className="mr-1 h-3 w-3" /> Remove
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <p className="text-[10px] text-zinc-400">
                      Photographs print at six per page, in order, under this drawing&apos;s own pages — never mixed with another drawing&apos;s photographs.
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
      </>
      ) : null}

      {/* ═══ REMANENT LIFE CALCULATION PAGE (section 7, subs 7.1–7.7) ═══ */}
      {currentStep === calcStep && (state.remanentLifeCalculation.enabled || RLA_CALC_KEYS.some((k) => state.remanentLifeCalculation.subs[k].enabled)) ? (
      <>
      {calcResult.errors.length > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <p className="mb-1 font-semibold">The calculation is incomplete — enter the missing data (nothing is assumed):</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {calcResult.errors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        </div>
      )}
      {calcResult.warnings.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="mb-1 font-semibold">Code-limit warnings:</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {calcResult.warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </div>
      )}

      {/* ── Design Data — equipment, vessel orientation, head geometry ── */}
      {state.remanentLifeCalculation.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>Design Data</CardTitle>
          <RemoveSectionButton
            label={RLA_SECTION_TITLES.remanentLifeCalculation}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, enabled: false } }))}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">Equipment name (cover page)</Label>
              <SuggestInput field="equipmentDescription" value={state.equipmentName} disabled={!editable}
                placeholder="e.g. CSA Horizontal Storage Tank"
                onChange={(v) => setState((s) => ({ ...s, equipmentName: v.slice(0, 200) }))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Vessel orientation</Label>
              <Select value={state.calc.vesselOrientation} onValueChange={(v) => patchCalc({ vesselOrientation: v as RlaCalcInput["vesselOrientation"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="HORIZONTAL">Horizontal pressure vessel</SelectItem>
                  <SelectItem value="VERTICAL">Vertical pressure vessel</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Head type (dish end geometry)</Label>
              <Select value={state.calc.headType} onValueChange={(v) => patchCalc({ headType: v as RlaCalcInput["headType"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RLA_HEAD_TYPES.map((h) => (
                    <SelectItem key={h.value} value={h.value}>{h.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-zinc-500">Formulas per {calcResult.headClause} — never interchanged between geometries.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">Design pressure P</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.designPressure} disabled={!editable}
                  placeholder="e.g. 2" onChange={(e) => patchCalc({ designPressure: e.target.value })} />
                <Select value={state.calc.pressureUnit} onValueChange={(v) => patchCalc({ pressureUnit: v as RlaCalcInput["pressureUnit"] })}>
                  <SelectTrigger className="w-[7.5rem] shrink-0 border-amber-300 bg-[#FCF7E3]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RLA_PRESSURE_UNITS.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {/* Unit selectors (client request): the entered value is
                preserved; computeRla converts to canonical mm internally.
                Pale yellow = type here (editor only, never exported). */}
            <div className="space-y-1">
              <Label className="text-xs">Corrosion allowance CA</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.corrosionAllowance} disabled={!editable}
                  placeholder="e.g. 1.5" onChange={(e) => patchCalc({ corrosionAllowance: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.corrosionAllowanceUnit ?? "mm"}
                  onChange={(e) => patchCalc({ corrosionAllowanceUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_THICKNESS_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Shell inside diameter D</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.shellDiameterMm} disabled={!editable}
                  placeholder="e.g. 2500" onChange={(e) => patchCalc({ shellDiameterMm: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.shellDiameterUnit ?? "mm"}
                  onChange={(e) => patchCalc({ shellDiameterUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_DIAMETER_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Shell design thickness</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.shellDesignThicknessMm} disabled={!editable}
                  placeholder="e.g. 6" onChange={(e) => patchCalc({ shellDesignThicknessMm: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.shellDesignThicknessUnit ?? "mm"}
                  onChange={(e) => patchCalc({ shellDesignThicknessUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_THICKNESS_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
      ) : null}

      {/* ── 1. Allowable Stress Values ── */}
      {state.remanentLifeCalculation.subs.allowableStress.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.allowableStress", RLA_CALC_LABELS.allowableStress)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.allowableStress}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, allowableStress: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">Allowable stress S</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.allowableStress} disabled={!editable}
                  placeholder="e.g. 115" onChange={(e) => patchCalc({ allowableStress: e.target.value })} />
                <Select value={state.calc.stressUnit} onValueChange={(v) => patchCalc({ stressUnit: v as RlaCalcInput["stressUnit"] })}>
                  <SelectTrigger className="w-[7.5rem] shrink-0 border-amber-300 bg-[#FCF7E3]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RLA_PRESSURE_UNITS.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <NumField label="Joint efficiency E (UW-12)" value={state.calc.jointEfficiency} disabled={!editable}
              placeholder="e.g. 1" onChange={(v) => patchCalc({ jointEfficiency: v })} />
            <NumField label="Shell MOC" value={state.calc.shellMoc} disabled={!editable}
              placeholder="e.g. SA 240, SS316L" onChange={(v) => patchCalc({ shellMoc: v })} />
            <NumField label="Head MOC" value={state.calc.headMoc} disabled={!editable}
              placeholder="e.g. SA 240, SS316L" onChange={(v) => patchCalc({ headMoc: v })} />
            <NumField label="Nozzle MOC" value={state.calc.nozzleMoc} disabled={!editable}
              placeholder="e.g. SA 312, TP316L" onChange={(v) => patchCalc({ nozzleMoc: v })} />
          </div>
          <p className="text-xs text-muted-foreground">
            Maximum allowable stress at design temperature per ASME Section II, Part D; joint efficiency per ASME VIII-1, UW-12.
          </p>
        </CardContent>
      </Card>
      ) : null}

      {/* ── 2. Shell Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.shellMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.shellMinThickness", RLA_CALC_LABELS.shellMinThickness)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.shellMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, shellMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          {calcResult.shell ? <CalcStepsTable steps={calcResult.shell.steps} /> : (
            <p className="text-xs text-muted-foreground">Enter the design data above to compute the shell required thickness (t = P·R / (S·E − 0.6·P), ASME VIII-1 UG-27(c)(1)).</p>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 3. Dish End Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.dishEndMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.dishEndMinThickness", RLA_CALC_LABELS.dishEndMinThickness)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.dishEndMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, dishEndMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">Dish end inside diameter D</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.dishDiameterMm} disabled={!editable}
                  placeholder="e.g. 2500" onChange={(e) => patchCalc({ dishDiameterMm: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.dishDiameterUnit ?? "mm"}
                  onChange={(e) => patchCalc({ dishDiameterUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_DIAMETER_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Dish end design thickness</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" className="border-amber-300 bg-[#FCF7E3]" value={state.calc.dishDesignThicknessMm} disabled={!editable}
                  placeholder="e.g. 6" onChange={(e) => patchCalc({ dishDesignThicknessMm: e.target.value })} />
                <select className="w-[4.7rem] shrink-0 rounded-md border border-amber-300 bg-[#FCF7E3] px-1 text-xs" disabled={!editable}
                  value={state.calc.dishDesignThicknessUnit ?? "mm"}
                  onChange={(e) => patchCalc({ dishDesignThicknessUnit: e.target.value as RlaLengthUnit })}>
                  {RLA_THICKNESS_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </div>
            </div>
            {(state.calc.headType === "TORI_GENERAL") && (
              <>
                <NumField label="Inside crown radius L (mm)" value={state.calc.dishCrownRadiusMm} disabled={!editable}
                  placeholder="e.g. 2500" onChange={(v) => patchCalc({ dishCrownRadiusMm: v })} />
                <NumField label="Inside knuckle radius r (mm)" value={state.calc.dishKnuckleRadiusMm} disabled={!editable}
                  placeholder="e.g. 250" onChange={(v) => patchCalc({ dishKnuckleRadiusMm: v })} />
              </>
            )}
            {(state.calc.headType === "TORI_STANDARD") && (
              <NumField label="Inside knuckle radius r (mm, ≥ 6 % L)" value={state.calc.dishKnuckleRadiusMm} disabled={!editable}
                placeholder="optional geometry check" onChange={(v) => patchCalc({ dishKnuckleRadiusMm: v })} />
            )}
            {(state.calc.headType === "ELL_GENERAL") && (
              <NumField label="Shape factor K (UG-32(d), Table 1-4.1)" value={state.calc.dishEllipsoidK} disabled={!editable}
                placeholder="e.g. 1.54 — from D / 2h" onChange={(v) => patchCalc({ dishEllipsoidK: v })} />
            )}
            {(state.calc.headType === "FLAT") && (
              <NumField label="Flat-head factor C (UG-34)" value={state.calc.dishFlatC} disabled={!editable}
                placeholder="per attachment style" onChange={(v) => patchCalc({ dishFlatC: v })} />
            )}
            {(state.calc.headType === "CONICAL") && (
              <NumField label="Half apex angle α (degrees)" value={state.calc.dishApexAngleDeg} disabled={!editable}
                placeholder="e.g. 30" onChange={(v) => patchCalc({ dishApexAngleDeg: v })} />
            )}
          </div>
          {calcResult.dish ? <CalcStepsTable steps={calcResult.dish.steps} /> : (
            <p className="text-xs text-muted-foreground">
              Enter the design data above — the formula is selected by the head type ({RLA_HEAD_LABEL[state.calc.headType]}) and never interchanged.
            </p>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 4. Nozzle Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.nozzleMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.nozzleMinThickness", RLA_CALC_LABELS.nozzleMinThickness)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.nozzleMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, nozzleMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Nozzle details & design data are shown directly (client request):
              the default entry is always visible — no Add Nozzle step. */}
          {nozzleRows.map((n, idx) => {
            const res = calcResult.nozzles.find((x) => x.id === n.id);
            const isVirtual = n.id === VIRTUAL_NOZZLE_ID && state.calc.nozzles.length === 0;
            return (
              <div key={n.id} className="space-y-3 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{n.label.trim() || `Nozzle ${idx + 1}`}</p>
                  {editable && !isVirtual && (
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600 hover:text-red-700"
                      onClick={() => void removeNozzle(n.id)}>
                      <Minus className="mr-1 h-3.5 w-3.5" /> Remove
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <NumField label="Label" value={n.label} disabled={!editable} placeholder="N1 (Inlet)"
                    onChange={(v) => void patchNozzle(n.id, { label: v })} />
                  <NumField label="Pipe OD (mm)" value={n.odMm} disabled={!editable} placeholder="e.g. 48.3"
                    onChange={(v) => void patchNozzle(n.id, { odMm: v })} />
                  <NumField label="Design thickness (mm)" value={n.designThickness} disabled={!editable} placeholder="e.g. 3.68"
                    onChange={(v) => void patchNozzle(n.id, { designThickness: v })} />
                  <NumField label="Table UG-45 t + CA — tb3 (mm)" value={n.tb3} disabled={!editable} placeholder="e.g. 3.22"
                    onChange={(v) => void patchNozzle(n.id, { tb3: v })} />
                  <NumField label="External-pressure t — tb2 (mm)" value={n.tb2} disabled={!editable} placeholder="0 when not established"
                    onChange={(v) => void patchNozzle(n.id, { tb2: v })} />
                </div>
                {res && <CalcStepsTable steps={res.steps} />}
              </div>
            );
          })}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 5. Shell Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.shellLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.shellLife", RLA_CALC_LABELS.shellLife)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.shellLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, shellLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Automatic linking (client request): t initial follows the
              shell design thickness; ST and the remaining life share the
              same latest t actual by model. */}
          <ReadingsGrid readings={state.calc.readingsShell} disabled={!editable} linkedInitial
            onChange={(patch) => patchCalcReadings("readingsShell", patch)} />
          {calcResult.shell ? <RatesSummary result={calcResult.shell} dp={2} /> : null}
          {calcResult.shell ? <CalcStepsTable steps={calcResult.shell.steps.filter((st) => st.label.includes("corrosion rate") || st.label.includes("remaining life") || st.label.includes("Remaining life") || st.label.includes("Half remaining"))} dp={2} /> : null}
          {/* Next inspection due — Month and Year selectors (client request):
              fast direct selection, no scrolling calendar, no day required. */}
          <div className="grid grid-cols-1 gap-2 sm:max-w-md">
            <Label className="text-xs">Next inspection due (Month and Year)</Label>
            <div className="rounded-md border bg-zinc-50 px-3 py-2 text-sm">
              {state.calc.nextInspectionMonth
                ? fmtMonthYearLabel(state.calc.nextInspectionMonth)
                : shellNextDue?.label ?? "—"}
              <span className="block text-[11px] font-normal text-muted-foreground">
                {state.calc.nextInspectionMonth
                  ? "Manually approved month"
                  : shellNextDue
                    ? shellNextDue.basis
                    : "Computed once the ½ remaining life and the inspection date are available"}
              </span>
            </div>
            <div className="flex gap-2">
              <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs" disabled={!editable}
                value={(state.calc.nextInspectionMonth ?? "").slice(5, 7)}
                onChange={(e) => patchCalc({ nextInspectionMonth: e.target.value
                  ? `${(state.calc.nextInspectionMonth ?? "").slice(0, 4) || String(new Date().getFullYear())}-${e.target.value}`
                  : "" })}>
                <option value="">Month…</option>
                {RLA_MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>)}
              </select>
              <select className="h-8 w-full rounded-md border border-amber-300 bg-[#FCF7E3] px-2 text-xs" disabled={!editable}
                value={(state.calc.nextInspectionMonth ?? "").slice(0, 4)}
                onChange={(e) => patchCalc({ nextInspectionMonth: e.target.value
                  ? `${e.target.value}-${(state.calc.nextInspectionMonth ?? "").slice(5, 7) || "01"}`
                  : "" })}>
                <option value="">Year…</option>
                {Array.from({ length: 31 }, (_, i) => String(new Date().getFullYear() + i)).map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
            {state.calc.nextInspectionMonth ? (
              <Button variant="ghost" size="sm" className="h-7 w-fit px-2 text-xs" disabled={!editable}
                onClick={() => patchCalc({ nextInspectionMonth: "" })}>
                Clear approved month (use computed date)
              </Button>
            ) : null}
            {/* Continuous automatic save status (client request) — "Saved"
                only after the database confirmed the write. */}
            <p className="text-[11px] text-muted-foreground" role="status" aria-live="polite">
              {autoSaveStatus === "saving"
                ? "Saving…"
                : autoSaveStatus === "saved"
                  ? "Saved — entries persist automatically"
                  : autoSaveStatus === "error"
                    ? <>Save failed — your entries are kept. <button type="button" className="font-medium underline" onClick={retryAutoSave}>Retry now</button></>
                    : null}
            </p>
          </div>
        </CardContent>
      </Card>
      ) : null}

      {/* ── 6. Dish End Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.dishEndLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.dishEndLife", RLA_CALC_LABELS.dishEndLife)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.dishEndLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, dishEndLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <ReadingsGrid readings={state.calc.readingsDish} disabled={!editable}
            onChange={(patch) => patchCalcReadings("readingsDish", patch)} />
          {calcResult.dish ? <RatesSummary result={calcResult.dish} /> : null}
          {calcResult.dish ? <CalcStepsTable steps={calcResult.dish.steps.filter((st) => st.label.includes("corrosion rate") || st.label.includes("remaining life") || st.label.includes("Remaining life") || st.label.includes("Half remaining"))} /> : null}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 7. Nozzle Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.nozzleLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{numbered("calc.nozzleLife", RLA_CALC_LABELS.nozzleLife)}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.nozzleLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, nozzleLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Same nozzle rows as the thickness section — readings stay in
              sync automatically (client request: section opens directly). */}
          {nozzleRows.map((n, idx) => {
            const res = calcResult.nozzles.find((x) => x.id === n.id);
            return (
              <div key={n.id} className="space-y-3 rounded-md border p-3">
                <p className="text-sm font-semibold">{n.label.trim() || `Nozzle ${idx + 1}`}</p>
                <ReadingsGrid readings={n.readings} disabled={!editable}
                  onChange={(patch) => void patchNozzleReadings(n.id, patch)} />
                {res ? <RatesSummary result={res} /> : null}
              </div>
            );
          })}
        </CardContent>
      </Card>
      ) : null}
      </>
      ) : null}

      {/* ═══ INSPECTION PHOTOGRAPHS PAGE (section 8) ═══ */}
      {currentStep === photosStep ? (
        <Card>
          <CardHeader>
            <CardTitle>{numbered("photos", RLA_BODY_TITLES.photos)}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Upload the inspection photographs with captions — every photograph prints on its own
              page at its original aspect ratio, in the order shown here. Use the arrows to arrange
              the pages; replace or remove any photograph without touching the others.
            </p>
            {state.photos.length === 0 && editable ? (
              /* CLIENT REQUEST: the large upload box is the main upload area —
                 click, drag-and-drop and Ctrl+V paste all add photographs. */
              <label
                {...pasteZoneHandlers((files) => {
                  if (!report) return;
                  for (const f of files) void uploadPhoto(null, f);
                })}
                className="block cursor-pointer rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 p-8 text-center transition-colors hover:border-amber-400 hover:bg-amber-50/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const files = extractUploadableFiles(e.dataTransfer);
                  if (!files.length || !report) return;
                  e.preventDefault();
                  for (const f of files) void uploadPhoto(null, f);
                }}
              >
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (report) for (const f of files) void uploadPhoto(null, f);
                  }}
                />
                <ImagePlus className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">
                  No photographs added yet — click here, then press Ctrl+V / ⌘V to paste — or drag and drop.
                </p>
                <div className="mt-2 flex items-center justify-center gap-2">
                  <BrowseFilesButton
                    onPick={(btn) =>
                      btn
                        .closest("label")
                        ?.querySelector<HTMLInputElement>("input[type=file]")
                        ?.click()
                    }
                  />
                </div>
              </label>
            ) : (
              state.photos.length === 0 ? (
                <div className="rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 p-8 text-center">
                  <ImagePlus className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">No photographs added yet.</p>
                </div>
              ) : null
            )}
            {state.photos.map((ph, idx) => (
              <div key={ph.id} className="space-y-3 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">Photograph {idx + 1}</p>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" className="h-7 px-2"
                      title="Move earlier in the report"
                      disabled={idx === 0 || !editable || photoBusy !== null}
                      onClick={() => movePhoto(ph.id, -1)}>↑</Button>
                    <Button size="sm" variant="outline" className="h-7 px-2"
                      title="Move later in the report"
                      disabled={idx === state.photos.length - 1 || !editable || photoBusy !== null}
                      onClick={() => movePhoto(ph.id, 1)}>↓</Button>
                  </div>
                </div>
                <div className="relative flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3" style={{ minHeight: 220 }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(ph.path)}&v=${imgBust}`}
                    alt={ph.caption || `Photograph ${idx + 1}`}
                    className="max-h-[420px] max-w-full object-contain"
                  />
                  {/* CLIENT REQUEST: small X clear/remove control */}
                  <button
                    type="button"
                    title="Remove photograph"
                    disabled={!editable || photoBusy !== null}
                    className="absolute right-2 top-2 rounded-full bg-white/95 p-1.5 text-zinc-600 shadow hover:text-red-600 disabled:opacity-50"
                    onClick={() => void removePhoto(ph)}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {photoBusy === ph.id && (
                  <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Working…
                  </p>
                )}
                <div className="space-y-1.5">
                  <Label className="text-xs">Caption (printed directly below the photograph)</Label>
                  <Input value={ph.caption} disabled={!editable}
                    placeholder="e.g. General view of the shell external surface"
                    onChange={(e) =>
                      setState((s0) => ({
                        ...s0,
                        photos: s0.photos.map((p2) => (p2.id === ph.id ? { ...p2, caption: e.target.value.slice(0, 1000) } : p2)),
                      }))
                    } />
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <label className="cursor-pointer">
                    <input type="file" accept="image/*" className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void uploadPhoto(ph, f);
                        e.target.value = "";
                      }} />
                    <Button size="sm" variant="outline" disabled={!editable || photoBusy !== null} asChild>
                      <span><RefreshCcw className="mr-2 h-4 w-4" /> Replace</span>
                    </Button>
                  </label>
                  <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                    disabled={!editable || photoBusy !== null}
                    onClick={() => void removePhoto(ph)}>
                    <Trash2 className="mr-2 h-4 w-4" /> Remove
                  </Button>
                </div>
              </div>
            ))}
            {editable ? (
              <div className="flex justify-end">
                <label className="cursor-pointer">
                  <input type="file" accept="image/*" className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadPhoto(null, f);
                      e.target.value = "";
                    }} />
                  <Button size="sm" variant="outline" disabled={photoBusy === "new"} asChild>
                    <span>
                      {photoBusy === "new" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
                      Add Photograph
                    </span>
                  </Button>
                </label>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* ═══ CLOSING SECTIONS (the RLA Tank final pages) ═══
          Reference Documents (Sl.No. table) · Scope of Work · Equipment
          Used · Calibration Standards (rich text each) · Personnel
          Qualification and Certification (table) — printed after
          Inspection Photographs and before the certificates, exactly as
          the Tank RLA report's final sections. */}
      {currentStep === closingStep ? (
        <div className="space-y-4">
          {state.closing.referenceDocs.enabled ? (
            <Card>
              <CardHeader className="!flex flex-row items-center justify-between gap-2">
                <CardTitle>{numbered("referenceDocs", RLA_BODY_TITLES.referenceDocs)}</CardTitle>
                <RemoveSectionButton
                  label={RLA_BODY_TITLES.referenceDocs}
                  onClick={() =>
                    setState((s) => ({ ...s, closing: { ...s.closing, referenceDocs: { ...s.closing.referenceDocs, enabled: false } } }))
                  }
                />
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                        <th className="w-14 px-2 py-2">Sl.No.</th>
                        <th className="px-2 py-2">Reference Document</th>
                        <th className="w-16 px-2 py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.closing.referenceDocs.rows.map((r, i) => (
                        <tr key={r.id} className={`border-b last:border-0 ${r.deleted ? "opacity-40" : ""}`}>
                          <td className="px-2 py-1.5 text-xs text-zinc-500">{i + 1}</td>
                          <td className="px-2 py-1.5">
                            <Input
                              value={r.text}
                              placeholder="e.g. API 570 — Piping Inspection"
                              disabled={!editable || r.deleted}
                              className="text-sm"
                              onChange={(e) =>
                                setState((s) => ({
                                  ...s,
                                  closing: {
                                    ...s.closing,
                                    referenceDocs: {
                                      ...s.closing.referenceDocs,
                                      rows: s.closing.referenceDocs.rows.map((x) =>
                                        x.id === r.id ? { ...x, text: e.target.value } : x,
                                      ),
                                    },
                                  },
                                }))
                              }
                            />
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            {r.deleted ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[11px] text-blue-600"
                                title="Restore row"
                                disabled={!editable}
                                onClick={() =>
                                  setState((s) => ({
                                    ...s,
                                    closing: {
                                      ...s.closing,
                                      referenceDocs: {
                                        ...s.closing.referenceDocs,
                                        rows: s.closing.referenceDocs.rows.map((x) =>
                                          x.id === r.id ? { ...x, deleted: undefined } : x,
                                        ),
                                      },
                                    },
                                  }))
                                }
                              >
                                Restore
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 w-7 p-0 text-zinc-500 hover:text-red-600"
                                title="Delete row"
                                disabled={!editable}
                                onClick={() =>
                                  setState((s) => ({
                                    ...s,
                                    closing: {
                                      ...s.closing,
                                      referenceDocs: {
                                        ...s.closing.referenceDocs,
                                        rows: s.closing.referenceDocs.rows.map((x) =>
                                          x.id === r.id ? { ...x, deleted: true } : x,
                                        ),
                                      },
                                    },
                                  }))
                                }
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {editable ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setState((s) => ({
                        ...s,
                        closing: {
                          ...s.closing,
                          referenceDocs: {
                            ...s.closing.referenceDocs,
                            rows: [
                              ...s.closing.referenceDocs.rows,
                              { id: `ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, text: "" },
                            ],
                          },
                        },
                      }))
                    }
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add Reference Document
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {([
            {
              key: "scopeOfWork" as const,
              title: RLA_BODY_TITLES.scopeOfWork,
              note: "No scope of work has been entered for this section.",
            },
            {
              key: "equipmentUsed" as const,
              title: RLA_BODY_TITLES.equipmentUsed,
              note: "No equipment details have been entered for this section.",
            },
            {
              key: "calibrationStandards" as const,
              title: RLA_BODY_TITLES.calibrationStandards,
              note: "No calibration standards have been entered for this section.",
            },
          ]).map((sec) =>
            state.closing[sec.key].enabled ? (
              <Card key={sec.key}>
                <CardHeader className="!flex flex-row items-center justify-between gap-2">
                  <CardTitle>{numbered(sec.key, sec.title)}</CardTitle>
                  <RemoveSectionButton
                    label={sec.title}
                    onClick={() =>
                      setState((s) => ({ ...s, closing: { ...s.closing, [sec.key]: { ...s.closing[sec.key], enabled: false } } }))
                    }
                  />
                </CardHeader>
                <CardContent>
                  {editable ? (
                    <RichTextArea
                      value={state.closing[sec.key].value}
                      onChange={(v) =>
                        setState((s) => ({ ...s, closing: { ...s.closing, [sec.key]: { ...s.closing[sec.key], value: v } } }))
                      }
                      rows={7}
                      defaultJustify
                      placeholder={`Type the ${sec.title.toLowerCase()} here — same formatting toolbar as the other reports`}
                    />
                  ) : (
                    <div className="min-h-[100px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                      <RichTextDisplay value={state.closing[sec.key].value} defaultJustify />
                    </div>
                  )}
                </CardContent>
              </Card>
            ) : null,
          )}

          {/* Personnel Qualification and Certification — structured table */}
          <Card>
            <CardHeader>
              <CardTitle>{numbered("personnel", RLA_BODY_TITLES.personnel)}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                      <th className="w-14 px-2 py-2">Sl.No.</th>
                      <th className="px-2 py-2">Name</th>
                      <th className="px-2 py-2">Position</th>
                      <th className="px-2 py-2">Qualification</th>
                      <th className="w-16 px-2 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.closing.personnel.map((p, i) => (
                      <tr key={p.id} className="border-b last:border-0">
                        <td className="px-2 py-1.5 text-xs text-zinc-500">{i + 1}</td>
                        <td className="px-2 py-1.5">
                          <Input
                            value={p.name}
                            placeholder="Name"
                            disabled={!editable}
                            className="text-sm"
                            onChange={(e) =>
                              setState((s) => ({
                                ...s,
                                closing: {
                                  ...s.closing,
                                  personnel: s.closing.personnel.map((x) =>
                                    x.id === p.id ? { ...x, name: e.target.value } : x,
                                  ),
                                },
                              }))
                            }
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            value={p.position}
                            placeholder="Position"
                            disabled={!editable}
                            className="text-sm"
                            onChange={(e) =>
                              setState((s) => ({
                                ...s,
                                closing: {
                                  ...s.closing,
                                  personnel: s.closing.personnel.map((x) =>
                                    x.id === p.id ? { ...x, position: e.target.value } : x,
                                  ),
                                },
                              }))
                            }
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            value={p.qualification}
                            placeholder="Qualification"
                            disabled={!editable}
                            className="text-sm"
                            onChange={(e) =>
                              setState((s) => ({
                                ...s,
                                closing: {
                                  ...s.closing,
                                  personnel: s.closing.personnel.map((x) =>
                                    x.id === p.id ? { ...x, qualification: e.target.value } : x,
                                  ),
                                },
                              }))
                            }
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0 text-zinc-500 hover:text-red-600"
                            title="Delete row"
                            disabled={!editable}
                            onClick={() =>
                              setState((s) => ({
                                ...s,
                                closing: {
                                  ...s.closing,
                                  personnel: s.closing.personnel.filter((x) => x.id !== p.id),
                                },
                              }))
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {editable ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setState((s) => ({
                      ...s,
                      closing: {
                        ...s.closing,
                        personnel: [
                          ...s.closing.personnel,
                          { id: `per-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: "", position: "", qualification: "" },
                        ],
                      },
                    }))
                  }
                >
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add Personnel
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* ═══ CERTIFICATES (the RLA Tank-style certificate section) ═══
          The SAME structure and functionality as the Tank RLA report:
          an "Instrument Calibration" upload group (EQUIPMENT) and an
          "Inspector Certificates" group (PERSONNEL — NDT Level 3 optional,
          NDT Level 2), each with a click-to-open upload area (drag and
          drop + Ctrl+V paste included), the accepted PDF / PNG / JPG
          formats, replace and remove per certificate, and an optional
          caption printed under the certificate heading. Files are stored
          through the module upload endpoint; the metadata persists as
          complete structured rows inside formState.certificates, so the
          section, the review preview and the final PDF always agree. */}
      {currentStep === certificatesStep ? (
        <div className="space-y-4">
          {([
            {
              key: "EQUIPMENT" as const,
              card: "Instrument Calibration",
              groups: [{ prefix: null, label: null }],
              blurb: "Calibration certificates of the instruments used for this inspection (PDF, PNG or JPG — up to 50 MB per file).",
            },
            {
              key: "PERSONNEL" as const,
              card: "Inspector Certificates",
              groups: [
                // The RLA Tank slot order: the standard's own inspector
                // certificate first (API 570 for piping — API 653 in Tank
                // RLA), then the ASNT NDT certificates.
                { prefix: "API 570", label: "API 570 Inspector Certificate" },
                { prefix: "NDT Level 3", label: "NDT Level 3 Certificate (Optional)" },
                { prefix: "NDT Level 2", label: "NDT Level 2 Certificate" },
              ],
              blurb: "Inspector qualification certificates. Each subsection prints under its own heading in the report.",
            },
          ]).map((card) => (
            <Card key={card.key}>
              <CardHeader><CardTitle className="text-base">{card.card}</CardTitle></CardHeader>
              <CardContent className="space-y-5">
                {card.groups.map((g) => {
                  // Row selection per subsection: the NDT subsections claim
                  // the rows whose stored title carries their prefix (the
                  // same convention the Tank RLA upload uses); the plain
                  // Instrument Calibration list shows every EQUIPMENT row.
                  const rows = state.certificates
                    .filter((c) => (c.category === card.key))
                    .filter((c) => (g.prefix
                      ? c.title.startsWith(g.prefix)
                      : card.key === "EQUIPMENT" || (!c.title.startsWith("API 570") && !c.title.startsWith("NDT Level 3") && !c.title.startsWith("NDT Level 2"))))
                    .sort((a, b) => a.sortOrder - b.sortOrder);
                  return (
                    <div key={g.prefix ?? card.key} className="space-y-3">
                      {g.label ? (
                        <h4 className="text-sm font-semibold">{g.label}</h4>
                      ) : null}
                      <label
                        {...pasteZoneHandlers(
                          (files) => {
                            if (!report) return;
                            for (const f of files) void uploadCertificate(card.key, g.prefix, f);
                          },
                          !editable,
                        )}
                        className={`block cursor-pointer rounded-md border-2 border-dashed p-6 text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50 ${editable ? "border-zinc-300 bg-zinc-50 hover:border-amber-400 hover:bg-amber-50/40" : "pointer-events-none opacity-60"}`}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (!editable || !report) return;
                          const files = extractUploadableFiles(e.dataTransfer);
                          for (const f of files) void uploadCertificate(card.key, g.prefix, f);
                        }}
                      >
                        <input
                          data-zone-picker="1"
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []);
                            e.target.value = "";
                            for (const f of files) void uploadCertificate(card.key, g.prefix, f);
                          }}
                        />
                        <Upload className="mx-auto mb-2 h-7 w-7 text-muted-foreground" />
                        <p className="text-sm text-muted-foreground">
                          Click here to upload {g.prefix ? `${g.prefix} ` : ""}certificates — or drag and drop / press Ctrl+V to paste
                        </p>
                        <div className="mt-2 flex items-center justify-center gap-2">
                          <BrowseFilesButton
                            disabled={!editable}
                            onPick={(btn) =>
                              btn
                                .closest("[data-paste-zone]")
                                ?.querySelector<HTMLInputElement>("input[data-zone-picker]")
                                ?.click()
                            }
                          />
                        </div>
                        <div className="mt-3 flex items-center justify-center gap-1.5 text-[10px] text-muted-foreground">
                          {["PDF", "PNG", "JPG", "JPEG"].map((ext) => (
                            <Badge key={ext} variant="outline" className="text-[10px] font-normal">{ext}</Badge>
                          ))}
                          <span className="text-muted-foreground">·</span>
                          <span>Max 50 MB per file</span>
                        </div>
                      </label>
                      {rows.length > 0 ? (
                        <div className="space-y-2">
                          {rows.map((c) => (
                            <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-md border p-2">
                              <div className="flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded border bg-white">
                                {c.fileExtension.toLowerCase() === ".pdf" ? (
                                  <span className="text-center text-[10px] font-semibold text-zinc-500">PDF<br />Certificate</span>
                                ) : (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={`/api/rla/${report.id}/upload?kind=certificate&path=${encodeURIComponent(c.filePath)}&v=${imgBust}`}
                                    alt={c.fileName}
                                    className="max-h-full max-w-full object-contain"
                                  />
                                )}
                              </div>
                              <div className="min-w-[200px] flex-1 space-y-1">
                                <p className="text-sm font-medium leading-tight">{c.fileName}</p>
                                <p className="text-[10px] text-muted-foreground">
                                  {c.fileExtension.replace(".", "").toUpperCase()} certificate · prints under “{
                                    c.category === "EQUIPMENT"
                                      ? "Instrument Calibration Certificate"
                                      : c.title.includes("NDT Level 3")
                                        ? "NDT Level 3 Certificate"
                                        : c.title.includes("NDT Level 2")
                                          ? "NDT Level 2 Certificate"
                                          : "Inspector Certificate"
                                  }”
                                </p>
                                <Input
                                  className="h-7 text-xs"
                                  value={c.caption}
                                  disabled={!editable}
                                  placeholder="Optional caption (printed under the certificate heading)"
                                  onChange={(e) => updateCertificateCaption(c.id, e.target.value)}
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <label className="cursor-pointer">
                                  <input
                                    type="file"
                                    accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                                    className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      e.target.value = "";
                                      if (f) void uploadCertificate(c.category, g.prefix, f, c.id);
                                    }}
                                  />
                                  <Button size="sm" variant="outline" disabled={!editable || certBusy !== null} asChild>
                                    <span>
                                      {certBusy === c.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCcw className="mr-2 h-4 w-4" />}
                                      Replace
                                    </span>
                                  </Button>
                                </label>
                                <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                                  disabled={!editable || certBusy !== null}
                                  onClick={() => void removeCertificate(c)}>
                                  <Trash2 className="mr-2 h-4 w-4" /> Remove
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="rounded-md border border-dashed border-zinc-200 px-3 py-2 text-center text-xs text-zinc-500">
                          No certificates uploaded in this subsection yet.
                        </p>
                      )}
                      {certBusy === "new" ? (
                        <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading…
                        </p>
                      ) : null}
                    </div>
                  );
                })}
                <p className="text-xs text-muted-foreground">{card.blurb}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      {/* ═══ EQUIPMENT DRAWING PAGES (report section 1 — one drawing per PDF page) ═══ */}
      {currentStep >= drawingStart && currentStep < techDataStep && (() => {
        const idx = currentStep - drawingStart;
        const drawing = enabledDrawings[idx];
        if (!drawing) return null;
        return (
          <Card>
            <CardHeader className="!flex flex-row items-center justify-between gap-2">
              <CardTitle>1. Equipment Drawing — {drawing.heading.trim() || `Drawing ${idx + 1}`}</CardTitle>
              <RemoveSectionButton
                label={drawing.heading.trim() || `Drawing ${idx + 1}`}
                onClick={() => removeDrawing(drawing.id)}
              />
            </CardHeader>
            <CardContent className="space-y-4">
              {drawing.enabled === false ? (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  This drawing is excluded from the report — it will not appear in the PDF or the
                  Table of Contents. Restore it from the Removed sections panel below.
                </p>
              ) : null}
              <div className="space-y-1.5">
                <Label className="text-xs">Drawing heading (shown above the drawing)</Label>
                <Input
                  value={drawing.heading}
                  disabled={!editable}
                  placeholder="Drawing 1 — auto-numbered, editable"
                  onChange={(e) => updateDrawing(drawing.id, { heading: e.target.value })}
                />
              </div>
              {drawing.imagePath ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3" style={{ minHeight: 260 }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(drawing.imagePath)}&v=${imgBust}`}
                      alt={drawing.heading}
                      className="max-h-[480px] max-w-full object-contain"
                    />
                  </div>
                  {drawingBusy === drawing.id && (
                    <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading…
                    </p>
                  )}
                  <div className="flex justify-center gap-2">
                    <label className="cursor-pointer">
                      <input type="file" accept="image/*" className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadDrawingImage(drawing.id, f);
                          e.target.value = "";
                        }} />
                      <Button size="sm" variant="outline" disabled={!editable || drawingBusy === drawing.id} asChild>
                        <span>
                          <RefreshCcw className="mr-2 h-4 w-4" /> Replace Drawing
                        </span>
                      </Button>
                    </label>
                    <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                      disabled={!editable || drawingBusy === drawing.id}
                      onClick={() => void clearDrawingImage(drawing.id)}>
                      <Trash2 className="mr-2 h-4 w-4" /> Remove Drawing
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  {...pasteZoneHandlers(
                    (files) => {
                      const f = files[0];
                      if (f && editable) void uploadDrawingImage(drawing.id, f);
                    },
                    !editable,
                  )}
                  className="border-2 border-dashed border-zinc-300 rounded-md p-8 text-center cursor-pointer hover:border-amber-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files?.[0];
                    if (f && editable) void uploadDrawingImage(drawing.id, f);
                  }}
                >
                  {/* Paste-ready dropzone: clicking focuses the zone so Ctrl+V
                      pastes straight into THIS drawing section; the drawing is
                      picked via the explicit Browse button or drag and drop. */}
                  <PenTool className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
                  <p className="text-sm text-muted-foreground">
                    Click here, then press Ctrl+V / ⌘V to paste — or drag and drop the drawing here
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    One drawing per page · original aspect ratio preserved · up to 20 MB
                  </p>
                  <div className="mt-2 flex items-center justify-center gap-2">
                    <BrowseFilesButton
                      disabled={!editable}
                      onPick={(btn) =>
                        btn
                          .closest("[data-paste-zone]")
                          ?.querySelector<HTMLInputElement>("input[data-zone-picker]")
                          ?.click()
                      }
                    />
                  </div>
                  <input
                    data-zone-picker="1"
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f && editable) void uploadDrawingImage(drawing.id, f);
                    }}
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs">Caption (shown directly below the drawing)</Label>
                <Input
                  value={drawing.caption}
                  disabled={!editable}
                  placeholder="e.g. Shell course arrangement with marked CML locations"
                  onChange={(e) => updateDrawing(drawing.id, { caption: e.target.value })}
                />
              </div>
              {editable && (
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={() => void addDrawing()}>
                    <Plus className="mr-1.5 h-4 w-4" /> Add Drawing
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })()}

      {/* ── Removed sections (restore) ── */}
      {removedSections.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Removed sections</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {removedSections.map((r) => (
              <Button key={r.key} variant="outline" size="sm" className="h-8 text-xs" onClick={r.restore}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Restore &ldquo;{r.label}&rdquo;
              </Button>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* ── Wizard navigation — Previous / Save & Next on every page ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        {step > 1 ? (
          <Button variant="ghost" onClick={goPrevious} disabled={saving}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" onClick={exportPdf}>
            <Download className="mr-2 h-4 w-4" /> Export PDF
          </Button>
          <Button variant="outline" onClick={() => openRlaReport(report.id)}>
            Open Preview
          </Button>
          <Button onClick={() => void saveAll(false)} disabled={saving || !editable}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving || !editable || step >= lastStep}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* ── Standard bottom action bar — same section as every other report.
          Rendered at the bottom of the final wizard page, after all report
          fields and tables. ── */}
      {currentStep === lastStep ? (
        <ReportBottomActions
          saving={saving}
          disabled={!editable}
          isEdit
          onUpdate={() => void saveAll(false)}
          onSaveDraft={() => void saveAll(false)}
          onOpenPreview={() => { void saveAll(true); }}
          onReview={report ? () => openRlaReport(report.id) : undefined}
        />
      ) : null}
    </div>
  );
}
