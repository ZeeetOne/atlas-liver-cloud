# Site Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the frontend in the "academic paper" style with six pages (Home, Upload, Example, Dataset, Model, Architecture) and replace the step list with a persistent processing timeline backed by per-stage start times from the worker.

**Architecture:** One small backend change (worker records `stage_starts`, API returns it). Frontend: a pure `timeline.ts` module builds timeline nodes from a `JobView`; a `Timeline` component renders them; `styles.css` is rewritten around style-C tokens; new pages `HomePage`, `DatasetPage`, `ArchitecturePage` (+ `CloudDiagram` SVG); `ModelPage` loses its Dataset section.

**Tech Stack:** Python 3.12 / FastAPI / pytest / ruff (backend); React 19, react-router 7, Vite, vitest, oxlint, plain CSS (frontend). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-site-redesign-design.md` — read it before every task; copy, facts and visual tokens come from there.

## Global Constraints

- No new runtime or dev dependencies (frontend or backend).
- All UI text English. No static time estimates anywhere ("typically", "about N min", "~4 min").
- No third-party origins: no web fonts, CDNs or remote images. Headings: `Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', serif`; body: system sans.
- Style C tokens (light): `--bg #fbfaf7`, `--fg #1f2937`, `--muted #6b6458`, `--rule #e7e2d8`, `--accent #7c2d12`; dark mode via `prefers-color-scheme`.
- Facts on Dataset/Architecture only from the spec, `model-report.json`, runbooks, `cloudbuild.yaml`, `firebase.json`, `backend/src/atlas_cloud/settings.py`. Numbers like Dice come from `data/*.json`, never retyped.
- Citation everywhere = `report.dataset.citation` (Crossref title "A Tumour and Liver Automatic Segmentation (ATLAS) Dataset on…").
- `SHOW_UNCERTAINTY` stays `false`; do not surface uncertainty.
- Frontend must work with a backend that does not send `stage_starts` (fallbacks).
- Respect `prefers-reduced-motion` for the active-node pulse. Usable at 360 px width.
- Commits: conventional messages, no AI attribution / Co-Authored-By. Never commit `*.pt`, `*.nii*`, `CLAUDE.md`.
- Checks: backend `cd backend && uv run ruff check && uv run ruff format --check && uv run pytest -q -k "not regression"`; frontend `cd frontend && npm run lint && npx vitest run && npm run build`.

## Review Focus

1. **Page reloaded mid-job (no `observed` history)** — timeline still shows ranges for finished stages when `stage_starts` is present → test in Task 2 (`stage_starts` only, empty observed).
2. **Old backend / old job without `stage_starts`, job already done** — ranges derived from `started_at` + `timings`, never `NaN`/negative → test in Task 2.
3. **Job failed mid-inference** — timeline shows the stages that ran with the last one `failed`, no pending stages → test in Task 2.
4. **`stage_starts` contains a stage after the current `job.stage`** (stale data) — ignored, not shown → test in Task 2.
5. **Deep links** `/jobs/:id`, `/dataset`, `/architecture` on Firebase Hosting and nav highlight on `/jobs/:id` (Upload active) → test in Task 3 (App routing test) (SPA rewrite `**` → `/index.html` already exists in `firebase.json`, verified).

---

### Task 1: Backend — record per-stage start times

**Files:**
- Modify: `backend/src/atlas_cloud/jobs.py` (Job dataclass, in-memory + Firestore `try_claim`)
- Modify: `backend/src/atlas_worker/runner.py` (`enter()`)
- Modify: `backend/src/atlas_api/routes_jobs.py` (`get_job`)
- Test: `backend/tests/test_worker.py`, `backend/tests/test_jobs_inmemory.py`, `backend/tests/test_api_jobs.py`

**Interfaces:**
- Produces: `Job.stage_starts: dict[str, datetime] | None = None`; API field `"stage_starts": {stage: ISO-8601 string} | null`.

