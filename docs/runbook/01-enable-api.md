# 01 — Mengaktifkan API

**Kenapa?** Di Google Cloud, setiap layanan adalah API yang harus di-*enable* per project sebelum bisa dipakai.
Ini juga batas keamanan/biaya: layanan yang tidak di-enable tidak bisa dipakai (atau ditagih) sama sekali.
Enable API sendiri gratis.

## Langkah 1.1 — Pastikan project yang benar terpilih

- **Console:** dropdown project di bar atas → pilih **`atlas-liver-cloud`**.
- **Cek:** di halaman *Dashboard* / *Welcome*, Project ID = `atlas-liver-cloud`, Project number = `1096284711640`.

## Langkah 1.2 — Enable API satu per satu

- **Console:** ☰ → **APIs & Services** → **Library** → cari nama API → klik → **Enable**.
  (Alternatif: **APIs & Services → Enabled APIs & services** untuk melihat yang sudah aktif.)
- **Isian:** enable API berikut. Yang bertanda ✓ sudah aktif saat dicek 2026-12-01 (cukup dipastikan).

| API (nama di Library) | Service name | Dipakai untuk | Status |
|---|---|---|---|
| Cloud Run Admin API | `run.googleapis.com` | service api & worker, function | ✓ |
| Cloud Build API | `cloudbuild.googleapis.com` | build & deploy | ✓ |
| Artifact Registry API | `artifactregistry.googleapis.com` | simpan image | ✓ |
| Cloud Firestore API | `firestore.googleapis.com` | database job | ✓ |
| Cloud Pub/Sub API | `pubsub.googleapis.com` | antrean event | ✓ |
| Cloud Storage API | `storage.googleapis.com` | bucket | ✓ |
| Identity and Access Management (IAM) API | `iam.googleapis.com` | service account | ✓ |
| IAM Service Account Credentials API | `iamcredentials.googleapis.com` | `signBlob` untuk signed URL, token OIDC | ✓ |
| Eventarc API | `eventarc.googleapis.com` | trigger Pub/Sub → function | ✓ |
| **Cloud Scheduler API** | `cloudscheduler.googleapis.com` | job sweeper | **belum** |
| **Cloud Billing Budget API** | `billingbudgets.googleapis.com` | budget (opsional untuk Console, perlu untuk `gcloud billing budgets`) | **belum** |
| **Cloud Functions API** | `cloudfunctions.googleapis.com` | deploy kill switch | **belum** |
| Cloud Logging API | `logging.googleapis.com` | log Cloud Build & Cloud Run | ✓ |
| **Secret Manager API** | `secretmanager.googleapis.com` | menyimpan token koneksi GitHub untuk Cloud Build repository 2nd gen (07 opsi A) | **belum** |

- **Kenapa `iamcredentials`?** API ini yang menyediakan `signBlob` (menandatangani signed URL tanpa file key) dan
  pembuatan token identitas. Tanpanya API kita gagal membuat URL upload.
- **Cek:** **APIs & Services → Enabled APIs & services** → semua API di tabel muncul di daftar.
  Console kadang meminta beberapa menit sampai API benar-benar aktif.

<details><summary>gcloud setara</summary>

```bash
gcloud services enable \
  run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com pubsub.googleapis.com storage.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com eventarc.googleapis.com \
  cloudscheduler.googleapis.com billingbudgets.googleapis.com \
  cloudfunctions.googleapis.com logging.googleapis.com secretmanager.googleapis.com \
  --project=$PROJECT_ID

# verifikasi
gcloud services list --enabled --project=$PROJECT_ID | grep -E 'run|build|artifact|firestore|pubsub|scheduler|budget|functions|eventarc|iam'
```
</details>

Firebase Hosting API (`firebasehosting.googleapis.com`) akan di-enable otomatis saat menambahkan Firebase di file 10.
