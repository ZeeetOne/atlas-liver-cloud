# 02 — Service account & IAM

**Konsep utama: least privilege.** Tiap komponen berjalan sebagai service account (SA) sendiri dengan izin sekecil
mungkin, dan diberikan pada resource sesempit mungkin (bucket/topic/service tertentu, bukan seluruh project).
Kalau satu komponen bocor, kerusakannya terbatas. Kita juga **tidak membuat file key JSON** sama sekali:
Cloud Run/Cloud Build otomatis mendapat kredensial SA-nya dari metadata server.

## Peta izin (ringkasan)

Sebagian binding baru bisa dibuat setelah resource-nya ada, jadi dikerjakan di file berikutnya.

| Principal | Role | Pada resource | Dikerjakan di |
|---|---|---|---|
| `atlas-api-sa` | Cloud Datastore User (`roles/datastore.user`) | project | 02 |
| `atlas-api-sa` | Storage Object User (`roles/storage.objectUser`) | bucket `atlas-liver-kautsar` | 02 |
| `atlas-api-sa` | Service Account Token Creator | SA `atlas-api-sa` (**dirinya sendiri**) | 02 |
| `atlas-worker-sa` | Cloud Datastore User | project | 02 |
| `atlas-worker-sa` | Storage Object Admin (`roles/storage.objectAdmin`) | bucket | 02 |
| `atlas-pubsub-invoker` | Cloud Run Invoker (`roles/run.invoker`) | service `atlas-worker` **dan** `atlas-api` | 07 |
| Pub/Sub service agent | Service Account Token Creator | SA `atlas-pubsub-invoker` | 02 |
| Pub/Sub service agent | Pub/Sub Publisher | topic `atlas-uploads-dlq` | 07 |
| Pub/Sub service agent | Pub/Sub Subscriber | subscription `atlas-uploads-worker` | 07 |
| GCS service agent | Pub/Sub Publisher | topic `atlas-uploads` | 05 |
| SA Cloud Build (Compute default SA) | Cloud Run Admin, Artifact Registry Writer | project | 02 |
| SA Cloud Build | Service Account User | SA `atlas-api-sa` & `atlas-worker-sa` | 02 |
| `atlas-killswitch-sa` | Cloud Datastore User | project | 02 |
| `atlas-killswitch-sa` | Pub/Sub Editor | subscription `atlas-uploads-worker` | 07 |
| `atlas-killswitch-sa` | Cloud Run Invoker | function `atlas-killswitch` | 09 |

Email penting (project number `1096284711640`):

```
atlas-api-sa@atlas-liver-cloud.iam.gserviceaccount.com
atlas-worker-sa@atlas-liver-cloud.iam.gserviceaccount.com
atlas-pubsub-invoker@atlas-liver-cloud.iam.gserviceaccount.com
atlas-killswitch-sa@atlas-liver-cloud.iam.gserviceaccount.com
service-1096284711640@gcp-sa-pubsub.iam.gserviceaccount.com     # Pub/Sub service agent
service-1096284711640@gs-project-accounts.iam.gserviceaccount.com # Cloud Storage service agent
1096284711640-compute@developer.gserviceaccount.com              # Compute default SA (dipakai Cloud Build)
```

---

## Langkah 2.1 — Buat 4 service account

- **Console:** ☰ → **IAM & Admin** → **Service Accounts** → **+ Create service account**.
- **Isian** (ulangi 4×; di langkah "Grant this service account access to project" dan "Grant users access" klik
  **Continue/Done** saja — role diberikan di langkah berikutnya supaya kita sadar tiap binding):

| Service account name | Service account ID | Description |
|---|---|---|
| ATLAS API | `atlas-api-sa` | Cloud Run atlas-api |
| ATLAS Worker | `atlas-worker-sa` | Cloud Run atlas-worker |
| ATLAS Pub/Sub invoker | `atlas-pubsub-invoker` | Identitas OIDC Pub/Sub push & Cloud Scheduler |
| ATLAS Kill switch | `atlas-killswitch-sa` | Function budget kill switch |

- **Kenapa?** Memisahkan identitas = memisahkan izin. Misalnya API (publik, menghadap internet) tidak boleh menghapus
  model; worker tidak perlu menandatangani URL; `atlas-pubsub-invoker` hanya boleh *memanggil*, tidak boleh membaca data.
- **Cek:** daftar Service Accounts menampilkan keempat email di atas. (SA lama `atlas-run-sa` boleh dibiarkan.)

<details><summary>gcloud setara</summary>

```bash
gcloud iam service-accounts create atlas-api-sa --display-name="ATLAS API"
gcloud iam service-accounts create atlas-worker-sa --display-name="ATLAS Worker"
gcloud iam service-accounts create atlas-pubsub-invoker --display-name="ATLAS Pub/Sub invoker"
gcloud iam service-accounts create atlas-killswitch-sa --display-name="ATLAS Kill switch"
gcloud iam service-accounts list
```
</details>

