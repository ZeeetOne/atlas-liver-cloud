# ATLAS Liver Cloud

[![CI](https://github.com/ZeeetOne/atlas-liver-cloud/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ZeeetOne/atlas-liver-cloud/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/live%20demo-atlas--liver--cloud.web.app-brightgreen)](https://atlas-liver-cloud.web.app)

A **cloud computing** service on Google Cloud for **liver + liver tumor** segmentation on 3D MRI
(T1 CE-MRI, ATLAS Challenge). Users upload a NIfTI file through the web interface, wait for server-side processing,
inspect the segmentation (slice viewer with overlay), and download the `.nii.gz` mask.

This is the **Cloud Computing** part of a joint Deep Learning + Cloud Computing assignment. The focus is architecture
and deployment, not model training: the already-trained Res-SE-MAB 3D U-Net is treated as a finished artifact
(`best.pt`, stored in Cloud Storage).

> **Disclaimer:** for academic/research use only. **Not for clinical diagnosis.**

![Home page of the ATLAS Liver Cloud web app](docs/images/home.png)

## Architecture (async, event-driven)

```
                         ┌──────────────── Firebase Hosting ────────────────┐
 Browser (React+NiiVue) ─┤  static SPA            /api/** ──rewrite──►      │
                         └──────────────────────────────────┬───────────────┘
   │ 1. POST /api/jobs                                      ▼
   │◄── job_id + signed PUT URL ──────────── Cloud Run "atlas-api" (FastAPI, no torch)
   │                                              │  create job doc (status=awaiting_upload)
   │ 2. PUT file (signed URL) ──►  GCS uploads/{job_id}/input.nii.gz       ▼
   │                                    │                              Firestore: jobs/{job_id}
   │                                    │ OBJECT_FINALIZE (notification, prefix uploads/)   ▲
   │                                    ▼                                                   │
   │                              Pub/Sub topic "atlas-uploads" ── push ──►                 │
   │                                                     Cloud Run "atlas-worker"           │
   │                                                     (FastAPI + PyTorch CPU)            │
   │                                                     claim job → inference ─────────────┘
   │                                                     → GCS results/{job_id}/mask.nii.gz
   │ 3. GET /api/jobs/{id} (polling)  ──► status + summary + signed GET URLs
   │                                  (+ stage_starts: start time of each stage, for the processing timeline)
   │ 4. NiiVue loads input + mask directly from GCS (signed URL)

 Cloud Build ──► Artifact Registry ──► Cloud Run (api, worker)
 Cloud Scheduler ──► api /internal/sweep (stuck jobs)     Pub/Sub DLQ ──► api /internal/dlq
 Budget ──► Pub/Sub "atlas-budget" ──► function "atlas-killswitch" ──► pause service
```

In short: the browser requests a job from the API, uploads the file **directly to Cloud Storage** through a signed URL,
the `OBJECT_FINALIZE` notification goes to Pub/Sub, Pub/Sub pushes it to the worker, and the worker runs inference and
writes the mask and status to Cloud Storage and Firestore while the browser polls for status. A full explanation is in
[`docs/runbook/00-konsep.md`](docs/runbook/00-konsep.md).

### Services used and why

| Service | Why |
|---|---|
| **Firebase Hosting** | Serves the static frontend through a CDN with HTTPS, and rewrites `/api/**` to Cloud Run (single origin, no API CORS). |
| **Cloud Run** (`atlas-api`, `atlas-worker`) | Serverless and scale-to-zero: a lightweight API (no PyTorch) is separated from the inference worker (CPU, 4 vCPU / 16 GiB, private). |
| **Cloud Storage** | Stores the model, uploads, and result masks. Uploads go directly from the browser (signed URL) so they do not pass through the API; lifecycle rules delete data automatically. |
| **Pub/Sub** | Decouples upload from inference: queueing, retry with backoff, and a dead-letter topic for failed messages. |
| **Firestore** | Database `atlas-db` (env `FIRESTORE_DATABASE`). Job status (`jobs`), daily quota (`counters`), and the pause switch (`config`); transactions prevent a job from being processed twice. |
| **Cloud Scheduler** | Periodic sweeper that marks stuck jobs as `failed`. |
| **Cloud Build + Artifact Registry** | CI/CD: test, build Docker images, deploy to Cloud Run. |
| **Budget + Pub/Sub + Cloud Run functions** | Cost kill switch: when the budget threshold is reached, the service is paused (reversible). |
| **IAM (separate service accounts)** | Least privilege for each component. |

Layered cost safeguards: upload size limit (200 MB) and volume size limit, daily quota, active job limit,
simple rate limiting, max instances, and the kill switch.

## Screenshots

See also the network architecture and training curves under [Model and results](#model-and-results).

**Processing timeline** of a recorded run, with the newest stage on top and the time range of each stage:

![Processing timeline of a recorded run, newest stage on top, with time ranges](docs/images/timeline.png)

**Cloud architecture** diagram, as shown on the app's Architecture page:

![Cloud architecture diagram from the app's Architecture page](docs/images/architecture.png)

## Repository structure

```
backend/
  src/atlas_seg/      model pipeline: architecture, preprocessing, sliding window, postprocessing, predict CLI
  src/atlas_cloud/    shared code: job store (Firestore/in-memory), GCS storage, settings, Pub/Sub auth
  src/atlas_api/      public FastAPI (/api/*) + internal endpoints (/internal/dlq, /internal/sweep)
  src/atlas_worker/   FastAPI worker (/pubsub/push) that runs inference
  tests/              pytest (including a regression test against the reference prediction)
  Dockerfile.api, Dockerfile.worker
frontend/             React + Vite + NiiVue: six pages (Home, Upload, Example, Dataset, Model, Architecture),
                      processing timeline, viewer, summary, mask download, light/dark theme toggle
functions/killswitch/ Cloud Run function: pauses the service when the budget threshold is reached
infra/                example Cloud Run env vars, bucket CORS and lifecycle
docs/runbook/         step-by-step deployment guide via the Google Cloud Console
docs/superpowers/     design specs and implementation plans
cloudbuild.yaml       build + deploy pipeline
firebase.json         Firebase Hosting configuration
```

## Local development

### Backend

Requires [uv](https://docs.astral.sh/uv/).

```bash
cd backend
uv sync --all-extras
uv run ruff check src tests
uv run pytest -q -k "not regression"     # fast tests, no model needed
```

The regression test (the prediction for `im4.nii.gz` must be ≈ identical to the reference prediction, Dice ≈ 1.0;
about 4 minutes on CPU) needs the model and a clone of the
[deep learning reference repo](https://github.com/Heroheru/tumour-liver-segmentation-atlas-project):

```bash
# model: download from the bucket, e.g. gcloud storage cp gs://<BUCKET>/models/best.pt ../models/best.pt
ATLAS_REF_REPO=/path/to/tumour-liver-segmentation-atlas-project uv run pytest -q tests/test_regression.py
```

Prediction via the CLI:

```bash
uv run python -m atlas_seg.predict input.nii.gz mask.nii.gz --model ../models/best.pt
```

Run the API locally without GCP (in-memory store and on-disk storage); see `backend/.env.example` for other
variables:

```bash
USE_FAKES=true uv run uvicorn atlas_api.main:create_app --factory --port 8080
```

### Frontend

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173, /api is proxied to localhost:8080
npm test -- --run
npm run lint
npm run build
```

The `/dev/viewer` page (dev mode only) loads `frontend/dev-data/im4.nii.gz` and `im4_mask.nii.gz` to check the
viewer without the backend; that folder is git-ignored.

## Deploying to Google Cloud

All infrastructure is created manually through the Console following [`docs/runbook/README.md`](docs/runbook/README.md)
(enable APIs, service accounts, Firestore, Pub/Sub, bucket, Artifact Registry, Cloud Build + Cloud Run, Scheduler,
budget + kill switch, Firebase Hosting + smoke test). After grading, shut the resources down with
[`docs/runbook/11-mematikan-resource.md`](docs/runbook/11-mematikan-resource.md).

Note: the runbooks in `docs/runbook/` are written in Indonesian, as hands-on guides for the author.

## Model and results

Res-SE-MAB 3D U-Net (Residual + Squeeze-Excitation + Multi-scale Attention Block), designed and trained by the Deep
Learning team in the [tumour-liver-segmentation-atlas-project](https://github.com/Heroheru/tumour-liver-segmentation-atlas-project) repo on the ATLAS Challenge. On a single validation case (im4), compared with the baseline 3D U-Net:

| | Baseline | **Res-SE-MAB** |
|---|---|---|
| Dice liver | 93.4% | **94.9%** |
| Dice tumor | 43.9% | **58.8%** |

The app's Model page shows the full held-out evaluation.

**Network architecture**, as drawn on the app's Model page (Res-SE blocks with 32–256 channels, a 512-channel
multi-scale attention bottleneck, and a final attention block before the 3-class softmax):

![Res-SE-MAB 3D U-Net architecture diagram from the app's Model page](docs/images/model-architecture.png)

**Training curves** from the training log: loss and patch-level validation Dice per epoch; the served checkpoint
is the best epoch (42):

![Training loss and validation Dice per epoch, best epoch 42 marked](docs/images/training-curves.png)

Tumors tend to be under-segmented (recall ≈ 0.45). Preprocessing, inference (sliding window 48×192×224), and
postprocessing are rewritten in `atlas_seg` and kept identical to training; the regression test verifies this.
The model weights (`best.pt`) are not in the repo: they are fetched from Cloud Storage when the worker starts
(`MODEL_GCS_URI`).

## Credits and licence

- **Model:** the architecture, training, and model weights come from the Deep Learning repo
  [Heroheru/tumour-liver-segmentation-atlas-project](https://github.com/Heroheru/tumour-liver-segmentation-atlas-project). This repo only rewrites its inference pipeline
  for cloud serving; the model weights are not distributed here.
- **Dataset:** ATLAS (A Tumour and Liver Automatic Segmentation dataset), licensed under
  [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/); the full citation is on the app's Dataset
  page. MRI data is not stored in this repo.
- **Code in this repo:** [MIT](LICENSE) licence.
