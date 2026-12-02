# Presentation Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** This plan adds five things to the deployed app:
- a live timer and an explained step list while a job runs;
- an uncertainty map and confidence figures for each result;
- an English-only UI;
- a training-case badge;
- a `/model` report page and an `/example` page with a recorded im4 run.

**Architecture:**
- **Backend:**
  - `atlas_seg` exposes resampled probabilities, so one pass yields labels (unchanged), an entropy
    map and confidence stats.
  - The worker records per-stage timestamps, pipeline facts and an extra result object.
  - The API exposes them, plus `GET /api/example`, which signs three fixed `examples/` objects.
- **Frontend:**
  - Pure logic modules (timer, steps, explanations, badge) with Vitest tests.
  - Thin React components on top of them.
  - Static JSON for the Model page, generated offline by a script.

**Tech Stack:** Python 3.12, FastAPI, PyTorch CPU, SimpleITK, scipy, pytest, ruff · React 19, TypeScript, Vite, NiiVue, Vitest, oxlint.

**Spec:** `docs/superpowers/specs/2026-12-03-presentation-features-design.md`

## Global Constraints

- **Segmentation contract must not change.** Labels = argmax of the per-class probabilities
  resampled with `zoom(order=1, mode="nearest")` + `_fit`. Mask output must be bit-identical to
  today. The im4 regression test (`backend/tests/test_regression.py`, local-only) must still pass.
- **Uncertainty definition:**
  - Normalized entropy `H = -Σ p·ln p / ln 3`, after clipping p ≥ 1e-8 and renormalising channels
    to sum 1.
  - Stored as uint8 `round(H*100)` (0–100), 0 outside the crop.
  - Written as NIfTI with `CopyInformation` from the input.
- **Confidence block:** `summary.confidence = {liver_mean, tumor_mean, uncertain_pct}`.
  - `liver_mean` / `tumor_mean`: mean of max-probability (0–1) over voxels labelled 1 / 2;
    `tumor_mean` is `null` when there are no tumor voxels.
  - `uncertain_pct`: % of label>0 voxels with H > 0.5, or 0.0 when there are none.
- **Object paths:**
  - `results/{job_id}/uncertainty.nii.gz`;
  - example objects `examples/im4/input.nii.gz`, `examples/im4/mask.nii.gz`,
    `examples/im4/uncertainty.nii.gz`;
  - env `EXAMPLE_PREFIX` default `examples/im4/`.
- **New `Job` fields:** `uncertainty_path`, `stage_started_at`, `timings` (dict stage→seconds),
  `pipeline_info` (dict). All optional, default `None`, so old Firestore docs must still parse.
- **`pipeline_info` keys:**
  - `input_shape`, `input_spacing`, `crop_shape`;
  - `resampled_shape`, `target_spacing`;
  - `patch`, `n_windows`.
  - Shapes and spacings are lists in z,y,x order.
- **Held-out IDs** (not in the training list): im4, im12, im16, im23, im27, im33, im47, im55.
  The training IDs are the `train` list of the reference
  `runs/percobaan_ccub_rmau/split.json` (52 IDs).
- **Badge rule:** filename `^im(\d+)\.nii(\.gz)?$` (case-insensitive).
  - In the train list → "Seen during training".
  - In the held-out list → "Not seen during training".
  - Otherwise → no badge.
- **Expected-time hint text:** "typically about 4 minutes on Cloud Run".
- **Language:** all user-visible text is English (frontend and backend error strings).
  `<html lang="en">`. Code comments may stay as they are.
- **Data handling:**
  - Never commit `*.pt`, `*.pth`, `*.nii`, `*.nii.gz`, credentials, or `CLAUDE.md`.
  - Only derived statistics from the dataset go into git.
  - The reference repo `D:\dev\03_collaboration_projects\tumour-liver-segmentation-atlas-project`
    is read-only.
- **Git:**
  - Commit per logical change.
  - No AI attribution in commits or PRs.
  - Work happens on feature branches; PRs are merged after green CI and review.
- **GCP:** Claude never creates or modifies GCP resources. The IAM binding and example copy are
  user Console/Cloud Shell steps in a runbook.