## Langkah 2.2 — Role level project: Firestore

- **Console:** ☰ → **IAM & Admin** → **IAM** → **Grant access**.
- **Isian:** *New principals* = `atlas-api-sa@atlas-liver-cloud.iam.gserviceaccount.com`,
  `atlas-worker-sa@…`, `atlas-killswitch-sa@…` (boleh ketiganya sekaligus) → *Role* = **Cloud Datastore User**
  (`roles/datastore.user`) → **Save**.
- **Kenapa?** Firestore memakai IAM "Datastore" (nama lama). `datastore.user` = baca/tulis dokumen, tanpa hak
  mengubah index/database. Firestore tidak punya IAM per koleksi, jadi level project adalah yang paling sempit.
- **Cek:** di halaman IAM, centang *View by roles* (atau filter "Cloud Datastore User") → 3 SA muncul.

<details><summary>gcloud setara</summary>

```bash
for sa in atlas-api-sa atlas-worker-sa atlas-killswitch-sa; do
  gcloud projects add-iam-policy-binding $PROJECT_ID \
    --member="serviceAccount:${sa}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role=roles/datastore.user --condition=None
done
```
</details>

## Langkah 2.3 — Role pada bucket

- **Console:** ☰ → **Cloud Storage** → **Buckets** → `atlas-liver-kautsar` → tab **Permissions** → **Grant access**.
- **Isian:**
  1. Principal `atlas-api-sa@…` → Role **Storage Object User** (`roles/storage.objectUser`).
  2. Principal `atlas-worker-sa@…` → Role **Storage Object Admin** (`roles/storage.objectAdmin`).
- **Kenapa?**
  - API perlu membuat signed URL PUT/GET (izin create + get), mengecek ukuran object (get), dan **menghapus** upload
    yang ukurannya tidak cocok (`routes_jobs.py` memanggil `delete`). `objectCreator + objectViewer` tidak punya izin
    delete, jadi kita pakai **Object User** (create/get/list/update/delete object, tanpa hak mengubah IAM bucket).
  - Worker membaca `models/best.pt` & `uploads/`, menulis `results/` → Object Admin pada bucket.
  - Diberikan **di bucket**, bukan project, sehingga SA ini tidak bisa menyentuh bucket lain (mis. bucket staging
    Cloud Build).
- **Cek:** tab Permissions bucket → filter nama SA → role sesuai.

<details><summary>gcloud setara</summary>

```bash
gcloud storage buckets add-iam-policy-binding gs://$BUCKET \
  --member="serviceAccount:atlas-api-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role=roles/storage.objectUser
gcloud storage buckets add-iam-policy-binding gs://$BUCKET \
  --member="serviceAccount:atlas-worker-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role=roles/storage.objectAdmin
gcloud storage buckets get-iam-policy gs://$BUCKET
```
</details>

## Langkah 2.4 — `atlas-api-sa` boleh menandatangani atas nama dirinya sendiri

- **Console:** **IAM & Admin → Service Accounts** → klik `atlas-api-sa` → tab **Permissions**
  (kadang bernama *Principals with access*) → **Grant access**.
- **Isian:** *New principals* = `atlas-api-sa@atlas-liver-cloud.iam.gserviceaccount.com` →
  Role **Service Account Token Creator** (`roles/iam.serviceAccountTokenCreator`) → **Save**.
- **Kenapa?** Signed URL V4 harus ditandatangani dengan private key SA. Di Cloud Run tidak ada file key; library
  `google-cloud-storage` memanggil IAM Credentials API `signBlob` untuk SA `SIGNING_SA_EMAIL`. Memanggil `signBlob`
  butuh permission `iam.serviceAccounts.signBlob` **pada SA itu** — walaupun SA-nya diri sendiri. Diberikan di level
  SA (bukan project) supaya `atlas-api-sa` tidak bisa menyamar sebagai SA lain.
- **Cek:** tab Permissions SA `atlas-api-sa` menampilkan dirinya dengan role Service Account Token Creator.
  Bukti akhirnya di file 10: `POST /api/jobs` berhasil mengembalikan `upload_url`.

<details><summary>gcloud setara</summary>

```bash
gcloud iam service-accounts add-iam-policy-binding \
  atlas-api-sa@${PROJECT_ID}.iam.gserviceaccount.com \
  --member="serviceAccount:atlas-api-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role=roles/iam.serviceAccountTokenCreator
```
</details>

## Langkah 2.5 — Pub/Sub service agent boleh mencetak token OIDC untuk `atlas-pubsub-invoker`

- **Console:** **IAM & Admin → Service Accounts** → `atlas-pubsub-invoker` → tab **Permissions** → **Grant access**.
- **Isian:** principal `service-1096284711640@gcp-sa-pubsub.iam.gserviceaccount.com` → Role
  **Service Account Token Creator** → **Save**.
