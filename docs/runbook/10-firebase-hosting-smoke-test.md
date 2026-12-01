# 10 — Firebase Hosting + smoke test end-to-end

**Kenapa Firebase Hosting?** Frontend hanyalah file statis (HTML/JS/CSS hasil `vite build`). Firebase Hosting
menyajikannya lewat CDN global dengan HTTPS otomatis, gratis untuk skala tugas ini, dan bisa **me-rewrite `/api/**`
ke Cloud Run** sehingga browser hanya bicara ke satu origin (`atlas-liver-cloud.web.app`) — tidak perlu CORS untuk API
dan URL Cloud Run tidak perlu ditanam di frontend.

## Langkah 10.1 — Tambahkan Firebase ke project GCP yang sudah ada

- **Console:** buka <https://console.firebase.google.com> → **Create a project / Add project** → pilih opsi
  **"Add Firebase to Google Cloud project"** (cek: kadang berupa link di bawah kolom nama) → pilih
  **`atlas-liver-cloud`** → setujui syarat → *Google Analytics*: **off** (tidak perlu) → **Add Firebase**.
- **Kenapa?** Firebase dan Google Cloud memakai **project yang sama**; Firebase hanya "lapisan" produk tambahan.
  Jadi Hosting bisa langsung me-rewrite ke Cloud Run di project ini, dan tagihannya masuk billing account yang sama
  (project yang sudah punya billing otomatis berstatus paket **Blaze** — cek di pojok kiri bawah Firebase console).
- **Cek:** Firebase console menampilkan project `atlas-liver-cloud`; **Build → Hosting** tersedia. Site default
  bernama `atlas-liver-cloud` → `https://atlas-liver-cloud.web.app` dan `https://atlas-liver-cloud.firebaseapp.com`
  (cocok dengan `infra/cors.json` & `ALLOWED_ORIGINS`).

## Langkah 10.2 — Pasang Firebase CLI & login (di laptop)

```powershell
npm i -g firebase-tools
firebase --version
firebase login            # membuka browser, login dengan akun Google pemilik project
firebase projects:list    # atlas-liver-cloud harus ada
```

## Langkah 10.3 — Konfigurasi Hosting (`firebase.json`)

Repo **sudah berisi** [`firebase.json`](../../firebase.json) dan [`.firebaserc`](../../.firebaserc) (project default
`atlas-liver-cloud`), jadi `firebase init` tidak wajib. Isinya setara dengan menjalankan `firebase init hosting` dan
menjawab: *public directory* `frontend/dist`, *single-page app* **Yes**, *GitHub deploys* **No**, *overwrite
index.html* **No** — lalu menambahkan rewrite API:

```json
{
  "hosting": {
    "public": "frontend/dist",
    "ignore": ["firebase.json", "**/.*", "**/node_modules/**"],
    "rewrites": [
      { "source": "/api/**", "run": { "serviceId": "atlas-api", "region": "europe-west9" } },
      { "source": "**", "destination": "/index.html" }
    ]
  }
}
```

- Urutan rewrite penting: `/api/**` dicek lebih dulu; sisanya ke `index.html` supaya route SPA seperti
  `/jobs/<id>` tidak 404 saat di-refresh.
- **Dukungan region:** dokumentasi Firebase ("Serve dynamic content … with Cloud Run", dicek 2026-12-01) mencantumkan
  **`europe-west9`** sebagai region yang didukung untuk rewrite Cloud Run. Jadi **`VITE_API_BASE_URL` dibiarkan
  kosong** (frontend memanggil path relatif `/api/...`).
- Batas rewrite: request lewat Hosting maksimal **60 detik**. Aman, karena endpoint API cepat dan upload file tidak
  lewat API (langsung ke GCS via signed URL).
- **Fallback** (kalau rewrite tidak jalan): build frontend dengan URL Cloud Run langsung, dan andalkan CORS API:
  buat `frontend/.env.production.local` berisi `VITE_API_BASE_URL=<API_URL>` (tanpa slash akhir), build ulang, deploy.
  `ALLOWED_ORIGINS` api sudah berisi origin Firebase (07.3). Hapus rewrite `/api/**` dari `firebase.json` bila memakai
  fallback.

