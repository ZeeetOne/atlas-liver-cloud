# Presentation features: timer, English UI, explainability, Model page

Date: 2026-12-03. Status: awaiting user approval.

## Intent

The app will be presented to a professor (and may be shown to researchers). A job takes about
4 minutes on Cloud Run (`docs/notes/cpu-benchmark.md`), so the audience needs to see that work is
happening, what it is, and how long it has taken. The app must also explain the model itself:
how it was trained, on what data, how well it does, and where it is unsure about a specific scan.

Requested by the user:
1. A timer showing how much time has passed.
2. The whole interface in English (it is a university assignment).
3. "XAI": explain each process step while it runs (A) and explain the model's output (B).
   The user chose A + B and handed the how to us.
4. A page showing the trained model: training results and the dataset that was used
   (local copy: `C:\Users\daffa\Downloads\atlas-train-dataset-1.0.1\atlas-train-dataset-1.0.1`).
5. An example inference inside the app, so a reviewer can see what the app does without uploading
   or waiting. The user chose to keep the example files in the private bucket (prefix `examples/`)
   rather than as public static files.

## Goals

- During processing, the job page shows a live elapsed timer, a step list (download, preprocess,
  inference, postprocess, upload) with the active step highlighted, a plain-English explanation of
  the active step with the real numbers of this scan, and per-step durations.
- After processing, the viewer can switch the overlay between segmentation and an
  **uncertainty map**. The summary card adds confidence figures.
- A `/model` page covers architecture, training setup, training curves, dataset statistics, and
  full-volume evaluation on held-out cases, plus limitations.
- All user-visible text is English, both frontend and backend error messages.
- The job page says whether the uploaded file is a case the model saw in training, a held-out case,
  or unknown. That way a demo on a training case (e.g. im7) is not mistaken for generalisation.
- An `/example` page opens instantly and shows a full recorded result for im4:
  - viewer with segmentation/uncertainty overlay;
  - summary;
  - the recorded processing breakdown with step explanations;
  - downloads, including the sample input, so a reviewer can upload it and watch the live pipeline.

## Non-goals

- No retraining or modification of the model. The segmentation contract in `CLAUDE.md`
  (preprocessing, sliding window, argmax labels) stays identical. The regression test on im4 must
  still pass.
- No language switcher. English only.
- No gradient-based saliency (Grad-CAM), test-time augmentation or MC-dropout.
- No serving of the training dataset. No images or labels from it go into git, the bucket or the
  frontend bundle; only derived statistics do.

## Anti-goals (a failure even if it works)

- Inference noticeably slower: the extra work must add only seconds, not minutes.
- Explanations that overclaim. The uncertainty map is the model's own confidence, not proof of
  correctness. The text must say so.
- Numbers on the Model page that cannot be traced to a source file or a reproducible script.
- Breaking older jobs: jobs created before this change (no uncertainty map, no timings) must still
  render.

## Constraints

- Contract in `CLAUDE.md`: labels = argmax of probabilities resampled with order 1. The uncertainty
  map is computed from those same resampled probabilities and does not change the labels.
- Reference repo is read-only. Scripts may read `runs/percobaan_ccub_rmau/log.csv`, `split.json`
  and the README numbers. Generated JSON is our own derived data. The architecture figure is
  redrawn by us, not copied.
- Dataset licence CC BY-NC-SA 4.0. The Model page cites Quinton et al. 2023,
  https://doi.org/10.3390/data8050079.
- Worker memory 16 GiB: three float32 channels at crop size (e.g. 96x352x512x3x4 B ≈ 208 MB) are fine.
- Bucket stays private. The new result object lives under `results/{job_id}/`, so the existing
  lifecycle rule (7 days), IAM condition `api-uploads-results-only` and signed GET URLs cover it.
- Deploy is done by the user: Cloud Build trigger `atlas-deploy` (backend), then
  `npm run build` + `npx firebase-tools@latest deploy --only hosting` (frontend).
  No GCP config change is needed.

## Approaches considered

Explainability of the output (B):
- **Chosen: normalized entropy of the softmax probabilities.** It is per-voxel and computed from
  probabilities we already have, so the cost is a few seconds plus one NIfTI upload. It is easy to
  explain: high where the model's class probabilities are close to each other.
- Rejected: test-time augmentation (flips). Better calibrated, but 2–8× inference time (~8–30 min).
- Rejected: Grad-CAM. 3D plus sliding-window makes it heavy (~2× time) and hard to read in 3D.
- Rejected: MC-dropout. The model has no dropout layers.

Model page data:
- **Chosen: static JSON generated offline** by a script, committed under `frontend/src/data/`,
  bundled into the page.
- Rejected: serve it from the API or Firestore. The data never changes at runtime.

Charts:
- **Chosen: small hand-written SVG chart components.** Only two line charts and a few bars, so no
  new runtime dependency.
