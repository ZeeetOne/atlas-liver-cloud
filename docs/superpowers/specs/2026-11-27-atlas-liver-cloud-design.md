# ATLAS Liver Cloud — Design

Tanggal: 2026-11-27 · Status: draft (menunggu persetujuan)

## 1. Intent

Bagian Cloud Computing dari tugas gabungan DL + Cloud. Model segmentasi liver + tumor liver pada MRI 3D
(T1 CE-MRI, ATLAS Challenge) sudah dilatih (`best.pt`, Res-SE-MAB). Proyek ini membangun **layanan publik di
Google Cloud**: siapa pun membuka website, upload `.nii.gz`, menunggu, lalu melihat hasil segmentasi 3D di browser
dan men-download mask.

Dosen tidak memberi syarat teknis, tetapi **"hanya membungkus model dengan Docker" tidak diterima**. Nilai proyek
ada pada arsitektur cloud yang nyata: beberapa layanan managed yang saling terhubung lewat event, bukan satu container.

## 2. Goals / Non-goals / Anti-goals

**Goals**
- Web app publik (tanpa login) untuk upload MRI → segmentasi → viewer 3D → download mask.
- Pipeline **async event-driven**: upload tidak menunggu inference; status job dipantau browser.
- Inference di cloud (Cloud Run CPU), scale-to-zero, biaya mendekati nol saat idle.
- Hasil inference identik dengan kode referensi (regression test Dice ≈ 1.0 pada `im4.nii.gz`).
- Infrastruktur dibuat sendiri oleh user lewat Google Cloud Console, dipandu runbook langkah demi langkah
  (tujuan belajar); build/deploy otomatis via Cloud Build; cukup untuk laporan (diagram + estimasi biaya).
- Biaya terkunci: kill switch otomatis saat budget ±USD 5 tercapai, dan bisa dinyalakan kembali.

**Non-goals**
- Melatih ulang / memodifikasi model. Baseline `UNet3D` (checkpoint tidak ada) — hanya Res-SE-MAB.
- GPU (cloud maupun hybrid worker di PC lokal) — sudah diputuskan tidak dipakai.
- Akun user, autentikasi, multi-tenant.
- Inference di browser (WebGPU/ONNX).

**Anti-goals** (gagal walaupun "jalan")
- Hasil segmentasi berbeda dari referensi (kontrak preprocessing/inference dilanggar).
- Arsitektur yang pada dasarnya hanya satu container yang di-deploy.
- Endpoint publik yang bisa menghabiskan kredit GCP tanpa batas.
- Data MRI tersimpan selamanya / bucket publik.

## 3. Constraints

- **GCP project**: `atlas-liver-cloud`. **Region**: `europe-west9` (Paris) untuk semua resource regional.
- **Bucket**: `gs://atlas-liver-kautsar` (sudah ada, region `EUROPE-WEST9`, private). Model di
  `gs://atlas-liver-kautsar/models/best.pt` (62 MB, sudah diupload). Path model lewat env var `MODEL_GCS_URI`.
- **Kontrak model** (lihat `CLAUDE.md`): definisi `ResSEMABUNet3D` identik (`load_state_dict(strict=True)`),
  preprocessing (crop non-zero → resample `[3.0, 1.0416667, 1.0416667]` order 3 → z-score), sliding window
  `48×192×224` overlap 0.5 bobot Gaussian, postprocessing (resample prob order 1 → argmax → paste → `CopyInformation`).
  Label: 0 background, 1 liver, 2 tumor.
- Repo referensi teman hanya dibaca; kode ditulis ulang.
- Tidak commit `*.pt`, `*.nii*`, kredensial.
- Cloud Run request body max 32 MB → upload file **tidak** lewat API, langsung ke GCS via signed URL.

## 4. Approaches yang dipertimbangkan (inference compute)

| Opsi | Ringkas | Trade-off |
|---|---|---|
| **A. Cloud Run CPU worker** ✅ dipilih | Worker serverless CPU dipicu event | Lambat (menit/job) tapi async jadi tidak masalah; murah; selalu tersedia untuk publik |
| B. A + hybrid worker GPU di PC lokal | Worker lokal ikut ambil job dari antrean | Lebih cepat saat PC nyala, tapi menambah kompleksitas; ditolak user — layanan harus independen dari PC pribadi |
| C. Cloud Run GPU (L4) | Worker GPU serverless | Butuh kuota, mahal per jam, ketersediaan region Paris belum pasti; user tidak punya GPU cloud |
| D. Inference di browser (WebGPU) | Pakai GPU pengunjung | Inference keluar dari cloud (melemahkan tujuan tugas); preprocessing harus ditulis ulang di JS → regression test gagal |

