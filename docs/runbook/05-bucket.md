# 05 — Bucket: keamanan, CORS, lifecycle, notification

Bucket `atlas-liver-kautsar` (europe-west9) sudah ada dan berisi `models/best.pt`. Hasil cek read-only 2026-12-01:
uniform bucket-level access **ON**, public access prevention **enforced**, lifecycle 7 hari untuk
`uploads/`+`results/` **sudah ada**, **object versioning ON**, soft delete 7 hari, CORS **belum**, notification **belum**.
Jadi sebagian langkah di bawah cukup *diverifikasi*.

Layout object:

```
models/best.pt                      # diupload manual, dibaca worker saat start (JANGAN terkena lifecycle)
uploads/{job_id}/input.nii(.gz)     # upload user via signed PUT URL
results/{job_id}/mask.nii.gz        # hasil worker
```

## Langkah 5.1 — Verifikasi keamanan bucket

- **Console:** ☰ → **Cloud Storage** → **Buckets** → `atlas-liver-kautsar` → tab **Configuration** (dan **Permissions**).
- **Isian / yang dicek:**
  - *Public access*: **Not public** dengan *Public access prevention* = **On/Enforced**.
  - *Access control*: **Uniform**.
- **Kenapa?** *Uniform bucket-level access* mematikan ACL per-object sehingga akses hanya diatur IAM (satu tempat,
  mudah diaudit). *Public access prevention* mencegah siapa pun (termasuk kita, tidak sengaja) memberi akses ke
  `allUsers`. Browser tetap bisa upload/download lewat **signed URL**, yang tidak membutuhkan bucket publik.
- **Cek:** kedua nilai seperti di atas. Kalau belum: tab Permissions → *Prevent public access*; tab Configuration →
  *Access control* → *Switch to uniform*.

<details><summary>gcloud setara</summary>

```bash
gcloud storage buckets describe gs://$BUCKET \
  --format="yaml(location,uniform_bucket_level_access,public_access_prevention,versioning_enabled)"
# kalau perlu menyalakan:
gcloud storage buckets update gs://$BUCKET --uniform-bucket-level-access --public-access-prevention
```
</details>

## Langkah 5.2 — Lifecycle: hapus `uploads/` & `results/` setelah 7 hari

- **Console:** bucket → tab **Lifecycle** → periksa rule yang ada. Kalau belum ada: **Add a rule** →
  *Action* **Delete object** → *Conditions*: **Age** = `7` hari + **Object name matches prefix** = `uploads/` dan
  `results/` → **Create**.
- **Isian akhir (= [`infra/lifecycle.json`](../../infra/lifecycle.json)):**
  1. Delete jika age ≥ 7 hari **dan** prefix `uploads/` atau `results/`. → **`models/` tidak pernah tersentuh.**
  2. Delete versi *noncurrent* jika sudah ada ≥ 2 versi yang lebih baru.
  3. Delete versi *noncurrent* 7 hari setelah menjadi noncurrent.
- **Kenapa?** Data MRI user tidak perlu disimpan lama (privasi + biaya). Karena **versioning ON**, rule 1 hanya
  membuat versi live menjadi *noncurrent*; rule 3 yang benar-benar membuangnya 7 hari kemudian. Rule 2 & 3 juga
  membersihkan versi lama `models/best.pt` kalau suatu saat diganti — versi **live** model tetap aman.
  Catatan: lifecycle berjalan asinkron (bisa telat ±1 hari) — jangan dipakai untuk logika yang butuh presisi.
- **Cek:** tab Lifecycle menampilkan 3 rule di atas.
- (Opsional, hemat biaya) Versioning sebenarnya tidak dibutuhkan aplikasi ini. Kalau mau dimatikan: tab
  Configuration / Protection → *Object versioning* → Off (cek: letak menu). Soft delete 7 hari juga menahan object
  terhapus selama 7 hari (ditagih). Untuk ukuran data tugas ini biayanya kecil, jadi boleh dibiarkan.

<details><summary>gcloud setara</summary>

```bash
# file infra/lifecycle.json (salin isinya ke Cloud Shell; lihat 5.3 cara membuat file)
gcloud storage buckets update gs://$BUCKET --lifecycle-file=lifecycle.json
gcloud storage buckets describe gs://$BUCKET --format="json(lifecycle_config)"
```
`--lifecycle-file` **mengganti seluruh** rule, karena itu file ini memuat ketiga rule yang ada sekarang.
</details>

## Langkah 5.3 — CORS (Cloud Shell)

**Kenapa Cloud Shell?** Console tidak menyediakan editor CORS untuk bucket (cek: kalau sekarang sudah ada di tab
Configuration, boleh pakai Console dengan nilai yang sama). CORS hanya bisa di-set lewat API/`gcloud`.

