# 09 — Budget Rp 85.000 + kill switch

Layanan ini publik tanpa login, jadi butuh "rem darurat" biaya:

```
Cloud Billing budget ──(notifikasi berkala)──► Pub/Sub atlas-budget ──Eventarc──► function atlas-killswitch
                                                            jika costAmount >= budgetAmount:
                                                            1. Firestore config/service.paused = true  → API 503 "service_paused"
                                                            2. subscription atlas-uploads-worker: push → pull → worker tidak dipanggil
```

**Penting — ini batas LUNAK.** Data biaya Cloud Billing tertunda beberapa jam, dan budget **tidak** memblokir
pengeluaran sendiri; ia hanya mengirim notifikasi. Pengeluaran bisa sedikit melewati Rp 85.000 sebelum switch aktif.
Lapisan lain (max instances, kuota 10 job/hari, maks 4 job aktif) yang membatasi lonjakan dalam jeda itu.
Kill switch **reversible** (tidak memutus billing account) — lihat 9.5.

## Langkah 9.1 — Buat budget

- **Console:** ☰ → **Billing** → pilih billing account yang terhubung ke `atlas-liver-cloud` → **Budgets & alerts**
  → **Create budget**. (Butuh peran *Billing Account Administrator* atau *Billing Account Costs Manager*.)
- **Isian — Scope:**
  - *Name*: `atlas-liver-cloud-budget`
  - *Time range*: **Monthly**
  - *Projects*: **`atlas-liver-cloud`** saja · *Services*: All services
  - *Credits*: kalau project memakai **free trial / promotional credits**, **hapus centang "Promotions and
    others"** (cek: label persis) supaya biaya dihitung *sebelum* dipotong kredit. Kalau tidak, biaya bersih tetap
    Rp 0 selama kredit masih ada dan kill switch tidak pernah terpicu.
- **Amount:** *Budget type* **Specified amount** · *Target amount* **85000** (mata uang mengikuti billing account:
  IDR, ≈ USD 5).
- **Actions:**
  - *Alert threshold rules*: **50%**, **90%**, **100%**, semuanya *Trigger on* **Actual**.
  - *Notifications*: ✓ **Email alerts to billing admins and users**.
  - ✓ **Connect a Pub/Sub topic to this budget** → project `atlas-liver-cloud` → topic **`atlas-budget`**.
- **Finish**.
- **Kenapa?** Email = untuk manusia; Pub/Sub = untuk otomasi. Notifikasi Pub/Sub dikirim **berkala (beberapa kali
  sehari)** berisi `costAmount` & `budgetAmount` terkini — bukan hanya saat threshold terlewati — karena itu function
  membandingkan angkanya sendiri. Billing otomatis memberi izin publish ke topic saat dihubungkan.
- **Cek:** daftar budget menampilkan `atlas-liver-cloud-budget` · Rp 85.000. Dalam beberapa jam, **Pub/Sub → Topics →
  atlas-budget → Metrics** mulai menunjukkan pesan masuk (setelah function 9.2 ada, terlihat juga di log function).

<details><summary>gcloud setara</summary>

```bash
gcloud billing projects describe $PROJECT_ID --format='value(billingAccountName)'   # billingAccounts/XXXXXX-XXXXXX-XXXXXX
gcloud billing budgets create --billing-account=XXXXXX-XXXXXX-XXXXXX \
  --display-name=atlas-liver-cloud-budget \
  --budget-amount=85000IDR \
  --filter-projects=projects/$PROJECT_ID \
  --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0 \
  --notifications-rule-pubsub-topic=projects/$PROJECT_ID/topics/atlas-budget
# credit types: tambahkan --credit-types-treatment=exclude-all-credits bila memakai kredit
gcloud billing budgets list --billing-account=XXXXXX-XXXXXX-XXXXXX
```
</details>

## Langkah 9.2 — Deploy function `atlas-killswitch`

Kode: [`functions/killswitch/main.py`](../../functions/killswitch/main.py) (entry point `killswitch`) +
[`requirements.txt`](../../functions/killswitch/requirements.txt). Function ini berdiri sendiri (tidak mengimpor
package backend).

- **Console:** ☰ → **Cloud Run** → **Write a function** (cek: atau **Cloud Run functions / Cloud Functions → Create
  function**, generasi 2 — hasilnya sama-sama service Cloud Run).
- **Isian:**
  - *Service name*: `atlas-killswitch` · *Region*: `europe-west9`
  - *Runtime*: **Python 3.12**
  - *Trigger*: **Add trigger → Pub/Sub trigger** →
    - *Topic*: `projects/atlas-liver-cloud/topics/atlas-budget`
    - *Region* trigger: `europe-west9`
    - *Service account* (identitas trigger yang memanggil function): `atlas-killswitch-sa@…`
    - **Retry on failure** ✓ (cek: di Console Cloud Run baru opsi ini ada di panel trigger Eventarc)
  - *Authentication*: **Require authentication** (bukan publik).
  - *Container / Settings*: *Memory* `256 MiB` (cek: minimum yang ditawarkan), *Max instances* `1`,
    *Min instances* `0`.
  - *Variables*: `GCP_PROJECT` = `atlas-liver-cloud` · `FIRESTORE_DATABASE` = `atlas-db` ·
    `WORKER_SUBSCRIPTION` = `projects/atlas-liver-cloud/subscriptions/atlas-uploads-worker`
  - *Security → Service account* (identitas function saat berjalan): **`atlas-killswitch-sa@…`**
  - **Create** → editor kode terbuka: *Function entry point* = `killswitch`; ganti isi `main.py` dan
    `requirements.txt` dengan isi file di repo (copy-paste) → **Save and redeploy**.