## Langkah 10.4 — Build & deploy

```powershell
cd frontend
npm ci
npm run build          # hasil di frontend/dist
cd ..
firebase deploy --only hosting
```

- **Cek** (perintah `curl` di bawah: jalankan di Cloud Shell, atau di PowerShell 5.1 pakai `curl.exe` — `curl` di
  PowerShell 5.1 adalah alias `Invoke-WebRequest`):
  - Output deploy menampilkan *Hosting URL*: `https://atlas-liver-cloud.web.app`.
  - `curl https://atlas-liver-cloud.web.app/api/healthz` → `{"ok":true}` (bukti rewrite ke Cloud Run bekerja;
    kalau 404 dari Google, lihat catatan `/healthz` di 07.8 — cek — dan pakai `/api/status`).
  - `curl https://atlas-liver-cloud.web.app/api/status` → `{"paused":false}`.
  - Firebase console → **Hosting** → riwayat *release* bertambah.

---

## Smoke test end-to-end

Siapkan file uji `im4.nii.gz` dari repo referensi:
`D:\dev\03_collaboration_projects\tumour-liver-segmentation-atlas-project\modelling\test_data\im4.nii.gz`.
Buka beberapa tab Console sekalian: Firestore Data, Cloud Run `atlas-worker` → Logs, Cloud Storage bucket.

| # | Lakukan | Yang diharapkan / cek di mana |
|---|---|---|
| 1 | Buka `https://atlas-liver-cloud.web.app`, DevTools (F12) → Network & Console | Halaman upload tampil, disclaimer "Bukan untuk diagnosis klinis" terlihat, tidak ada error |
| 2 | Upload `im4.nii.gz` | Network: `POST /api/jobs` 201 → `PUT https://storage.googleapis.com/...` 200 (tanpa error CORS) → `POST /api/jobs/<id>/uploaded` 200. Browser pindah ke `/jobs/<id>` |
| 3 | **Firestore → `atlas-db` → Data → jobs → `<id>`** | `status`: `awaiting_upload` → `queued` → `running` (field `stage`: `downloading` → `preprocessing` → `inference` (dengan `progress`) → `postprocessing` → `uploading`) → **`done`**, `summary` terisi |
| 4 | **Cloud Storage → atlas-liver-kautsar** | `uploads/<id>/input.nii.gz` lalu `results/<id>/mask.nii.gz` |
| 5 | **Cloud Run → atlas-worker → Logs** | (cold start) `model loaded arch=... epoch=...`, lalu `job_id=<id> stage=...` untuk tiap stage, lalu `job_id=<id> done`; request `POST /pubsub/push` status **204** |
| 6 | **Pub/Sub → Subscriptions → atlas-uploads-worker → Metrics** | *Unacked messages* kembali ke 0 |
| 7 | Halaman job di browser | Viewer NiiVue menampilkan MRI + overlay liver (hijau) & tumor (merah); kartu ringkasan: volume liver (mL), tumor (mL), tumor burden (%) |
| 8 | Klik **Download mask** | File `.nii.gz` terunduh; bisa dibuka di ITK-SNAP bersama `im4.nii.gz` |
| 9 | **Cloud Run → atlas-api → Logs** → buka entri request `POST /api/jobs` → lihat `httpRequest.remoteIp` | Bandingkan dengan IP publik kamu (mis. `curl.exe ifconfig.me`). Kemungkinan besar yang tercatat adalah IP proxy Firebase/Google, dan entri terakhir `X-Forwarded-For` yang dipakai rate limiter juga IP proxy → rate limit efektif global. Ini **keterbatasan yang diketahui** untuk demo (lihat 00-konsep); kuota harian tetap membatasi biaya. (cek: request log Cloud Run tidak menampilkan header `X-Forwarded-For` mentah; untuk melihatnya perlu log sementara di app) |
| 10 | Catat durasi | Waktu dari upload sampai `done` (cold start + inference) — bahan laporan. Bandingkan dengan `docs/notes/cpu-benchmark.md` |