- [ ] **Step 1: Write failing tests**
  - `test_worker.py::test_stage_starts_recorded`: run the existing happy-path worker fixture; every `jobs.update` call that sets `stage` also sets `stage_starts`, and the last one has keys exactly `["downloading","preprocessing","inference","postprocessing","uploading"]` (in insertion order) with non-decreasing datetimes.
  - `test_jobs_inmemory.py::test_claim_clears_stage_starts`: create job, set `stage_starts={"downloading": NOW}`, `try_claim` → returned job `stage_starts is None`.
  - `test_api_jobs.py::test_get_job_stage_starts_iso`: job with `stage_starts={"downloading": NOW}` → body `stage_starts == {"downloading": "2026-11-30T12:00:00+00:00"}`; job without → `None`; add `"stage_starts"` to the existing key loop at line ~229.
- [ ] **Step 2: Run** `cd backend && uv run pytest -q tests/test_worker.py tests/test_jobs_inmemory.py tests/test_api_jobs.py` → the 3 new tests FAIL.
- [ ] **Step 3: Implement**
  - `Job.stage_starts` field; Firestore `_to_job` reads it (Firestore returns datetimes in the map).
  - `runner.enter()`: keep a local `starts: dict[str, datetime]` per run; on each enter add `starts[stage] = t` and pass `stage_starts=dict(starts)` to `jobs.update` (write the whole map, not dotted paths).
  - Both `try_claim` implementations also set `stage_starts` to `None` (Firestore: `"stage_starts": None` in the transaction update).
  - `get_job`: `"stage_starts": {k: v.isoformat() for k, v in job.stage_starts.items()} if job.stage_starts else None`.
- [ ] **Step 4: Run** the full backend check command → all pass.
- [ ] **Step 5: Commit** `feat: record per-stage start times for the processing timeline`

---

### Task 2: Frontend — timeline model (pure logic)

**Files:**
- Modify: `frontend/src/api.ts` (`JobView.stage_starts?: Partial<Record<JobStage, string>> | null`)
- Create: `frontend/src/timeline.ts`
- Test: `frontend/src/timeline.test.ts`

**Interfaces:**
- Consumes: `STEPS`, `formatDuration` from `progress.ts`; `JobView`, `JobStage` from `api.ts`.
- Produces:
  ```ts
  export type TimelineStage = 'queued' | JobStage
  export type NodeState = 'done' | 'active' | 'failed'
  export interface TimelineNode {
    stage: TimelineStage
    state: NodeState
    startSec: number | null   // seconds since job.created_at
    endSec: number | null     // null while active or unknown
    durationSec: number | null
  }
  /** Newest first. */
  export function buildTimeline(job: JobView, nowMs: number, observed: Partial<Record<JobStage, number>>): TimelineNode[]
  /** "0:05 → 0:09 · 3.7 s", "0:09 → now · 1:03", "3.7 s" when start unknown, "" when nothing known. */
  export function formatRange(node: TimelineNode): string
  ```

Rules (from the spec, "Processing timeline"):
- `queued` node always present for `awaiting_upload|queued|running|done|failed`: start 0, end = `started_at` (if any). Active when status is `awaiting_upload` or `queued`; failed when status `failed` and no worker stage started; else done.
- Worker stage start, per stage, first known of: `stage_starts[stage]` → `observed[stage]` → (only when `status === 'done'`) cumulative `started_at + Σ timings` of earlier STEPS.
- Shown worker stages: running → STEPS up to and including `job.stage`; done → all STEPS; failed → STEPS up to `job.stage` if set, else those with a known start; the last shown is `failed`. Ignore `stage_starts` entries beyond the current stage.
- End of a stage = start of the next shown stage, or `finished_at` for the last one of a done/failed job; active → null.
- `durationSec`: done stages prefer `timings[stage]`; else `end − start`; active → `now − start`; clamp ≥ 0; unknown → null.
- Durations < 60 s format with one decimal + " s" (`3.7 s`); otherwise `formatDuration`.

