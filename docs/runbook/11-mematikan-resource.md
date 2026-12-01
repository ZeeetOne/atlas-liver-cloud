# 11 — Mematikan resource setelah penilaian

**Kenapa?** Arsitektur ini sebagian besar *scale to zero*, jadi saat idle biayanya kecil — tapi tidak nol:
storage image Artifact Registry (±GB), object bucket (termasuk versi noncurrent & soft delete kalau 05.2 dilewati), dan siapa pun yang
tahu URL bisa memicu inference. Setelah penilaian, matikan bertahap dari yang paling aman (reversible) sampai yang
permanen.

Urutan yang disarankan: **A** (hentikan trafik) → **B** (hapus compute & image) → **C** (data) → **D** (opsional:
project/billing).

## A. Hentikan trafik (reversible, tanpa menghapus apa pun)

| Langkah | Console | Efek |
|---|---|---|
| A1. Pause layanan | Firestore → `config/service` → `paused = true` | API menolak job baru (503) |
| A2. Lepas push worker | Pub/Sub → Subscriptions → `atlas-uploads-worker` → Edit → *Delivery type* **Pull** | Worker tidak dipanggil lagi |
| A3. Pause sweeper | Cloud Scheduler → `atlas-sweep` → ⋮ → **Pause** | Tidak ada panggilan tiap 10 menit |
| A4. Matikan Hosting (opsional) | `firebase hosting:disable` (laptop) | Situs menampilkan halaman "Site Not Found" |

A1+A2 sama dengan efek kill switch — prosedur menyalakan lagi ada di 09.5.

<details><summary>gcloud setara</summary>

```bash
gcloud pubsub subscriptions modify-push-config atlas-uploads-worker --push-endpoint=""
gcloud scheduler jobs pause atlas-sweep --location=$REGION
```
</details>

## Darurat: API diserang / tagihan naik terus setelah kill switch

Kill switch hanya menghentikan **inference** (worker). `atlas-api` tetap publik (`allUsers` invoker) dan tiap
request ke `/api/status` atau `/api/jobs/<id>` tetap memakai CPU Cloud Run + baca Firestore. API sudah memakai
cache `paused` 20 detik, header `Cache-Control: public, max-age=30` pada `/api/status`, dan menolak `job_id` tak
valid tanpa menyentuh Firestore — tetapi banjir request tetap bisa menaikkan tagihan. Kalau Billing → Reports
menunjukkan biaya masih naik setelah kill switch, lakukan dari yang paling ringan:

| Langkah | Console | Efek |
|---|---|---|
| 1. Batasi instance | Cloud Run → `atlas-api` → **Edit & deploy new revision** → *Autoscaling* → **Maximum number of instances = 1** → Deploy | Biaya CPU API terbatas satu instance (request berlebih ditolak 429/503) |
| 2. Tutup ingress | Cloud Run → `atlas-api` → tab **Networking** → *Ingress control* → **Internal** (atau **Internal and Cloud Load Balancing**) | API tidak bisa dijangkau dari internet; situs berhenti berfungsi (reversible: kembalikan ke **All**). Catatan: rewrite Firebase Hosting dihitung dari luar jaringan, jadi ingress internal juga memutus `/api/**` — itu memang tujuannya |
| 3. Hapus layanan | Cloud Run → centang `atlas-api` → **Delete** | Permanen; bisa dibuat ulang lewat Cloud Build (07) |

<details><summary>gcloud setara</summary>

```bash
gcloud run services update atlas-api --region=$REGION --max-instances=1
gcloud run services update atlas-api --region=$REGION --ingress=internal
gcloud run services delete atlas-api --region=$REGION --quiet
# kembalikan ingress:
gcloud run services update atlas-api --region=$REGION --ingress=all
```
</details>

## B. Hapus compute & image (tidak bisa di-undo, tapi bisa dibangun ulang dari repo)

| Resource | Console | Catatan |
|---|---|---|
| Cloud Run `atlas-worker`, `atlas-api` | Cloud Run → centang → **Delete** | Bisa dibuat ulang dengan Cloud Build (07). Kalau hanya ingin "tidur": cukup A, karena min instances 0 = tidak ada biaya CPU saat idle. |
| Function `atlas-killswitch` | Cloud Run → centang `atlas-killswitch` → **Delete**; lalu ☰ → **Eventarc** → **Triggers** → hapus trigger milik function itu (nama diawali `atlas-killswitch-`) bila masih ada | Dibuat lewat "Write a function" → wujudnya service Cloud Run + trigger Eventarc |
| Cloud Scheduler `atlas-sweep` | Cloud Scheduler → ⋮ → **Delete** | |
| Subscriptions `atlas-uploads-worker`, `atlas-uploads-dlq-api` | Pub/Sub → Subscriptions → **Delete** | Hapus subscription dulu, baru topic |
| Topics `atlas-uploads`, `atlas-uploads-dlq`, `atlas-budget` | Pub/Sub → Topics → **Delete** | Hapus notification bucket juga (C3) |
| Artifact Registry `atlas` (dan `atlas-repo` lama) | Artifact Registry → centang repo → **Delete** | Biaya storage image terbesar setelah idle |
| Cloud Build trigger `atlas-deploy` | Cloud Build → Triggers → ⋮ → **Delete** | Koneksi GitHub: Cloud Build → Repositories; uninstall app di GitHub → Settings → Applications bila perlu |
| Budget | Billing → Budgets & alerts → hapus (atau biarkan sebagai alarm — gratis) | |