- **Commands:**
  - Backend tests: `cd backend && uv run pytest -q -k "not regression"`;
    lint: `uv run ruff check . && uv run ruff format --check .`.
  - Frontend: `cd frontend && npx vitest run && npm run lint && npm run build`.

## Review Focus

1. **Old jobs still render.** A done job without `uncertainty_url`, `timings`, `pipeline_info` or
   `summary.confidence`: the viewer hides the uncertainty switch, the breakdown shows "—", and the
   summary omits confidence. Task 6 tests this.
2. **Reload mid-job.** The page opens while `stage=inference` with only `stage_started_at` known:
   - the active-step timer counts from `stage_started_at`;
   - earlier steps show "—";
   - nothing shows a negative or NaN time.

   Task 5 tests this.
3. **Browser clock ahead of or behind the server.** The elapsed timer is clamped at ≥ 0 and the
   done state uses server timestamps only (`finished_at − created_at`). Task 5 tests this.
4. **Empty tumor prediction.** `tumor_mean` is null, `uncertain_pct` stays finite, and the UI shows
   "—" for tumor confidence. Tasks 1 and 6 test this.
5. **Example objects missing** (before the user copies them). `GET /api/example` returns 404
   `example_unavailable`, and the page still renders the recorded summary and breakdown. Tasks 3
   and 9 test this.

---

### Task 1: Segmentation outputs uncertainty, confidence and pipeline info

**Files:**
- Modify: `backend/src/atlas_seg/postprocess.py`, `backend/src/atlas_seg/pipeline.py`, `backend/src/atlas_seg/predict.py`
- Test: `backend/tests/test_inference.py`, `backend/tests/test_pipeline.py`, `backend/tests/test_regression.py` (call-site update only)

**Interfaces:**
- Produces:
  - `resample_probs(prob: np.ndarray, target_shape: tuple[int,int,int]) -> np.ndarray`
    returns (C, *target_shape) float32.
  - `labels_from_probs(resampled: np.ndarray) -> np.ndarray` returns uint8.
  - `uncertainty_from_probs(resampled: np.ndarray) -> np.ndarray` returns uint8 0–100.
  - `probs_to_labels` is kept as `labels_from_probs(resample_probs(...))` for compatibility.
  - `compute_confidence(labels_full: np.ndarray, maxprob_full: np.ndarray, unc_full: np.ndarray) -> dict`.
  - `Summary` gains field `confidence: dict | None = None`.
  - `segment(image_path, loaded, device, on_stage=None, on_progress=None, on_info=None) -> tuple[sitk.Image, sitk.Image, Summary]`
    returns `(mask, uncertainty, summary)`.
  - `on_info(dict)` is called once, after preprocessing and before the `inference` stage, with the
    `pipeline_info` keys from Global Constraints. `n_windows` uses `window_starts` with the same
    step as `sliding_window`, on the padded shape.
  - CLI `atlas_seg.predict` gets the optional flag `--uncertainty PATH`. The JSON output adds
    `pipeline_info`.

- [ ] **Step 1: Write failing tests** in `test_inference.py`:
  - `test_split_matches_probs_to_labels`: random softmax-like `prob` (3,7,9,11) and target
    (10,12,15). `labels_from_probs(resample_probs(prob,t))` equals the old
    `probs_to_labels(prob,t)` output computed by an inline copy of the current algorithm in the
    test.
  - `test_uncertainty_bounds`:
    - one-hot probs → all 0;
    - uniform 1/3 → all 100;
    - dtype uint8.
  - `test_uncertainty_renormalises`: channels summing to 0.9 give the same result as the same
    channels scaled to sum 1.
- [ ] **Step 2:** Run `uv run pytest tests/test_inference.py -q`. Expected: FAIL (ImportError).
- [ ] **Step 3:** Implement the three functions in `postprocess.py` and make `probs_to_labels`
  delegate.