- [ ] **Step 1: Write failing tests** in `timeline.test.ts` (fixed `created_at = 2026-12-03T12:00:00Z`):
  - `running with stage_starts, no observed`: started_at +5 s, stage_starts downloading +5, preprocessing +5.3, inference +9; now +72 → stages `['inference','preprocessing','downloading','queued']`, states `['active','done','done','done']`, inference `startSec 9, endSec null, durationSec 63`; `formatRange(nodes[0]) === '0:09 → now · 1:03'`; preprocessing `formatRange === '0:05 → 0:09 · 3.7 s'`.
  - `done without stage_starts uses timings`: started_at +22, timings `{downloading:0.3, preprocessing:3.7, inference:109.7, postprocessing:3.1, uploading:0.4}`, finished_at +139 → 6 nodes, all done, `uploading.endSec === 139`, inference `startSec ≈ 26` (22+0.3+3.7), no NaN anywhere.
  - `observed fallback`: no stage_starts, observed downloading/preprocessing ms → ranges from observed.
  - `failed during inference`: status failed, stage `inference`, stage_starts up to inference → first node inference `failed`, no postprocessing/uploading nodes.
  - `ignores stale stage_starts beyond current stage`: stage `preprocessing` with stage_starts incl. `inference` → no inference node.
  - `awaiting_upload`: single node `queued` active.
  - `formatRange` with unknown start but known duration → `'3.7 s'`; all unknown → `''`.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/timeline.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `api.ts` field and `timeline.ts`.
- [ ] **Step 4: Run** frontend check command → all pass.
- [ ] **Step 5: Commit** `feat: timeline model for processing stages`

---

### Task 3: Style C system, app shell, routes and Home

**Files:**
- Rewrite: `frontend/src/styles.css` (tokens, typography, header/nav, buttons, tables, rules, existing component classes restyled; dark mode)
- Modify: `frontend/src/App.tsx` (brand "ATLAS Liver Cloud"; nav order Home `/` (end) · Upload `/upload` · Example · Dataset · Model · Architecture; routes; Upload `NavLink` also active on `/jobs/*`)
- Create: `frontend/src/pages/HomePage.tsx`, `frontend/src/home.ts`, `frontend/src/home.test.ts`, `frontend/src/App.test.tsx`
- Create (stubs, filled in Tasks 5–6): `frontend/src/pages/DatasetPage.tsx`, `frontend/src/pages/ArchitecturePage.tsx` rendering just their `<h1>` ("Dataset", "Cloud architecture")
- Modify: `frontend/src/pages/UploadPage.tsx` (served at `/upload`; keep its "View an example" link). Links that mean "upload" → `/upload`: `ExamplePage.tsx:33` and `:116`, `JobPage.tsx:76` ("Back"). The brand link stays `/`.
- Modify: `frontend/index.html` `<title>` → "ATLAS Liver Cloud"

**Interfaces:**
- Consumes: `report` from `report.ts`; `parseExample` from `example.ts`; `elapsedSeconds`, `formatDuration` from `progress.ts`.
- Produces: `export interface HomeStats { liverDice: string; tumorDice: string; exampleRun: string | null }` and `export function homeStats(r: ModelReport, exampleRaw: unknown): HomeStats` in `home.ts`; CSS classes used by later tasks: `.page-wide` (max ~1040 px), `.lead`, `.btn`, `.btn-primary`, `.facts` (definition table), `.cards3` (three link cards with accent top rule), `.figure` (diagram wrapper with horizontal scroll on narrow screens).

