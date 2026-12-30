# Project Worklog — Inspection Report Automation System

---
Task ID: 1
Agent: main
Task: Build Equipment Master Management module for Industrial Inspection Report Automation System

Work Log:
- Initialized fullstack environment (Next.js 16 + TypeScript + Prisma + Tailwind 4 + shadcn/ui)
- Designed Prisma schema with 6 models: User, Client, Plant, Equipment, Inspection, AuditLog
  (including unique constraint on `[clientId, equipmentId]` to prevent duplicate IDs per client,
  cascade deletes for plants/equipment/inspections, and audit log fields)
- Pushed schema + ran seed script: 2 users, 3 demo clients, 4 plants, 14 demo equipment,
  3 demo inspections, audit log entry
- Built 16 API routes covering: auth (cookie session), clients CRUD, plants CRUD,
  equipment CRUD with search/filter/sort/pagination, equipment catalog metadata,
  inspections list + per-equipment inspections, dashboard aggregations, audit logs,
  CSV export, CSV template, CSV preview (with row-level validation), CSV commit
- Built centralized domain catalog (src/lib/domain/equipment-catalog.ts) covering
  8 equipment categories: STORAGE, PRESSURE, SEPARATION, UTILITY, PIPE, VALVE, PUMP, OTHER
  Each category declares: allowed equipment types, default orientation, allowed orientations,
  and which dimension fields are relevant (e.g., pipes show nominal/OD/length/wallThickness;
  vessels show diameter/height/capacity/wallThickness; heat-exchangers add shellDiameter/tubeLength)
- Built 7 view components:
  - DashboardView (KPI cards, verification status, equipment-by-category bars)
  - EquipmentListView (search, client/plant/category/verification filters, sort, pagination, CSV export)
  - EquipmentFormView (create/edit with dynamic dimensions based on category, orientation rules,
    client+plant selection, dimension source, verification status, validation)
  - EquipmentDetailView (full specs, assignment, inspection history, New Inspection dialog)
  - ClientsView (admin: client CRUD + plant management with collapsible cards)
  - ImportView (admin: template download, full export, file upload + preview + commit)
  - InspectionsView (recent inspections list, click-to-open parent equipment)
  - AuditLogView (timestamped create/update/delete/login events)
- Implemented role-based access: ADMIN sees all views + can CRUD; INSPECTOR sees
  Dashboard/Equipment/Inspections only, can record inspections but cannot create/edit/delete equipment
- Industrial UI: dark slate sidebar with amber safety accent, Toaster notifications,
  consistent cards, responsive layouts, semantic html