Alur: **async event-driven** (dipilih user) vs sync. Sync ditolak: inference CPU 3D makan menit → timeout,
tab harus tetap terbuka, dan secara arsitektur hanya "satu container".

## 5. Keputusan user

- Async event-driven.
- Inference: Cloud Run CPU saja (opsi A). Publik, tanpa login.
- Backend **FastAPI**; frontend **React + NiiVue** (viewer NIfTI di browser, termasuk render 3D).
- Satu model: Res-SE-MAB dari `best.pt`.
- Project `atlas-liver-cloud`, bucket `atlas-liver-kautsar`, region Paris.
- Kill switch otomatis pada budget ≈ USD 5 (Rp 85.000), reversible supaya bisa dicoba lagi setelah batas.
- User sendiri yang menjalankan setup GCP lewat Console GUI, dipandu Claude (tujuan belajar).

## 6. Arsitektur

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
   │ 4. NiiVue memuat input + mask langsung dari GCS (signed URL)

 Cloud Build ──► Artifact Registry (europe-west9) ──► Cloud Run (api, worker)
 Cloud Scheduler ──► api /internal/sweep (job macet)     Pub/Sub DLQ ──► api /internal/dlq
 Budget (Rp 85.000) ──► Pub/Sub "atlas-budget" ──► function "atlas-killswitch" ──► pause service
 Cloud Logging/Monitoring · resource dibuat user via Console mengikuti docs/runbook/
```

### 6.1 Komponen

**`atlas-api`** (Cloud Run, FastAPI, image ringan tanpa torch; 1 vCPU / 512Mi, concurrency default, min 0)
- `POST /api/jobs` `{filename, size_bytes}` → validasi ekstensi `.nii.gz`/`.nii` dan ukuran (≤ 200 MB, konstanta
  config) → buat `jobs/{job_id}` (UUID4) status `awaiting_upload` → kembalikan `job_id` + V4 signed PUT URL
  (berlaku 15 menit) ke `uploads/{job_id}/input.nii.gz`.
- `GET /api/jobs/{job_id}` → status, timestamps, summary, error; jika `done` sertakan signed GET URL
  (berlaku 1 jam) untuk input dan mask.
- `GET /api/healthz`.
- Signed URL ditandatangani dengan service account Cloud Run via IAM `signBlob` (tanpa key file).

**`atlas-worker`** (Cloud Run, FastAPI + PyTorch CPU; `--cpu 4 --memory 16Gi --timeout 900 --concurrency 1`,
min 0, **max instances 2** sebagai batas biaya)
- Saat startup: download `MODEL_GCS_URI` → load strict → deteksi arsitektur dari key (`enc.`/`final_mab` →
  Res-SE-MAB), gagal keras jika bukan Res-SE-MAB. Model disimpan di memori proses.
- `POST /pubsub/push` menerima pesan notifikasi GCS → ambil `job_id` dari nama object → **claim** job dengan
  transaksi Firestore (`awaiting_upload`/`queued` → `running`, catat `attempts`). Jika job sudah `running`/`done`/
  `failed`, langsung ack (idempoten terhadap redelivery Pub/Sub).
- Proses: download input → validasi bisa dibaca SimpleITK & 3D → preprocessing → sliding window → postprocessing →
  upload `results/{job_id}/mask.nii.gz` → hitung summary → job `done`.
- Error terprediksi (file rusak, bukan 3D) → job `failed` + pesan, ack (jangan retry). Error tak terduga → `failed`,
  ack; pesan yang gagal dikirim berulang masuk **dead-letter topic** (max 5 attempts).
- Progress kasar ke Firestore: `stage` ∈ `downloading|preprocessing|inference|postprocessing|uploading` +
  `progress` 0–1 selama sliding window (update dibatasi, mis. tiap 10%).

**Antrean & job macet** (keputusan builder/Claude, hasil review):
- Saat worker penuh (2 instance × concurrency 1), Cloud Run menolak push → Pub/Sub retry dengan backoff (10–600 s),
  max delivery attempts **20**, retensi pesan 1 hari → Pub/Sub berfungsi sebagai antrean.
- Status `queued`: frontend memanggil `POST /api/jobs/{id}/uploaded` setelah PUT sukses → api memverifikasi object
  ada di GCS → `awaiting_upload` → `queued`. Worker tetap menerima `awaiting_upload` saat claim (jika panggilan
  frontend gagal).
- API menolak job baru (HTTP 503 "server sedang sibuk") jika jumlah job `queued`+`running` ≥ 4.
- **DLQ consumer**: subscription push dari `atlas-uploads-dlq` ke endpoint api `/internal/dlq` → job `failed`.
- **Sweeper**: Cloud Scheduler tiap 10 menit → `/internal/sweep` di api: job `running` > 20 menit → `failed`
  (atau di-requeue sekali), job `awaiting_upload` > 30 menit tanpa object → `failed`/expired.
- **Batas waktu push**: ack deadline Pub/Sub max 600 s. Builder mengukur waktu inference di 4 vCPU lebih dulu.
  Worker **tetap 4 vCPU / 16Gi** (keputusan user: jangan langsung besar). Jika total job mendekati 9 menit:
  pertama batasi ukuran volume input (tolak volume yang terlalu besar setelah resample); jika masih tidak cukup,
  ganti pemicu worker ke Cloud Tasks (deadline 30 menit) — dibahas dengan user dulu.

**Pub/Sub**: GCS bucket notification (`OBJECT_FINALIZE`, `object_name_prefix=uploads/`) → topic `atlas-uploads` →
push subscription ke worker (OIDC auth, ack deadline 600 s, retry policy exponential backoff, DLQ
`atlas-uploads-dlq`). Worker tidak publik (`--no-allow-unauthenticated`); hanya SA Pub/Sub invoker yang boleh memanggil.

**Firestore** (Native mode, location `europe-west9`) — koleksi `jobs`:
```
{ status: awaiting_upload|queued|running|done|failed,
  stage, progress, filename, size_bytes,
  input_path, mask_path,
  summary: { liver_ml, tumor_ml, tumor_burden_pct, shape, spacing },
  error, attempts, model_epoch,
  created_at, started_at, finished_at, expire_at }
