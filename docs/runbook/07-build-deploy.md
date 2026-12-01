# 07 — Cloud Build, deploy Cloud Run, env var, push subscription

Ini file terpanjang. Urutannya penting karena ada **masalah ayam-dan-telur**: subscription butuh URL worker, sedangkan
URL baru ada setelah service di-deploy; env var `PUSH_AUTH_AUDIENCE` juga harus berisi URL service itu sendiri.

```
7.1 build & deploy pertama ──► 7.2 salin URL ──► 7.3 set PUSH_AUTH_AUDIENCE (+ ALLOWED_ORIGINS)
   ──► 7.4 run.invoker ──► 7.5 subscription DLQ ──► 7.6 subscription worker ──► 7.7 izin kill switch ──► 7.8 cek
```

Apa yang dilakukan [`cloudbuild.yaml`](../../cloudbuild.yaml):

1. `pytest` (unit test backend, tanpa regression test yang butuh model).
2. Build image `atlas-api` (`backend/Dockerfile.api`, tanpa torch) dan `atlas-worker` (`backend/Dockerfile.worker`,
   PyTorch CPU) secara paralel, tag `$BUILD_ID`.
3. Push keduanya ke `europe-west9-docker.pkg.dev/atlas-liver-cloud/atlas/`.
4. `gcloud run deploy`:
   - `atlas-api`: SA `atlas-api-sa`, **publik** (`--allow-unauthenticated`), 1 vCPU / 512Mi, max 3 instance,
     env `GCP_PROJECT`, `GCS_BUCKET`, `FIRESTORE_DATABASE`, `SIGNING_SA_EMAIL`, `PUSH_AUTH_EMAILS` (+ `ALLOWED_ORIGINS` jika diisi).
   - `atlas-worker`: SA `atlas-worker-sa`, **privat** (`--no-allow-unauthenticated`), 4 vCPU / 16Gi,
     concurrency 1, min 0 / max 2 instance, timeout 900 s, env `GCP_PROJECT`, `GCS_BUCKET`, `FIRESTORE_DATABASE`,
     `MODEL_GCS_URI`, `PUSH_AUTH_EMAILS`.
   - Deploy memakai `--update-env-vars` → env var yang kita tambahkan manual (mis. `PUSH_AUTH_AUDIENCE`) **tetap ada**
     saat build berikutnya.

Daftar lengkap env var: [`infra/.env.cloudrun.example`](../../infra/.env.cloudrun.example).

---

## Langkah 7.1 — Jalankan build & deploy pertama

**Kenapa Cloud Build?** Build berjalan di mesin Google (bukan laptop), hasilnya dapat diulang (*reproducible*) dari
file yang ada di repo, dan identitas yang men-deploy adalah SA dengan izin terbatas (file 02). Ini inti CI/CD.

Pilih **salah satu** opsi.

### Opsi A (GUI) — Trigger Cloud Build terhubung ke GitHub

Butuh menghubungkan GitHub ke Cloud Build (sekali saja; memasang *Google Cloud Build* GitHub App di repo).

1. **Console:** ☰ → **Cloud Build** → **Triggers** → pilih *Region* `europe-west9` (cek: kalau koneksi repo
   2nd gen tidak tersedia di region ini, pakai `global`) → **Connect repository**.
2. *Source*: **GitHub** (Cloud Build GitHub App) → login GitHub → **Install Google Cloud Build** pada akun
   `ZeeetOne`, pilih *Only select repositories* → `ZeeetOne/atlas-liver-cloud` → kembali ke Console, pilih repo →
   centang persetujuan → **Connect**. (Lewati "Create a trigger" di wizard kalau ditawarkan — kita buat sendiri.)