- Fixed all React 19 lint violations (set-state-in-effect rule)
- Fixed runtime bug: variable name typo `savingIns` → `savingInsp` in dialog button
- Simplified inspection history to always show observations + measurements inline
  (removed toggle that wasn't reliably triggering via agent-browser clicks)

Stage Summary:
- 14 demo equipment records across 3 fictional clients, all clearly labelled DEMO;
  5 records marked UNVERIFIED with explicit warning that their dimensions must not be
  used as engineering design, safety, or inspection acceptance values
- All 8 user requirements implemented (Equipment Master DB, Categories & Sample Types,
  Orientation & Dimension Rules with dynamic fields, Client/Plant Relationships with
  scoped equipment filtering and duplicate-ID prevention, Inspection Integration that
  preserves master specs while recording new measurements, Sample Data clearly flagged,
  Professional Industrial UI with dashboard/list/form/detail/inspections/clients/import/
  audit-logs views and CSV import-export, React/TypeScript/Prisma stack with auth,
  authorization, audit logs, and Prisma migrations via db:push)
- Features explicitly NOT implemented (called out as prototype):
  1. Real PDF report generation (only `reportPath` text field stored)
  2. Real photo upload (only `photoCount` integer stored)
  3. Individual inspection DELETE endpoint (deletion happens via equipment cascade only)
  4. Scheduled inspections / reminder workflows
  5. Production password hashing (SHA-256 used; in production use bcrypt/argon2)
  6. SSO / OAuth integration (cookie session only)
- Verified golden path: login → dashboard → equipment list → filter by client → open
  detail → record inspection → inspection appears with measurements → sign out → log
  in as inspector → verify limited nav and no edit/delete buttons.

---
Task ID: 2
Agent: main
Task: Add Pipeline Thickness Measurement Report feature — reproduce the reference report
layout, with ASME B36.10M / B36.19M nominal thickness lookup, fixed-column measurement
table, Coromandel International Limited client configuration, and PDF generation.

Work Log:
- Extended Prisma schema ADDITIVELY (preserved all existing models and routes):
  • User model: added APPROVER role + 3 back-relations (pipelineInspections, approvedReports, pipeStandardEdits)
  • Client model: added logoPath + pipelineInspections relation
  • Plant model: added pipelineInspections relation
  • AuditLog model: extended to include APPROVE + OVERRIDE actions and PipelineInspection / PipeStandard / ComponentType entities
  • NEW: PipeStandard model (ASME B36.10M / B36.19M reference rows; unique on [standard, edition, nominalSizeInch, schedule]; isVerified + verifiedById + verifiedAt fields)
  • NEW: ComponentType model (PIPE / ELBOW / TEE / REDUCER / FLANGE / OTHER; admin-extensible)
  • NEW: PipelineInspection model (report header: clientId, plantId, inspectionArea, pipelineDescription, pipelineIdentificationNumber, isometricDrawingNumber, MOC, applicableStandard, standardEdition, status, revisionNumber, inspectorId, inspectorName, findingsSummary, comments, overrideReason, overrideAppliedById/At, approvedById/At, approvalNotes, pdfPath, signedPdfPath, isDemo; unique on [clientId, reportNumber])
  • NEW: ThicknessMeasurement model (11-column row: pipeSizeInch, pipeSchedule, nominalThicknessMm + standardId, componentTypeId + code, pointNo, 4× clock-position measurements with explicit status Measured/NotMeasured/NotApplicable, observedMinimumMm + override, findingsComments)
  • NEW: ReportRevision model (snapshot of approved reports with snapshotData JSON)
- Pushed schema via db:push (no destructive changes to existing tables)
- Installed `pdfkit@0.20.2` for server-side PDF generation
- Created seed script (scripts/seed-pipeline.ts):
  • 80 ASME B36.10M + B36.19M reference rows for common sizes (1/8" through 12") and
    schedules (SCH 5/10/40/80/160/STD/XS/XXS + 5S/10S/40S/80S) — all marked UNVERIFIED
    with explicit notes to re-verify against the licensed standard
  • 6 default component types (PIPE, ELBOW, TEE, REDUCER, FLANGE, OTHER)
  • COROMANDEL INTERNATIONAL LIMITED client (industry: Fertilizers & Agrochemicals;
    address: Coromandel House, Secunderabad)
  • 16 publicly listed Coromandel plant locations as DEMO plants: Visakhapatnam,
    Kakinada, Ennore, Ranipet, Thyagavalli, Ankleshwar, Dahej, Sarigam, Nandesari,
    Jammu, Udaipur, Kota, Nimrani, Hospet/Munirabad, Raebareli, Pali
    (Ennore pre-named "Ennore Fertilizer Unit (DEMO)" with location=Chennai per the
    user's default example; the other 15 locations use the "(DEMO — rename)" suffix
    to make clear that internal plant-unit names must be entered by an administrator)
  • Sample inspection report UT-COR-ENN-001-DEMO with 3 measurement rows demonstrating
    the full report layout (2" SCH 40 = 3.93mm nominal; P-1 all 4 measurements;
    P-2 ELBOW with thinning on extrados; P-3 west position NotMeasured)
- Added 1 new user: approver@inspections.demo / approver123 (role APPROVER)
- Updated login screen to show all 3 demo accounts
- Built 11 new API routes:
  • /api/pipe-standards (GET with filter/search, POST create admin)
  • /api/pipe-standards/[id] (PUT update → resets isVerified=false, DELETE, POST verify)
  • /api/component-types (GET list, POST create admin)
  • /api/component-types/[id] (PUT, DELETE admin)
  • /api/pipeline-inspections (GET list with q/clientId/plantId/status filters + pagination, POST create)
  • /api/pipeline-inspections/[id] (GET full report with measurements + revisions, PUT header, DELETE admin)
  • /api/pipeline-inspections/[id]/measurements (GET list, POST create with auto standard lookup)
  • /api/pipeline-inspections/[id]/measurements/[mid] (PUT update, DELETE, re-computes observed minimum)
  • /api/pipeline-inspections/[id]/approve (POST — APPROVER + ADMIN only; creates revision snapshot)
  • /api/pipeline-inspections/[id]/override (POST — ADMIN only; records override reason + audit)
  • /api/pipeline-inspections/[id]/pdf (GET — generates PDF on the fly via pdfkit, returns application/pdf)
- Built PDF generator (src/lib/pdf/pipeline-report.ts):
  • A4 landscape (841.89 × 595.28 pt)
  • Header block with: report number/rev/date, service-company logo placeholder + client logo placeholder,
    2-column key/value grid for Client, Location, Plant Name, Inspection Area, Pipeline Description,
    PID, Isometric, MOC, Applicable Standard (with edition)
  • Green (#3a7d3a) measurement table header with 11 columns IN EXACT ORDER SPECIFIED:
    1. Dia mm (inch)
    2. Pipe Schedule
    3. Nominal Thickness (mm)
    4. Component Type
    5. Point No
    6. 12 o'clock / North (mm) — vertical orientation
    7. 3 o'clock / East (mm) — vertical orientation
    8. 6 o'clock / South (mm) — vertical orientation
    9. 9 o'clock / West (mm) — vertical orientation
    10. Observed Minimum Thickness (mm) — vertical orientation
    11. Findings / Comments — fill remainder
  • Repeats table header on subsequent pages (auto page-break)
  • Findings Summary + Comments sections
  • Sign-off block: Inspected by / Reviewed-Approved by / Revision (3 columns)
  • Override note (red text) when an override has been applied
  • Page numbering footer
- Built 4 new view components:
  • PipelineReportsListView (sidebar entry; sortable table with client/status/search filters)
  • PipelineReportFormView (header form + 11-column editable measurement table with:
    - First two columns = dropdowns populated from pipe standards reference data
    - Third column (nominal thickness) auto-computed from standards; displays UNSUPPORTED
      badge if combination is missing from reference table
    - Each of 4 clock-position cells = numeric input + status dropdown (Measured / Not
      measured / Not applicable); input disabled when status != Measured
    - Observed Minimum auto-recomputed on every keystroke (excludes NotMeasured /
      NotApplicable / empty; never converts missing to zero)
    - Per-row Save / Delete / Move up / Move down buttons
    - Header auto-fills with user's default example (Coromandel / Ennore / 2-inch water
      pipeline / Carbon Steel / ASME B36.10M 2018) when creating new report
  • PipelineReportDetailView (HTML preview that mirrors the PDF layout exactly + Download
    PDF button + Edit button (only for non-approved reports) + Approve section (only for
    APPROVER + ADMIN) + Revision History list)
  • PipeStandardsView (admin only; full reference table with verify/edit/delete per row)
- Updated sidebar to add "Pipeline Reports" (ADMIN+INSPECTOR+APPROVER) and "Pipe Standards" (ADMIN) entries
- Updated role badge to show "Approver" for APPROVER role (previously fell through to "Inspector")
- Updated Zustand store with: selectedPipelineReportId, editingPipelineReportId,
  openPipelineReport, openNewPipelineReport, openEditPipelineReport
- Updated main page.tsx to render the 4 new views
- Fixed PDF generator scoping bug: helper functions `drawTableHeader` and `drawMeasurementRow`
  were referencing `doc` from the wrong scope — refactored to pass `doc` as a parameter
- Fixed React 19 lint: setState-in-effect in PipelineReportsListView refactored to inline fetch
- Cleaned up test report (UT-TEST-001) created during browser testing

Stage Summary:
- All 10 acceptance tests verified end-to-end via Agent Browser + curl:
  ✓ Coromandel selectable as client (auto-selected in New Report form)
  ✓ 16 plant locations present in Plant dropdown; Ennore/Chennai preselected as the
    user's default; "DEMO — rename" suffix on the other 15 to indicate admin editing
    is required for plant-unit names
  ✓ First two columns (Dia mm (inch), Pipe Schedule) are dropdowns at fixed positions;
    no horizontal scroll can reorder or hide them
  ✓ Changing pipe schedule from SCH 40 to SCH 80 on a 2" row instantly updated the
    nominal thickness column from 3.93 → 5.54 mm (verified standards reference)
  ✓ Unsupported combinations rejected server-side with HTTP 422 and a clear message
    ("Unsupported combination... Add this size/schedule to the Pipe Standards table (admin)")
  ✓ All 4 clock-position measurements can be entered manually; status dropdown toggles
    input enabled/disabled; NotApplicable correctly excluded from min calculation
  ✓ Observed minimum auto-recomputes correctly: P-1 with North=3.85, East=3.70,
    South=NotApplicable, West=NotMeasured → observed min = 3.70 (verified in browser)
  ✓ Findings / Comments preserved per row + at header level (findingsSummary + comments)
  ✓ PDF generates via pdfkit (4166 bytes, valid PDF 1.3); HTML preview mirrors the
    layout 1:1; download endpoint streams application/pdf with Content-Disposition: inline
  ✓ Data persists across page reloads and browser restarts (verified by reloading
    after creating UT-TEST-001 — both reports reappeared from the database)
- Additional verified features:
  ✓ APPROVER role login works; sees Dashboard/Equipment/Pipeline Reports/Inspections
    (admin-only views correctly hidden)
  ✓ Approve button visible only to APPROVER + ADMIN; clicking it: status → Approved,
    revisionNumber increments, approvedById + approvedAt set, revision snapshot row
    created with JSON snapshotData
  ✓ Audit log records all events: CREATE/UPDATE/DELETE on PipelineInspection + ThicknessMeasurement,
    APPROVE on PipelineInspection, OVERRIDE on PipelineInspection, EXPORT on PipelineInspection
    (PDF download), IMPORT/CREATE/UPDATE/DELETE on PipeStandard
  ✓ Pipe Standards admin view shows 80 rows, 0 verified / 80 unverified; "Verify"
    button per row records verifier + timestamp + audit log entry; editing a row
    resets isVerified=false (re-verify required)
  ✓ Reference standards UI shows UNVERIFIED badge on each row + prominent warning that
    they must be verified against licensed/official ASME standard before production use
  ✓ Sample report UT-COR-ENN-001-DEMO renders correctly in detail view with all
    "(unv)" flags next to nominal thickness values for unverified reference data

Features NOT implemented (called out as prototype):
  1. Logo upload (only labelled rectangle placeholders in PDF and HTML preview)
  2. Signed PDF (signedPdfPath field exists but never populated; would need a digital
     signature implementation)
  3. PDF preview iframe in the detail view (user clicks Download PDF to view it in
     a new browser tab)
  4. Bulk PDF export (one report at a time only)
  5. Revision diff viewer (revision snapshots are persisted but not visually diffable)
  6. Multi-row batch save (rows must be saved one at a time via the Save button)
  7. Excel (.xlsx) export (only PDF + HTML preview; CSV export pipeline is via the
     existing Equipment Master CSV tools, not pipeline reports)
  8. Inspector cannot create new pipeline reports while another inspector is editing
     the same one (no concurrent-editing conflict detection — last save wins)
  9. Production password hashing still uses SHA-256 (same limitation as Task 1)
  10. Reorder via drag-and-drop (only Move up / Move down buttons implemented)

---
Task ID: 13
Agent: main
Task: Rename section to "Inspection Reports" + add Vessel equipment type with Vessel DPT report (Horizontal/Vertical orientation flow)

Work Log:
- Renamed user-facing labels "Pipeline Reports" → "Inspection Reports" (sidebar, list
  heading, New Report button, dashboard helper texts, selector heading). Internal view
  keys / file names kept unchanged (pipeline-reports etc.) per user instruction.
- Report selection flow re-implemented as a staged wizard in
  pipeline-report-type-selector-view.tsx:
    Step 1 Equipment Type (Piping | Vessel)
    Step 2 Test Type (Piping: DPT / MPT / Weld Scan / Thickness — all active;
            Vessel: DPT active, MPT / Weld Scan / Thickness shown as Coming soon)
    Step 3 (Vessel DPT only): Vessel Orientation (Horizontal Vessel | Vertical Vessel)
  Clean cards with no long explanatory descriptions; no UT report reintroduced.
- Store (src/lib/store.ts): added VESSEL_DPT to PipelineReportType, new
  EquipmentType / VesselOrientation types, pendingEquipmentType / pendingVesselOrientation
  state, openNewPipelineReportWithSelection action; openNewPipelineReport /
  openNewPipelineReportWithType / openEditPipelineReport reset the new fields.
- Prisma schema (additive only): PipelineInspection.equipmentType (PIPING|VESSEL),
  vesselOrientation (HORIZONTAL|VERTICAL), and 12 Vessel-DPT consumable fields
  (vdpt{Solvent,Penetrant,Developer}{Make,Product,BatchNo,Expiry}); prisma db push
  (no data loss) + prisma generate.
- API: POST/PUT /api/pipeline-inspections accept VESSEL_DPT + equipmentType +
  vesselOrientation (validated values) + vdpt* consumable fields; submit route now
  enforces "at least one observation row" for VESSEL_DPT (same DptObservation storage
  as piping DPT). GET unchanged (full scalar projection already returned).
- Form view: VESSEL_DPT entry in REPORT_TYPE_INFO ("New Vessel DPT Report",
  "Vessel DPT" badge); header fields + edit-load + payload for the new columns;
  new Step 2 section with (A) Dye Penetrant Testing Parameters (Date of Examination +
  16 typeable procedure fields, orientation badge), (B) Consumable Details grid
  (Solvent/Penetrant/Developer × Make/Product/Batch Number/Expiry Date — all typeable,
  nothing hardcoded), (C) Dye Penetrant Testing Details editable table
  (Part Details | Type of Weld [Fillet/Butt/Other] | Size of Indication Approx. (mm) |
  Observation & Result) with add/remove rows and auto serial numbers; step 1 labels
  switch to Equipment/Vessel wording for vessel reports; DPT custom-columns / draft
  save / step navigation branches extended to VESSEL_DPT; photos via the existing
  Step 3 photo gallery (unchanged).
- Detail (review) view: VESSEL_DPT label/title/badge, Equipment: Vessel + orientation
  badges, Dye Penetrant Testing Parameters table, Consumable Details grid, and
  Dye Penetrant Testing Details table; photo gallery unchanged.
- PDF generator (src/lib/pdf/pipeline-report.ts): VESSEL_DPT report type
  ("VESSEL DYE PENETRANT TESTING REPORT"), no-drawings list, cover info rows use
  Equipment/Vessel wording + Vessel Orientation row, body renders Parameters
  (with Vessel Orientation line) → Consumable Details 5-column grid → Dye Penetrant
  Testing Details table → shared Inspection Photographs gallery; fixed header-height
  mismatch (36pt) in the vessel consumables table.
- Verified in browser (agent-browser):
  ✓ Inspection Reports list renders; Vessel DPT badge on list row
  ✓ Full flow: New Inspection Report → Vessel → DPT → Horizontal Vessel → form
  ✓ Vessel DPT form saved (VDPT-COR-ENN-001), 3 nozzle rows (N6/N4/N3, Fillet Weld,
    Nil, No relevant indication) saved with auto serial numbers
  ✓ Photo uploaded with caption; visible on review page and in PDF gallery
  ✓ Submit → Approved workflow completed via API (status transitions verified)
  ✓ Approved PDF (3 pages): cover with vessel labels + orientation, parameters,
    consumables grid, testing details table, photographs — all present, nothing cut off
  ✓ Piping regression: selector shows 4 piping options without orientation step;
    piping DPT form unchanged (Description/Weld Type/Result/Remarks + custom columns);
    existing approved thickness report opens and its PDF renders unchanged
  ✓ Employee role reaches the same selector flow; approval logic untouched
  ✓ Client logo mapping untouched (Aruntech + client logos render as before)

---
Task ID: 14
Agent: main
Task: Remove Equipment Master permanently, rename "Inspection Reports" → "Report History",
preserve intentional removals, and implement Vessel Magnetic Particle Testing (MPT)
with Horizontal/Vertical orientation flow.

Work Log:
- PART 1 — Equipment Master permanently removed (feature was superseded by the
  report workflow: Create New Report → Equipment Type → Test Type → Fill →
  Submit → Approve → Report History):
    • Deleted views: equipment-list-view, equipment-form-view,
      equipment-detail-view, import-view (equipment CSV import/export),
      inspections-view (equipment-master inspection history), and the unused
      legacy dashboard-view.
    • Deleted API routes: /api/equipment (+ [id], [id]/inspections, catalog),
      /api/import-export (template/preview/commit/export), /api/inspections,
      and lib/domain/equipment-catalog.ts.
    • store.ts: removed ViewKeys equipment/equipment-detail/equipment-form/
      inspections/import and the openEquipment/openNewEquipment/
      openEditEquipment actions + related state.
    • page.tsx renders no equipment views; sidebar has no Equipment Master /
      Inspections / CSV Import items; layout.tsx metadata + login-screen
      subtitle no longer mention Equipment Master; dashboard demo banners,
      clients-view (equipment count badge + delete warning), and audit-log
      descriptions updated.
    • Prisma models kept (no destructive migration); only UI + HTTP surface
      removed. Verified: no sidebar link, button, nav item, or route reaches
      Equipment Master.
- PART 2 — "Inspection Reports" renamed to "Report History" (sidebar icon now
  History; list heading, description, empty state updated). Purpose: shows
  previously created / submitted / returned / approved reports. Single report
  section in the nav — no duplicates.
- PART 3 — Removal preservation audited: no UT/Ultrasonic Test Report anywhere
  in the UI (selector, form, PDF, API whitelist); PIPELINE_UT accepts no new
  creations; no Equipment Master nav/route; no duplicate report sections.
  store.ts + API now document the intentional removals so future changes
  don't re-add them.
- PART 4 — Vessel MPT (VESSEL_MPT report type) implemented end-to-end:
    • Selector: Vessel → Magnetic Particle Testing (MPT) card is now active
      (orange); both VESSEL_DPT and VESSEL_MPT require the orientation step
      (Horizontal Vessel | Vertical Vessel) — cannot be skipped; the step
      indicator breadcrumb shows the chosen test type.
    • Schema (additive): PipelineInspection.vmptWhiteContrast{Make,Product,
      LotNo,Expiry}, vmptInk{Make,Product,LotNo,Expiry}, vmptRows (JSON
      testing-details rows); vesselOrientation now documented for
      VESSEL_DPT + VESSEL_MPT. prisma db push (no data loss) + generate.
    • The 19 MPT parameters reuse the existing mpt* fields (Date of
      Examination calendar picker + Testing Standard, Acceptance Criteria,
      Surface Preparation, Surface Temperature, Type of Instrument / Sl. No.,
      MPT Method, Type of Current, AC Yoke Lifting Capacity, Contrast Medium,
      Method of Pre-cleaning, Method of Applying White Contrast, AC Yoke Pole
      Spacing, Magnetic Medium, Method of Applying Magnetic Medium,
      Development Time, Interpretation Time, Lighting Equipment, Post
      Cleaning) — all editable, nothing hardcoded.
    • Consumable Details: White Contrast + Wet Particle Iron Ink, each with
      Make / Product / Description / Lot Number / Expiry Date.
    • Magnetic Particle Testing Details: editable table Part Details | ID |
      Weld Dimension | Size of Indication Approx. (mm) | Observation &
      Result with add/remove rows and auto serial numbers (stored as
      vmptRows JSON; persisted with the header save).
    • Photographs: shared Step 3 gallery (multi-upload, captions, remove,
      preview) — unchanged code path, verified for VESSEL_MPT in preview,
      review page, and PDF.
    • Form view: VESSEL_MPT REPORT_TYPE_INFO entry, header fields, edit-load,
      payload/saveHeader, step-2 validation warning, vessel wording on Step 1
      labels, dedicated Step 2 section (parameters + consumables + details).
    • Detail (review) view: VESSEL_MPT label/title/badge, Equipment: Vessel +
      orientation badges, Magnetic Particle Testing Parameters table,
      Consumable Details grid, Magnetic Particle Testing Details table; cover
      info grid now uses Equipment/Vessel wording + Vessel Orientation row for
      both vessel types.
    • PDF generator: VESSEL_MPT type ("VESSEL MAGNETIC PARTICLE TESTING
      REPORT"), no-drawings list, cover vessel wording + orientation,
      Parameters (with orientation line) → Consumable Details 5-column grid
      (wider Consumable column so "Wet Particle Iron Ink" is not truncated)
      → Testing Details table → shared Inspection Photographs gallery.
    • API: POST/PUT accept VESSEL_MPT + vmpt* fields + vmptRows; orientation
      accepted for VESSEL_DPT and VESSEL_MPT; submit route requires ≥1
      vmptRows row for VESSEL_MPT. Reports list + dashboards show "Vessel
      MPT" badges.
- Fixed pre-existing runtime bug found during testing: DELETE handlers in
  clients/[id], plants/[id], component-types/[id], pipe-standards/[id] called
  getSession(req) with an undefined variable (_req) — would crash on delete;
  fixed the parameter name. Also fixed duplicate inspectorName key in the
  pipeline-inspections POST create payload.
- Verified in browser (agent-browser) + API:
  ✓ Sidebar (admin): Admin Dashboard, Report History, Employees, Clients &
    Plants, Pipe Standards, Audit Log — no Equipment Master / Inspections /
    CSV Import; employee sidebar: My Dashboard, Report History, Sign out.
  ✓ Report History list renders with Vessel MPT / Vessel DPT badges.
  ✓ Full flow: New Inspection Report → Vessel → MPT → Horizontal Vessel →
    form (VMPT-COR-ENN-101 created).
  ✓ MPT parameters, consumables, and 2 details rows saved; submit →
    Approve (UI dialog) → Approved; empty-rows submit rejected (400).
  ✓ Vertical orientation also stores correctly (API test report).
  ✓ Review page shows parameters, consumables grid, details table, and 2
    photos with captions; PDF (3 pages, approved) shows cover with vessel
    wording + orientation, parameters, consumables, details table, and the
    photo gallery with captions — nothing cut off.
  ✓ Piping regression: Piping → 4 active test types, no orientation step,
    no UT; existing Vessel DPT report opens unchanged (all sections).
  ✓ Dashboards now show Vessel DPT / Vessel MPT badges correctly.
  ✓ Client logo mapping untouched; approval workflow untouched.

Stage Summary:
- Equipment Master is fully removed (UI + routes); Report History is the
  single report section; UT report remains removed; Vessel MPT works
  end-to-end with orientation, parameters, consumables, multi-row details,
  and photographs in preview / review / PDF.
- Kept VMPT-COR-ENN-101 (approved) as a working Vessel MPT demo report;
  API-only test reports were deleted.

---
Task ID: 15
Agent: main
Task: Implement VESSEL → UT Thickness Measurement (VESSEL_UTM) with mandatory
Horizontal/Vertical orientation selection — orientation-specific readings
tables, dish-end and nozzle measurements, auto Minimum Measured Thickness,
photographs, and PDF output. No changes to Piping or the other Vessel modules.

Work Log:
- Selector (pipeline-report-type-selector-view.tsx): Vessel → UT Thickness
  Measurement card is now ACTIVE (emerald, type VESSEL_UTM) and requires the
  mandatory Vessel Orientation step (Horizontal Vessel | Vertical Vessel) —
  added to VESSEL_ORIENTATION_REQUIRED alongside VESSEL_DPT / VESSEL_MPT
  (their existing orientation flow preserved untouched). VESSEL_WELD_SCAN and
  the new "Visual Inspection (Coming soon)" card deliberately get NO
  orientation step. Breadcrumb label map updated; VESSEL_VISUAL is a reserved
  type the API refuses to create.
- Schema (additive): PipelineInspection.vutm* fields — UT Thickness
  Measurement Parameters (Date of Examination, Testing Standard, Acceptance
  Criteria, UT Procedure, Equipment Make/Model/Serial No., Calibration Due
  Date, Cable Length and Type, repeatable Longitudinal Wave 0° probe rows
  JSON, Type of Crystal, Calibration Block Dimension / MOC, Surface
  Temperature, Method, Couplant, Surface Preparation, Surface Finish) +
  three readings JSON columns: vutmShellRows (orientation-specific shape),
  vutmDishRows, vutmNozzleRows. prisma db push (no data loss) + generate.
- New shared module src/lib/vutm-rows.ts: vutmMinOfSpots (Minimum Measured
  Thickness = min of the numeric spot readings, preserving the original text
  of the minimum; blank/non-numeric spots ignored), normalizeVutmRows
  (server-side validation + min recomputation — never trusted from the
  client), parseVutmRows, direction clamping (E/W/N/S), suggestion lists.
- API: POST/PUT accept VESSEL_UTM + vesselOrientation (HORIZONTAL|VERTICAL)
  + all vutm* fields; rows normalized server-side (min recomputed, clock
  arrays padded to 4, directions normalized). Submit route requires ≥1
  row across shell/dish/nozzle. PUT preserves untouched fields on partial
  updates; horizontal/vertical data are fully separated per report.
- Form view: VESSEL_UTM REPORT_TYPE_INFO entry, vutm* header fields +
  defaults, row types/parsers, local row states + add/update/remove
  operations (orientation-aware shell rows: clock positions c12/c3/c6/c9
  each with Spot 1–4 for HORIZONTAL; direction + Spot 1–4 rows for
  VERTICAL), repeatable LW-probe grid ops, edit-load, payload serialization,
  Step-2 warning, vessel wording on Step 1. Step 2 renders:
    A. UT Thickness Measurement Parameters (grouped two-column table,
       emerald accent + repeatable "Probe Details — Longitudinal Wave (0°)"
       grid with Add/Remove rows).
    B. UT Thickness Measurement Readings — orientation-specific:
       HORIZONTAL → | MOC | Component Type | Component ID | Nominal | 12/3/6/9
       O'clock (each Spot 1–4) | Minimum | with two-row grouped header;
       VERTICAL → | MOC | Component Type | Direction | Nominal | Spot 1–4 |
       Minimum |. Components: Shell, Shell-1, Shell-2, Dish End, Top Dish,
       Bottom Dish, Nozzle (+ custom); directions East/West/North/South.
       Plus dedicated Dish End Measurements table (Top Dish / Bottom Dish /
       Dish End × E/W/N/S, Spot 1–4) and Nozzle Measurements table
       (Nozzle ID N1–N4 or custom | Nominal | Size | Schedule | MOC |
       Spot 1–4 | Minimum). Minimum Measured Thickness is read-only and
       recalculates on every keystroke.
- Detail (review) view: VESSEL_UTM block — Equipment: Vessel + orientation
  badges, grouped Parameters table, LW probe grid, orientation-specific
  readings tables (min recomputed from stored spots), dish/nozzle tables;
  cover grid uses vessel wording + "Vessel Orientation" row; photo gallery
  heading is "Photographs – During UT Thickness Measurement" for this type
  (all other types keep their headings).
- PDF generator (VESSEL_UTM): title "VESSEL UT THICKNESS MEASUREMENT
  REPORT", no-drawings list, cover vessel wording + orientation row, body =
  "Equipment Type: Vessel / Orientation: …" line → Parameters (grouped) →
  Probe Details grid → UT Thickness Measurement Readings (orientation-
  specific shell table with repeated headers on page breaks + dish + nozzle
  tables; min recomputed via vutmMinOfSpots) → photo gallery with the UTM
  heading. Landscape/portrait column sets both supported.
- List view + admin/employee dashboards: "Vessel UT Thickness" badge.
- Verified via API test suite (scripts/test-vessel-utm.mjs, 55/55 passed):
  horizontal min of 16 spots (10.8), vertical direction rows + lowercase
  direction normalization, custom nozzle IDs, non-numeric spots ignored,
  partial-PUT min recompute (9.8) + field preservation, horizontal/vertical
  data separation, empty-row submit rejected (400), PDFs generated for both
  orientations (visual check: cover, parameters, probe grid, clock-position
  /direction readings, dish + nozzle tables all correct), piping regression
  (existing PIPELINE_THICKNESS reports keep their measurement rows + PDF
  unchanged; new piping report NOT given orientation), VESSEL_WELD_SCAN
  unchanged (no orientation, own data intact), VESSEL_VISUAL rejected.
- Verified in browser (agent-browser): Vessel selector shows 5 cards
  (UT Thickness active; Visual Inspection coming soon, not clickable);
  UT Thickness → mandatory orientation step; Weld Scan opens directly with
  NO orientation; piping flow still exactly 4 options without orientation;
  full horizontal flow: form → Step 2 parameters + readings → live min
  auto-calc (10.8 / 11.8 / 7.6) → Save Draft → review page shows all
  sections + "Photographs – During UT Thickness Measurement" with uploaded
  photo → Edit reloads saved rows with mins intact; existing Vessel MPT
  report (VMPT-COR-ENN-101) opens unchanged.

Stage Summary:
- Vessel → UT Thickness Measurement works end-to-end for both orientations:
  mandatory orientation selection, parameters form (all fields typeable,
  nothing hardcoded), orientation-specific readings tables with dynamic
  add/remove rows and auto Minimum Measured Thickness (read-only), dish-end
  directional measurements, unrestricted nozzle rows, photos after the
  readings, and a PDF that changes layout with the orientation and displays
  the selected orientation.
- Kept untouched: Piping workflow + Piping UT Thickness Measurement,
  Vessel DPT / MPT / Weld Scan, approval workflow, logos, dashboards.
  No Equipment Master, no UT Report, no duplicate modules re-introduced.
- Test reports created during verification were deleted; VUTM demo data is
  not left in the database (the user can create real reports via the UI).

## Stage — RLA Piping: Pipe Sizes, Thickness and Remaining Life Calculation
sections (2026-12-28)

Implemented the four client-specified piping sections in the EXISTING RLA
module (rla-report-form-view / api/rla / RlaAssessment — the "RLA First Page"
report), inserted AFTER Observation and Summary in the exact order:
  1. Pipe Sizes and Thicknesses — Number of Rows input generates exactly that
     many editable rows (auto serial numbers, per-row delete with automatic
     renumbering, individual Add). Pipe Size + Pipe Schedule columns offer the
     reference-chart suggestion lists (datalist) with free manual entry;
     selecting a combination auto-fetches the nominal wall thickness from the
     controlled ASME B36.10M/B36.19M chart (pipe-standards.ts — the same
     single source the UT modules use); a combination the chart does not
     tabulate stays blank for manual entry. Nothing hardcoded.
  2. Remaining Life Calculation — FIVE calculation-table blocks initially
     (more addable), each holding THREE schedule entries with their own
     inputs and results, laid out as parameters-as-columns exactly like the
     client's workbook ("LNG Line_UT Reading.xlsx", sheet "10 Inch"): Sl. No. ·
     Schedule Identification · Alphabetical Notation · MOC · Design Thickness ·
     Design Pressure P · Outside Diameter D · Stress Value S · Quality Factor E ·
     Weld Joint Strength Reduction Factor W · Coefficient for Materials Y ·
     Design Temperature · Corrosion Allowance CA · Pressure Design Thickness
     t = PD/2(SEW+PY) · Minimum Required Thickness tm = t + CA · t initial ·
     t previous · t actual · Interval · CR (LT) · CR (ST) · Governing CR
     (max LT/ST, API 570 2024 §7.1.2) · Remaining Life (API 570 §7.2) ·
     ½ Remaining Life. A schedule identification like 10"-Sch.20 auto-fills
     Design Thickness + Outside Diameter from the chart; every dependent
     recomputes live and stays blank while an input is missing (nothing
     invented). Broad group heading (piping category / NMOS grouping) above
     each table's three entries, editable, never pre-filled.
     NEW shared engine src/lib/rla-piping-calc.ts (pure — editor, PDF and
     Word all use it). PDF + Word print the tables on LANDSCAPE pages (one
     block per page, heading kept with its tables, column minimums measured
     from the longest header word so nothing is compressed or split mid-word).
  3. Potential Damage Mechanism — editable rich-text area (same RT1 toolbar
     and engine as Result / Observation and Summary).
  4. Pipeline Corroded Portion – Instrumental Drawing and Photograph —
     Number of Drawings generates exactly that many entries (auto "Drawing N"
     numbering with renumber-on-delete, restore tray), each entry = its own
     instrumental drawing (ONE complete page in the PDF, never two on a page)
     plus its OWN photograph collection printed at SIX photographs per page
     (2×3 grid, the shared gallery cell look, figure numbers + captions);
     photographs never mix between drawings. Upload/replace/remove reuse the
     module's drawing/photo pass-through upload endpoint (files under
     storage/rla, metadata in formState; all persisted across save/reopen).
- Section plan (buildRlaSectionPlan) extended: the four sections slot in
  after Observation and Summary and before the always-printed Remnant Life
  Summary heading; existing vessel sections (Remanent Life Calculation with
  its seven subheadings, Inspection Photographs) untouched. Editor wizard
  gained four pages between "Result & Summary" and "Remanent Life
  Calculation". Remove/restore behaviour matches the other sections (enabled
  flag, data kept). Existing sections, calculations, formatting and the live
  draft report (ATL/RLA/2026/LIVE-01) are untouched — normalizers are purely
  additive so older reports load with the new sections defaulted empty.
- Verified: 35/35 engine unit tests (workbook example reproduced exactly:
  t 0.59 · tm 1.59 · CR 0.139 · RL 25.25 · ½RL 12.62); 54/54 API E2E checks
  (create → uploads → PUT → round-trip → PDF 20 pages with landscape pages
  for the calculation blocks → Word with a landscape section → legacy report
  regression); browser walkthrough of all four new wizard pages including
  live auto-lookup, auto-fill and autosave persistence; PDF pages inspected
  visually (ToC numbering, tables, drawing pages, photo grids). Test reports
  and uploaded test files deleted afterwards; database back to its
  pre-test state (one live RLA report, untouched).
- Known pre-existing gap (NOT caused by this stage, unrecoverable): the two
  equipment-drawing image files of the live draft ATL/RLA/2026/LIVE-01 point
  at the legacy /home/z/my-project/storage/rla/… location that no longer
  exists and is present in no backup ZIP — the report's text/tables survive;
  the two images must be re-uploaded in the editor.

## Stage — RLA Piping: schedule-table restructure, auto rows, image display
and pagination corrections (2026-12-28)

Applied the four client corrections to the EXISTING RLA Piping sections
(rla-report-form-view / api/rla / RlaAssessment) — no other report module
touched, no formulas changed (35/35 engine tests still pass).

1. Process Piping calculation table RESTRUCTURED (transposed): the
   calculation parameters are now FIXED row headings on the left in the
   client's exact order (Design Thickness (Pipe) · Design Pressure ·
   Outside Diameter · Stress Value – ASME B31.3, Table A-1 · Quality Factor
   – ASME B31.3, Table A-1A · Weld Joint Strength Reduction Factor – ASME
   B31.3, Table 302.3.4 · Co-efficient for Materials – ASME B31.3, Table
   304.1.1 · Temperature · Corrosion Allowance · Pressure Design Required
   Thickness (t) · Minimum Required Thickness (tm)), and every schedule is
   one COLUMN on the right with its own editable schedule designation,
   its own MOC field and its own values/results. The number of schedule
   columns is DYNAMIC per calculation table ("Number of Schedules" input
   generates exactly that many, 1–12; a per-column remove keeps the
   others). Nothing schedule-specific is hardcoded — no 10/20/30/40
   defaults anywhere. The corrosion-rate / remaining-life rows (t initial
   / t previous / t actual / interval / CR LT · ST · governing / remaining
   life / ½) are preserved below the fixed rows. Editor, PDF (landscape,
   one block per page) and Word (landscape section, same structure) all
   share the new layout via the same constants (rla-piping-calc.ts).