**Kenapa perlu CORS?** Halaman di `https://atlas-liver-cloud.web.app` melakukan `PUT` ke
`https://storage.googleapis.com/...` (origin berbeda). Browser lebih dulu mengirim *preflight* `OPTIONS`; GCS hanya
menjawab "boleh" kalau origin, method, dan header request ada di konfigurasi CORS bucket. Header yang kita kirim:
`Content-Type` dan `x-goog-content-length-range` (batas ukuran upload yang ikut ditandatangani);
`Content-Disposition` dipakai saat download mask dengan nama file yang rapi.

Isi [`infra/cors.json`](../../infra/cors.json):

```json
[
  {
    "origin": [
      "https://atlas-liver-cloud.web.app",
      "https://atlas-liver-cloud.firebaseapp.com",
      "http://localhost:5173"
    ],
    "method": ["PUT", "GET", "HEAD"],
    "responseHeader": ["Content-Type", "x-goog-content-length-range", "Content-Disposition"],
    "maxAgeSeconds": 3600
  }
]
```

- **Langkah:**
  1. Buka **Cloud Shell** (ikon `>_` kanan atas) → jalankan blok variabel dari [README](README.md).
  2. Buat file: ketik `cat > cors.json <<'EOF'`, Enter, paste isi JSON di atas, Enter, ketik `EOF`, Enter.
     (Alternatif: menu ⋮ Cloud Shell → **Upload** → pilih `infra/cors.json` dari laptop.)
  3. Jalankan: `gcloud storage buckets update gs://$BUCKET --cors-file=cors.json`
- **Catatan:** `http://localhost:5173` untuk dev lokal (Vite). Hapus dari daftar setelah penilaian kalau mau lebih
  ketat. Kalau nanti memakai custom domain, tambahkan origin-nya di sini **dan** di `ALLOWED_ORIGINS` API.
- **Cek:** `gcloud storage buckets describe gs://$BUCKET --format="json(cors_config)"` menampilkan konfigurasi di atas.
  Bukti akhir di file 10: upload dari browser tidak memunculkan error CORS di DevTools → Console.

## Langkah 5.4 — Notification bucket → topic `atlas-uploads` (Cloud Shell)

**Kenapa Cloud Shell?** "Pub/Sub notifications for Cloud Storage" tidak bisa dibuat dari Console (Console hanya
menawarkan trigger Eventarc, yang mekanismenya berbeda). Kita pakai perintah `gcloud storage buckets notifications`.

- **Perintah:**

```bash
gcloud storage buckets notifications create gs://$BUCKET \
  --topic=atlas-uploads \
  --event-types=OBJECT_FINALIZE \
  --object-prefix=uploads/ \
  --payload-format=json
```

- **Penjelasan parameter:**
  - `OBJECT_FINALIZE` = object baru selesai ditulis (upload lengkap). Event lain (delete, metadata) tidak perlu.
  - `--object-prefix=uploads/` = hanya upload user; tulisan worker ke `results/` **tidak** memicu worker lagi
    (mencegah loop tak berujung).
  - `--payload-format=json` = body pesan berisi metadata object (JSON); worker membaca `name` dari atribut/payload.
- **Izin GCS service agent:** yang menerbitkan pesan adalah **Cloud Storage service agent**
  `service-1096284711640@gs-project-accounts.iam.gserviceaccount.com`. Perintah di atas biasanya otomatis memberinya
  `roles/pubsub.publisher` pada topic (karena kita Owner). Kalau muncul error permission, berikan manual:
  Console **Pub/Sub → Topics → `atlas-uploads` → Permissions** (panel kanan / tab) → **Add principal** → email di
  atas → role **Pub/Sub Publisher**.
- **Kenapa?** Ini inti arsitektur *event-driven*: tidak ada yang mem-*polling* bucket; bucket sendiri yang mengabari.
- **Cek:**
  - `gcloud storage buckets notifications list gs://$BUCKET` → 1 konfigurasi, topic `atlas-uploads`,
    event `OBJECT_FINALIZE`, prefix `uploads/`.
  - Console **Pub/Sub → Topics → atlas-uploads → Permissions**: GCS service agent = Pub/Sub Publisher.
  - (Tes cepat opsional, setelah file 07 membuat subscription.) Jangan upload file palsu ke `uploads/` sekarang —
    tanpa subscription, pesan dibuang; dengan subscription, worker akan mencoba memprosesnya.

<details><summary>gcloud: berikan publisher manual & verifikasi</summary>

```bash
gcloud pubsub topics add-iam-policy-binding atlas-uploads \
  --member="serviceAccount:service-${PROJECT_NUMBER}@gs-project-accounts.iam.gserviceaccount.com" \
  --role=roles/pubsub.publisher
gcloud pubsub topics get-iam-policy atlas-uploads
gcloud storage buckets notifications list gs://$BUCKET
```
</details>