- [ ] **Step 1: Write failing tests**
  - `home.test.ts`: with the real `report` and real `data/example.json` → `{ liverDice: '93.8%', tumorDice: '62.6%', exampleRun: '2:19' }`; with placeholder `{source_job_id: null}` → `exampleRun === null`.
  - `App.test.tsx` (MemoryRouter + jsdom): nav labels in order `['Home','Upload','Example','Dataset','Model','Architecture']`; at `/jobs/abc` the Upload link has class `active`; `/dataset` and `/architecture` render their h1. Mock `fetch` so JobPage/PausedBanner don't hit the network.
- [ ] **Step 2: Run** `npx vitest run src/home.test.ts src/App.test.tsx` → FAIL.
- [ ] **Step 3: Implement** `home.ts`, `HomePage` (layout per spec "Home" sketch: h1, lead, two buttons, three stats with footnote "Mean over 8 held-out cases, full volume" and "Recorded example run (im4)", omit a stat tile when null, three cards → `/dataset` `/model` `/architecture`), App routes/nav, full `styles.css` rewrite. Keep every class name currently used by components (grep `className=` before deleting a rule).
- [ ] **Step 4: Run** frontend check command → pass. Run `npm run dev`, look at `/`, `/upload`, `/example`, `/model` in light and dark (devtools emulation) at 1280 px and 360 px; nothing overflows except `.figure`.
- [ ] **Step 5: Commit** `feat: academic style, six-page navigation and Home page`

---

### Task 4: Timeline component on the job and example pages

**Files:**
- Create: `frontend/src/components/Timeline.tsx`
- Modify: `frontend/src/pages/JobPage.tsx` (replace `StepList` + `ExplainPanel` with `<Timeline job observed />`), `frontend/src/components/JobResult.tsx` (breakdown uses `<Timeline job observed={{}} />`), `frontend/src/components/ElapsedTimer.tsx` (remove `EXPECTED_HINT`; running shows `Elapsed <strong>m:ss</strong>` only), `frontend/src/pages/ExamplePage.tsx` (remove "(about 2–5 min)"; breakdown open by default stays)
- Delete: `frontend/src/components/StepList.tsx` if no longer imported; keep `stepStates` in `progress.ts` only if still used (else remove it and its tests)
- Modify: `frontend/src/styles.css` (timeline styles)
- Test: `frontend/src/components/Timeline.test.tsx`

**Interfaces:**
- Consumes: `buildTimeline`, `formatRange`, `TimelineNode` (Task 2); `explainStage(stage, info)` from `explain.ts`; `useNow`.
- Produces: `export default function Timeline({ job, observed }: { job: JobView; observed: Partial<Record<JobStage, number>> })`.

Rendering per spec: `<ol aria-label="Processing timeline">`, newest first; each `<li>` = dot (✓ done, ✕ failed, pulsing ring active) + `explainStage(...).title` + range on the right + full `explainStage(...).body`; active inference node shows the existing progress bar (`job.progress`); vertical connector line; `aria-current="step"` on the active node; only the newest node is inside `aria-live="polite"`.

- [ ] **Step 1: Write failing tests** (`Timeline.test.tsx`, render with a running job at inference with `stage_starts`): list items in order Inference/Preprocessing/Downloading/Queued titles (use `explainStage` titles); first item has `aria-current="step"` and contains `→ now`; preprocessing item contains `0:05 → 0:09` and its explanation body text; a progress element is present only in the inference item. Done-job render: 6 items, none with `aria-current`. `ElapsedTimer` running render text does not match `/typically|minutes on/`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** component, page wiring, CSS (pulse inside `@media (prefers-reduced-motion: no-preference)`).
- [ ] **Step 4: Run** frontend check command; `grep -rn "typically\|2–5\|2-5 min\|~4 min" frontend/src` → no matches.
- [ ] **Step 5: Commit** `feat: persistent processing timeline on job and example pages`

---

### Task 5: Dataset page and slimmer Model page