- Rejected: a chart library such as Recharts. It adds roughly 100 KB for a handful of charts.

Per-step timing:
- **Chosen: the worker writes `stage_started_at` on each stage change and `timings` on completion.**
  The page survives reload and the durations are server-measured.
- Rejected: frontend-only timing. It is lost on reload and depends on the polling interval.

## Design

### Backend (worker + seg)

- `atlas_seg.postprocess`: split `probs_to_labels` into
  - `resample_probs(prob, target_shape) -> np.ndarray`, shape (3, *target_shape) float32,
    computed exactly as today;
  - `labels_from_probs(resampled) -> uint8`, the argmax.

  Labels must be bit-identical to the current output.
- New `uncertainty_from_probs(resampled) -> uint8`: normalized entropy
  `H = -Σ p log p / ln 3`, in [0,1], scaled to 0–100 and rounded. Clip p to ≥1e-8 for the log, and
  renormalise across channels after order-1 resampling (channels may not sum to exactly 1).
  It is pasted into the full volume like the labels; outside the crop it is 0.
- `segment()` returns `(mask, uncertainty_image, summary)`. Both images have `CopyInformation`
  from the input. Callers are updated (`atlas_seg.predict` CLI gets an optional `--uncertainty`
  output path).
- `Summary` gains a `confidence` block, computed in the full volume over predicted labels:
  - `liver_mean`: mean max-probability over voxels labelled liver (0–1);
  - `tumor_mean`: the same over voxels labelled tumor; null if no tumor voxels;
  - `uncertain_pct`: % of liver+tumor voxels with normalized entropy > 0.5.

  Max-probability uses the same resampled probabilities.
- `segment()` reports pipeline facts through a new optional callback
  `on_info(dict)`, called once before inference:
  - `input_shape`, `input_spacing` (z,y,x);
  - `crop_shape`;
  - `resampled_shape`, `target_spacing`;
  - `patch`;
  - `n_windows` (number of sliding-window positions).
- Runner:
  - writes `pipeline_info` (the dict above) to the job on `on_info`;
  - writes `stage_started_at = now()` with every stage update (downloading … uploading);
  - collects `timings` = seconds per stage, written with `status=done`;
  - uploads `results/{job_id}/uncertainty.nii.gz` and stores `uncertainty_path`.

  Failure semantics are unchanged.
- `atlas_cloud.paths`: `uncertainty_path(job_id)`.
- `Job` model: new optional fields `uncertainty_path`, `stage_started_at`, `timings`,
  `pipeline_info`. All default to None, so existing Firestore docs still parse.
- API `GET /api/jobs/{id}`:
  - adds `uncertainty_url` (signed GET) when `uncertainty_path` is set;
  - exposes `started_at`, `stage_started_at`, `timings`, `pipeline_info`, `model_epoch`.

### English text

- Translate every user-visible string in the frontend: pages, components, status and stage labels,
  `format.ts`, `api.ts` error messages, the disclaimer and the paused banner.
- Translate backend user-facing errors:
  - `routes_internal.py`: DLQ, running, awaiting and queued errors;
  - `routes_jobs.py`: size mismatch;
  - `preprocess.py`: InvalidInputError messages, `TOO_LARGE_MESSAGE`;
  - `runner.py`: `INTERNAL_ERROR`, `BAD_SIZE_ERROR`.

  Tests that assert these strings are updated.
- Code comments and docstrings may stay as they are; not part of this work.
- `<html lang>` set to `en`.

### Job page while processing (A + timer)

```
 im4.nii.gz                         ⏱ Elapsed 02:41   (typically ~4–5 min)
 [Not seen during training]

 ✓ Download        3 s
 ✓ Preprocess      5 s
 ● Inference       2:31 …   [██████░░░░] 62%
 ○ Postprocess
 ○ Upload result

 What is happening now
 The 3D network scans the volume with a 48×192×224 window, 50% overlap,
 186 windows in total. Each window outputs liver/tumor/background
 probabilities; overlapping windows are blended with Gaussian weights
 so window edges count less.
```

- Total elapsed = now − `created_at` while not done; `finished_at − created_at` when done
  ("Completed in 4:12"). The timer ticks every second locally between 3 s polls and is clamped at
  ≥ 0 (browser clock skew).
- Step durations: finished steps from `timings` (when done). The active step uses
  `now − stage_started_at`. Steps that finished earlier in a live job show the difference between
  consecutive `stage_started_at` values the page observed. If unknown (e.g. after a reload
  mid-job), the duration shows "—".
- The explanation text per stage is static English copy filled with `pipeline_info` and `summary`
  values when present. It covers queue wait (Pub/Sub delivery and cold start), download,
  preprocessing (crop to non-zero box → resample to 3.0×1.04×1.04 mm → z-score, with this scan's
  shapes), inference (window count and Gaussian blending), postprocessing (resample back, argmax,
  paste into original geometry, entropy map) and upload.