3. **Triggers → + Create trigger**:
   - *Name*: `atlas-deploy` · *Region*: sama dengan langkah 1
   - *Event*: **Manual invocation** (disarankan untuk mulai — build hanya jalan saat diklik). Kalau mau CD penuh:
     **Push to a branch**, *Branch* `^main$` → setiap merge ke `main` otomatis deploy (tiap build memakan
     build-minutes + push image ±1–2 GB).
   - *Source / Repository*: `ZeeetOne/atlas-liver-cloud` · *Branch*: `main`
   - *Configuration*: **Cloud Build configuration file (yaml or json)** · *Location*: Repository ·
     *File location*: `cloudbuild.yaml`
   - *Substitution variables* → **Add variable**: `_ALLOWED_ORIGINS` =
     `https://atlas-liver-cloud.web.app,https://atlas-liver-cloud.firebaseapp.com`
     (substitution lain sudah punya default di `cloudbuild.yaml`).
   - *Service account*: `1096284711640-compute@developer.gserviceaccount.com` (SA yang diberi izin di 2.6).
   - **Create**.
4. Di daftar trigger, klik **Run** pada `atlas-deploy` → branch `main` → **Run trigger**.

### Opsi B — Cloud Shell: clone repo lalu `gcloud builds submit`

Repo private, jadi clone butuh autentikasi GitHub, mis. `gh auth login` (cek: `gh` biasanya sudah terpasang di
Cloud Shell) atau HTTPS dengan *personal access token* sebagai password.

```bash
gh repo clone ZeeetOne/atlas-liver-cloud   # atau: git clone https://github.com/ZeeetOne/atlas-liver-cloud.git
cd atlas-liver-cloud
gcloud builds submit --config cloudbuild.yaml \
  --substitutions='^~^_ALLOWED_ORIGINS=https://atlas-liver-cloud.web.app,https://atlas-liver-cloud.firebaseapp.com' .
```

> `^~^` mengganti pemisah daftar substitution dari koma menjadi `~`, karena nilai `_ALLOWED_ORIGINS` sendiri
> mengandung koma (tanpa itu `gcloud` membacanya sebagai dua substitution). Lihat `gcloud topic escaping`.

### Opsi C — Dari laptop (gcloud lokal sudah terpasang)

Dari root repo di PowerShell: sama seperti opsi B tanpa clone. Source di-upload sesuai `.gitignore` (tidak ada
`.gcloudignore`), jadi `models/`, `*.pt`, `*.nii*`, `node_modules/` tidak ikut ter-upload.

### Pantau build

- **Console:** **Cloud Build → History** → klik build → lihat tiap step (`pytest`, `build-api`, `build-worker`,
  `push-*`, `deploy-*`). Build pertama ±15–25 menit (image worker berisi PyTorch). Timeout 30 menit.
- **Cek:** status **Success**; **Cloud Run** menampilkan `atlas-api` dan `atlas-worker` (region europe-west9) dengan
  centang hijau; **Artifact Registry → atlas** berisi 2 image.
- Kalau gagal: baca log step yang merah. Error umum: `PERMISSION_DENIED ... iam.serviceaccounts.actAs` → 2.6 belum;
  `artifactregistry.repositories.uploadArtifacts` denied → Artifact Registry Writer belum / repo `atlas` belum ada;
  deploy worker gagal *container failed to start* → lihat log worker (izin bucket 2.3 atau `MODEL_GCS_URI`).

<details><summary>gcloud: memantau</summary>

```bash
gcloud builds list --limit=3
gcloud builds log <BUILD_ID>
gcloud run services list --region=$REGION
```
</details>

## Langkah 7.2 — Salin URL kedua service

- Cloud Run memberi **dua bentuk URL** yang sama-sama bisa dibuka: `https://atlas-worker-1096284711640.europe-west9.run.app`
  (deterministik) dan `https://atlas-worker-<hash>-od.a.run.app`. Tapi untuk **audience OIDC**, kode membandingkan
  string secara persis — token dengan `aud` bentuk A ditolak oleh service yang `PUSH_AUTH_AUDIENCE`-nya bentuk B.