**Files:**
- Modify: `frontend/src/pages/DatasetPage.tsx` (full page), `frontend/src/pages/ModelPage.tsx` (remove the `dataset` section; order Overview → Architecture → Training setup → Training curves → Evaluation → Limitations; link "Dataset page" where data is mentioned; citation from `report.dataset.citation`)
- Optionally Create: `frontend/src/components/DatasetStats.tsx` (the moved section, unchanged content)
- Test: `frontend/src/pages/DatasetPage.test.tsx`

**Interfaces:**
- Consumes: `report`, `countsToBars`, `histogram` from `report.ts`; `BarChart` component; `data/split.json`.

Content: spec section "Dataset (`/dataset`)" items 1–6 and the "Two sources, framed explicitly" paragraph — sections 1–4 headed as the official dataset (90 patients: 60 training 2012–2020, 30 test 2020–2023), section 5 headed "Our copy: the 60 training cases" with the moved charts/tables, phase label `unkown` displayed as "unknown", section 6 licence CC BY-NC-SA 4.0 (link https://creativecommons.org/licenses/by-nc-sa/4.0/) + citation + link to https://atlas-challenge.u-bourgogne.fr/dataset. Use only the facts listed in the spec.

- [ ] **Step 1: Write failing tests**: DatasetPage renders headings for About, Acquisition, Annotations, Splits, "Our copy: the 60 training cases", Licence & citation; contains "CC BY-NC-SA 4.0", the DOI link `https://doi.org/10.3390/data8050079`, the official site link, "52" and "8" from the split; contains "unknown" and not "unkown". ModelPage no longer has an element with id `dataset`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** frontend check command → pass.
- [ ] **Step 5: Commit** `feat: Dataset page; Model page focuses on training and architecture`

---

### Task 6: Architecture page and cloud diagram

**Files:**
- Create: `frontend/src/components/CloudDiagram.tsx` (theme-aware inline SVG via `currentColor`/CSS vars, `role="img"` + `aria-label`, inside `.figure`)
- Modify: `frontend/src/pages/ArchitecturePage.tsx` (full page)
- Test: `frontend/src/pages/ArchitecturePage.test.tsx`

Content: spec section "Architecture (`/architecture`)" 1–6. Before writing numbers, read and match: `docs/runbook/00-konsep.md`, `cloudbuild.yaml` (max instances, memory/CPU flags), `backend/src/atlas_cloud/settings.py` (upload limit, daily quota, active jobs), `firebase.json`, `infra/lifecycle.json`. If code and runbook disagree, use code and report it in the task summary. Diagram nodes (exact labels): Browser; Firebase Hosting; Cloud Run · atlas-api; Cloud Storage (uploads/ · results/ · models/); Pub/Sub · atlas-uploads; Cloud Run · atlas-worker (PyTorch CPU); Firestore · jobs; side lane: Cloud Build → Artifact Registry → Cloud Run; Cloud Scheduler → sweep; Pub/Sub DLQ → atlas-api; Budget → Pub/Sub → kill-switch function. Region label "europe-west9 (Paris)". Measured timing: link to `/example`, no estimates.

- [ ] **Step 1: Write failing tests**: page has headings for the six sections; the diagram `svg[role=img]` contains text nodes for every exact node label above; the "Why these services" table has a row per service (10 rows); page text contains no `/typically|about \d+ min/`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Check at 360 px: diagram scrolls horizontally inside `.figure` or uses a stacked layout.
- [ ] **Step 4: Run** frontend check command → pass.
- [ ] **Step 5: Commit** `feat: Architecture page with cloud diagram`

---

## Delivery (controller)

- PR A = Task 1 (backend) → merge → user runs Cloud Build `atlas-deploy`.
- PR B = Tasks 2–4; PR C = Tasks 5–6. One issue tracks all three.
- After PR C: user runs `cd frontend; npm run build; npx firebase-tools@latest deploy --only hosting`, then checks every page light/dark and at phone width and watches one live upload's timeline. Controller verifies read-only (`/api/jobs/<id>` has `stage_starts`).