- [ ] **Step 4: Write failing tests** in `test_pipeline.py`:
  - `test_compute_confidence`:
    - a labels array with 4 liver voxels (maxprob 0.9) and 2 tumor (0.6) gives `liver_mean=0.9`
      and `tumor_mean=0.6`;
    - unc values chosen so that 1 of 6 voxels is >50 gives `uncertain_pct≈16.67`.
  - `test_compute_confidence_no_tumor`: `tumor_mean is None`; `uncertain_pct` finite.
  - Extend the existing end-to-end `segment` test:
    - it unpacks 3 values;
    - the uncertainty image has the same size, spacing and origin as the input;
    - `summary.confidence` has the 3 keys;
    - `on_info` is called once with all 7 keys, and `n_windows` ≥ 1.
- [ ] **Step 5:** Implement in `pipeline.py`:
  - `resample_probs` once → labels, uncertainty, maxprob (`resampled.max(0)`);
  - paste each into full size (uint8 for unc, float32 zeros for maxprob);
  - confidence from the full arrays;
  - `on_info` before `stage("inference")`.

  Update `predict.py` and `test_regression.py` to unpack the 3-tuple.
- [ ] **Step 6:** Run the full backend tests and ruff. Expected: PASS. If `models/best.pt` exists
  locally, also run `uv run pytest -q -k regression` and expect PASS (mask unchanged).
- [ ] **Step 7:** Commit `feat: add uncertainty map, confidence and pipeline info to segmentation`.

### Task 2: Worker records timings, pipeline info and uploads uncertainty

**Files:**
- Modify: `backend/src/atlas_cloud/jobs.py` (Job fields), `backend/src/atlas_cloud/paths.py`, `backend/src/atlas_worker/runner.py`
- Test: `backend/tests/test_worker.py`, `backend/tests/test_paths.py`, `backend/tests/test_jobs_inmemory.py`

**Interfaces:**
- Consumes: `segment(...) -> (mask, uncertainty, summary)` and `on_info` from Task 1.
- Produces:
  - `uncertainty_path(job_id) -> "results/{job_id}/uncertainty.nii.gz"`.
  - New `Job` fields per Global Constraints.
  - On done, the job holds `uncertainty_path`, `timings`, `pipeline_info`, and `summary` with
    `confidence`.
  - `timings` keys: `downloading`, `preprocessing`, `inference`, `postprocessing`, `uploading`.
    Seconds are floats rounded to 0.1, measured with the injected `now`.

- [ ] **Step 1: Write failing tests:**
  - `test_paths.py`: `uncertainty_path("abc") == "results/abc/uncertainty.nii.gz"`.
  - `test_jobs_inmemory.py`: a `Job` built from a dict without the new fields validates, and the
    new fields are `None`.
  - `test_worker.py`:
    - Update `fake_segment` to return a 3-tuple and call `on_info({...})`.
    - New `test_records_timings_and_info` uses a fake clock advancing 1 s per call. After run:
      - `timings` has the 5 keys, all ≥ 0;
      - `pipeline_info` is saved;
      - `uncertainty_path` is set and the blob exists;
      - every stage update carried `stage_started_at`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Add `stage_started_at=now()` to every `jobs.update(..., stage=...)`.
  - Keep a local list of (stage, t) and compute durations at done; `uploading` ends at the done
    timestamp.
  - `on_info` → `jobs.update(job_id, pipeline_info=info)`.
  - Write and upload `uncertainty.nii.gz` with `application/gzip` after the mask.
  - Translate `INTERNAL_ERROR` = "Internal error while processing the scan" and
    `BAD_SIZE_ERROR` = "Uploaded file size does not match".
- [ ] **Step 4:** Run the backend tests and ruff. Expected: PASS.
- [ ] **Step 5:** Commit `feat: record stage timings, pipeline info and uncertainty result in worker`.

### Task 3: API exposes new fields, example endpoint, English backend errors

**Files:**
- Modify: `backend/src/atlas_api/routes_jobs.py`, `backend/src/atlas_api/routes_internal.py`, `backend/src/atlas_seg/preprocess.py`, `backend/src/atlas_cloud/settings.py`, `backend/src/atlas_cloud/paths.py`
- Create: `backend/src/atlas_api/routes_example.py` (registered in `atlas_api/main.py` under `/api`, like `routes_jobs`)
- Test: `backend/tests/test_api_jobs.py`, `backend/tests/test_api_internal.py`, `backend/tests/test_preprocess.py`, new `backend/tests/test_api_example.py`, `backend/tests/test_settings.py`