- **Aturannya: pakai SATU bentuk saja, yaitu nilai `status.url`** dari perintah di bawah, untuk
  `PUSH_AUTH_AUDIENCE` (7.3), *Audience* subscription (7.5, 7.6, 9.5) dan *Audience* Cloud Scheduler (08).
  Tanpa slash di akhir.
- Ambil di Cloud Shell (jalankan ulang setiap membuka Cloud Shell baru):

```bash
export WORKER_URL=$(gcloud run services describe atlas-worker --region=$REGION --format='value(status.url)')
export API_URL=$(gcloud run services describe atlas-api --region=$REGION --format='value(status.url)')
echo $WORKER_URL $API_URL
```

- **Console:** **Cloud Run** → klik `atlas-worker` → URL di bagian atas halaman. Kalau Console menampilkan lebih dari
  satu URL, pilih yang **sama persis** dengan output `echo` di atas (cek). Ulangi untuk `atlas-api`.

## Langkah 7.3 — Set `PUSH_AUTH_AUDIENCE` di KEDUA service (+ cek `ALLOWED_ORIGINS`)

**Kenapa?** Token OIDC dari Pub/Sub/Scheduler punya klaim `aud` (audience). Kode (`atlas_cloud/auth.py`) menolak token
yang `aud`-nya tidak sama dengan `PUSH_AUTH_AUDIENCE` atau `email`-nya tidak ada di `PUSH_AUTH_EMAILS`. Ini mencegah
token yang dibuat untuk service lain dipakai ulang ke service kita (*token replay*). Nilai ini baru diketahui setelah
deploy → diisi manual sekali; build berikutnya mempertahankannya.

- **Console:** **Cloud Run** → `atlas-worker` → **Edit & deploy new revision** → tab container → **Variables &
  Secrets** → **+ Add variable**:
  - `PUSH_AUTH_AUDIENCE` = URL worker (dari 7.2)
  - Pastikan variabel dari build ada: `GCP_PROJECT`, `GCS_BUCKET`, `FIRESTORE_DATABASE` (= `atlas-db`), `MODEL_GCS_URI`, `PUSH_AUTH_EMAILS`.
  - Jangan ubah setting lain → **Deploy**.
- **Console:** `atlas-api` → **Edit & deploy new revision** → **Variables & Secrets**:
  - `PUSH_AUTH_AUDIENCE` = URL api
  - `ALLOWED_ORIGINS` = `https://atlas-liver-cloud.web.app,https://atlas-liver-cloud.firebaseapp.com`
    (sudah ada kalau substitution `_ALLOWED_ORIGINS` diisi di 7.1)
  - Pastikan ada `GCP_PROJECT`, `GCS_BUCKET`, `FIRESTORE_DATABASE` (= `atlas-db`), `SIGNING_SA_EMAIL`, `PUSH_AUTH_EMAILS` → **Deploy**.
- **Kenapa `ALLOWED_ORIGINS`?** Jika frontend memanggil API lewat rewrite Firebase (file 10), browser melihatnya
  sebagai origin yang sama sehingga CORS API tidak dipakai. Tapi kalau fallback memanggil URL Cloud Run langsung,
  API harus mengizinkan origin Firebase. Mengisinya sekarang = aman untuk dua skenario.
- **Kenapa revision baru?** Konfigurasi Cloud Run *immutable* per revision; mengubah env var = revision baru, dan
  traffic pindah otomatis setelah revision sehat. Revision lama bisa dipakai untuk rollback.
- **Cek:** tab **Revisions** menampilkan revision baru dengan 100% traffic; tab **Variables** (atau YAML) berisi
  nilai di atas.

<details><summary>gcloud setara</summary>

```bash
gcloud run services update atlas-worker --region=$REGION \
  --update-env-vars=PUSH_AUTH_AUDIENCE=$WORKER_URL
gcloud run services update atlas-api --region=$REGION \
  --update-env-vars='^##^PUSH_AUTH_AUDIENCE='$API_URL'##ALLOWED_ORIGINS=https://atlas-liver-cloud.web.app,https://atlas-liver-cloud.firebaseapp.com'
gcloud run services describe atlas-api --region=$REGION --format='yaml(spec.template.spec.containers[0].env)'
```
</details>

