# 00 — Konsep: arsitektur & alur job

Sebelum klik-klik di Console, pahami dulu gambaran besarnya. Semua resource yang dibuat di file 01–10 muncul di diagram
ini.

## Diagram arsitektur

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

## Peran tiap layanan

| Layanan | Nama resource | Peran |
|---|---|---|
| **Firebase Hosting** | site `atlas-liver-cloud` | Menyajikan frontend statis (React build) lewat CDN, dan meneruskan `/api/**` ke Cloud Run `atlas-api` (rewrite) sehingga browser cukup bicara ke satu domain. |
| **Cloud Run** | `atlas-api` | API publik ringan (tanpa PyTorch): buat job, beri signed URL, baca status. Juga endpoint internal `/internal/dlq` & `/internal/sweep`. |
| **Cloud Run** | `atlas-worker` | Mesin inference (PyTorch CPU, 4 vCPU/16 GiB). **Privat**: hanya bisa dipanggil Pub/Sub. Model `best.pt` di-download dari bucket saat container start. |
| **Cloud Storage** | `atlas-liver-kautsar` | `models/best.pt` (bobot model), `uploads/{job_id}/…` (MRI user), `results/{job_id}/mask.nii.gz` (hasil). |
| **Firestore** | database `atlas-db` (nama dari env `FIRESTORE_DATABASE`) | Status job (`jobs/{job_id}`), counter kuota harian (`counters/{YYYY-MM-DD}`), saklar pause (`config/service`). |
| **Pub/Sub** | `atlas-uploads`, `atlas-uploads-dlq`, `atlas-budget` | Antrean event: "file selesai diupload" → worker; pesan gagal → DLQ; notifikasi budget → kill switch. |
| **Cloud Scheduler** | `atlas-sweep` | Cron tiap 10 menit memanggil `/internal/sweep` untuk menandai job macet sebagai `failed`. |
| **Cloud Build** | `cloudbuild.yaml` | CI/CD: test → build 2 image Docker → push → deploy Cloud Run. |
| **Artifact Registry** | repo `atlas` | Menyimpan image Docker `atlas-api` dan `atlas-worker`. |
| **Cloud Billing Budget** | Rp 85.000 | Alarm biaya; di 100% mengirim pesan ke `atlas-budget`. |
| **Cloud Run functions** | `atlas-killswitch` | Menerima notifikasi budget → pause layanan (reversible). |
| **IAM** | 4 service account | Identitas tiap komponen dengan izin seminimal mungkin. |

## Perjalanan satu job (end-to-end)

1. **Buat job.** Browser `POST /api/jobs {filename, size_bytes}` → Firebase Hosting meneruskan ke `atlas-api`.
   API mengecek: layanan tidak di-pause, ekstensi `.nii`/`.nii.gz`, ukuran ≤ 200 MB, rate limit sederhana (lihat catatan di bawah), job aktif < 4,
   kuota harian (10/hari). Lalu membuat dokumen `jobs/{job_id}` status `awaiting_upload` dan mengembalikan
   **V4 signed PUT URL** (berlaku 15 menit).
2. **Upload langsung ke GCS.** Browser `PUT` file ke URL itu — file **tidak lewat** API (hemat CPU/memori API dan
   lolos batas 32 MB request Cloud Run). Header `x-goog-content-length-range` memaksa batas ukuran di sisi GCS.
   Karena beda origin (web.app → storage.googleapis.com), bucket butuh **CORS**.
3. **Konfirmasi.** Browser `POST /api/jobs/{id}/uploaded` → API mengecek object ada & ukurannya cocok → `queued`.
4. **Event.** GCS menerbitkan notifikasi `OBJECT_FINALIZE` (prefix `uploads/`) ke topic `atlas-uploads`.
5. **Push ke worker.** Subscription `atlas-uploads-worker` mem-**push** pesan ke `atlas-worker /pubsub/push`, dengan
   **token OIDC** atas nama `atlas-pubsub-invoker`. Cloud Run memeriksa token (IAM `run.invoker`), lalu kode worker
   memeriksa lagi audience & email.
6. **Proses.** Worker meng-*claim* job (transaksi Firestore → `running`), lalu stage `downloading → preprocessing →
   inference → postprocessing → uploading`, menulis `results/{job_id}/mask.nii.gz` dan `summary`, status `done`.
   Respons 2xx = pesan di-ack.
7. **Polling & viewer.** Browser `GET /api/jobs/{id}` tiap ~3 detik. Saat `done`, API memberi **signed GET URL**
   (1 jam) untuk input & mask; NiiVue memuatnya langsung dari GCS.