**Interfaces:**
- Produces:
  - `GET /api/jobs/{id}` adds `started_at`, `stage_started_at` (ISO or null), `timings`,
    `pipeline_info` and `model_epoch`.
  - When done and `uncertainty_path` is set, it also adds `uncertainty_url`, signed with download
    name `<base>_uncertainty.nii.gz`.
  - `paths.download_name(filename, suffix)` generalises `mask_download_name`; the existing
    function is kept as a wrapper.
  - `Settings.example_prefix: str = "examples/im4/"`.
  - `GET /api/example` → 200 `{input_url, mask_url, uncertainty_url}`, with download names
    `im4.nii.gz`, `im4_mask.nii.gz` and `im4_uncertainty.nii.gz`. If `blobs.exists(prefix +
    "input.nii.gz")` is false → 404 `{"detail": "example_unavailable"}`.

- [ ] **Step 1: Write failing tests:**
  - jobs: a done job with `uncertainty_path` has `uncertainty_url`; a done job without it has no
    such key; the new fields are present (null for old jobs).
  - example: 200 with the three URLs when LocalBlobStore has the input object; 404 with
    `example_unavailable` when it does not.
  - settings: the `EXAMPLE_PREFIX` env override.
  - English strings: assert the new messages exactly.
    - `routes_internal`:
      - DLQ "Processing failed after several attempts";
      - running "Processing exceeded the time limit";
      - awaiting "Upload was not completed";
      - queued "Job waited too long in the queue".
    - `routes_jobs` size: "Uploaded file size does not match".
    - preprocess:
      - "File could not be read as NIfTI.";
      - "Volume must be 3D (not 2D/4D).";
      - "Volume must have a single channel.";
      - "Volume contains NaN/inf values.";
      - "Volume is empty: no non-zero voxels.";
      - `TOO_LARGE_MESSAGE` "Volume is too large to process.".
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the route, settings, paths helper and translations.
- [ ] **Step 4:** Run the backend tests and ruff. Expected: PASS.
- [ ] **Step 5:** Commit `feat: expose timings and uncertainty in job API, add example endpoint, English errors`.
- [ ] **Step 6:** Open the backend PR (Tasks 1–3), review it, merge after green CI. Tell the user to
  run the `atlas-deploy` trigger. This is backward compatible with the current frontend.

### Task 4: Frontend in English

**Files:**
- Modify:
  - `frontend/index.html` (`lang="en"`, title "ATLAS Liver Segmentation");
  - `frontend/src/api.ts` (MESSAGES, GENERIC, doc comment);
  - `frontend/src/App.tsx` (404 text "Page not found.");
  - `frontend/src/components/*.tsx`, `frontend/src/pages/*.tsx`.
- Test: `frontend/src/api.test.ts` (update expected strings)

**Interfaces:** No API change. The `api.ts` MESSAGES keys stay the same; values change.

- [ ] **Step 1:** Update `api.test.ts` expectations to the English messages, written by the
  builder: concise and polite, e.g. `busy`: "The server is busy with other jobs. Please try again
  in a few minutes.". Run `npx vitest run`. Expected: FAIL.
- [ ] **Step 2:** Translate every user-visible string:
  - status labels: "Waiting for upload", "Queued", "Processing", "Done", "Failed";
  - stage labels: "Downloading scan", "Preprocessing", "Model inference", "Postprocessing",
    "Uploading results";
  - Viewer mode names: "Axial", "Coronal", "Sagittal", "Multiplanar", "3D";
  - the disclaimer, the paused banner and the upload page.

  Then grep for Indonesian words (`Unggah|Gagal|Selesai|Tahap|Ringkasan|Unduh|Memuat|Kembali|Silakan|sedang`).
  Expected: no hits in `frontend/src` outside comments.
- [ ] **Step 3:** Run vitest, lint and build. Expected: PASS.
- [ ] **Step 4:** Commit `feat: switch frontend text to English`.