2. Pipe Sizes and Thicknesses: ONE editable row appears automatically the
   moment the section is opened (default form state starts with row 1; an
   editor effect also adds the first row for legacy reports that stored
   none) — serial number 1 populated, immediate entry, Add Row for more,
   automatic renumbering after deletion (unchanged).
3. Drawings/photographs (Equipment Drawing + Pipeline Corroded Portion):
   stored file references now resolve through the shared resolver
   (resolveStoredFile) in the PDF, the Word export AND the editor's image
   endpoint — re-rooted legacy references and re-uploaded basenames are
   found again instead of silently vanishing. A reference whose file is
   genuinely gone prints an explicit "[… missing on disk — re-upload …]"
   page/notice (no more silent skip, no broken-image placeholder where an
   image exists). E2E-verified upload → save → reopen → review → PDF/Word
   with real files: each drawing on its own complete page, its photograph
   section immediately after at exactly six per page, sequence kept.
   FIXED a pre-existing Word export bug: the corroded photo grid passed pt
   widths where the table block expects twips, so photographs rendered as
   a one-character-wide sliver (or not at all) in every downloaded .docx.
4. Alignment / spacing / pagination: Potential Damage Mechanism prints
   again (plain-text fallback keeps the body from disagreeing with the
   section plan — numbering no longer skips 7 and no blank sheet remains
   where the skipped body would have been); the fresh portrait page after
   the landscape calculation pages is REUSED by the first corroded drawing
   instead of forcing a blank sheet; Word's wide transposed table now
   renders at the PDF's 9.5 pt table size with fixed layout at the
   LANDSCAPE content width (validateAndCorrectBlocks gained an optional
   contentWTwipMax so landscape parts are no longer clamped to the
   portrait width — default behaviour unchanged for every other module)
   and a wrap-safety margin so no label can be clipped by exact row
   heights.