```
TTL policy pada `expire_at` (created_at + 7 hari).

**Cloud Storage** `atlas-liver-kautsar` (sudah ada): `models/`, `uploads/`, `results/`.
Lifecycle rule: hapus `uploads/` dan `results/` setelah 7 hari. CORS bucket mengizinkan `PUT`/`GET` dari origin
frontend. Bucket tetap private (uniform bucket-level access, public access prevention).

**Frontend** (React + Vite + TypeScript + NiiVue, di Firebase Hosting)
1. Halaman upload: drag & drop `.nii.gz`, progress bar upload (XHR progress).
2. Halaman job `/jobs/:id`: polling `GET /api/jobs/:id` tiap ~3 s; tampilkan status/stage/progress.
3. Viewer saat `done`: NiiVue memuat MRI + mask sebagai overlay (label colormap: liver hijau, tumor merah),
   mode axial/coronal/sagittal/multiplanar/3D render, slider slice, slider opacity overlay, toggle liver/tumor.
4. Kartu ringkasan: volume liver (mL), volume tumor (mL), tumor burden (%) =
   tumor / (liver + tumor) × 100. Volume = jumlah voxel × prod(spacing) / 1000.
5. Tombol download mask `.nii.gz` (bisa dibuka di ITK-SNAP).
6. Riwayat: daftar `job_id` disimpan di `localStorage` browser (tanpa login, tidak ada listing global).
7. Disclaimer tetap terlihat: bukan untuk diagnosis klinis; data dihapus otomatis setelah 7 hari.
8. Contoh file / info model: Dice validasi (liver 94.9%, tumor 58.8%) dan catatan tumor cenderung under-segmented.

### 6.2 Keamanan & biaya (layanan publik)
- Tidak ada login; `job_id` UUID4 berfungsi sebagai "kunci" akses hasil.
- Batas biaya berlapis: worker max instances 2, api max instances 3, ukuran upload maksimum, rate limit sederhana
  per IP di API (in-memory, best-effort), **kuota harian 10 job** (cukup untuk demo; konfigurasi via env var `DAILY_JOB_QUOTA`) (counter Firestore per tanggal UTC; lewat batas →
  API 429).
- **Kill switch** (keputusan user):
  - Budget Cloud Billing untuk project `atlas-liver-cloud` sebesar **Rp 85.000** (≈ USD 5; billing account dalam
    IDR) dengan notifikasi Pub/Sub ke topic `atlas-budget`.
  - Cloud Run function `atlas-killswitch` (Python, kode di repo) dipicu topic tersebut. Jika
    `costAmount >= budgetAmount`, function itu:
    1. Set `config/service.paused = true` di Firestore → API menolak job baru (503 "layanan dihentikan sementara").
    2. Mengubah push subscription worker jadi pull (push endpoint dikosongkan) → worker tidak dipanggil lagi;
       pesan tetap tertahan di Pub/Sub selama retensi.
  - Frontend menampilkan banner saat paused.
  - **Reversible**: runbook berisi langkah manual menyalakan lagi (set `paused=false` + kembalikan push endpoint)
    dan menaikkan budget. Tidak ada pemutusan billing account, supaya user tetap bisa mencoba lagi setelah batas.
  - Catatan: data biaya Cloud Billing tertunda beberapa jam, jadi ini batas lunak; pengeluaran bisa sedikit melewati
    Rp 85.000 sebelum switch aktif. Lapisan lain (max instances, kuota harian) membatasi lonjakan dalam jeda itu.
- Masa hidup layanan: publik sampai penilaian; setelah itu user mematikan resource sesuai runbook.
- Service account terpisah: `atlas-api-sa` (Firestore user, Storage object creator/viewer pada bucket, signBlob pada
  dirinya sendiri), `atlas-worker-sa` (Firestore user, Storage object admin pada bucket), SA invoker Pub/Sub,
  SA Cloud Build deployer. Least privilege, tanpa key file.

### 6.3 Struktur repo (proposal)
```
backend/
  atlas_seg/          # package inti: model (ResSEMABUNet3D), preprocessing, inference, postprocessing, metrics
  atlas_api/          # FastAPI service api
  atlas_worker/       # FastAPI service worker (pubsub push handler, job runner)
  tests/              # unit + regression test
  pyproject.toml
  Dockerfile.api
  Dockerfile.worker   # torch CPU wheel