### Task 5: Live timer, step list and stage explanations

**Files:**
- Create:
  - `frontend/src/progress.ts` + `frontend/src/progress.test.ts`;
  - `frontend/src/explain.ts` + `frontend/src/explain.test.ts`;
  - `frontend/src/cases.ts` + `frontend/src/cases.test.ts`;
  - `frontend/src/data/split.json`;
  - `frontend/src/components/StepList.tsx`, `frontend/src/components/CaseBadge.tsx`,
    `frontend/src/components/ElapsedTimer.tsx`.
- Modify: `frontend/src/api.ts` (JobView fields), `frontend/src/pages/JobPage.tsx`, `frontend/src/styles.css`

**Interfaces:**
- Consumes: the API fields from Task 3.
- Produces:
  - `JobView` adds:
    - `started_at?`, `stage_started_at?: string | null`;
    - `timings?: Partial<Record<JobStage, number>> | null`;
    - `pipeline_info?: PipelineInfo | null`;
    - `model_epoch?: number | null`;
    - `uncertainty_url?: string`.
  - `PipelineInfo` is exported with the 7 keys.
  - `formatDuration(seconds: number) -> string`: "m:ss", or "h:mm:ss" from 1 h; negative → "0:00".
  - `elapsedSeconds(job: JobView, nowMs: number) -> number`:
    - done or failed with `finished_at` → server difference;
    - otherwise `max(0, now − created_at)`.
  - `STEPS: JobStage[]`, in pipeline order.
  - `stepStates(job, nowMs, observed: Partial<Record<JobStage, number>>) -> {stage, state: 'done'|'active'|'pending', seconds: number|null}[]`:
    - `observed` is the per-stage start in ms that the page saw, kept in a ref across polls;
    - done-job seconds come from `timings`;
    - the active step counts from `stage_started_at`;
    - earlier steps take their duration from consecutive observed starts, else null.
  - `explainStage(stage: JobStage | 'queued', info: PipelineInfo | null) -> {title: string, body: string}`
    is English copy (left to the builder). When `info` is present, the body includes this scan's
    numbers: input and resampled shapes for preprocessing, patch, overlap 50% and `n_windows` for
    inference. Without `info` the copy is generic and never contains "undefined" or "NaN".
  - `caseKind(filename: string) -> 'train' | 'heldout' | null`, which reads `data/split.json`
    `{train: string[], heldout: string[]}`.

- [ ] **Step 1:** Create `data/split.json`:
  - `train` = the 52 IDs from the reference `split.json` `train` list (read-only source);
  - `heldout` = the 8 held-out IDs from Global Constraints.
- [ ] **Step 2: Write failing tests:**
  - `progress.test.ts`:
    - `formatDuration` for 0, 59, 61, 3600 and −5;
    - `elapsedSeconds` for a done job (server diff) and a running job with the clock behind the
      server (0);
    - `stepStates`:
      - a done job with full `timings`;
      - a running job after reload with only `stage_started_at` (earlier steps null, active ≥ 0);
      - a running job with `observed` for earlier steps.
  - `explain.test.ts`: every stage with info contains the numbers, e.g. "186 windows"; every
    stage without info contains no "undefined" or "NaN".
  - `cases.test.ts`:
    - `im7.nii.gz` → train;
    - `IM4.NII` → heldout;
    - `scan.nii.gz` → null;
    - `im999.nii.gz` → null.
- [ ] **Step 3:** Run vitest. Expected: FAIL.
- [ ] **Step 4:** Implement the modules and the components.
  - `ElapsedTimer` ticks every 1 s via `setInterval` while not done/failed and shows
    "Elapsed m:ss · typically about 4 minutes on Cloud Run". When done it shows
    "Completed in m:ss".
  - `StepList` renders the mockup from the spec; the active step shows the progress bar for
    inference.
  - An explanation panel shows `explainStage` for the current stage (or `queued`).
  - After done, the step list sits inside a collapsed `<details>` with the summary
    "Processing breakdown".
  - `CaseBadge` sits under the filename.
  - Wire them into `JobPage`.