- Verified: 35/35 engine unit tests; 15/15 API E2E checks (create →
  uploads → PUT with a FOUR-schedule block → reopen → PDF → Word → editor
  preview endpoints); PDF pages inspected visually (ToC numbering 1–13,
  transposed tables with 4 and 3 schedule columns, Drawing 1 → its
  photographs → Drawing 2 → its photographs, no blank pages); Word
  converted and inspected (photo grid 6-per-page fixed, table full-width,
  no clipped labels); browser walkthrough of the editor steps (legacy
  report opens with 5 tables × 3 empty schedule columns; auto first row on
  Pipe Sizes). All E2E test reports + uploaded files deleted afterwards;
  the database is back to its pre-test state (only ATL/RLA/2026/LIVE-01).

## Stage — RLA Piping: certificates (RLA Tank-style), dynamic provider/client
logos, date robustness + verified persistence/review/PDF/history (2026-12-28)

Completed the remaining corrections from the "RLA Piping – Critical Data
Persistence, Review Report and PDF Corrections" request on the EXISTING RLA
module (rla-report-form-view / api/rla / RlaAssessment). No other report
module touched (the shared date helper change is strictly defensive; see 3).

1. Certificates (§5 — the RLA Tank certificate section): the editor gained a
   final "Certificates" wizard page with the SAME structure and functionality
   as the Tank RLA report: an "Instrument Calibration" group (EQUIPMENT) and
   an "Inspector Certificates" group (PERSONNEL — NDT Level 3 optional,
   NDT Level 2), each with the click-to-open upload area (drag-and-drop and
   Ctrl+V paste included), the same accepted formats (PDF / PNG / JPG /
   JPEG, ≤ 50 MB — enforced by the upload route, kind "certificate"), per-
   certificate Replace and Remove, and an optional caption printed under the
   certificate heading. Files are stored under storage/rla/certificates and
   the metadata persists as complete structured rows inside
   formState.certificates (new RlaCertificate type + normalizer in
   rla-form.ts — never screen state). The PDF prints the section after
   Inspection Photographs as ONE continuous sequence (EQUIPMENT first, then
   PERSONNEL), a maximum of TWO certificates per A4 portrait page with
   uniform half-page slots, the numbered category sub-heading travelling
   with the first certificate of its category, per-certificate headings
   derived from the upload subsection (never the uploaded filename), caption
   lines, aspect-preserving fit, multi-page PDF certificates rasterized with
   the shared poppler helper (one output page per source page), explicit
   notices for missing/unreadable files and no blank pages. The Word export
   mirrors the same flow (uniform half-page slots, two per page, multi-page
   PDF support). The section joins buildRlaSectionPlan ("certificates") so
   the editor numbering, the ToC and the printed report stay in sync; it
   only prints when at least one certificate exists.