- After completion the step list stays visible, collapsed, as a "Processing breakdown".

### Results: uncertainty (B)

- Viewer adds an overlay switch: **Segmentation | Uncertainty**.
  - Uncertainty: the entropy map as a heat colormap over the MRI; values < 10 are transparent.
  - Legend: "low → high uncertainty", plus one sentence: "Bright areas are where the model's class
    probabilities were close; it says where the model is unsure, not whether it is right."
  - Opacity slider applies to the active overlay.
  - Hidden when the job has no `uncertainty_url` (old jobs).
- `SummaryCard` adds "Mean confidence — liver 97%, tumor 81%" and "Uncertain voxels 3.2%", each
  with a short tooltip or inline explanation.
- A third download link: "Download uncertainty map (.nii.gz)".

### Training-case badge

- `frontend/src/data/split.json` (derived): the train IDs (52) and the held-out IDs (8: im4 plus
  the 7 cases absent from `split.json`).
- Filename `^im(\d+)\.nii(\.gz)?$` (case-insensitive) → badge:
  - "Seen during training (results look better than on new data)";
  - "Not seen during training";
  - no badge for anything else.

### Model page (`/model`, linked in the header as "Model")

Sections, in order:
1. **Overview**: what the model segments, the label colours, the not-for-diagnosis note.
2. **Architecture**: our own SVG block diagram of Res-SE-MAB U-Net 3D:
   - encoder features 32-64-128-256, bottleneck 512;
   - Res-SE blocks with reduction 6;
   - multi-scale attention block;
   - 3-class softmax.

   A short comparison with the baseline 3D U-Net.
3. **Training setup** table (source: reference `train.py` defaults and `log.csv`; values the
   script cannot confirm are labelled "per training script defaults"):
   - patch 48×192×224, batch 2, 250 iterations/epoch;
   - SGD-style poly LR from 0.01 (exponent 0.9); planned 100 epochs, 46 logged, best epoch 42;
   - ~155 s/epoch on a GPU (CCUB cluster), mixed precision;
   - loss CE + Dice.
4. **Training curves**:
   - train/val loss per epoch;
   - validation Dice (liver, tumor) per epoch, with the best epoch marked.

   Note: validation Dice in the log is patch-level, not full-volume.
5. **Dataset**:
   - ATLAS 2023, 60 T1 CE-MRI volumes, licence and citation;
   - split 52 / 8;
   - distribution of scanner model, sequence, contrast phase (from `patient_info_train.json`);
   - spacing ranges;
   - per-case liver and tumor volume (mL) and tumor burden, computed from `labelsTr`
     (histogram or dot plot).
6. **Evaluation on held-out cases**: our pipeline run locally on the 8 held-out cases vs ground
   truth labels.
   - Per case: Dice liver, Dice tumor, tumor volume predicted vs true.
   - Mean ± std.
   - The README im4 numbers are shown alongside for the baseline comparison
     (baseline vs Res-SE-MAB, from the reference README).
7. **Limitations**:
   - tumor under-segmentation (recall ~0.45 on im4);
   - small single-challenge dataset;
   - patch-level vs full-volume metrics;
   - CPU inference time;
   - not for clinical use.

Data generation:
- `backend/scripts/build_model_report.py` (run locally, not in CI).
  - Inputs: `--dataset DIR`, `--run-dir` (reference run folder), `--model models/best.pt`.
  - Outputs `frontend/src/data/model-report.json` and `frontend/src/data/split.json`.
  - Evaluation runs our `segment()` on the 8 held-out cases (~20 min on CPU) and computes Dice per
    label. Can be skipped with `--skip-eval` to reuse previous evaluation results from the existing
    JSON.
- The JSON records the source of each block (file name, generation date, model epoch).

### Example page (`/example`, linked in the header as "Example")

- **Case.** im4: the reference test file and a case not seen during training.
- **Bucket objects** (private; outside the 7-day lifecycle rules, which only match `uploads/` and
  `results/`):
  - `examples/im4/input.nii.gz`
  - `examples/im4/mask.nii.gz`
  - `examples/im4/uncertainty.nii.gz`
- **Metadata** is non-sensitive and committed as `frontend/src/data/example.json`. It holds the same
  fields a job view has:
  - `filename`;
  - `summary` (with `confidence`), `timings`, `pipeline_info`;
  - `model_epoch`, `created_at`, `finished_at`;
  - the source job id.

  It is captured from the public `GET /api/jobs/{id}` response of a real cloud run of im4 after
  this feature is deployed, so every number shown is a real recorded run.