- **Kenapa?** Saat push dengan autentikasi, yang sebenarnya membuat token OIDC adalah **Pub/Sub service agent**
  (SA milik Google untuk project kita), atas nama `atlas-pubsub-invoker`. Untuk project lama izin ini wajib; untuk
  project baru Google sudah memberinya secara implisit (cek: dokumentasi Pub/Sub "push authentication"), tapi
  memberikan secara eksplisit tidak merugikan dan membuat konsepnya terlihat.
  Catatan: kalau service agent tidak muncul di pencarian principal, ketik emailnya lengkap.
- **Cek:** tab Permissions `atlas-pubsub-invoker` menampilkan service agent Pub/Sub dengan role tersebut.

<details><summary>gcloud setara</summary>

```bash
gcloud iam service-accounts add-iam-policy-binding \
  atlas-pubsub-invoker@${PROJECT_ID}.iam.gserviceaccount.com \
  --member="serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com" \
  --role=roles/iam.serviceAccountTokenCreator
```
</details>

## Langkah 2.6 — Izin untuk Cloud Build (deployer)

### Cari tahu SA mana yang dipakai Cloud Build

- **Console:** ☰ → **Cloud Build** → **Settings** (menu kiri). Lihat bagian *Service account* / *Default service
  account* (cek: label persisnya bisa beda).
- Di project ini (cek read-only 2026-12-01) default-nya adalah **Compute Engine default SA**
  `1096284711640-compute@developer.gserviceaccount.com`.
- **Kenapa?** Sejak 2024, project baru memakai Compute default SA untuk build (bukan lagi *legacy Cloud Build SA*
  `1096284711640@cloudbuild.gserviceaccount.com`, yang di project ini juga ada dengan role
  `cloudbuild.builds.builder`). Izin harus diberikan ke SA yang **benar-benar** dipakai; kalau halaman Settings
  menampilkan SA lain, pakai SA itu di langkah berikut.

### Beri role

- **Console:** **IAM & Admin → IAM** → **Grant access** → principal `1096284711640-compute@developer.gserviceaccount.com`:
  - **Cloud Run Admin** (`roles/run.admin`) — deploy service + set kebijakan `--allow-unauthenticated`
    (butuh `run.services.setIamPolicy`, yang tidak dimiliki role Editor).
  - **Artifact Registry Writer** (`roles/artifactregistry.writer`) — push image.
- **Console:** **IAM & Admin → Service Accounts** → `atlas-api-sa` → **Permissions** → **Grant access** →
  principal Compute default SA → **Service Account User** (`roles/iam.serviceAccountUser`). Ulangi untuk
  `atlas-worker-sa`.
- **Kenapa Service Account User?** Saat `gcloud run deploy --service-account=atlas-api-sa…`, si deployer
  "menempelkan" identitas SA itu ke service. Google mewajibkan izin `iam.serviceAccounts.actAs` pada SA tersebut
  supaya deployer tidak bisa diam-diam menaikkan hak aksesnya dengan menjalankan kode sebagai SA yang lebih kuat.
- Catatan: Compute default SA di project ini juga punya role **Editor** (bawaan lama, sangat luas). Untuk tugas ini
  biarkan saja (menghapusnya bisa merusak build: log, bucket staging `atlas-liver-cloud_cloudbuild`). Di laporan
  bisa disebut sebagai *trade-off*/perbaikan berikutnya: SA build khusus tanpa Editor.
- **Cek:** **IAM** → cari `compute@developer` → role Cloud Run Admin & Artifact Registry Writer ada. Tab Permissions
  di `atlas-api-sa` dan `atlas-worker-sa` menampilkan Compute default SA sebagai Service Account User.

<details><summary>gcloud setara</summary>

```bash
gcloud builds get-default-service-account --project=$PROJECT_ID   # read-only: SA build default
BUILD_SA=${PROJECT_NUMBER}-compute@developer.gserviceaccount.com
for role in roles/run.admin roles/artifactregistry.writer; do
  gcloud projects add-iam-policy-binding $PROJECT_ID \
    --member="serviceAccount:${BUILD_SA}" --role=$role --condition=None
done
for sa in atlas-api-sa atlas-worker-sa; do
  gcloud iam service-accounts add-iam-policy-binding ${sa}@${PROJECT_ID}.iam.gserviceaccount.com \
    --member="serviceAccount:${BUILD_SA}" --role=roles/iam.serviceAccountUser
done
```
</details>

## Selesai bagian 02

Checklist: 4 SA ada · Firestore user untuk api/worker/killswitch · bucket: api = Object User, worker = Object Admin ·
TokenCreator api→dirinya · TokenCreator Pub/Sub agent→invoker · Cloud Build: run.admin, artifactregistry.writer,
serviceAccountUser pada api & worker SA.

Binding sisanya (run.invoker, DLQ, killswitch pada subscription, GCS agent publisher) dikerjakan di 05, 07, 09.
