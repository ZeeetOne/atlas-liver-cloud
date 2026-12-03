# Site redesign: academic style, six pages, processing timeline

Date: 2026-12-03. Status: awaiting user approval (builder check done).

## Intent

The app will be presented to a professor for the Cloud Computing course. The current UI works but
looks plain and crams everything into three pages (Upload · Example · Model). The user wants it
**cleaner and more attractive**, organised as a small project site that explains the whole work:
the data, the model, and the cloud system we built, with the live app at its core.

Requested by the user:
1. Menu: **Home, Upload, Example, Dataset, Model, Architecture**.
2. **Dataset** page explaining the ATLAS dataset (source: https://atlas-challenge.u-bourgogne.fr/dataset).
3. **Model** page focused on the model as trained: training and the model architecture.
4. **Architecture** page explaining the cloud architecture we built on GCP.
5. During processing, step explanations become a **vertical timeline of connected nodes**: each
   node is one stage with its time range (e.g. `0:00 → 1:00` preprocessing, then inference). The
   newest stage is on top and older stages move down. Explanations **stay visible** (today they
   disappear when the stage changes). User picked mockup **A**: every node keeps its full text.
6. Remove the static "typically 2–5 minutes" hint: scans differ, a fixed estimate misleads.
7. Visual style **C · Academic paper** (chosen from three mockups): serif headings, warm paper
   tone, one dark-brick accent, thin rules instead of heavy cards. User: "lebih terlihat clean".

## Goals

- Six routes with a shared header nav in this order: `/` Home, `/upload` Upload, `/example`
  Example, `/dataset` Dataset, `/model` Model, `/architecture` Architecture. Job pages stay at
  `/jobs/:id` (nav highlights Upload there).
- One coherent academic look across every page, in light and dark mode, readable on a projector
  and usable at phone width (≥ 360 px).
- **Home**: what the app is in one sentence, two buttons (Upload a scan / See an example), three
  headline numbers, and three short cards linking to Dataset, Model, Architecture. Disclaimer.
- **Upload**: dropzone + history as today. Live job page: elapsed timer (no estimate), status,
  the timeline, then results as today.
- **Example**: unchanged content (recorded im4 run), restyled; its processing breakdown uses the
  same timeline (all nodes done).
- **Dataset**: ATLAS explained from the official site, how this project used it, the dataset
  statistics currently on `/model`, licence and citation.
- **Model**: architecture (existing Res-SE-MAB diagram + text), training setup, training curves,
  held-out evaluation, limitations. Dataset section moves out.
- **Architecture**: our GCP system: diagram, the life of one job, why each service, security,
  scaling and cost controls, CI/CD.

## Non-goals

- No backend logic or model changes beyond the one small addition below (stage start times).
- No uncertainty UI (stays hidden behind `SHOW_UNCERTAINTY = false`, see PR #39).
- No new pages beyond the six; no CMS, i18n, or analytics.
- No change to the upload/job API contract other than the added field.

## Anti-goals (failure even if it "works")

- Anything that looks like a generic SaaS landing page (gradients, glow, stock illustrations).
- Static time estimates presented as facts about the user's scan.
- Claims that overstate the model (e.g. "accurate tumor detection") or imply clinical use.
- Facts about ATLAS or our cloud setup that are not backed by the official site, the runbooks,
  or the code. Wrong numbers in front of a professor are worse than fewer numbers.
- Loading anything from third-party origins (fonts, CDNs, images): the site stays self-contained.

## Constraints

- Frontend stack stays: React 19 + react-router 7 + Vite, plain CSS in `frontend/src/styles.css`,
  NiiVue viewer, hand-written SVG charts/diagrams. **No new runtime dependencies.**
- All UI text English. Conversation with the user is Indonesian.
- Existing tests (vitest, 70) keep passing; new logic (timeline ranges) gets unit tests.
- CI: frontend job (lint + test + build), backend job (ruff + pytest).
- ATLAS licence CC BY-NC-SA 4.0 requires attribution: the Dataset page (and Example, as today)
  credits the dataset and cites the paper.
- Fonts: system serif stack (`Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman',
  serif`) for headings, system sans for body. No web fonts.
- Deploy: frontend via `firebase deploy --only hosting` (user runs it); the backend field
  addition needs a Cloud Build `atlas-deploy` run (user runs it). Frontend must work against the
  old backend too (field missing → fall back).

## Approaches considered

1. **Restyle in the existing code** (chosen; recommended and approved by the user).
   Rewrite `styles.css` around design tokens for style C, add pages, split `/model`, draw the cloud
   diagram as an in-code SVG like the existing charts. No dependencies, incremental, tests kept.
2. Tailwind or a component library (shadcn/ui). Faster for stock components, but new tooling,
   nearly every component rewritten, and its default look fights the academic style. Rejected.
3. Like 1 but the cloud diagram as an exported image (draw.io). Easiest to draw, but does not
   follow dark mode, harder to update, blurry when zoomed. Rejected.

## Design

### Visual system (style C)

Tokens in `:root` with a dark-mode override:

| Token | Light | Dark (builder may tune) |
|---|---|---|
| `--bg` | `#fbfaf7` (paper) | `#16140f` |
| `--fg` | `#1f2937` | `#ece7dc` |
| `--muted` | `#6b6458` | `#a89f90` |
| `--rule` | `#e7e2d8` | `#3a352c` |
| `--accent` | `#7c2d12` (brick) | `#e0916b` |
| `--liver` / `--tumor` | green / red, as the viewer overlay | same |

- Headings and brand in the serif stack; body in system sans, 16–17 px, line-height ~1.6.
- Header: brand left, nav right, **2 px rule under the header**; active nav item underlined.
- Sections separated by whitespace and thin rules; "cards" are a top rule in accent, not boxes.
- Buttons: primary = solid accent, square-ish corners (2 px); secondary = outlined.
- Content width ~760 px for reading pages; Home/Architecture may use up to ~1040 px for grids
  and the diagram.
- Tables: hairline rules, numeric columns right-aligned, tabular numerals.
- Mobile: nav wraps or becomes a horizontal scroll row; no hamburger needed.

### Home (`/`)

```
ATLAS Liver Cloud                Home · Upload · Example · Dataset · Model · Architecture
════════════════════════════════════════════════════════════════════════════════════════
Liver & tumor segmentation from 3D MRI, on Google Cloud
Upload a T1 contrast-enhanced MRI and get a liver + tumor mask.
[ Upload a scan ]  [ See an example ]

93.8%  Liver Dice*      62.6%  Tumor Dice*      2:19  Recorded example run (im4)
* mean over 8 held-out cases, full volume

── Dataset ──────────   ── Model ─────────────   ── Architecture ──────────
ATLAS, 60 HCC MRI…      Res-SE-MAB 3D U-Net…     Serverless pipeline on GCP…
Read more →             Read more →              Read more →

Disclaimer: research demo, not for clinical diagnosis.
```

- Dice numbers come from `data/model-report.json` (no hard-coded copies). The run time comes from
  `data/example.json` (`finished_at − created_at`) and is labelled as that recorded run, not an
  estimate. If either is unavailable, that tile is omitted.
- Optional (builder's call): a small static still of the example (no NiiVue on Home, keep it fast).

### Upload (`/upload`) and the job page (`/jobs/:id`)

- `/upload` hosts today's UploadPage (title, dropzone, history). Old links to `/` for uploading:
  Home has the button; no redirect needed.
- Job page header: filename, case badge, **elapsed timer without any estimate**
  (`Elapsed 1:12`; `Completed in 2:19`; `Stopped after …` unchanged).
- The step list + "What is happening now" panel are **replaced by the timeline**.

### Processing timeline (shared component)

```
 ●  Inference — running the 3D network                 0:09 → now
 │  The Res-SE-MAB U-Net scans the volume with a 48×192×224 window, 50% overlap,
 │  12 windows for this scan… [progress bar 42%]
 ✓  Preprocessing                                        0:05 → 0:09 · 3.7 s
 │  Cropped… 96×352×512 → 96×352×511 → 64×251×364.
 ✓  Downloading the scan                                 0:05 → 0:05 · 0.3 s
 │  …
 ✓  Queued — waiting for a worker                        0:00 → 0:05
    Published to Pub/Sub, pushed to the private Cloud Run worker…
```

- Nodes: `queued`, `downloading`, `preprocessing`, `inference`, `postprocessing`, `uploading`.
  Only stages that have **started** are shown; pending stages are not shown (they appear on top
  when they start). Order: newest on top.
- Each node: status dot (done ✓ / active, pulsing ring / failed ✕), title and full explanation
  from `explainStage` (existing text, real scan numbers), time range relative to job creation
  (`m:ss → m:ss · duration`, active = `m:ss → now` with a live duration), inference progress bar
  on the active inference node. A vertical line connects the dots.
- Time ranges:
  - `queued` = `created_at → started_at` (covers upload + queue + cold start).
  - Worker stages use per-stage start times. **Backend addition:** the worker records each stage's
    start in a map `stage_starts: {stage: timestamp}` on the job doc (written in the existing
    `enter()` alongside `stage_started_at`), and `GET /api/jobs/{id}` returns it as ISO strings.
    End of a stage = start of the next stage (or `finished_at` for the last).
  - On a retried attempt (the worker re-claims the job with `attempts + 1` and a new
    `started_at`), the claim **clears `stage_starts`**, so the timeline only shows the current
    attempt; `queued` then covers everything before it. No retry indicator (my call).
  - Fallbacks: if `stage_starts` is missing (old backend or old job), use what the page observed
    while polling (today's `observed` map), else for done jobs derive starts cumulatively from
    `started_at` + `timings`; if nothing is known, show the duration only, or no range.
- Done jobs (`/jobs/:id` "Processing breakdown" and `/example`): same timeline, all nodes done,
  inside the collapsible breakdown (open by default on `/example`).
- Failed jobs: show the nodes that ran, the last one marked failed, then the error.
- Accessibility: `<ol>` with `aria-label`, active node `aria-current="step"`, live region on the
  newest node only (so screen readers do not re-read the whole log).

### Example (`/example`)

Content unchanged except the static "about 2–5 min" hint is removed; restyled; breakdown uses the
timeline.

### Dataset (`/dataset`)

Sections:
1. **About ATLAS**: A Tumor and Liver Automatic Segmentation dataset; MICCAI 2023 challenge;
   real-world clinical acquisitions of hepatocellular carcinoma (HCC), largely from the University
   Hospital of Dijon, France. Link to the official site.
2. **Acquisition**: T1-weighted contrast-enhanced MRI (gadolinium), fat-saturated, transversal
   3D ultrafast gradient echo (Siemens VIBE family, GE LAVA). Mostly five Siemens 1.5 T / 3 T
   scanners, a few GE 1.5 T. One phase per exam, usually arterial, portal or delayed.
   44–136 slices, in-plane 0.68–1.41 mm, slice thickness 2–4 mm. Small fact table.
3. **Annotations**: liver and tumor masks manually delineated by an experienced MRI radiologist;
   NIfTI; labels 0 background, 1 liver, 2 tumor (as used by our model).
4. **Splits**: official training set 60 patients (2012–2020), test set 30 patients (2020–2023,
   labels released only via the challenge). **This project**: the 60 training cases were split
   52 train / 8 held-out (list from `data/split.json`).
5. **Statistics**: moved from `/model` (case counts, volume/spacing distributions, liver/tumor
   volume stats from `model-report.json`), unchanged in content.
6. **Licence & citation**: CC BY-NC-SA 4.0 (link); citation: use `model-report.json`
   `dataset.citation` (title "A Tumour and Liver Automatic Segmentation (ATLAS) Dataset on
   Contrast-Enhanced Magnetic Resonance Imaging for Hepatocellular Carcinoma", *Data* 8(5), 79,
   2023, doi:10.3390/data8050079; verified against Crossref on 2026-12-03 — the official site
   shows a different, longer title, ignore it). Same citation string on Model and Example credits.
   Data are anonymised; our bucket is private.

**Two sources, framed explicitly (my call after the builder check):** sections 1–4 describe the
**full official dataset** (90 patients) from the official site and say so; section 5 is headed as
**our copy: the 60 training cases** and its numbers come only from `model-report.json`. Where they
differ (scanner models, 2 non-contrast and 7 unknown-phase cases in our copy) the page does not
reconcile them; it keeps qualitative official wording general ("Siemens and GE scanners at 1.5 T
and 3 T"; "usually a post-contrast phase, rarely non-contrast") and lets our table show the exact
counts. Display the phase label `unkown` from the data as "unknown".

Facts above were read from the official dataset and challenge pages on 2026-12-03. Write only
these; do not add numbers not listed here or in `model-report.json`.

### Model (`/model`)

Today's page minus the Dataset section, reordered: Overview → Architecture (diagram + blocks) →
Training setup → Training curves → Evaluation on held-out cases → Limitations. Link to Dataset
where the data is mentioned. Content otherwise unchanged (already reviewed for accuracy).

### Architecture (`/architecture`)

Source of truth: `docs/runbook/00-konsep.md`, `cloudbuild.yaml`, `firebase.json`, backend code.
Sections:
1. **Overview diagram** (new SVG component, theme-aware; the existing
   `components/ArchitectureDiagram.tsx` is the Res-SE-MAB network diagram and stays on `/model`): Browser → Firebase Hosting (static SPA,
   `/api/**` rewrite) → Cloud Run `atlas-api`; signed URL upload Browser → Cloud Storage
   (`uploads/`); Storage `OBJECT_FINALIZE` → Pub/Sub `atlas-uploads` → push (OIDC) → Cloud Run
   `atlas-worker` (PyTorch CPU, model loaded from `models/best.pt`) → Storage `results/` +
   Firestore `jobs/{id}`; browser polls `atlas-api`. Side lane: Cloud Build → Artifact Registry →
   Cloud Run; Cloud Scheduler → sweep; DLQ → api; Budget → Pub/Sub → kill-switch function.
   Region label `europe-west9 (Paris)`.
2. **Life of one job**: the 7-step numbered walkthrough (create job, direct upload, confirm,
   event, push to worker, process, poll + view), each one or two sentences.
3. **Why these services**: table, one row per service (Firebase Hosting, Cloud Run api, Cloud Run
   worker, Cloud Storage, Pub/Sub, Firestore, Cloud Scheduler, Cloud Build, Artifact Registry,
   Budget + kill switch), with its role and the reason (e.g. scale to zero, upload bypasses the
   API's 32 MB limit, retries/backoff for free).
4. **Security & data**: private bucket (uniform access, public access prevention), short-lived
   V4 signed URLs, private worker (only Pub/Sub can invoke, OIDC checked), one service account
   per component with least privilege, automatic deletion after ~7 days (bucket lifecycle +
   Firestore TTL).
5. **Scaling & cost controls**: scale to zero; max instances (worker 2, api 3); one job per
   worker instance; 200 MB upload limit; 10 jobs/day quota; ≤ 4 active jobs; budget alert with
   kill switch (soft limit). Measured timing: link to the recorded example run, no estimates.
6. **CI/CD**: GitHub Actions on PRs (lint/test/build); Cloud Build trigger `atlas-deploy`
   (test → build two images → push to Artifact Registry → deploy both services); frontend via
   Firebase Hosting.

Values (instance counts, quotas, budget) must be checked against the runbook/infra files at
build time; if code and runbook disagree, use the code and flag it.

## Verified facts

- Current routes: `/` Upload, `/jobs/:id`, `/example`, `/model`, `/dev/viewer` (dev only).
- `explainStage(stage, info)` in `frontend/src/explain.ts` already gives title + body per stage
  incl. `queued`; reused as-is for node text.
- `progress.ts` has `STEPS`, `formatDuration`, `elapsedSeconds`, `stageStartMs`, `stepStates`;
  `JobPage` keeps an `observed` map of stage starts seen while polling.
- Worker `runner.py` `enter(stage)` writes `stage` + `stage_started_at` and keeps `marks`;
  `timings` are written at done. API serializes `stage_started_at`, `started_at`, `timings`.
- `data/model-report.json`, `data/split.json`, `data/example.json` exist and are generated/recorded.
- Recorded example: created 12:36:45.4, started 12:37:07.3, finished 12:39:04.9 (2:19 total).

## Rollout

1. Backend PR (`stage_starts`) → user runs Cloud Build `atlas-deploy`.
2. Frontend PRs (style system + nav/pages; timeline; Dataset; Architecture) → user runs
   `firebase deploy --only hosting` once at the end.
3. Browser check by the user: every page in light/dark mode and at phone width, one live upload
   to watch the timeline.

## Left to the builder

- Exact dark-mode palette values, spacing scale, and the pulse animation (respect
  `prefers-reduced-motion`).
- SVG layout of the cloud diagram (must stay legible at 360 px: allow horizontal scroll or a
  stacked mobile variant).
- Whether Home shows a static preview image of the example.
- Splitting `ModelPage.tsx` (477 lines) into section components.
- Copy wording, within the facts and anti-goals above.