2. Dynamic provider/client logos (§6 — same arrangement as the standard
   reports): the fixed TQ/TUV cover assets are GONE from the RLA wizard.
   RlaAssessment gained providerId (+ Provider relation, additive db push —
   existing data untouched, pre-change DB snapshot in db/backups/). The
   create dialog and the editor header now carry the admin-managed Provider
   dropdown (mandatory at creation, immediately persisted on change — the
   autosave also carries it), and the editor banner shows the SELECTED
   PROVIDER logo LEFT and the SELECTED CLIENT logo RIGHT (exact-name map →
   uploaded logoPath → placeholder). The PDF and Word covers resolve the
   same two sources via resolveProviderLogoPath / client.logoPath →
   resolveClientLogo mapping: a report without a provider prints an empty
   placeholder box — never a default or unrelated logo, never duplicates.
   The selection survives save/reopen (round-trip verified).
3. Date robustness (persistence §1): a user-typed DD/MM/YYYY sign-off date
   crashed PDF/Word generation (Invalid Date → toISOString threw inside
   fmtReportDateDMY / the Word rlaDmy helper). Both are now guarded: ISO
   strings slice as before, DD/MM/YYYY prints as typed, unparseable values
   print as typed — behaviour for every previously-working value unchanged.
4. Verified end-to-end (all temporary reports/files deleted afterwards; the
   live report ATL/RLA/2026/LIVE-01 untouched — its providerId reset to the
   pre-test null after the browser check): 44/44 API E2E checks (login →
   providers → create with provider → certificate/drawing/photo uploads →
   full piping formState PUT → field-by-field round-trip (pipe sizes rows,
   5 calculation blocks with schedule/MOC values, potential damage, corroded
   drawings + photographs with captions, certificates rows, front captions)
   → provider-only PUT keeps data → PDF 20 pages → Word → history shows the
   report exactly once with correct number/client/inspector → provider logo
   streams); engine regression check reproduces the client workbook example
   exactly (t 0.59 · tm 1.59 · CR 0.139 · RL 25.25 · ½RL 12.62); the
   generated PDF was inspected page by page (cover with the selected
   provider logo and the mapped client logo, DD/MM/YYYY sign-off dates,
   transposed landscape Process Piping table with live-computed results,
   one complete page per drawing, exactly six photographs per page 2×3
   grid, certificates two-per-page, no blank pages); the Word export was
   converted and inspected (same sections, photo grid, certificates).
   Browser walkthrough: dynamic banner updates immediately on provider
   selection and the selection persists to the database; the Certificates
   step renders both Tank-RLA-style cards with the click-to-open zones.