## Langkah 7.4 — `atlas-pubsub-invoker` boleh memanggil worker & api

- **Console:** **Cloud Run** → centang `atlas-worker` di daftar → **Permissions** (panel kanan / tombol di atas;
  cek: di detail service mungkin ada tab **Security** → *Permissions*) → **Add principal** →
  `atlas-pubsub-invoker@atlas-liver-cloud.iam.gserviceaccount.com` → role **Cloud Run Invoker** → **Save**.
  Ulangi untuk **`atlas-api`**.
- **Kenapa di worker?** Worker privat: Cloud Run sendiri menolak (403) request tanpa token dari principal yang
  punya `run.invoker`. Inilah lapisan pertama; pengecekan audience/email di kode adalah lapisan kedua.
- **Kenapa di api, padahal api publik?** Api punya `allUsers` = Cloud Run Invoker (dari `--allow-unauthenticated`),
  jadi Cloud Run tidak memblokir siapa pun. Endpoint `/internal/dlq` dan `/internal/sweep` dilindungi **di kode**:
  hanya token OIDC valid dengan email di `PUSH_AUTH_EMAILS` dan audience `PUSH_AUTH_AUDIENCE`. Binding eksplisit ini
  mendokumentasikan maksudnya dan tetap berfungsi kalau suatu saat api dijadikan privat (mis. di belakang
  load balancer).
- **Cek:** panel Permissions tiap service menampilkan `atlas-pubsub-invoker` sebagai Cloud Run Invoker; `atlas-api`
  juga `allUsers`, `atlas-worker` **tidak** punya `allUsers`.

<details><summary>gcloud setara</summary>

```bash
for svc in atlas-worker atlas-api; do
  gcloud run services add-iam-policy-binding $svc --region=$REGION \
    --member="serviceAccount:atlas-pubsub-invoker@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role=roles/run.invoker
done
gcloud run services get-iam-policy atlas-worker --region=$REGION
```
</details>

## Langkah 7.5 — Subscription DLQ → api `/internal/dlq` (buat DULUAN)

Dibuat sebelum subscription worker karena pesan yang di-*dead-letter* ke topic tanpa subscription akan **hilang**.

- **Console:** ☰ → **Pub/Sub** → **Subscriptions** → **+ Create subscription**.
- **Isian:**
  - *Subscription ID*: `atlas-uploads-dlq-api`
  - *Select a Cloud Pub/Sub topic*: `projects/atlas-liver-cloud/topics/atlas-uploads-dlq`
  - *Delivery type*: **Push** → *Endpoint URL*: `<API_URL>/internal/dlq`
  - **Enable authentication** ✓ → *Service account*: `atlas-pubsub-invoker@…` →
    *Audience*: **`<API_URL>`** (persis = `PUSH_AUTH_AUDIENCE` api; **jangan dikosongkan** — default audience adalah
    endpoint lengkap termasuk `/internal/dlq`, sehingga kode menolak dengan 401).
  - *Enable payload unwrapping*: **off** (kode membaca format push standar `message.attributes`).
  - *Message retention duration*: `7` hari · *Expiration period*: **Never expire**
  - *Acknowledgement deadline*: `60` detik
  - *Dead lettering*: off · *Retry policy*: **Retry after exponential backoff delay** (min 10 s, max 600 s)
  - **Create**.
- **Kenapa?** Pesan yang gagal 20× di worker dipindah ke topic DLQ; subscription ini mem-push-nya ke API, yang
  menandai job `failed` dengan pesan "Gagal diproses setelah beberapa kali percobaan" sehingga user tidak menunggu
  selamanya.
- **Cek:** subscription muncul dengan *Delivery type* Push dan endpoint benar.

