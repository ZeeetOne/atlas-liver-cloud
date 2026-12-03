# Runbook GCP — ATLAS Liver Cloud

Panduan langkah demi langkah untuk membangun seluruh infrastruktur **sendiri lewat Google Cloud Console**.
Kerjakan berurutan; tiap file bergantung pada file sebelumnya.

| # | File | Isi | Estimasi |
|---|------|-----|----------|
| 00 | [00-konsep.md](00-konsep.md) | Arsitektur, alur sebuah job, glosarium | 15 menit (baca) |
| 01 | [01-enable-api.md](01-enable-api.md) | Mengaktifkan API yang dipakai | 10 menit |
| 02 | [02-service-account-iam.md](02-service-account-iam.md) | Service account + IAM (least privilege) | 30–40 menit |
| 03 | [03-firestore.md](03-firestore.md) | Database Firestore, composite index, TTL | 15 menit |
| 04 | [04-pubsub-topic.md](04-pubsub-topic.md) | Topic Pub/Sub (uploads, DLQ, budget) | 10 menit |
| 05 | [05-bucket.md](05-bucket.md) | Bucket: keamanan, CORS, lifecycle, notification | 20 menit |
| 06 | [06-artifact-registry.md](06-artifact-registry.md) | Repo Docker `atlas` | 10 menit |
| 07 | [07-build-deploy.md](07-build-deploy.md) | Cloud Build, deploy Cloud Run, env var, push subscription | 60–90 menit (build ±20 menit) |
| 08 | [08-cloud-scheduler.md](08-cloud-scheduler.md) | Job sweeper tiap 10 menit | 10 menit |
| 09 | [09-budget-killswitch.md](09-budget-killswitch.md) | Budget Rp 85.000 + function kill switch + cara resume | 30 menit |
| 10 | [10-firebase-hosting-smoke-test.md](10-firebase-hosting-smoke-test.md) | Deploy frontend + smoke test end-to-end | 40 menit |
| 11 | [11-mematikan-resource.md](11-mematikan-resource.md) | Mematikan resource setelah penilaian | 20 menit |
| 12 | [12-example-inference.md](12-example-inference.md) | Contoh inference im4 tersimpan untuk halaman `/example` (IAM read-only `examples/` + copy) | 20 menit |

Total kira-kira **5–6 jam**, enaknya dibagi beberapa sesi (mis. 01–04, 05–07, 08–10).

## Konvensi di runbook ini

- **Project**: `atlas-liver-cloud` (project number `1096284711640`). **Region**: `europe-west9` (Paris) untuk semua
  resource regional. **Bucket**: `atlas-liver-kautsar` (sudah ada, berisi `models/best.pt`).
- Tiap langkah berisi: **Console** (menu yang dibuka) → **Isian** (nilai field) → **Kenapa?** (konsep cloud) →
  **Cek** (verifikasi) → blok `gcloud` setara (dilipat, untuk referensi / laporan).
- Tampilan Console sering berubah. Kalau nama tombol beda, cari yang maknanya sama. Bagian yang belum pasti
  ditandai **(cek: …)** — kabari kalau ternyata beda supaya runbook diperbaiki.
- Perintah `gcloud` ditulis untuk **Cloud Shell** (bash; tombol `>_` di kanan atas Console). Jalankan blok variabel
  ini dulu setiap membuka Cloud Shell baru:

```bash
export PROJECT_ID=atlas-liver-cloud
export PROJECT_NUMBER=1096284711640
export REGION=europe-west9
export BUCKET=atlas-liver-kautsar
gcloud config set project $PROJECT_ID
```

- Nilai env var lengkap tiap service: [`infra/.env.cloudrun.example`](../../infra/.env.cloudrun.example).
- File konfigurasi pendukung: [`infra/cors.json`](../../infra/cors.json),
  [`infra/lifecycle.json`](../../infra/lifecycle.json), [`firebase.json`](../../firebase.json).

## Resource lama yang sudah ada di project (hasil cek read-only, 2026-12-01)

Ada beberapa resource dari eksperimen sebelumnya yang **tidak dipakai** oleh kode sekarang:

| Resource | Status | Catatan |
|---|---|---|
| Firestore database `atlas-db` (europe-west9, Native) | ada | **Dipakai** aplikasi lewat env `FIRESTORE_DATABASE=atlas-db` (file 03: verifikasi + index + TTL). Jangan dihapus sebelum demo selesai (lihat 11). |
| Artifact Registry `atlas-repo` (europe-west9, kosong) | ada | `cloudbuild.yaml` memakai repo **`atlas`** → dibuat di file 06. `atlas-repo` boleh dihapus. |
| Service account `atlas-run-sa` (punya `roles/datastore.user`) | ada | Tidak dipakai; kita pakai SA terpisah per service (file 02). Boleh dihapus. |
| Bucket `atlas-liver-kautsar` | ada | Sudah uniform access, public access prevention, lifecycle 7 hari. **Versioning ON + soft delete 7 hari** → dimatikan di 05.2 supaya data user benar-benar terhapus ±7 hari. |