frontend/             # React + Vite + TS + NiiVue
functions/killswitch/ # Cloud Run function budget kill switch
infra/                # file konfigurasi pendukung (cors.json, lifecycle.json) yang dirujuk runbook
cloudbuild.yaml
docs/                 # arsitektur, diagram, estimasi biaya, runbook
```
`atlas_seg` juga punya CLI `python -m atlas_seg.predict <in.nii.gz> <out.nii.gz> --model <path|gs://...>` untuk
regression test dan debugging tanpa infrastruktur cloud.

### 6.4 Infrastruktur & deployment
- **User yang menjalankan semua perubahan GCP**, sebisa mungkin lewat **Google Cloud Console (GUI)**, dipandu
  Claude (keputusan user, tujuan belajar). Claude tidak menjalankan perintah yang mengubah resource GCP.
- **Runbook** `docs/runbook/` (bahasa Indonesia), satu file per tahap, berurutan: enable API → service accounts &
  IAM → Firestore + TTL → Pub/Sub (topic, DLQ, subscription) → bucket (CORS, lifecycle, notification) →
  Artifact Registry → Cloud Build & deploy Cloud Run → Cloud Scheduler → budget + kill switch → Firebase Hosting →
  smoke test → mematikan resource. Tiap langkah memuat: menu Console yang dibuka, isian field, alasan (konsep cloud
  yang dipelajari), cara verifikasi, dan perintah `gcloud` setara sebagai referensi. Langkah yang tidak tersedia di
  Console (mis. GCS→Pub/Sub notification, CORS bucket) memakai Cloud Shell, dan alasannya dijelaskan.
- **Tidak memakai Terraform**: resource dibuat manual lewat Console, jadi IaC akan duplikat/konflik. Untuk laporan,
  reproducibility dijamin oleh runbook dan `cloudbuild.yaml`. (Trade-off: kehilangan nilai plus IaC.)
- **Cloud Build** (`cloudbuild.yaml` di repo): test → build image api & worker → push Artifact Registry → deploy
  Cloud Run. User menjalankannya via trigger yang dibuat di Console (terhubung ke GitHub jika repo di-push) atau
  `gcloud builds submit` dari Cloud Shell.
- Frontend: `npm run build` → `firebase deploy --only hosting` (dijalankan user; Firebase CLI di-install user).

### 6.5 Testing
- Unit test `atlas_seg` (shape, crop/paste roundtrip, Gaussian map, deteksi arsitektur).
- `load_state_dict(strict=True)` terhadap `best.pt`.
- **Regression test**: prediksi `im4.nii.gz` vs `pred/resmab/im4.nii.gz` dari repo referensi → Dice per label ≈ 1.0
  (path data via env var; test di-skip jika data/model tidak ada).
- Test API (FastAPI TestClient, Firestore/GCS di-mock) dan worker handler (idempotensi claim, path error).
- Smoke test end-to-end setelah deploy: upload `im4.nii.gz` lewat UI → `done` → mask terunduh.

## 7. Diserahkan ke builder
- Versi persis library (torch CPU, NiiVue, React, Terraform provider) — pilih yang stabil; torch baru boleh jika
  `best.pt` bisa di-load (`weights_only`) dan regression test lolos.
- Tata letak UI detail, styling, nama route.
- Apakah Firebase Hosting rewrite ke Cloud Run mendukung `europe-west9`; jika tidak, frontend memanggil URL
  Cloud Run api langsung dengan CORS (origin Firebase Hosting di-allowlist).
- Penegakan batas ukuran upload di signed URL (mis. header `x-goog-content-length-range`) — jika tidak bisa,
  worker menolak file di atas batas.
- Format log terstruktur, granularitas update progress.
- Isi dokumentasi laporan (diagram final, estimasi biaya per job & per bulan).