- [ ] **Step 5:** Run vitest, lint and build. Expected: PASS.
- [ ] **Step 6:** Commit `feat: live timer, step list with explanations and case badge on job page`.

### Task 6: Uncertainty overlay, confidence and downloads

**Files:**
- Modify: `frontend/src/components/Viewer.tsx`, `frontend/src/components/SummaryCard.tsx`, `frontend/src/format.ts` (+ test), `frontend/src/pages/JobPage.tsx`, `frontend/src/styles.css`
- Create: `frontend/src/components/ResultDownloads.tsx`

**Interfaces:**
- Produces:
  - `Viewer` props: `{inputUrl, maskUrl, uncertaintyUrl?: string}`.
  - `uncertaintyFilename(filename) -> "<base>_uncertainty.nii.gz"` in `format.ts`.
  - `confidenceView(summary) -> {liver: string, tumor: string, uncertain: string} | null` in
    `format.ts`. It returns `null` when `summary.confidence` is absent; null or missing numbers
    become "—"; percentages have 0 decimals for means and 1 for `uncertain`.
  - `ResultDownloads` props: `{filename, maskUrl, uncertaintyUrl?, inputUrl?, inputLabel?}`.
    `inputUrl` is used by the Example page.

- [ ] **Step 1: Write failing tests** in `format.test.ts`:
  - `uncertaintyFilename("Scan.NII.GZ") === "Scan_uncertainty.nii.gz"`;
  - `confidenceView` with full data, with `tumor_mean: null` (tumor "—") and without
    `confidence` (null).
- [ ] **Step 2:** Run vitest. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Viewer loads the uncertainty volume as a third volume only when the URL is given.
  - A segmented control **Segmentation | Uncertainty** toggles which overlay is visible
    (opacity 0 for the hidden one). The control is hidden without the URL.
  - Uncertainty uses a heat colormap with `cal_min` 10 and `cal_max` 100; values < 10 are
    transparent.
  - The opacity slider acts on the visible overlay.
  - The legend shows "low → high uncertainty" plus the spec's sentence ("…it says where the model
    is unsure, not whether it is right").
  - `SummaryCard` shows confidence rows when `confidenceView` is non-null, with one-line
    explanations. Its fixed footer text cites the Model page instead of hard-coded Dice.
  - JobPage uses `ResultDownloads`.
- [ ] **Step 4:** Run vitest, lint and build. Expected: PASS. Then check manually with
  `npm run dev` on `/dev/viewer` that the viewer still loads without an uncertainty URL.
- [ ] **Step 5:** Commit `feat: uncertainty overlay, confidence summary and result downloads`.
- [ ] **Step 6:** Open the frontend PR (Tasks 4–6), review it, merge after green CI. Tell the user
  to deploy hosting.

### Task 7: Model report generator

**Files:**
- Create: `backend/scripts/build_model_report.py`, `backend/tests/test_model_report.py`, output `frontend/src/data/model-report.json`

**Interfaces:**
- Consumes: `segment` from Task 1 and `load_model` from `atlas_seg.checkpoint`.
- Produces: `model-report.json` with top-level keys:
  - `generated_at`, `model_epoch`, `sources` (file names);
  - `training`:
    - `epochs_logged`, `best_epoch`;
    - `config` (patch, batch, iters, lr, lr_schedule, planned_epochs, loss, hardware; values from
      the reference `train.py` defaults, each with `source`);
    - `log` rows `{epoch, lr, train_loss, val_loss, dice_liver, dice_tumor, seconds}`;
  - `dataset`:
    - `n_cases`, `licence`, `citation`, `split` `{train: 52, heldout: 8}`;
    - `scanners` / `sequences` / `phases` (counts);
    - `spacing` (min/max per axis);
    - `cases[]` `{id, liver_ml, tumor_ml, burden_pct, split}` computed from `labelsTr` with label
      spacing;
  - `evaluation`:
    - `cases[]` `{id, dice_liver, dice_tumor, tumor_ml_true, tumor_ml_pred}`;
    - `mean`, `std`;
    - `readme_im4` `{baseline: {liver: 0.934, tumor: 0.439}, resmab: {liver: 0.949, tumor: 0.588}}`.
  - Pure helpers, importable for tests:
    - `dice(a: np.ndarray, b: np.ndarray) -> float`; both empty → 1.0;
    - `parse_log(path) -> list[dict]`;
    - `best_epoch(rows) -> int` (argmax of mean liver+tumor Dice);
    - `label_volumes(labels, spacing_zyx) -> (liver_ml, tumor_ml)`.
  - CLI: `--dataset DIR --run-dir DIR --model PATH [--out PATH] [--skip-eval] [--threads 4]`.
    - Asserts the checkpoint epoch == `best_epoch(log)`.
    - Asserts each held-out image and label exist with equal shapes.
    - `--skip-eval` copies `evaluation` from the existing output file.