- **API.** `GET /api/example` returns `{input_url, mask_url, uncertainty_url}`:
  - signed GET URLs for the three objects, with download names `im4.nii.gz`, `im4_mask.nii.gz` and
    `im4_uncertainty.nii.gz`;
  - object prefix from env `EXAMPLE_PREFIX` (default `examples/im4/`);
  - returns 404 `example_unavailable` when the input object does not exist, so a missing example
    never breaks the page;
  - no rate limit beyond the existing global one, because it only signs URLs.
- **Frontend.**
  - The page reuses the job result components (viewer, summary card, processing breakdown,
    downloads) with the job-shaped data from `example.json` plus the URLs.
  - A banner says "Recorded example run on <date> (case im4, not seen during training)".
  - It shows "Download sample input (im4.nii.gz)" with the hint "Upload this file to watch the
    pipeline run live (~4 min)".
  - If the API returns 404, the page shows "Example not available yet" and still renders the
    recorded summary and breakdown.
  - The upload page has a line "Want to see a result first? View an example →".
- **IAM, one Console step for the user.**
  - Grant `atlas-api-sa` the role **Storage Object Viewer** on bucket `atlas-liver-kautsar`.
  - Add the IAM condition `resource.name.startsWith("projects/_/buckets/atlas-liver-kautsar/objects/examples/")`.
  - The condition title is `api-examples-read-only`.
  - The existing `api-uploads-results-only` binding is not changed.
- **Populating.** The user copies the finished im4 job's objects in Cloud Shell
  (`gcloud storage cp` from `uploads/<id>/` and `results/<id>/` to `examples/im4/`). The commands go
  in a runbook step. Claude only verifies, read-only.

## Verified facts and decisions (from the builder check)

- **Case IDs match.** The dataset uses `imagesTr/imN.nii.gz` and `labelsTr/lbN.nii.gz`. The dataset
  `im4.nii.gz` is byte-identical (sha256) to the reference `test_data/im4.nii.gz`. The evaluation
  script still asserts, per held-out case, that the image file exists and that image and label
  shapes match.
- **The checkpoint comes from this run.** `best.pt` epoch = 42 = the epoch with the best mean
  validation Dice in `log.csv` (liver 0.829, tumor 0.784, patch-level). `train.py` saves `best.pt`
  on best mean Dice. The script asserts that the checkpoint epoch equals the log's argmax epoch.
- **Wording of "held-out".** Training only uses the `train` list in `split.json`. Every case outside
  it (im4 + im12, im16, im23, im27, im33, im47, im55) is therefore unseen by training, whatever its
  validation role was. The badge says "Not seen during training". The Model page explains that
  `split.json` lists only im4 as validation while the README says 8.
- **Evaluation numbers.**
  - The evaluation table shows our own full-volume numbers for all 8 cases, im4 included.
  - The baseline comparison is a separate small table, "im4, from the reference README", with both
    models. It is labelled as a single case and is not mixed with the 8-case mean.
- **Mask stays identical.**
  - `segment()` mask output and the im4 regression test remain unchanged.
  - CI covers `labels_from_probs` and `uncertainty_from_probs` with synthetic probability arrays,
    including a check that the split functions equal the old `probs_to_labels` on random input.
  - The checkpoint-based regression test stays local-only, as today.
- **Memory.** The local machine has 15.9 GB RAM, and evaluation processes one case at a time, so
  ~0.2–0.6 GB of probability arrays is fine.
- **Expected-time hint.** It reads "typically about 4 minutes on Cloud Run", from the 244 s
  inference in `docs/notes/cpu-benchmark.md`, and is updated after the rollout re-measure.
- **Frontend tests.**
  - Vitest is already set up. Pure logic gets unit tests: elapsed/duration formatting, step-state
    derivation from job fields, the case-badge lookup, and stage explanation filling with missing
    `pipeline_info`.
  - No e2e framework is added. UI behaviour is checked manually in the rollout step.

## Rollout

1. Backend change merged → user runs `atlas-deploy`.
2. Frontend change merged → user runs build + hosting deploy.
3. Re-run im4 on the cloud and check:
   - the uncertainty overlay;
   - timings;
   - the held-out badge;
   - that the summary numbers match the previous run.
4. Update `docs/notes/cpu-benchmark.md` with the extra time the entropy map adds.
5. Example:
   1. The user adds the IAM binding and copies the im4 job objects to `examples/im4/` (runbook
      step).
   2. Claude captures `example.json` from that job via the public API and commits it (PR).
   3. The user redeploys hosting.
   4. Claude verifies `GET /api/example` returns 200 with three URLs.

## Left to the builder

- Exact copy wording, colours of the heat colormap (must read in light and dark theme), layout and
  CSS of the Model page and step list.
- How the SVG chart components are structured, following the dataviz skill guidance.
- Whether the evaluation script reuses `atlas_seg.predict` or calls `segment()` directly.
