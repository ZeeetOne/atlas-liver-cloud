# 08 — Cloud Scheduler: sweeper job macet

**Kenapa?** Ada kondisi yang tidak menghasilkan event apa pun: user menutup tab sebelum upload selesai (job tertahan
`awaiting_upload`), atau instance worker mati di tengah inference (job tertahan `running`). Job seperti itu dihitung
"aktif" dan bisa memenuhi batas 4 job aktif. Cloud Scheduler (cron terkelola) memanggil `POST /internal/sweep` di api
tiap 10 menit; api menandai `running` > 20 menit dan `awaiting_upload` > 30 menit sebagai `failed`.
Ini pola **"reconciliation loop"**: sistem event-driven tetap butuh pembersih periodik untuk kasus yang lolos.

Prasyarat: API `cloudscheduler.googleapis.com` sudah di-enable (01), composite index Firestore sudah *Enabled* (03),
`PUSH_AUTH_AUDIENCE` api sudah di-set dan `atlas-pubsub-invoker` sudah punya `run.invoker` (07).

## Langkah 8.1 — Buat job `atlas-sweep`

- **Console:** ☰ → **Cloud Scheduler** → **+ Create job**.
- **Isian — Define the schedule:**
  - *Name*: `atlas-sweep`
  - *Region*: **`europe-west9`** (cek: kalau `europe-west9` tidak ada di daftar region Cloud Scheduler, pilih
    `europe-west1`. Region scheduler hanya lokasi "jam alarm"-nya; target tetap api di europe-west9 dan tidak ada
    data yang disimpan di sana.)
  - *Description*: `Tandai job macet sebagai failed`
  - *Frequency*: `*/10 * * * *` (format unix-cron: menit ke-0, 10, 20, …)
  - *Timezone*: `Western Indonesia Time (WIB)` / `Asia/Jakarta` (untuk interval 10 menit tidak berpengaruh;
    UTC juga boleh)
- **Configure the execution:**
  - *Target type*: **HTTP**
  - *URL*: `<API_URL>/internal/sweep`
  - *HTTP method*: **POST** · *Body*: kosong
  - *Auth header*: **Add OIDC token**
  - *Service account*: `atlas-pubsub-invoker@atlas-liver-cloud.iam.gserviceaccount.com`
  - *Audience*: **`<API_URL>`** (jangan kosong — default-nya URL lengkap dengan path, dan api akan menolak 401)
- **Configure optional settings:** *Max retry attempts* `0` (job berikutnya 10 menit lagi), *Attempt deadline*
  `60s` (cek: default 3 menit juga boleh).
- **Create**.
- **Kenapa OIDC dan bukan endpoint terbuka?** Siapa pun di internet bisa memanggil URL api; tanpa token, endpoint
  internal bisa disalahgunakan. Scheduler mencetak token OIDC atas nama `atlas-pubsub-invoker`; api memverifikasi
  tanda tangan Google, audience, dan email. Kita memakai ulang SA invoker yang sama dengan Pub/Sub supaya hanya ada
  satu identitas "pemanggil internal" (`PUSH_AUTH_EMAILS`).
  Catatan izin: Cloud Scheduler service agent perlu boleh membuat token untuk SA itu; di project baru ini otomatis
  (cek: jika error `PERMISSION_DENIED` saat run, beri `service-1096284711640@gcp-sa-cloudscheduler.iam.gserviceaccount.com`
  role *Service Account Token Creator* pada `atlas-pubsub-invoker`).
- **Cek:**
  1. Di daftar job, klik **⋮ → Force run** (cek: "Run now").
  2. Kolom *Last run* / *Status of last execution* = **Success**.
  3. **Cloud Run → atlas-api → Logs**: ada `POST /internal/sweep` dengan status **200** dan body
     `{"expired": N}`. Status 401 = audience/email salah; 500 dengan "requires an index" = index 03 belum Enabled.

<details><summary>gcloud setara</summary>

```bash
gcloud scheduler jobs create http atlas-sweep \
  --location=$REGION \
  --schedule="*/10 * * * *" --time-zone="Asia/Jakarta" \
  --uri="$API_URL/internal/sweep" --http-method=POST \
  --oidc-service-account-email=atlas-pubsub-invoker@${PROJECT_ID}.iam.gserviceaccount.com \
  --oidc-token-audience="$API_URL" \
  --attempt-deadline=60s --max-retry-attempts=0

gcloud scheduler locations list                      # cek region yang tersedia
gcloud scheduler jobs run atlas-sweep --location=$REGION
gcloud scheduler jobs describe atlas-sweep --location=$REGION
```
</details>

**Biaya:** Cloud Scheduler gratis untuk 3 job per billing account per bulan; kita hanya punya 1.