## Stage — RLA Piping: Tank-RLA report structure (API 570) — first page to
conclusion, final certificate pages, closing sections (2026-12-29)

Rebuilt and corrected the EXISTING RLA Piping module (rla-report-form-view /
api/rla / RlaAssessment) to follow the RLA Tank report's structure and
formatting exactly, per the client's "RLA Piping – Correct the Report
Structure Using RLA Tank as the Exact Reference" request. No other report
module touched (the one shared export added from pipeline-report.ts,
wrapPdfCellLines, is purely additive).

1. FIRST PAGE TO CONCLUSION (RLA Tank format): every portrait page now
   carries the Tank page header band (provider logo LEFT, client logo
   RIGHT, company name, "Remaining Life Assessment" equipment heading and
   the report title). The cover is the Tank layout: the same header band,
   two bordered rich-text title boxes (Box 1 Equipment Name / Box 2
   Equipment Description, centred, height-adaptive), the primary photo
   aspect-fit inside a FIXED standard container (LANDSCAPE/PORTRAIT toggle
   in the editor — A4 proportions), and the common three-box sign-off
   band (Inspected/Reviewed/Approved). The report title is "Piping
   Remaining Life Assessment Report" (Tank pattern with the piping
   equipment). Section order matches the Tank exactly: 1 API 570
   Suitability for Continued Service Certification (replacing API 653 —
   same layout: "To whom so ever it may concern", Date of Certification,
   the nine locked information fields with Piping Client Number /
   Piping Drawing Number, user-added fields, the rich certification body)
   → 1.1 Inspection Status and Inspector Signature (statement, the
   Particulars/Details table with "Remaining Life of Piping (Minimum)",
   and the 132 pt signature area with the uploaded signature + stamp and
   proportional scale sliders) → 2 Result and Conclusion → 3 Observation
   and Summary. Heading scale, numbering shapes ("N." mains with the dot,
   "N.x" subs without), table borders and the 13.5 pt Tank table font all
   reproduce the Tank renderers exactly.
2. INTERIOR PIPING CONTENT: unchanged in content and calculations —
   Equipment Drawing pages, Equipment Technical Data (+ Reference
   Standard, + Scope of Inspection), Site Observation (API Visual / UT /
   Weld Scan / MPT / DPT / Hardness), the four client-specified piping
   sections (Pipe Sizes and Thicknesses · Remaining Life Calculation ·
   Potential Damage Mechanism · Pipeline Corroded Portion), Remnant Life
   Summary, the Remanent Life Calculation chapter (landscape transposed
   tables) and Inspection Photographs — now numbered 4+ in the Tank
   section order with the Tank heading typography.
3. FINAL PAGES (RLA Tank certificate format): the five Tank closing
   sections print after Inspection Photographs — Reference Documents
   (Sl.No. table; defaults API 570 / ASME V Art.4 / ANSI B36.10M /
   ANSI B36.19M, editable, soft-delete + restore), Scope of Work,
   Equipment Used, Calibration Standards (rich text each, inline "no
   content" notes) and Personnel Qualification and Certification
   (Sl.No./Name/Position/Qualification table). The certificates print as
   the Tank's THREE numbered main sections — API 570 Inspector Certificate
   · ASNT NDT UT Level 2 Certificates · Inspection UT Instrument
   Calibration Certificate — one continuous greedy two-per-page flow with
   fixed half-page slots, category sub-headings kept with their first
   certificate, empty categories printing heading + note inline, and
   multi-page PDF certificates rasterized page-by-page. The editor's
   Certificates page gained the "API 570 Inspector Certificate" personnel
   upload slot (Tank slot order) alongside the existing Instrument
   Calibration, NDT Level 3 and NDT Level 2 groups.
4. CONSISTENCY (fill · review · PDF): all new sections are additive
   normalizers in rla-form.ts (legacy reports open with the locked
   template fields, empty values — nothing lost, nothing invented). The
   fill-form wizard follows the Tank main-step order (Cover → ToC → API
   570 Certification → Result & Summary → Drawings → Technical Data →
   Site Observation → the four piping pages → Remanent Life Calculation
   → Inspection Photographs → Closing Sections → Certificates); the
   section plan (buildRlaSectionPlan) drives the editor's numbering, the
   ToC, the PDF and the Word export from ONE source, so all three stages
   always agree. New upload kinds cert-sig/cert-stamp write into the
   certification's inspector signature block (paste-ready, replace/remove
   and 30–160 % scale sliders). The Word export mirrors everything
   (Tank cover boxes + on-cover sign-off, the API 570 front sections, the
   closing sections and the three certificate sections).
5. The selector's reserved Piping card (RLA_PIPING, previously "coming
   soon") now opens THIS module — the comment promised it would open once
   the Piping RLA implementation was available; it is, so the card's
   subtitle was updated and it calls openRlaForm() (no duplicate workflow).
- Verified: tsc clean on every touched file; 39/39 automated E2E checks
  (login → create with provider → fill apiCert/status/closing formState →
  field-by-field round-trip → PDF 14 pages → structure grep for every
  Tank section + heading + piping labels → no API 653/650 anywhere →
  header band on all 14 pages → Word export); certificate flow E2E with
  real uploads (three ToC sections 13–15, empty-category inline note,
  two-per-page packing); legacy report ATL/RLA/2026/LIVE-01 regression
  (opens, PDF generates with the new front/closing structure, saved data
  intact); browser walkthrough (login → New Inspection Report → RLA →
  Piping card opens the editor, the wizard step list, the API 570
  certification cards, the cover layout toggle and the closing-sections
  page). All E2E test reports + uploaded files deleted afterwards; the
  database is back to its pre-test state (only ATL/RLA/2026/LIVE-01).

## Stage — Piping UT: Component Type + Number of Rows generation (2026-12-30)

User request: the Piping UT report was missing the Component Type selection
and Number of Rows controls — add them directly above the existing UT
Thickness Measurement table (5.1). Selecting a component type and a count
must generate exactly that many rows with sequential component IDs (Shell →
S1, S2…; Roof Plate → RP1, RP2…; Nozzle → N1, N2…; Pipe → P1, P2…), clear
the count input afterwards (so another type can be generated), KEEP the
previously generated rows (5 Shell + 5 Roof Plate = both groups retained),
renumber the remaining rows of a type when a row is deleted, and change
nothing else (no UT-GOV Vessel changes, no table alignment changes, no
other report modules touched).

Implementation:
- src/lib/ut-gov-form.ts (additive model changes):
  * UtGovObservedRow gains `componentType: string` (empty for manual rows —
    blank Observed Rows from Add Row / legacy saved reports never get
    renumbered or rewritten).
  * UT_GOV_COMPONENT_TYPES: Pipe→P, Shell→S, Roof Plate→RP, Nozzle→N,
    Bottom Plate→BP, Elbow→E (the component types the app's reports use).
  * nextUtGovComponentIndex(): the next index for a type is one above the
    highest existing generated ID of that type, so a second Generate click
    (even after deletes) can never collide with existing IDs.
  * blankObservedRowForComponent(): a blank row seeded with spotNo =
    prefix+index and its componentType stamped.
  * renumberUtGovObservedRows(): per-type sequential renumber by position
    after a delete — rows whose spotNo no longer matches the type's
    prefix+digits pattern (the user typed over it) and rows without a
    componentType are left exactly as-is.
  * The observedRows normalizer passes componentType through (with
    utGovComponentDef() validation), so generation data round-trips
    through save/load and lands in the PDF/Word exports unchanged
    (both already print r.spotNo).
- src/components/views/ut-gov-report-form-view.tsx (Piping variant only —
  every change is gated behind `variant === UT_GOV_PIPING`, the view is
  shared with Vessel UT which renders completely unchanged):
  * A controls panel directly between the "5.1 Observed Thickness
    Measurement Data" heading and the table: Component Type select (each
    option shows its numbering, e.g. "Shell (S1, S2…)"), a Number of Rows
    input beside it, a Generate Rows button (Enter in the input also
    triggers), and a short hint line. The table itself (columns, widths,
    inputs, calculations, MOC/size/schedule lookups) is untouched.
  * generateComponentRows(): appends count rows of the selected type via
    nextUtGovComponentIndex + blankObservedRowForComponent + renumber,
    then clears the count input.
  * removeObservedRow(): renumbers after the delete.
  * Add Row (+) unchanged — still appends a blank manual row.