<details><summary>gcloud setara</summary>

```bash
gcloud pubsub subscriptions create atlas-uploads-dlq-api \
  --topic=atlas-uploads-dlq \
  --push-endpoint="$API_URL/internal/dlq" \
  --push-auth-service-account=atlas-pubsub-invoker@${PROJECT_ID}.iam.gserviceaccount.com \
  --push-auth-token-audience="$API_URL" \
  --ack-deadline=60 --message-retention-duration=7d --expiration-period=never \
  --min-retry-delay=10s --max-retry-delay=600s
```
</details>

## Langkah 7.6 — Subscription worker `atlas-uploads-worker`

- **Console:** **Pub/Sub → Subscriptions → + Create subscription**.
- **Isian:**
  - *Subscription ID*: **`atlas-uploads-worker`** (nama ini dipakai kill switch: `WORKER_SUBSCRIPTION`)
  - *Topic*: `projects/atlas-liver-cloud/topics/atlas-uploads`
  - *Delivery type*: **Push** → *Endpoint URL*: `<WORKER_URL>/pubsub/push`
  - **Enable authentication** ✓ → *Service account*: `atlas-pubsub-invoker@…` → *Audience*: **`<WORKER_URL>`**
  - *Enable payload unwrapping*: **off**
  - *Message retention duration*: `1` hari · *Retain acknowledged messages*: off ·
    *Expiration period*: **Never expire** (default-nya menghapus subscription setelah 31 hari tanpa aktivitas!)
  - *Acknowledgement deadline*: **`600`** detik (maksimum)
  - *Message ordering*: off · *Exactly once delivery*: off (tidak berlaku untuk push) · *Filter*: kosong
  - *Dead lettering*: **Enable dead lettering** ✓ → *Dead letter topic*: `atlas-uploads-dlq` →
    *Maximum delivery attempts*: **`20`**
  - Console akan menampilkan peringatan bahwa **Pub/Sub service agent** butuh izin *publisher* pada topic DLQ dan
    *subscriber* pada subscription ini → klik tombol **Grant** / **Add** pada peringatan itu (cek: teks tombol).
  - *Retry policy*: **Retry after exponential backoff delay** → *Minimum backoff* `10` detik, *Maximum backoff*
    `600` detik
  - **Create**.
- **Kenapa angka-angka ini?**
  - **Ack deadline 600 s**: untuk push, ini batas waktu Pub/Sub menunggu respons HTTP. Inference CPU butuh beberapa
    menit; kalau lewat, Pub/Sub mengirim ulang — worker aman karena *claim* job idempoten (job `running`/`done`
    langsung di-ack).
  - **Backoff 10–600 s + 20 attempts + retensi 1 hari**: saat 2 instance worker sibuk, Cloud Run menolak (429) →
    Pub/Sub menunggu lalu mencoba lagi. Inilah "antrean" kita tanpa server tambahan.
  - **DLQ 20 attempts**: pesan yang memang tidak bisa diproses berhenti di-retry dan job ditandai `failed`.
  - **Audience = URL worker** agar cocok dengan `PUSH_AUTH_AUDIENCE` worker.
- **Cek:**
  - Detail subscription: Push, endpoint `…/pubsub/push`, ack 600 s, dead letter `atlas-uploads-dlq` (20), retry
    exponential 10 s–600 s.
  - Tab **Dead lettering** (cek: nama tab) tidak menampilkan peringatan izin.
  - **Pub/Sub → Topics → atlas-uploads-dlq → Permissions**: `service-1096284711640@gcp-sa-pubsub…` = Pub/Sub
    Publisher. **Subscriptions → atlas-uploads-worker → Permissions**: service agent yang sama = Pub/Sub Subscriber.

<details><summary>gcloud setara</summary>