### Cek Firestore setelah job nyata pertama

Aplikasi memakai `FirestoreJobStore` dan belum diuji otomatis terhadap Firestore sungguhan, jadi periksa
manual di **Firestore → (pilih database `atlas-db`) → Data** setelah job pertama selesai:

- [ ] `jobs/<id>`: field `status`, `stage`, `progress`, `filename`, `size_bytes`, `input_path`, `mask_path`
  (`results/<id>/mask.nii.gz`), `summary` (liver_ml, tumor_ml, tumor_burden_pct), `model_epoch`,
  `created_at`, `started_at`, `finished_at`, `expire_at` (untuk TTL) terisi; `attempts` = `1`. Status berakhir `done`
  dan `stage` kembali `null`.
- [ ] `counters/<YYYY-MM-DD>` (tanggal UTC hari ini) ada dan `count` naik **1** per `POST /api/jobs` yang berhasil
  (upload kedua → `2`).
- [ ] `config/service` **tidak ada**, atau ada dengan `paused = false`.
- [ ] Jalankan sweeper sekali setelah ada dokumen job: Cloud Scheduler → `atlas-sweep` → ⋮ → **Force run**.
  Lalu **Cloud Run → atlas-api → Logs**: `POST /internal/sweep` harus **200** dengan body `{"expired": 0}`.
  Kalau **500** dengan pesan `The query requires an index`, composite index (03.2) belum selesai dibuat atau
  salah field — buka link di pesan error itu untuk membuatnya. Ini membuktikan query `find_stale`
  (`status` + `started_at` / `created_at`) berfungsi.
- [ ] Job yang tertahan `queued` lebih dari 2 jam otomatis menjadi `failed` ("Antrean melebihi batas waktu") oleh
  sweeper berikutnya.

Query **Logs Explorer** (☰ → Logging → Logs Explorer) yang berguna:

```
resource.type="cloud_run_revision"
resource.labels.service_name="atlas-worker"
textPayload:"job_id="
```

### Tes negatif singkat

Jalankan di Cloud Shell (bash; set `WORKER_URL` seperti 07.2) atau pakai `curl.exe` di Windows.

- Upload file `.txt` → pesan "Format file tidak didukung" (ditolak di browser atau API 400; tidak ada object di bucket).
- `curl -s -o /dev/null -w '%{http_code}\n' -X POST $WORKER_URL/pubsub/push` → **403** (worker tetap privat).
- `curl -s -o /dev/null -w '%{http_code}\n' -X POST https://atlas-liver-cloud.web.app/api/jobs -H 'Content-Type: application/json' -d '{"filename":"a.nii.gz","size_bytes":999999999}'`
  → **413** (lebih dari 200 MB).

### Kalau macet

| Gejala | Kemungkinan penyebab |
|---|---|
| `POST /api/jobs` 500 | Lihat log `atlas-api`. `signBlob` denied → 2.4 (TokenCreator pada dirinya sendiri) / API `iamcredentials` belum enable |
| PUT ke storage gagal, error CORS di Console browser | `infra/cors.json` belum diterapkan (5.4) atau origin beda (mis. custom domain) |
| PUT 403 `SignatureDoesNotMatch` | Header `Content-Type` / `x-goog-content-length-range` yang dikirim beda dengan yang ditandatangani |
| Status tertahan `queued`, worker tidak ada log | Notification bucket (5.5) belum ada, atau subscription (7.6) salah endpoint |
| Log worker: `POST /pubsub/push` **401** | `PUSH_AUTH_AUDIENCE` worker ≠ *Audience* subscription, atau `PUSH_AUTH_EMAILS` salah |
| Log worker: **403** dari Cloud Run (request tidak sampai ke app) | `atlas-pubsub-invoker` belum Cloud Run Invoker pada worker (7.4) |
| Status `failed` "Gagal diproses setelah beberapa kali percobaan" | Pesan masuk DLQ; cari error di log worker |
| Job `running` lalu jadi `failed` "Proses melebihi batas waktu" | Sweeper menandai job > 20 menit; cek log worker (OOM / timeout) |
