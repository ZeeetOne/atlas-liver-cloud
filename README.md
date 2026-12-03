# ATLAS Liver Cloud

Layanan **cloud computing** di Google Cloud untuk segmentasi **liver + tumor liver** pada MRI 3D
(T1 CE-MRI, ATLAS Challenge). Pengguna mengunggah file NIfTI lewat web, menunggu proses di server,
melihat hasil segmentasi (viewer slice dengan overlay), lalu mengunduh mask `.nii.gz`.

Ini bagian **Cloud Computing** dari tugas gabungan Deep Learning + Cloud Computing. Fokusnya arsitektur dan
deployment, bukan melatih model: model Res-SE-MAB 3D U-Net yang sudah dilatih diperlakukan sebagai artefak jadi
(`best.pt`, disimpan di Cloud Storage).

> **Disclaimer:** hanya untuk keperluan akademik/penelitian. **Bukan untuk diagnosis klinis.**

## Arsitektur (async, event-driven)

```
                         ┌──────────────── Firebase Hosting ────────────────┐
 Browser (React+NiiVue) ─┤  static SPA            /api/** ──rewrite──►      │
                         └──────────────────────────────────┬───────────────┘
   │ 1. POST /api/jobs                                      ▼
   │◄── job_id + signed PUT URL ──────────── Cloud Run "atlas-api" (FastAPI, tanpa torch)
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
   │                                  (+ stage_starts: waktu mulai tiap tahap, untuk processing timeline)
   │ 4. NiiVue memuat input + mask langsung dari GCS (signed URL)

 Cloud Build ──► Artifact Registry ──► Cloud Run (api, worker)
 Cloud Scheduler ──► api /internal/sweep (job macet)     Pub/Sub DLQ ──► api /internal/dlq
 Budget ──► Pub/Sub "atlas-budget" ──► function "atlas-killswitch" ──► pause service
```

Alur singkat: browser meminta job ke API, mengunggah file **langsung ke Cloud Storage** lewat signed URL,
notifikasi `OBJECT_FINALIZE` masuk ke Pub/Sub, Pub/Sub mem-push ke worker, worker menjalankan inference dan menulis
mask + status ke Cloud Storage dan Firestore, sementara browser polling statusnya. Penjelasan lengkap ada di
[`docs/runbook/00-konsep.md`](docs/runbook/00-konsep.md).

### Layanan yang dipakai dan alasannya

| Layanan | Kenapa |
|---|---|
| **Firebase Hosting** | Menyajikan frontend statis lewat CDN + HTTPS, dan me-rewrite `/api/**` ke Cloud Run (satu origin, tanpa CORS API). |
| **Cloud Run** (`atlas-api`, `atlas-worker`) | Serverless dan scale-to-zero: API ringan (tanpa PyTorch) terpisah dari worker inference (CPU 4 vCPU / 16 GiB, privat). |
| **Cloud Storage** | Menyimpan model, upload, dan hasil mask. Upload langsung dari browser (signed URL) agar tidak melewati API; lifecycle menghapus data otomatis. |
| **Pub/Sub** | Memisahkan upload dari inference: antrean, retry dengan backoff, dan dead-letter topic untuk pesan gagal. |
| **Firestore** | Database `atlas-db` (env `FIRESTORE_DATABASE`). Status job (`jobs`), kuota harian (`counters`), dan saklar pause (`config`); transaksi mencegah job diproses dua kali. |
| **Cloud Scheduler** | Sweeper berkala yang menandai job macet sebagai `failed`. |
| **Cloud Build + Artifact Registry** | CI/CD: test, build image Docker, deploy ke Cloud Run. |
| **Budget + Pub/Sub + Cloud Run functions** | Kill switch biaya: saat budget tercapai, layanan di-pause (reversible). |
| **IAM (service account terpisah)** | Least privilege untuk tiap komponen. |

Pengaman biaya berlapis: batas ukuran upload (200 MB) dan ukuran volume, kuota harian, batas job aktif,
rate limit sederhana, max instances, dan kill switch.

## Struktur repo