- [ ] **Step 1: Write failing tests** for the four helpers, using tiny arrays and a temp CSV with
  the reference header `epoch,lr,train_loss,val_loss,dice_liver,dice_tumor,detik`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the script. Import it in tests via `sys.path` from the `backend/scripts`
  folder in a fixture, or move the helpers to `atlas_seg/metrics.py` and test them there (builder's
  choice). The script is not part of the Docker image.
- [ ] **Step 4:** Run backend tests and ruff. Expected: PASS.
- [ ] **Step 5:** Run the script for real, in the background (~20 min):
  `uv run python scripts/build_model_report.py --dataset "C:/Users/daffa/Downloads/atlas-train-dataset-1.0.1/atlas-train-dataset-1.0.1/train" --run-dir "D:/dev/03_collaboration_projects/tumour-liver-segmentation-atlas-project/runs/percobaan_ccub_rmau" --model ../models/best.pt`.
  Expected:
  - the JSON is written;
  - the im4 Dice is close to the README's (liver ~0.95, tumor ~0.59);
  - the file contains no image data.
- [ ] **Step 6:** Commit `feat: add model report generator and generated report data`.

### Task 8: Model page

**Files:**
- Create:
  - `frontend/src/pages/ModelPage.tsx`;
  - `frontend/src/components/charts/LineChart.tsx`, `frontend/src/components/charts/BarChart.tsx`;
  - `frontend/src/components/ArchitectureDiagram.tsx`;
  - `frontend/src/report.ts` + `frontend/src/report.test.ts`.
- Modify: `frontend/src/App.tsx` (route `/model`, header nav "Upload · Example · Model"), `frontend/src/styles.css`

**Interfaces:**
- Consumes: `data/model-report.json` from Task 7.
- Produces:
  - `report.ts` typed accessors:
    - `lossSeries()`, `diceSeries()`;
    - `countsToBars(record)`;
    - `evaluationRows()` with `mean ± std` strings.
  - `LineChart` props: `{series: {name, points: [x,y][]}[], xLabel, yLabel, marker?: number}`.
  - `BarChart` props: `{bars: {label, value}[], unit?}`.

- [ ] **Step 1:** Load the `dataviz` skill before writing chart code; follow its colour, axis and
  legend guidance for light and dark themes.
- [ ] **Step 2: Write failing tests** in `report.test.ts`:
  - `diceSeries` returns 2 series of length `epochs_logged`;
  - `evaluationRows` formats the mean as e.g. "0.94 ± 0.02";
  - `countsToBars` sorts descending.
- [ ] **Step 3:** Run vitest. Expected: FAIL.
- [ ] **Step 4:** Implement the page sections in spec order (Overview, Architecture, Training
  setup, Training curves, Dataset, Evaluation, Limitations).
  - Training curves mark `best_epoch` and note "patch-level validation Dice".
  - Evaluation shows the 8-case table plus a separate "im4, from the reference README" baseline
    vs Res-SE-MAB table.
  - The dataset section has the citation and licence, and explains the `split.json` vs README
    difference.
  - The architecture SVG is drawn by us.
- [ ] **Step 5:** Run vitest, lint and build. Expected: PASS. Check the page manually in
  `npm run dev` in light and dark mode, and at phone width.
- [ ] **Step 6:** Commit `feat: add Model page with training, dataset and evaluation report`.