<details><summary>gcloud setara</summary>

```bash
gcloud run services delete atlas-worker --region=$REGION --quiet
gcloud run services delete atlas-api --region=$REGION --quiet
gcloud run services delete atlas-killswitch --region=$REGION --quiet
gcloud eventarc triggers list --location=$REGION            # cari trigger atlas-killswitch-...
gcloud eventarc triggers delete <NAMA_TRIGGER> --location=$REGION --quiet
gcloud scheduler jobs delete atlas-sweep --location=$REGION --quiet
gcloud pubsub subscriptions delete atlas-uploads-worker atlas-uploads-dlq-api
gcloud pubsub topics delete atlas-uploads atlas-uploads-dlq atlas-budget
gcloud artifacts repositories delete atlas --location=$REGION --quiet
gcloud artifacts repositories delete atlas-repo --location=$REGION --quiet
```
</details>

## C. Data

| Langkah | Console | Catatan |
|---|---|---|
| C1. Upload & hasil | Tidak perlu apa-apa: lifecycle menghapusnya permanen setelah ±7 hari (asal 05.2 sudah dijalankan; kalau versioning/soft delete masih ON, sisa versi bisa bertahan lebih lama). Kalau mau segera: Cloud Storage → bucket → folder `uploads/`, `results/` → **Delete** (Console menghapus versi live; cek tab versi/soft-deleted object bila versioning pernah ON) | Data medis: lebih cepat dihapus lebih baik. Object yang sudah masuk soft delete tetap ditahan sampai masanya habis |
| C2. Model `models/best.pt` | **Simpan** kalau mungkin dipakai lagi (biaya ±beberapa ratus MB, sangat kecil). Hapus hanya bila yakin; sumber asli ada di Google Drive | |
| C3. Notification bucket | Cloud Shell: lihat blok di bawah | Tidak ada di Console |
| C4. Firestore | Dokumen `jobs` terhapus sendiri oleh TTL. Database `atlas-db` (dipakai aplikasi): Firestore → pilih `atlas-db` → **Delete database**. Jangan hapus sebelum demo/laporan selesai | **Permanen, tidak bisa dibatalkan**: semua job, counter, dan `config/service` hilang; index & TTL harus dibuat ulang (file 03) |
| C5. Bucket seluruhnya | Cloud Storage → centang bucket → **Delete** | **Permanen** (kalau soft delete masih aktif, bucket bisa dipulihkan selama masa itu); hapus hanya bila semua isi tidak dibutuhkan |
| C6. Service account | IAM & Admin → Service Accounts → hapus `atlas-*-sa`, `atlas-pubsub-invoker`, `atlas-run-sa` (lama) | SA yang dihapus bisa di-*undelete* dalam 30 hari (cek) |

<details><summary>gcloud setara</summary>

```bash
gcloud storage buckets notifications list gs://$BUCKET
gcloud storage buckets notifications delete gs://$BUCKET      # hapus semua konfigurasi notifikasi bucket
# --all-versions: ikut hapus versi noncurrent (sisa masa versioning ON). Object yang sudah di soft delete
# tetap ditahan sampai retensinya habis (lihat: gcloud storage ls --soft-deleted gs://$BUCKET/**)
gcloud storage rm -r --all-versions gs://$BUCKET/uploads/ gs://$BUCKET/results/
# IRREVERSIBLE: menghapus seluruh database atlas-db beserta datanya. Jalankan hanya bila yakin.
gcloud firestore databases delete --database=atlas-db
```
</details>

## D. Level project (pilih salah satu, atau tidak sama sekali)

| Opsi | Console | Reversible? |
|---|---|---|
| **Putus billing** project | Billing → *Account management* → baris `atlas-liver-cloud` → ⋮ → **Disable billing** / *Change billing* | **Ya**, bisa dihubungkan lagi. Tapi layanan berbayar langsung berhenti dan sebagian resource bisa dihapus Google bila billing lama tidak aktif (cek: kebijakan terbaru). |
| **Hapus project** | IAM & Admin → **Settings** → **Shut down** → ketik project ID | **30 hari** masa pemulihan (*Restore* dari Resource Manager), setelah itu **permanen** — semua resource, data, dan project ID `atlas-liver-cloud` tidak bisa dipakai lagi. |

> Jangan pilih D sebelum nilai keluar dan semua bahan laporan (screenshot, log, angka biaya) sudah disimpan.
> Firebase Hosting ikut hilang bila project dihapus.

<details><summary>gcloud setara</summary>

```bash
gcloud billing projects unlink $PROJECT_ID     # putus billing (reversible)
gcloud projects delete $PROJECT_ID             # shut down project (30 hari bisa di-restore)
```
</details>

## Cek akhir

- **Billing → Reports**, filter project `atlas-liver-cloud`, beberapa hari setelahnya: biaya harian ≈ Rp 0.
- **Cloud Run**, **Artifact Registry**, **Cloud Scheduler**, **Pub/Sub**: daftar kosong (sesuai yang dihapus).