```bash
gcloud pubsub subscriptions create atlas-uploads-worker \
  --topic=atlas-uploads \
  --push-endpoint="$WORKER_URL/pubsub/push" \
  --push-auth-service-account=atlas-pubsub-invoker@${PROJECT_ID}.iam.gserviceaccount.com \
  --push-auth-token-audience="$WORKER_URL" \
  --ack-deadline=600 --message-retention-duration=1d --expiration-period=never \
  --min-retry-delay=10s --max-retry-delay=600s \
  --dead-letter-topic=atlas-uploads-dlq --max-delivery-attempts=20

PUBSUB_AGENT=service-${PROJECT_NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com
gcloud pubsub topics add-iam-policy-binding atlas-uploads-dlq \
  --member="serviceAccount:${PUBSUB_AGENT}" --role=roles/pubsub.publisher
gcloud pubsub subscriptions add-iam-policy-binding atlas-uploads-worker \
  --member="serviceAccount:${PUBSUB_AGENT}" --role=roles/pubsub.subscriber
gcloud pubsub subscriptions describe atlas-uploads-worker
```
</details>

## Langkah 7.7 — Kill switch boleh mengubah subscription worker

- **Console:** **Pub/Sub → Subscriptions** → centang `atlas-uploads-worker` → **Show info panel** / **Permissions**
  → **Add principal** → `atlas-killswitch-sa@atlas-liver-cloud.iam.gserviceaccount.com` → role **Pub/Sub Editor**
  (`roles/pubsub.editor`) → **Save**.
- **Kenapa?** Saat budget habis, function memanggil `modifyPushConfig` untuk mengosongkan push endpoint (subscription
  jadi *pull*, worker tidak dipanggil lagi). Itu butuh permission `pubsub.subscriptions.update`. Diberikan hanya pada
  **subscription ini**, bukan seluruh project.
- **Cek:** panel Permissions subscription menampilkan `atlas-killswitch-sa` = Pub/Sub Editor.

<details><summary>gcloud setara</summary>

```bash
gcloud pubsub subscriptions add-iam-policy-binding atlas-uploads-worker \
  --member="serviceAccount:atlas-killswitch-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role=roles/pubsub.editor
```
</details>

## Langkah 7.8 — Verifikasi deploy

Jalankan di Cloud Shell (atau laptop):

```bash
curl -s $API_URL/api/healthz                 # {"ok":true}
curl -s $API_URL/api/status                  # {"paused":false}
curl -s -o /dev/null -w '%{http_code}\n' -X POST $API_URL/internal/sweep   # 401 (tanpa token)
curl -s -o /dev/null -w '%{http_code}\n' -X POST $WORKER_URL/pubsub/push   # 403 (worker privat, ditolak IAM Cloud Run)
```

- Jalankan di **Cloud Shell** (bash). Di Windows PowerShell 5.1, `curl` adalah alias `Invoke-WebRequest` dengan opsi
  berbeda — pakai `curl.exe` dengan argumen yang sama, atau Cloud Shell saja.
- Catatan (cek): beberapa path berakhiran `z` (mis. `/healthz`) bisa dicadangkan oleh infrastruktur Google di
  domain `run.app`, sehingga `GET .../api/healthz` mungkin dijawab 404 oleh Google, bukan oleh app. Kalau itu
  terjadi, `GET $API_URL/api/status` (→ `{"paused":false}`) cukup sebagai bukti api hidup. Untuk worker, cek
  privatnya lewat `POST /pubsub/push` tanpa token (403 dari Cloud Run, request tidak sampai ke app).

- **Console:** **Cloud Run → atlas-worker → Logs**: cari baris `model loaded arch=... epoch=...` (muncul setiap instance
  start, termasuk saat deploy/revision baru dibuat; setelah idle, worker *scale to zero* dan baris ini muncul lagi
  pada cold start berikutnya). Tes end-to-end dilakukan di file 10.
- **Kenapa worker 403 = bagus?** Itu bukti worker tidak bisa dipanggil dari internet tanpa identitas yang diizinkan.