### Task 9: Example page and runbook step

**Files:**
- Create:
  - `frontend/src/pages/ExamplePage.tsx`;
  - `frontend/src/data/example.json` (placeholder now, captured later);
  - `docs/runbook/12-example-inference.md`.
- Modify:
  - `frontend/src/api.ts` (`getExample()`, message `example_unavailable` "The example is not
    available yet.");
  - `frontend/src/App.tsx` (route `/example`);
  - `frontend/src/pages/UploadPage.tsx` (link "Want to see a result first? View an example →");
  - `docs/runbook/README.md` (list step 12).
- Test: `frontend/src/api.test.ts`

**Interfaces:**
- Consumes: `GET /api/example` (Task 3) and the components from Tasks 5–6 (`StepList` in done
  mode, `SummaryCard`, `Viewer`, `ResultDownloads`, `CaseBadge`).
- Produces:
  - `getExample(): Promise<{input_url, mask_url, uncertainty_url}>`.
  - `example.json` has the `JobView` shape (status `done`, plus `source_job_id`). The placeholder
    has `"source_job_id": null`; the page then shows "Example not available yet" and renders no
    numbers.

- [ ] **Step 1: Write a failing test:** `getExample` 404 `example_unavailable` → `ApiError` with
  the English message.
- [ ] **Step 2:** Implement.
  - The page shows a banner "Recorded example run on <date> (case im4, not seen during training)".
  - Then the viewer (when the URLs load), the summary, a "Processing breakdown" open by default,
    and the downloads, including "Download sample input (im4.nii.gz)" with the hint "Upload this
    file to watch the pipeline run live (~4 min)".
  - On 404 the recorded parts still render.
- [ ] **Step 3:** Write runbook 12 in Indonesian, with English Console terms, matching the other
  runbooks.
  - 12.1 Run im4 on the deployed app and note the job id.
  - 12.2 IAM: Cloud Storage → bucket `atlas-liver-kautsar` → Permissions → Grant access:
    - principal `atlas-api-sa@atlas-liver-cloud.iam.gserviceaccount.com`;
    - role Storage Object Viewer;
    - add the IAM condition titled `api-examples-read-only` with expression
      `resource.name.startsWith("projects/_/buckets/atlas-liver-kautsar/objects/examples/")`.
  - 12.3 Cloud Shell, three `gcloud storage cp` commands:
    - `gs://atlas-liver-kautsar/uploads/<JOB_ID>/input.nii.gz` → `examples/im4/input.nii.gz`;
    - `results/<JOB_ID>/mask.nii.gz` → `examples/im4/mask.nii.gz`;
    - `results/<JOB_ID>/uncertainty.nii.gz` → `examples/im4/uncertainty.nii.gz`.
  - 12.4 Tell Claude the job id. Claude commits `example.json` and the user redeploys hosting.
  - 12.5 Verification (Claude, read-only):
    - `curl .../api/example` → 200;
    - `gcloud storage ls gs://atlas-liver-kautsar/examples/im4/`.
- [ ] **Step 4:** Run vitest, lint and build. Expected: PASS.
- [ ] **Step 5:** Commit `feat: add example inference page and runbook step 12`.
- [ ] **Step 6:** Open the PR (Tasks 7–9), review it, merge after green CI.

### Task 10: Rollout and capture (after deploys)

- [ ] **Step 1:** User runs `atlas-deploy` and the hosting deploy, then uploads im4. Claude
  verifies read-only:
  - the worker log stages;
  - the job API has `timings`, `pipeline_info`, `summary.confidence` and `uncertainty_url`;
  - the summary numbers equal the earlier im4 expectations (liver/tumor mL stable vs local
    predict).
- [ ] **Step 2:** User follows runbook 12. Claude captures `example.json` from
  `GET /api/jobs/<id>`: strips the signed URLs and adds `source_job_id`. Commit it in a PR, merge,
  and the user redeploys hosting. Then verify `GET /api/example` = 200.
- [ ] **Step 3:** Update `docs/notes/cpu-benchmark.md` with the im4 cloud timings and the extra
  time from the entropy map. PR, merge.
