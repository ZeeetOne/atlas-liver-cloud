# 03 — Firestore: database, composite index, TTL

Firestore menyimpan status job. Koleksi yang dipakai kode (`backend/src/atlas_cloud/jobs.py`):

| Koleksi / dokumen | Isi |
|---|---|
| `jobs/{job_id}` | `status`, `stage`, `progress`, `filename`, `size_bytes`, `input_path`, `mask_path`, `summary`, `error`, `attempts`, `model_epoch`, `created_at`, `started_at`, `finished_at`, `expire_at` |
| `counters/{YYYY-MM-DD}` | `count` — kuota harian (tanggal UTC) |
| `config/service` | `paused` (bool), `paused_at`, `reason` — saklar kill switch |

Koleksi dibuat otomatis saat dokumen pertama ditulis; yang perlu kita buat hanya **database**, **index**, dan **TTL**.

## Langkah 3.1 — Buat database `(default)`

> Di project sudah ada database bernama **`atlas-db`** (dari percobaan lama). Kode memakai
> `firestore.Client(project=...)` tanpa nama database → otomatis ke database **`(default)`**. Jadi kita buat
> `(default)`; `atlas-db` tidak dipakai (boleh dihapus di file 11).

- **Console:** ☰ → **Firestore** → **Create database** (kalau langsung masuk ke `atlas-db`, kembali ke daftar
  database lalu **Create database**).
- **Isian:**
  - *Database ID*: **`(default)`** (cek: Console mungkin mengisi default ini otomatis atau menyediakan pilihan
    "(default)"; pastikan bukan nama lain).
  - *Mode / Edition*: **Native mode** (bukan Datastore mode). Kalau ada pilihan edisi, pilih **Standard**
    (cek: Console baru menampilkan "Standard edition" vs "Enterprise edition").
  - *Location type*: **Region** → **`europe-west9` (Paris)**.
  - *Secure rules*: pilih **Production rules / restrictive** (deny semua akses client). Kita tidak memakai SDK
    Firestore dari browser; backend memakai IAM SA yang tidak terpengaruh security rules.
- **Kenapa?**
  - **Native mode** = mode dokumen + transaksi + real-time; kode memakai transaksi untuk *claim* job dan counter.
  - **Lokasi tidak bisa diubah** setelah dibuat. Satu region dengan Cloud Run → latensi rendah dan data tetap di EU.
  - Security rules hanya mengatur akses dari client SDK (browser/mobile); server dengan IAM melewatinya.
- **Cek:** daftar database menampilkan `(default)` · Native · `europe-west9`.

<details><summary>gcloud setara</summary>

```bash
gcloud firestore databases create --database="(default)" \
  --location=$REGION --type=firestore-native
gcloud firestore databases list
```
</details>

## Langkah 3.2 — Composite index untuk sweeper

Sweeper (`/internal/sweep`) menjalankan tiga query:
`status == "running" AND started_at < X`, `status == "awaiting_upload" AND created_at < X`, dan
`status == "queued" AND created_at < X` (memakai index yang sama dengan query kedua).
Firestore otomatis membuat index satu field, tapi **kombinasi equality + range pada dua field berbeda butuh composite
index**; tanpa index, query gagal dengan error `FAILED_PRECONDITION: The query requires an index`.

- **Console:** **Firestore** → database `(default)` → **Indexes** → tab **Composite** → **Create index**
  (cek: kadang tombolnya "Add index").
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
gcloud firestore indexes composite create --collection-group=jobs --query-scope=COLLECTION \
  --field-config=field-path=status,order=ascending \
  --field-config=field-path=started_at,order=ascending
gcloud firestore indexes composite create --collection-group=jobs --query-scope=COLLECTION \
  --field-config=field-path=status,order=ascending \
  --field-config=field-path=created_at,order=ascending
gcloud firestore indexes composite list
```
</details>

## Langkah 3.3 — TTL policy pada `expire_at`

- **Console:** **Firestore** → database `(default)` → **Time-to-live (TTL)** (menu kiri) → **Create policy**.
- **Isian:** *Collection group*: `jobs` · *Timestamp field*: `expire_at`.
- **Kenapa?** API mengisi `expire_at = created_at + 7 hari`. Firestore menghapus dokumen yang `expire_at`-nya lewat
  secara otomatis dan gratis (tanpa cron). Ini selaras dengan lifecycle bucket 7 hari (05.3, dengan versioning & soft delete
  dimatikan di 05.2): data MRI dan metadata job hilang dalam waktu yang kira-kira sama → prinsip *data minimization* untuk data medis. Penghapusan TTL tidak instan (umumnya < 24 jam
  setelah kedaluwarsa).
- **Cek:** status policy berubah dari *Creating* menjadi *Serving* (bisa sampai beberapa puluh menit).

<details><summary>gcloud setara</summary>

```bash
gcloud firestore fields ttls update expire_at --collection-group=jobs --enable-ttl
gcloud firestore fields ttls list
```
</details>

## (Opsional) Langkah 3.4 — Dokumen `config/service`

Tidak wajib: kalau dokumen tidak ada, API menganggap `paused = false`. Tapi membuatnya sekarang memudahkan latihan
resume di file 09.

- **Console:** **Firestore** → `(default)` → **Data** → **+ Start collection** → Collection ID `config` →
  Document ID `service` → field `paused` tipe **boolean** = `false` → **Save**.
- **Cek:** dokumen `config/service` tampil dengan `paused: false`.