```
backend/
  src/atlas_seg/      pipeline model: arsitektur, preprocessing, sliding window, postprocessing, CLI predict
  src/atlas_cloud/    kode bersama: job store (Firestore/in-memory), storage GCS, settings, auth Pub/Sub
  src/atlas_api/      FastAPI publik (/api/*) + endpoint internal (/internal/dlq, /internal/sweep)
  src/atlas_worker/   FastAPI worker (/pubsub/push) yang menjalankan inference
  tests/              pytest (termasuk regression test terhadap prediksi referensi)
  Dockerfile.api, Dockerfile.worker
frontend/             React + Vite + NiiVue: enam halaman (Home, Upload, Example, Dataset, Model, Architecture),
                      processing timeline, viewer, ringkasan, download mask, toggle tema terang/gelap
functions/killswitch/ Cloud Run function: pause layanan saat budget tercapai
infra/                contoh env var Cloud Run, CORS & lifecycle bucket
docs/runbook/         panduan deploy langkah demi langkah via Google Cloud Console
docs/superpowers/     spec desain dan rencana implementasi
cloudbuild.yaml       pipeline build + deploy
firebase.json         konfigurasi Firebase Hosting
```

## Pengembangan lokal

### Backend

Butuh [uv](https://docs.astral.sh/uv/).

```bash
cd backend
uv sync --all-extras
uv run ruff check src tests
uv run pytest -q -k "not regression"     # test cepat, tanpa model
```

Regression test (prediksi `im4.nii.gz` harus ≈ identik dengan prediksi referensi, Dice ≈ 1.0; sekitar 4 menit di CPU)
butuh model dan clone [repo referensi deep learning](https://github.com/Heroheru/tumour-liver-segmentation-atlas-project):

```bash
# model: unduh dari bucket, mis. gcloud storage cp gs://<BUCKET>/models/best.pt ../models/best.pt
ATLAS_REF_REPO=/path/to/tumour-liver-segmentation-atlas-project uv run pytest -q tests/test_regression.py
```

Prediksi lewat CLI:

```bash
uv run python -m atlas_seg.predict input.nii.gz mask.nii.gz --model ../models/best.pt
```

Jalankan API lokal tanpa GCP (store in-memory dan storage di disk), lihat `backend/.env.example` untuk variabel
lain:

```bash
USE_FAKES=true uv run uvicorn atlas_api.main:create_app --factory --port 8080
```

### Frontend

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173, /api diproxy ke localhost:8080
npm test -- --run
npm run lint
npm run build
```

Halaman `/dev/viewer` (hanya mode dev) memuat `frontend/dev-data/im4.nii.gz` dan `im4_mask.nii.gz` untuk
mengecek viewer tanpa backend; folder itu di-ignore git.

## Deploy ke Google Cloud

Seluruh infrastruktur dibuat manual lewat Console mengikuti [`docs/runbook/README.md`](docs/runbook/README.md)
(enable API, service account, Firestore, Pub/Sub, bucket, Artifact Registry, Cloud Build + Cloud Run, Scheduler,
budget + kill switch, Firebase Hosting + smoke test). Setelah penilaian, matikan resource dengan
[`docs/runbook/11-mematikan-resource.md`](docs/runbook/11-mematikan-resource.md).

## Model dan hasil

Res-SE-MAB 3D U-Net (Residual + Squeeze-Excitation + Multi-scale Attention Block), dirancang dan dilatih oleh tim
Deep Learning di repo [tumour-liver-segmentation-atlas-project](https://github.com/Heroheru/tumour-liver-segmentation-atlas-project) pada ATLAS Challenge. Pada satu kasus validasi (im4), dibanding baseline 3D U-Net:

| | Baseline | **Res-SE-MAB** |
|---|---|---|
| Dice liver | 93.4% | **94.9%** |
| Dice tumor | 43.9% | **58.8%** |

Tumor cenderung under-segmented (recall ≈ 0.45). Preprocessing, inference (sliding window 48×192×224), dan
postprocessing ditulis ulang di `atlas_seg` dan dijaga identik dengan saat training; regression test memastikannya.
Bobot model (`best.pt`) tidak ada di repo: diambil dari Cloud Storage saat worker start (`MODEL_GCS_URI`).

## Kredit dan lisensi

- **Model:** arsitektur, training, dan bobot model berasal dari repo Deep Learning
  [Heroheru/tumour-liver-segmentation-atlas-project](https://github.com/Heroheru/tumour-liver-segmentation-atlas-project). Repo ini hanya menulis ulang pipeline inference-nya
  untuk serving di cloud; bobot model tidak didistribusikan di sini.
- **Dataset:** ATLAS (A Tumour and Liver Automatic Segmentation dataset), lisensi
  [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/); sitasi lengkap ada di halaman Dataset
  aplikasi. Data MRI tidak disimpan di repo ini.
- **Kode di repo ini:** lisensi [MIT](LICENSE).