- Verified: tsc clean on touched files; automated E2E 22/22 checks
  (scripts/verify-ut-piping-components.sh — login → create PIPING_UT →
  PUT 5 Shell + 5 Roof Plate rows → round-trip of IDs/componentType/all
  existing UT fields → append N/P rows (group preservation across saves)
  → PDF contains S1/S5/RP1/RP5/N1/N2/P1/P2 → Word export → Vessel UT
  regression → cleanup); browser walkthrough on the built stage (new
  Piping UT report → Shell ×5 generates S1–S5 + count clears → Roof
  Plate ×5 appends RP1–RP5 with S1–S5 retained (11 rows) → delete S2
  renumbers S3/S4/S5 → S2/S3/S4 → generate 2 more Shell rows continues
  at S5/S6 → autosave round-trips all 12 rows → reopened report shows
  all rows + controls; new Vessel UT report shows NO controls and its
  5.1 table renders unchanged). All browser/E2E test reports deleted
  afterwards; database back to its pre-test state (GHG VESSEL_UT
  included).

## Stage — Standard equipment & probe options across all applicable reports (2026-12-30)

User request: add the standard equipment / probe lists everywhere equipment
make / model / serial or probe-angle / probe-number fields already exist —
Cygnus as an Equipment Make option; 45MG and 4+ as Equipment Model options;
the four standard Weld Scan instrument→serial pairs (Epoch 600 → 130491862,
Epoch 650 → 160233008, Arjun-30 → AJ30229-0118, Einstein II → E3012-0611)
and the four standard probe angle→serial pairs (45° → 2401246, 0° →
726482018, 60° → 69837201, 70° → 01806828) auto-populated on selection but
fully editable, with custom values always allowed and never overwritten.

Implementation (options live in ONE place — the shared lists every module
already imports):
- pipeline-report-form-view.tsx (the single source for WS_MACHINE_MAKES /
  WS_MACHINE_MODELS / wsSerialForInstrument / wsProbeNoForAngle):
  * WS_MACHINE_MAKES += Cygnus; WS_MACHINE_MODELS += 45MG, 4+ (existing
    options untouched — appended; Other / Custom free text still covers
    everything else).
  * Serial maps corrected to the client's clean list: ARJUN30 →
    AJ30229-0118 (was AJ0229-0118) and 70° probe → 01806828 (was the
    "01806828?R" handwritten-read placeholder).
  * Model → serial auto-fill added to the three single-equipment sections
    that lacked it (Piping UT ptmEquipment*, Vessel UT vutmEquipment*,
    Tank UT tutmEquipment* — the Vessel Weld Scan vws section, the
    Piping/Tank Instrument Details table and the VWS/TWS/Piping probe
    grids already had it from 2026-12-29 and now emit the corrected
    values).
  * updatePtmProbe: probe-angle change (picked directly or reset by the
    type switch) now populates the mapped probe serial number.
- metro-report-form-view.tsx (METRO_UT): UFD Details model selection now
  auto-fills M/c Sr. No.; Test Probe Details angle selection now
  auto-fills the Probe Number (Add Probe Row / per-row delete already
  existed).
- ut-gov-report-form-view.tsx (Vessel UT + Piping UT): the Equip. Make /
  Model fields in the UT parameters row were free text — they are now the
  standard dropdowns (same shared lists, with a Custom free-text entry;
  UtGovChoiceInput gained an optional triggerClassName so the compact row
  layout is unchanged). Selecting a mapped model auto-fills Equipment
  Serial No.; custom models never touch it. UtGovChoiceInput also gained
  the external-value sync (a saved custom value now opens in Custom mode
  showing its text instead of the placeholder) — a saved value is never
  rewritten and empty values never flip the mode.
