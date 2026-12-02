# 03 — Firestore: database `atlas-db`, composite index, TTL

Firestore menyimpan status job. Koleksi yang dipakai kode (`backend/src/atlas_cloud/jobs.py`):

| Koleksi / dokumen | Isi |
|---|---|
| `jobs/{job_id}` | `status`, `stage`, `progress`, `filename`, `size_bytes`, `input_path`, `mask_path`, `summary`, `error`, `attempts`, `model_epoch`, `created_at`, `started_at`, `finished_at`, `expire_at` |
| `counters/{YYYY-MM-DD}` | `count` — kuota harian (tanggal UTC) |
| `config/service` | `paused` (bool), `paused_at`, `reason` — saklar kill switch |

Koleksi dibuat otomatis saat dokumen pertama ditulis; yang perlu kita siapkan hanya **index** dan **TTL** (database `atlas-db` sudah ada).

## Langkah 3.1 — Pakai database `atlas-db` yang sudah ada

> Di project sudah ada database bernama **`atlas-db`** (Native mode, `europe-west9`). Kode **tidak** memakai
> `(default)`: nama database dibaca dari env var `FIRESTORE_DATABASE` (diisi `atlas-db` oleh `cloudbuild.yaml`
> dan di kill switch). Jadi **tidak ada database yang perlu dibuat**; kita hanya memastikannya sesuai.

- **Console:** ☰ → **Firestore** → di bagian atas ada *database selector* (dropdown nama database) → pilih
  **`atlas-db`**.
- **Cek:** `atlas-db` ada di daftar · *Mode* **Native** · *Location* **`europe-west9`**. Kalau salah satunya
  berbeda (mis. Datastore mode atau region lain), jangan dipakai: lokasi dan mode tidak bisa diubah, jadi buat
  database baru dengan nama lain dan ubah substitution `_FIRESTORE_DB` di `cloudbuild.yaml` serta
  `FIRESTORE_DATABASE` di kill switch.
- **Kenapa database bernama (`atlas-db`), bukan `(default)`?**
  - Database ini sudah kamu buat; memakainya lebih sederhana daripada membuat database kedua. Firestore
    mendukung banyak database per project, dan `FIRESTORE_DATABASE` membuat nama itu bisa diganti tanpa ubah kode.
  - Catatan biaya: free tier Firestore (kuota baca/tulis/storage harian gratis) kemungkinan hanya berlaku untuk
    database `(default)` (cek di halaman Firestore pricing). Untuk skala demo kita (kuota 10 job/hari) biayanya
    tetap sangat kecil, tapi cek angkanya di laporan biaya.
  - Satu hal tidak berubah: **IAM `roles/datastore.user` di level project (file 02) berlaku untuk semua database**
    di project, termasuk `atlas-db`; tidak perlu role tambahan.

<details><summary>gcloud setara</summary>

```bash
gcloud firestore databases list
gcloud firestore databases describe --database=atlas-db   # cek type=FIRESTORE_NATIVE, locationId=europe-west9
```
</details>

## Langkah 3.2 — Composite index untuk sweeper

Sweeper (`/internal/sweep`) menjalankan tiga query:
`status == "running" AND started_at < X`, `status == "awaiting_upload" AND created_at < X`, dan
`status == "queued" AND created_at < X` (memakai index yang sama dengan query kedua).
Firestore otomatis membuat index satu field, tapi **kombinasi equality + range pada dua field berbeda butuh composite
index**; tanpa index, query gagal dengan error `FAILED_PRECONDITION: The query requires an index`.

- **Console:** **Firestore** → pilih database **`atlas-db`** di selector → **Indexes** → tab **Manual** (dulu *Composite*) → **Create index**.
  Firestore otomatis menambahkan `__name__` di ujung field index — itu normal.
- **Isian index 1:**
  - *Collection ID*: `jobs`
  - Field 1: `status` — **Ascending**
  - Field 2: `started_at` — **Ascending**
  - *Query scope*: **Collection**
- **Isian index 2:** sama, tapi Field 2 = `created_at` — **Ascending**.
- **Kenapa?** Firestore hanya mengizinkan query yang bisa dilayani dari index (supaya performanya selalu sebanding
  dengan ukuran hasil, bukan ukuran koleksi). Itu sebabnya Firestore cepat di skala besar — dan itu sebabnya kita
  harus mendaftarkan index lebih dulu.
- **Cek:** status kedua index berubah dari *Building* menjadi *Enabled* (beberapa menit).

<details><summary>gcloud setara</summary>

```bash
gcloud firestore indexes composite create --database=atlas-db \
  --collection-group=jobs --query-scope=COLLECTION \
  --field-config=field-path=status,order=ascending \
  --field-config=field-path=started_at,order=ascending
gcloud firestore indexes composite create --database=atlas-db \
  --collection-group=jobs --query-scope=COLLECTION \
  --field-config=field-path=status,order=ascending \
  --field-config=field-path=created_at,order=ascending
gcloud firestore indexes composite list --database=atlas-db
```
</details>

## Langkah 3.3 — TTL policy pada `expire_at`

- **Console:** **Firestore** → database **`atlas-db`** → **Time-to-live (TTL)** (menu kiri) → **Create policy**.
- **Isian:** *Collection group*: `jobs` · *Timestamp field*: `expire_at` · *Expiration offset*: **`0`** (unit bebas).
  Offset ditambahkan **di atas** `expire_at`, yang sudah berisi `created_at + 7 hari`; offset 7 hari = hapus setelah ~14 hari.
- **Kenapa?** API mengisi `expire_at = created_at + 7 hari`. Firestore menghapus dokumen yang `expire_at`-nya lewat
  secara otomatis dan gratis (tanpa cron). Ini selaras dengan lifecycle bucket 7 hari (05.3, dengan versioning & soft delete
  dimatikan di 05.2): data MRI dan metadata job hilang dalam waktu yang kira-kira sama → prinsip *data minimization* untuk data medis. Penghapusan TTL tidak instan (umumnya < 24 jam
  setelah kedaluwarsa).
- **Cek:** status policy berubah dari *Creating* menjadi *Serving* (bisa sampai beberapa puluh menit).

<details><summary>gcloud setara</summary>

```bash
gcloud firestore fields ttls update expire_at --database=atlas-db \
  --collection-group=jobs --enable-ttl
gcloud firestore fields ttls list --database=atlas-db
```
</details>

## (Opsional) Langkah 3.4 — Dokumen `config/service`

Tidak wajib: kalau dokumen tidak ada, API menganggap `paused = false`. Tapi membuatnya sekarang memudahkan latihan
resume di file 09.

- **Console:** **Firestore** → `atlas-db` → **Firestore Studio** (dulu *Data*) → **+ Start collection** → Collection ID `config` →
  Document ID `service` → field `paused` tipe **boolean** = `false` → **Save**.
- **Cek:** dokumen `config/service` tampil dengan `paused: false`.
