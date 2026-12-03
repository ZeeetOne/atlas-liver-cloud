# 12 — Contoh inference tersimpan (halaman `/example`)

**Kenapa?** Saat presentasi, menunggu ±4 menit inference sambil penonton menatap layar itu berisiko (cold start,
kuota harian, jaringan). Halaman **Example** menampilkan hasil **run sungguhan** dari cloud untuk kasus `im4`
(kasus yang tidak dipakai saat training): viewer 3D, ringkasan volume, durasi tiap tahap, dan file untuk diunduh.
Angkanya diambil dari job nyata, bukan dikarang.

Bagiannya ada dua:

- **Object di bucket** (privat): `examples/im4/input.nii.gz`, `examples/im4/mask.nii.gz`,
  `examples/im4/uncertainty.nii.gz`. Prefix `examples/` **tidak kena lifecycle 7 hari** (aturan lifecycle hanya
  untuk `uploads/` & `results/`, lihat 5.3), jadi contohnya tidak hilang. API `GET /api/example` membuat signed GET
  URL untuk ketiganya; kalau `input.nii.gz` belum ada, API menjawab **404** `example_unavailable` dan halaman tetap
  tampil dengan pesan "Example not available yet".
- **Metadata** (angka ringkasan, durasi, info pipeline, tanggal) — tidak sensitif, di-commit sebagai
  `frontend/src/data/example.json`.

Prasyarat: file 01–10 selesai, versi app yang punya endpoint `/api/example` sudah di-deploy (07) dan frontend
terbaru sudah di Hosting (10.4).

## Langkah 12.1 — Jalankan im4 di app yang sudah di-deploy, catat job id

- **Console:** buka <https://atlas-liver-cloud.web.app> → upload `im4.nii.gz`
  (`D:\dev\03_collaboration_projects\tumour-liver-segmentation-atlas-project\modelling\test_data\im4.nii.gz`) →
  tunggu sampai status **Done**.
- **Job id** ada di URL halaman job: `https://atlas-liver-cloud.web.app/jobs/<JOB_ID>`. Catat.
- **Kenapa?** Contoh harus berasal dari pipeline cloud yang sama dengan yang dinilai (Pub/Sub → worker → bucket),
  termasuk `timings` dan `pipeline_info` yang tercatat di Firestore.
- **Cek:**
  - Halaman job menampilkan viewer, ringkasan (dengan *Mean confidence*), dan *Processing breakdown* berisi durasi
    tiap tahap.
  - Tombol **Download uncertainty map** ada (berarti `results/<JOB_ID>/uncertainty.nii.gz` dibuat worker).
  - Kerjakan 12.2–12.3 dalam **7 hari**, sebelum lifecycle menghapus `uploads/<JOB_ID>/` & `results/<JOB_ID>/`.

## Langkah 12.2 — IAM: API boleh **membaca** `examples/` (read-only)

- **Console:** ☰ → **Cloud Storage** → **Buckets** → `atlas-liver-kautsar` → tab **Permissions** → **Grant access**.
- **Isian:**
  - *New principals*: `atlas-api-sa@atlas-liver-cloud.iam.gserviceaccount.com`
  - *Role*: **Storage Object Viewer** (`roles/storage.objectViewer`)
  - Klik **+ Add IAM condition** →
    - *Title*: `api-examples-read-only`
    - *Description*: `API hanya boleh membaca object di examples/`
    - Tab **Condition editor** → tempel ekspresi CEL ini:

      ```
      resource.name.startsWith("projects/_/buckets/atlas-liver-kautsar/objects/examples/")
      ```
    - **Save** (kondisi) → **Save** (binding).
- **Kenapa?**
  - API membuat signed URL untuk object di `examples/` dan mengecek `input.nii.gz` ada atau tidak
    (`storage.objects.get`). Signed URL diotorisasi **sebagai SA penanda tangan** saat dipakai, jadi tanpa binding
    ini URL-nya akan ditolak 403 (lihat penjelasan di 2.3).
  - Binding lama **`api-uploads-results-only`** (Storage Object User untuk `uploads/` & `results/`) **tidak
    diubah**. Binding baru ini terpisah, **hanya baca** (Object Viewer: get, tanpa create/delete), dan **hanya
    untuk prefix `examples/`**. Jadi API yang menghadap internet tetap tidak bisa menimpa/menghapus contoh, apalagi
    `models/best.pt`.
  - Worker tidak perlu apa-apa: dia tidak menyentuh `examples/`.
- **Cek:** tab **Permissions** → filter `atlas-api-sa` → ada **dua** baris: Storage Object User dengan kondisi
  `api-uploads-results-only` (tetap), dan Storage Object Viewer dengan kondisi `api-examples-read-only` (baru).

<details><summary>gcloud setara</summary>