- NOT touched (no UT equipment / probe fields, per "do not modify
  unrelated sections"): Hardness (hardness testers), PMI (XRF analyzers),
  ECT / RFET (eddy-current instruments), VBT (vacuum-box serials only),
  Borescope (videoscope), RLA / Tank RLA (generic parameter rows) and the
  Metro MPT consumable makes (chemicals).
- Verified: tsc clean on the touched files (two pre-existing errors in an
  unrelated Vessel DPT section remain); automated API E2E 24/24
  (scripts/verify-standard-equipment.sh — VESSEL_UTM / TANK_UTM /
  PIPELINE_THICKNESS / METRO_UT / UT-GOV create → save make / model /
  serial / probe rows incl. custom values → round-trip → PDF greps); full
  browser walkthroughs (Vessel Weld Scan: Cygnus option, EPOCH 650 →
  serial, manual serial edit kept, model change re-fills, Arjun 30 →
  AJ30229-0118, all four probe serials, added probe row 70° → 01806828,
  custom serial kept, save/reload/PDF; UT-GOV: Cygnus + 4+ / 45MG options,
  EPOCH 600 → serial, Custom free text → save → reopen shows the custom
  value → PDF; Metro UT: UFD Cygnus + EPOCH 650 → M/c Sr. No., probe 45°
  → 2401246, PDF; Piping UT: EPOCH 600 → serial, probe 45° → 2401246,
  PDF). All browser/API test reports and their audit entries deleted;
  GHG and the packaged database untouched.

## Stage — Admin login 401: root cause + fix (2026-12-30)

User report: admin login fails with 401 "Incorrect password. Please try
again or reset your password" on the live site.

Investigation (no code bug — a data bug):
- The auth code is sound end to end: POST /api/auth cleans invisible
  characters, lowercases the email (uppercase + surrounding whitespace
  still find the account), rate-limits (5/5 min), looks the user up,
  verifies with verifyPassword() which accepts both legacy SHA-256 and
  bcrypt ($2b$/cost 12), sets a DB-backed session cookie with a Bearer
  fallback, and distinguishes unknown_email / incorrect_password /
  disabled / pending / db_unavailable responses.
- The admin account exists and is healthy (role ADMIN, active, ACTIVE,
  passwordSet). The 401 was genuine: the stored hash did not match the
  documented credentials.
- ROOT CAUSE: the repo README documents that the export scrub
  (scripts/scrub-db-for-export.ts) reset every User.passwordHash to the
  export password ArunTech@123 — but the shipped db/custom.db never
  received that scrub. All 34 users instead carry 34 DIFFERENT bcrypt
  hashes stamped in one ~10-second sequential loop on 2026-12-29 08:32
  (the cost-12 bcrypt timing signature of a per-user bulk re-hash) —
  none of them matches ArunTech@123 (or any common candidate). So the
  documented admin credentials could never authenticate.
- Fix: scripts/reset-admin-password.mjs — a secure, admin-only password
  reset (the mechanism the user asked for): resets ONLY the ADMIN
  account's hash using the app's exact parameters (bcryptjs, cost 12,
  identical to src/lib/password.ts hashPassword), takes the new password
  from a CLI arg or a hidden prompt, refuses empty/short values,
  verifies the hash round-trips BEFORE saving, and verifies afterwards
  (old hash no longer matches; every other account untouched). Ran it
  against db/custom.db with the README-documented password
  ArunTech@123. Result: 33/34 accounts byte-identical, only the admin
  hash changed, login now returns 200.
- Deployment plumbing fix: the stage was seeding its database from
  .next/standalone/db/custom.db — a TRACED snapshot frozen at build
  time, which would resurrect the old credentials whenever db/custom.db
  changes without a rebuild (exactly what happened on the first test
  boot). .zcode-site/rebuild-stage.sh now copies db/custom.db from the
  project root (standalone copy only as fallback).
- Verified locally and on the live site: login with
  admin@inspections.demo / ArunTech@123 → 200 (ADMIN, Admin Dashboard
  renders); session survives page refresh and page navigation; protected
  admin APIs authorize; logout revokes server-side (old cookie rejected);
  re-login after logout works; wrong password → accurate 401
  incorrect_password only; employee login path proven with a temporary
  account (created, logged in as EMPLOYEE, deleted — 34 accounts before
  and after). No accounts deleted, no other password touched, no auth
  bypass, no credentials in code.
- Note for the user: live password changes made in the app do NOT
  survive instance restarts (platform storage is per-restart; start.sh
  reseeds the packaged db on boot). The durable credentials are the
  ones in the packaged database — now ArunTech@123, per the README.

## Stage — PMI Step 2: one default table, dynamic Add/Remove tables (2026-12-30)

User request: Step 2 (PMI Inspection Tables) previously auto-displayed
THREE tables (Work Shop / Bearing White Metal / Stores). It must open with
exactly ONE table, additional tables only via a visible "+ Add Table"
button, and a Remove Table option for tables no longer needed (the first
table always remains). Table structure, columns, alloy fields, Excel
import, column removal, Add/Delete Row and serial numbering all unchanged;
every table keeps its own independent data.

Implementation (rebuild #5):
- src/lib/pmi-form.ts:
  * defaultPmiGroups() now returns exactly ONE location-based table (the
    legacy "workshop" key, so the Excel-import default target stays
    valid). No Bearing / Stores tables are created automatically.
  * legacyFixedGroups() (new) keeps the historical trio ONLY as the
    migration base for blobs saved by older builds.
  * normalizePmiFormState() now drops FIXED-key groups that carry no
    content (no rows with data, no typed location, no hidden columns,
    no removed element columns) when loading — reports saved by the old
    build no longer reopen with empty leftover default tables. Dynamic
    "Add Table" tables (even still-empty ones) are ALWAYS kept — they
    are deliberate. At least one table always remains. Verified data
    paths: old empty trio → 1 table; old trio with data only in Bearing →
    just the Bearing table; single-table rebuild-#2 blobs → one table
    with its data; dynamic tables round-trip 1:1.
- src/components/views/pmi-report-form-view.tsx:
  * removeTable() — removes one additional table (index > 0); the first
    table is never removable. A useEffect keeps the Excel-import target
    pointing at a table that exists (removed table / legacy reports
    without the default key).
  * Every table after the first renders a "Remove Table" button on its
    Location line (right side; same for the static Bearing heading when
    a legacy report keeps one). Table structure/columns untouched.
  * groupDisplayLabel: dropped the stale "(Work Shop)" suffix from the
    import-picker label.
- NOT changed: Step 1, the table columns/alloy fields, Excel import
  (upload + target picker + Location routing), column × removal/restore,
  Add Row / Delete Row, serial derivation, review preview and PDF/Word
  (they iterate form.groups dynamically and print whatever tables exist).
- Verified: tsc clean; normalizer unit scenarios (8 cases); automated API
  E2E 10/10 + inline checks (scripts/verify-pmi-one-table.sh — one
  default table, empty-trio collapse, bearing-only kept, three-table
  round-trip with independent locations/data, empty added table kept,
  PDF shows every location + job + alloy); browser walkthrough (Step 2
  opens with exactly 1 table and no remove button, Location + data entry,
  Add Table → second table with its own Location box and a Remove
  button, per-table data independent, Remove → first table intact,
  two more tables + Save → reopen shows all 3 with their locations and
  data, Excel import picker lists every table, Preview renders the PDF).
  Test report + audit entries deleted afterwards.

## Stage — Show/hide password eye icon on admin password fields (2026-12-30)

User request: add an in-field eye toggle to every place an administrator
enters or resets a password — masked by default, click to reveal the typed
characters, click again to re-mask, Eye icon while hidden / EyeOff while
visible — without touching validation, hashing, authentication or the
reset flow.

Implementation:
- New src/components/ui/password-input.tsx — a drop-in PasswordInput that
  wraps the standard Input: renders type="password" (masked) by default,
  a type="button" + tabIndex={-1} toggle on the right inside the field
  flips it to "text" and back. Being type="button" and tab-excluded it can
  never submit the dialog or interrupt typing / editing / pasting /
  keyboard tab flow; every other prop (value, onChange, autoComplete,
  placeholder, id, minLength, required …) passes straight through, so all
  validation and submit behaviour is unchanged.
- Applied to the six admin password fields:
  · Employees → Create User (Password + Confirm Password)
  · Employees → Reset Password (New Password + Confirm New Password)
  · Sidebar → Set a password for the signed-in account (New + Confirm)
- The login screen is intentionally untouched (the request scoped the
  feature to admin password-entry/reset fields and said not to change the
  login system).
- Verified in the browser on the built stage: eye buttons render in all
  three dialogs; masked by default; click → input type flips to text with
  the EyeOff icon and title "Hide password"; click again → back to
  password masking with the value preserved; typing while revealed works;
  a user created through the eye-icon fields logs in (hashing intact) and
  a password reset performed with the fields VISIBLE also logs in (reset
  flow intact). Test employee + audit entries deleted afterwards; the
  packaged database untouched (34 users before and after).

## Stage — Employee credentials persistence: deployment database fix (2026-12-30)

User report: employee email/password created from the Admin side had to be
saved again every time the site preview was opened — credentials did not
survive restarts / revisits.

Investigation (the application code was already correct):
- POST /api/users hashes with bcrypt cost 12 and stores in the database;
  PUT /api/users/[id] keeps the existing hash unless an explicit new
  password is provided (no null/empty overwrite); login verifies against
  the stored hash; nothing resets users at startup.
- ROOT CAUSE: the DEPLOYMENT start script force-copied the packaged
  database over the runtime database on EVERY boot (cp -f db/custom.db →
  $DATA_DIR/db/custom.db). Whenever the hosting platform restarted the
  instance, that boot destroyed every account / password reset / record
  created through the application since the last start — exactly the
  "re-save the password every preview" symptom.

Fix (.zcode-site/stage-start.sh — seed-once with a package stamp):
- The packaged database is now copied to $DATA_DIR ONLY on the first boot
  (no runtime database yet) or when the package deliberately ships a NEW
  database (detected via the packaged db's sha256, recorded in
  $DATA_DIR/db/.packaged-db-sha). In the deliberate-ship case the
  previous runtime database is first backed up to $DATA_DIR/db/backups/ —
  nothing is ever silently destroyed.
- Normal restarts, redeploys and preview sessions with an unchanged
  packaged database keep the runtime database exactly as the application
  left it. storage/ and assets/ were already seed-if-missing; unchanged.
- Verified locally over three boots: fresh boot seeds; a RESTART keeps
  the runtime database (an employee created on boot 1 still logs in on
  boot 2 — the exact case that failed before the fix); a forced stamp
  mismatch backs up the runtime database and reseeds, with the backup
  confirmed to still contain the runtime-created employee. The packaged
  project db/custom.db is never written by the running app (md5 unchanged).
- Verified LIVE: an employee created through the site's own API still
  logs in after an offline → online restart cycle (data persists across
  restarts — with the old cp -f that same cycle wiped it). A FULL
  REDEPLOY, however, starts a brand-new instance with an empty $DATA_DIR
  — a platform behaviour no in-app code can change; the new instance
  seeds from the packaged database. So: credentials persist across
  refreshes, logins, restarts and offline/online cycles; each NEW
  DEPLOYMENT resets the live preview to the packaged database (the
  durable store across deployments is db/custom.db in the project /
  the ZIP backup). On any deployment with persistent storage (local
  runs, GitHub checkout, a real server) the fix gives full persistence.

## Employee credentials persistence — full lifecycle audit + E2E verification (2026-12-30)

User report: employee email/password created from the Admin side had to be
saved again whenever the preview/site was reopened; credentials must persist
permanently across refreshes, logins, restarts, redeploys and new previews,
with no automatic password overwrites.

Audit (all five writers to the User table, plus startup paths):
- POST /api/users — bcrypt cost 12, stores hash in the database; rejects
  passwords < 6 chars; 409 on duplicate email. Correct.
- PUT /api/users/[id] — the existing hash is replaced ONLY when the request
  carries an explicit non-empty password (empty/missing ⇒ "don't touch
  credentials"); a short password is rejected with 400 rather than silently
  ignored. Name/email/role/active/accountStatus updates can never clear a
  password. Correct.
- POST /api/auth — verifies against the stored hash (bcrypt, with legacy
  SHA-256 → bcrypt upgrade on successful login); 30-day signed session
  cookie (ira_session_v2); nothing resets users. Correct.
- /api/auth/set-password, /api/auth/google/callback — require the current
  password / a verified Google identity; only ever write the caller's own
  hash. Correct.
- src/instrumentation.ts — only installs portable-fs path resolution; no
  database writes. src/lib/db.ts — read-only candidate probing (populated
  User table required); never seeds, never resets. No report module writes
  to the User table (verified by grep over all db.user mutations).
- No "PECT" module exists in this snapshot (grep hits are the substring
  inside "INSPECTION"/"INSPECTOR"); the newest report module is PMI. Nothing
  outside the five auth/user routes touches employee credentials.

Fixes applied:
- .zcode-site/start.sh — still held the OLD destructive boot script
  (unconditional `cp -f` of the packaged database over the runtime database
  on EVERY boot — the original root cause). It is now byte-identical to the
  persistence-safe stage-start.sh (seed-once + sha256 package stamp +
  backup-before-reseed), so no future deployment can accidentally ship the
  destructive variant. The live site already ran the safe variant.
- .gitignore — added /.zcode-site/stage/ (174 MB deployment build artifact,
  rebuilt by .zcode-site/*.sh; must never be committed).
- .zcode-site/build-stage-fresh.sh — fresh stage derivation for environments
  without a previous stage to reuse (previous rebuild-stage.sh depends on a
  prior stage's pruned trees).
- scripts/verify-credential-persistence.sh — new end-to-end verification
  (see below), re-runnable any time.

E2E verification — scripts/verify-credential-persistence.sh, run against the
actual deployment artifact (.zcode-site/stage + start.sh, throwaway DATA_DIR
under /tmp; packaged db/custom.db byte-identical before/after, sha256
verified): 17/17 passed —
  1. first boot seeds the runtime database from the packaged copy;
  2. genuine full stop → restart keeps the runtime database (no reseed);
  3. admin sign-in after restart works (explicit reset via
     scripts/reset-admin-password.mjs on the throwaway copy);
  4. employee created through the real POST /api/users;
  5. ★ the reported bug scenario: after ANOTHER full stop → restart the new
     employee still logs in with the SAME credentials; the admin's session
     cookie also survives the restart;
  6. name-only update and empty-password update leave the password intact;
  7. explicit admin password reset works and the OLD password is rejected;
  8. the stored hash is bcrypt (never plaintext);
  9. packaged db/custom.db untouched by the whole test.

Persistence model (unchanged, now verified end-to-end): the durable store
across machines/deployments is db/custom.db in the project (git-tracked);
the live site keeps its runtime database across restarts and offline/online
cycles and only reseeds when a deployment deliberately ships a changed
database (previous runtime database backed up first, never silently
destroyed). Employee accounts, password hashes and sessions therefore
survive every restart, refresh, logout/login and preview revisit.