- **Izin invoke:** trigger memanggil function sebagai `atlas-killswitch-sa`, jadi SA itu butuh **Cloud Run Invoker**
  pada service `atlas-killswitch`. Console biasanya menawarkan untuk memberikannya; kalau tidak:
  **Cloud Run → atlas-killswitch → Permissions → Add principal** → `atlas-killswitch-sa@…` → Cloud Run Invoker.
- **Kenapa?**
  - Eventarc membuat subscription tersembunyi pada `atlas-budget` dan mem-push event (format CloudEvent) ke function.
  - **Retry on failure**: kalau Firestore/Pub/Sub API sedang error, event diulang sehingga pause tidak terlewat.
    Function idempoten (sudah `paused` → tidak melakukan apa-apa), jadi retry aman.
  - SA khusus dengan izin minimal: `datastore.user` (tulis `config/service`) + `pubsub.editor` hanya pada
    subscription worker (7.7). Tidak bisa menghapus data atau mengubah service lain.
- **Cek:** service `atlas-killswitch` muncul di Cloud Run dengan trigger Pub/Sub `atlas-budget`; tab **Triggers**
  menampilkan Eventarc trigger aktif; log deploy tanpa error.

<details><summary>gcloud setara (dari root repo)</summary>

```bash
gcloud functions deploy atlas-killswitch --gen2 \
  --region=$REGION --runtime=python312 \
  --source=functions/killswitch --entry-point=killswitch \
  --trigger-topic=atlas-budget --retry \
  --service-account=atlas-killswitch-sa@${PROJECT_ID}.iam.gserviceaccount.com \
  --trigger-service-account=atlas-killswitch-sa@${PROJECT_ID}.iam.gserviceaccount.com \
  --memory=256Mi --max-instances=1 \
  --set-env-vars=GCP_PROJECT=$PROJECT_ID,FIRESTORE_DATABASE=atlas-db,WORKER_SUBSCRIPTION=projects/$PROJECT_ID/subscriptions/atlas-uploads-worker

gcloud functions add-invoker-policy-binding atlas-killswitch --region=$REGION \
  --member="serviceAccount:atlas-killswitch-sa@${PROJECT_ID}.iam.gserviceaccount.com"
```
</details>

## Langkah 9.3 — Tes aman: notifikasi di bawah budget (tidak terjadi apa-apa)

- **Console:** **Pub/Sub → Topics → atlas-budget** → tab **Messages** → **Publish message** → *Message body*:

```json
{"budgetDisplayName": "test", "costAmount": 1000, "budgetAmount": 85000, "currencyCode": "IDR"}
```

- **Cek:** **Cloud Run → atlas-killswitch → Logs**: ada invocation tanpa error; Firestore (`atlas-db`) `config/service` tidak
  berubah; `curl $API_URL/api/status` → `{"paused":false}`.

## Langkah 9.4 — Tes kill switch sungguhan (lalu resume di 9.5)

Latihan ini membuktikan rem bekerja **dan** melatih prosedur resume. Lakukan sebelum demo, bukan saat demo.

- Publish pesan seperti 9.3 tetapi `"costAmount": 90000`.
- **Cek:**
  - Log function: `service paused: budget exceeded: 90000 >= 85000 IDR`.
  - **Firestore → atlas-db → config/service**: `paused: true`, `paused_at`, `reason`.
  - **Pub/Sub → Subscriptions → atlas-uploads-worker**: *Delivery type* sekarang **Pull**.
  - `curl $API_URL/api/status` → `{"paused":true}`; frontend menampilkan banner jeda; `POST /api/jobs` → 503.

<details><summary>gcloud setara</summary>

```bash
gcloud pubsub topics publish atlas-budget \
  --message='{"budgetDisplayName":"test","costAmount":90000,"budgetAmount":85000,"currencyCode":"IDR"}'
gcloud pubsub subscriptions describe atlas-uploads-worker --format='yaml(pushConfig)'   # pushConfig kosong
```
</details>

## Langkah 9.5 — Menyalakan kembali (resume)

1. **Firestore:** **Firestore → atlas-db → Data → config → service** → klik field `paused` → ubah ke `false` → **Update**.
   (Field `paused_at`/`reason` boleh dibiarkan sebagai jejak.)
2. **Push endpoint:** **Pub/Sub → Subscriptions → atlas-uploads-worker → Edit** →
   *Delivery type* **Push** → *Endpoint URL* `<WORKER_URL>/pubsub/push` → **Enable authentication** ✓ →
   SA `atlas-pubsub-invoker@…` → *Audience* `<WORKER_URL>` → **Update**.
   Setting lain (ack deadline, DLQ, retry) tidak hilang.
3. **Cek:** `/api/status` → `{"paused":false}`; subscription kembali Push. Pesan yang tertahan selama pause (maks.
   1 hari retensi) akan dikirim ke worker.

> **Peringatan:** kalau biaya bulan ini **masih ≥ budget**, notifikasi budget berikutnya (beberapa jam kemudian)
> akan mem-pause lagi. Pilihannya: **naikkan budget** (Billing → Budgets & alerts → edit amount) lalu resume, atau
> tunggu pergantian bulan (budget monthly ter-reset).

<details><summary>gcloud setara (langkah 2)</summary>

```bash
gcloud pubsub subscriptions modify-push-config atlas-uploads-worker \
  --push-endpoint="$WORKER_URL/pubsub/push" \
  --push-auth-service-account=atlas-pubsub-invoker@${PROJECT_ID}.iam.gserviceaccount.com \
  --push-auth-token-audience="$WORKER_URL"
```
Langkah 1 (dokumen Firestore) tidak punya perintah `gcloud`; pakai Console.
</details>