```bash
gcloud storage buckets add-iam-policy-binding gs://$BUCKET   --member="serviceAccount:atlas-api-sa@${PROJECT_ID}.iam.gserviceaccount.com"   --role=roles/storage.objectViewer   --condition='title=api-examples-read-only,expression=resource.name.startsWith("projects/_/buckets/atlas-liver-kautsar/objects/examples/")'
gcloud storage buckets get-iam-policy gs://$BUCKET
```
</details>

## Langkah 12.3 — Salin hasil job ke `examples/im4/` (Cloud Shell)

- **Console:** tombol **Activate Cloud Shell** (`>_`, kanan atas) → jalankan blok variabel di
  [README](README.md#konvensi-di-runbook-ini), lalu (ganti `<JOB_ID>` dengan job id dari 12.1):

```bash
export JOB_ID=<JOB_ID>
gcloud storage cp gs://atlas-liver-kautsar/uploads/$JOB_ID/input.nii.gz gs://atlas-liver-kautsar/examples/im4/input.nii.gz
gcloud storage cp gs://atlas-liver-kautsar/results/$JOB_ID/mask.nii.gz gs://atlas-liver-kautsar/examples/im4/mask.nii.gz
gcloud storage cp gs://atlas-liver-kautsar/results/$JOB_ID/uncertainty.nii.gz gs://atlas-liver-kautsar/examples/im4/uncertainty.nii.gz
```

- **Kenapa?** Copy di dalam bucket (server-side), tidak lewat laptop. Akun kamu (Owner) yang menyalin, bukan SA
  API — API tetap hanya bisa membaca `examples/`. Object asli di `uploads/` & `results/` tetap terhapus otomatis
  setelah 7 hari; salinan di `examples/` tidak.
- **Cek:**
  - Tiap perintah selesai tanpa error (`Copying ... Completed files 1/1`).
  - **Cloud Storage** → `atlas-liver-kautsar` → folder `examples/im4/` berisi 3 file.
  - `curl https://atlas-liver-cloud.web.app/api/example` → **200** dengan `input_url`, `mask_url`,
    `uncertainty_url` (sebelum langkah ini: **404** `{"detail":"example_unavailable"}`).

## Langkah 12.4 — Kabari Claude job id-nya, lalu redeploy Hosting

- **Lakukan:** kirim job id dari 12.1 ke Claude.
- **Claude:** mengambil `GET /api/jobs/<JOB_ID>` (publik, read-only), menyimpan field yang tidak sensitif
  (`filename`, `summary` termasuk `confidence`, `timings`, `pipeline_info`, `model_epoch`, `created_at`,
  `finished_at`, dan `source_job_id`) ke `frontend/src/data/example.json` **tanpa signed URL**, lalu commit.
  Lakukan ini sebelum job-nya kedaluwarsa (TTL Firestore ±7 hari).
- **Kamu:** setelah perubahan itu masuk, build & deploy ulang frontend (sama seperti 10.4):

```powershell
cd frontend
npm ci
npm run build
cd ..
firebase deploy --only hosting
```

- **Kenapa?** Metadata di-bundle ke frontend (file statis), jadi halaman Example tetap menampilkan angka walaupun
  API sedang 404/paused. Selama `example.json` masih placeholder (`"source_job_id": null`), halaman hanya
  menampilkan "Example not available yet" tanpa angka.
- **Cek:** buka <https://atlas-liver-cloud.web.app/example> →
  - banner "Recorded example run on <tanggal> (case im4, not seen during training)";
  - viewer dengan overlay liver & tumor, kartu ringkasan, *Processing breakdown* terbuka;
  - tombol **Download sample input (im4.nii.gz)** dengan petunjuk "Upload this file to watch the pipeline run live
    (~4 min)".
  - Halaman upload (`/`) punya tautan "Want to see a result first? View an example →".

## Langkah 12.5 — Verifikasi (Claude, read-only)

Claude hanya mengecek, tidak mengubah apa pun di GCP:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://atlas-liver-cloud.web.app/api/example   # → 200
gcloud storage ls gs://atlas-liver-kautsar/examples/im4/
# gs://atlas-liver-kautsar/examples/im4/input.nii.gz
# gs://atlas-liver-kautsar/examples/im4/mask.nii.gz
# gs://atlas-liver-kautsar/examples/im4/uncertainty.nii.gz
```

### Kalau macet

| Gejala | Kemungkinan penyebab |
|---|---|
| `/api/example` tetap **404** setelah 12.3 | Nama/prefix object salah (harus persis `examples/im4/input.nii.gz`), atau env `EXAMPLE_PREFIX` di `atlas-api` diubah dari default `examples/im4/` |
| `/api/example` **500**, log `atlas-api`: `403 ... storage.objects.get` | Binding 12.2 belum ada / ekspresi kondisi salah ketik (cek nama bucket & garis miring akhir `examples/`) |
| Viewer di `/example` gagal memuat, Network: GET `storage.googleapis.com` **403** | Sama seperti di atas: signed URL ditolak karena SA tidak punya izin baca pada object itu |
| Halaman masih "Example not available yet" walau API 200 | `example.json` belum diisi (12.4) atau Hosting belum di-deploy ulang |
