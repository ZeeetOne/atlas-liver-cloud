# 05 — Bucket: keamanan, retensi data, CORS, lifecycle, notification

Bucket `atlas-liver-kautsar` (europe-west9) sudah ada dan berisi `models/best.pt`. Hasil cek read-only 2026-12-01:
uniform bucket-level access **ON**, public access prevention **enforced**, lifecycle 7 hari untuk
`uploads/`+`results/` **sudah ada**, **object versioning ON**, **soft delete 7 hari**, CORS **belum**,
notification **belum**. Jadi sebagian langkah di bawah cukup *diverifikasi*, tapi versioning & soft delete perlu
**dimatikan** (5.2) supaya janji "data dihapus setelah 7 hari" benar.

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
  mudah diaudit) — dan merupakan syarat untuk **IAM condition** yang kita pakai di 2.3. *Public access prevention*
  mencegah siapa pun (termasuk kita, tidak sengaja) memberi akses ke `allUsers`. Browser tetap bisa upload/download
  lewat **signed URL**, yang tidak membutuhkan bucket publik.
- **Cek:** kedua nilai seperti di atas. Kalau belum: tab Permissions → *Prevent public access*; tab Configuration →
  *Access control* → *Switch to uniform*.

<details><summary>gcloud setara</summary>

```bash
gcloud storage buckets describe gs://$BUCKET   --format="yaml(location,uniform_bucket_level_access,public_access_prevention,versioning_enabled,soft_delete_policy)"
# kalau perlu menyalakan:
gcloud storage buckets update gs://$BUCKET --uniform-bucket-level-access --public-access-prevention
```
</details>

## Langkah 5.2 — Matikan object versioning & soft delete (disarankan)

- **Console:** bucket → tab **Protection** (cek: di sebagian tampilan ada di tab *Configuration*):
  - *Object versioning* → **Edit** → **Off** → **Save**.
  - *Soft delete policy* → **Edit** → **Disable** / *retention duration* `0` (cek: label persis) → **Save**.
- **Kenapa?**
  - **Versioning** menyimpan versi lama setiap object yang ditimpa/dihapus; **soft delete** menahan object yang
    dihapus selama N hari agar bisa dipulihkan. Keduanya fitur proteksi yang bagus untuk data penting — tapi untuk
    **data medis user** justru bertentangan dengan prinsip *data minimization*: dengan versioning + soft delete
    7 hari, sebuah MRI yang "dihapus" lifecycle pada hari ke-7 masih bisa bertahan sebagai versi noncurrent lalu
    7 hari lagi di soft delete (total ±15–16 hari). Penghapusan oleh API (upload dengan ukuran salah) juga hanya
    membuat versi noncurrent.
  - Lalu bagaimana melindungi `models/best.pt`? Lewat **IAM**: API publik hanya boleh menyentuh `uploads/` dan
    `results/` (IAM condition di 2.3), worker tidak pernah menulis ke `models/`, dan salinan asli model tetap ada di
    Google Drive user. Itu cukup untuk tugas ini.
  - Mematikan soft delete **tidak** berlaku surut: object yang sudah ada di soft delete tetap ditahan sampai
    masanya habis (maks. 7 hari sejak hari ini).
- **Cek:** tab Protection: versioning **Off**, soft delete **Off** / 0 hari.
  `gcloud storage buckets describe gs://$BUCKET --format="yaml(versioning_enabled,soft_delete_policy)"` →
  `versioning_enabled` kosong/False dan `soft_delete_policy` kosong atau `retentionDurationSeconds: '0'`.

<details><summary>gcloud setara</summary>

```bash
gcloud storage buckets update gs://$BUCKET --no-versioning --clear-soft-delete
```
</details>

## Langkah 5.3 — Lifecycle: hapus `uploads/` & `results/` setelah 7 hari

- **Console:** bucket → tab **Lifecycle** → periksa rule yang ada, sesuaikan dengan isian akhir di bawah
  (**Add a rule** → *Action* **Delete object** → *Conditions* … → **Create**; rule lama yang berbeda → hapus).
- **Isian akhir (= [`infra/lifecycle.json`](../../infra/lifecycle.json)):**
  1. Delete jika *Age* ≥ 7 hari **dan** *Object name matches prefix* `uploads/` atau `results/`.
     → **`models/` tidak pernah tersentuh.**
  2. Delete jika object **noncurrent** (*Live state*: noncurrent) **dan** prefix `uploads/` atau `results/`.
  3. Delete jika object **noncurrent** dan *Days since becoming noncurrent* ≥ 7.
- **Kenapa?** Data MRI user tidak perlu disimpan lama (privasi + biaya).
  - **Setelah 5.2 (versioning off, soft delete off)**: rule 1 menghapus object secara **permanen** saat berumur
    7 hari. Rule 2 & 3 hanya membersihkan sisa versi noncurrent dari masa versioning masih ON (rule 2 untuk data
    user — langsung; rule 3 untuk versi lama `models/best.pt` — setelah 7 hari). Tidak berbahaya walau nanti tidak
    ada lagi object noncurrent.
  - **Kalau versioning tetap ON** (5.2 dilewati): rule 1 hanya mengubah versi live menjadi noncurrent, lalu rule 2
    menghapusnya pada lintasan lifecycle berikutnya; tetapi soft delete masih menahannya N hari lagi. Jadi janji
    "7 hari" hanya benar kalau 5.2 dijalankan.
  - Lifecycle berjalan asinkron: aksi biasanya terjadi dalam ±24 jam setelah syarat terpenuhi. Jadi "7 hari" artinya
    7–8 hari. Jangan dipakai untuk logika yang butuh presisi.
- **Cek:** tab Lifecycle menampilkan 3 rule di atas.

<details><summary>gcloud setara</summary>

```bash
# file infra/lifecycle.json (salin isinya ke Cloud Shell; lihat 5.4 cara membuat file)
gcloud storage buckets update gs://$BUCKET --lifecycle-file=lifecycle.json
gcloud storage buckets describe gs://$BUCKET --format="json(lifecycle_config)"
```
`--lifecycle-file` **mengganti seluruh** rule yang ada dengan isi file.
</details>

## Langkah 5.4 — CORS (Cloud Shell)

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

## Langkah 5.5 — Notification bucket → topic `atlas-uploads` (Cloud Shell)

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
  - `--payload-format=json` = body pesan berisi metadata object (JSON). Worker sendiri hanya membaca **atribut**
    pesan: `eventType` (harus `OBJECT_FINALIZE`) dan `objectId` (mis. `uploads/<job_id>/input.nii.gz`).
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