8. **Kalau ada masalah:**
   - Worker penuh (2 instance × 1 request) → Cloud Run menolak → Pub/Sub retry dengan backoff 10–600 s (antrean gratis).
   - Gagal 20× → pesan dipindah ke **DLQ** `atlas-uploads-dlq` → push ke `atlas-api /internal/dlq` → job `failed`.
   - Job macet (`running` > 20 menit, atau `awaiting_upload` > 30 menit) → **sweeper** (Cloud Scheduler) → `failed`.
9. **Bersih-bersih otomatis.** Lifecycle bucket menghapus `uploads/` & `results/` secara permanen setelah ±7 hari
   (lifecycle bisa telat ±1 hari; permanen karena versioning & soft delete dimatikan di 05.2); TTL Firestore
   menghapus dokumen job setelah `expire_at` (created_at + 7 hari, juga bisa telat ±1 hari).

## Lapisan pengaman biaya

`max instances` (worker 2, api 3) · scale to zero (min 0) · batas upload 200 MB · rate limit (in-memory) · kuota 10 job/hari ·
maks 4 job aktif · budget Rp 85.000 + kill switch. Budget adalah **batas lunak** (data billing telat beberapa jam);
lapisan lain yang menahan lonjakan dalam jeda itu.

> **Keterbatasan yang diketahui — rate limit tidak benar-benar per IP.** API mengambil IP klien dari entri
> **terakhir** `X-Forwarded-For`. Lewat rewrite Firebase Hosting, entri terakhir kemungkinan besar adalah IP proxy
> Firebase/Google, bukan IP user, sehingga semua user berbagi satu "ember" rate limit (efektif global). Selain itu
> limiter-nya in-memory per instance (api bisa sampai 3 instance). Untuk demo ini diterima: yang benar-benar
> membatasi biaya adalah **kuota harian** (counter Firestore, global) dan batas job aktif. Smoke test (file 10)
> berisi langkah memeriksa header ini di log.

## Glosarium

| Istilah | Arti singkat |
|---|---|
| **Pub/Sub** | Layanan pesan asinkron. *Publisher* mengirim ke **topic**; tiap **subscription** menerima salinan pesan, lewat *pull* (konsumen mengambil) atau *push* (Pub/Sub memanggil URL HTTP). Pesan yang tidak di-ack dikirim ulang → otomatis jadi antrean. |
| **Ack / ack deadline** | Konfirmasi "pesan sudah diproses". Untuk push, respons HTTP 2xx = ack. Kalau tidak ada respons dalam *ack deadline* (kita: 600 s), pesan dianggap gagal dan dikirim ulang. |
| **DLQ (dead-letter queue)** | Topic tempat pesan "dibuang" setelah gagal N kali (kita: 20), supaya tidak di-retry selamanya dan tetap bisa ditangani (job ditandai `failed`). |
| **OIDC token** | Token identitas bertanda tangan Google (JWT) berisi `email` pemanggil dan `aud` (audience = URL tujuan). Pub/Sub & Cloud Scheduler bisa melampirkannya saat memanggil HTTP, sehingga penerima tahu "ini benar dari SA X". |
| **Signed URL** | URL sementara ke satu object GCS yang sudah "ditandatangani" oleh service account. Siapa pun yang memegang URL bisa PUT/GET object itu sampai kedaluwarsa — tanpa membuat bucket publik. Kita menandatangani via IAM `signBlob` (tanpa file key). |
| **Service account (SA)** | Akun untuk mesin/aplikasi, bukan manusia. Tiap service Cloud Run berjalan sebagai satu SA; izinnya ditentukan IAM. |
| **IAM role** | Kumpulan permission (mis. `roles/datastore.user`) yang diberikan ke *principal* (user/SA) pada sebuah *resource* (project, bucket, topic, service, SA lain). Makin sempit resource-nya, makin "least privilege". |
| **Service agent** | SA milik Google yang bertindak atas nama sebuah layanan di project kita (mis. `service-<NUMBER>@gcp-sa-pubsub…`). Kadang perlu diberi izin agar layanan itu bisa, misalnya, mencetak token OIDC atau menulis ke DLQ. |
| **TTL (time-to-live)** | Kebijakan Firestore yang menghapus dokumen otomatis setelah timestamp di field tertentu (`expire_at`) lewat. Penghapusan tidak instan (biasanya dalam 24 jam). |
| **Lifecycle rule** | Aturan bucket untuk menghapus/memindahkan object otomatis berdasarkan umur, prefix, dsb. |
| **CORS** | Aturan browser: halaman dari origin A hanya boleh memanggil origin B kalau B mengizinkan. Bucket GCS harus mengizinkan origin Firebase Hosting. |
| **Scale to zero** | Cloud Run mematikan semua instance saat tidak ada request → tidak bayar CPU saat idle. Konsekuensinya ada *cold start*. |
| **Revision** | Snapshot konfigurasi + image sebuah service Cloud Run. Mengubah env var = membuat revision baru. |
