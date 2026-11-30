# 04 — Pub/Sub topic

Di file ini kita hanya membuat **topic**. Subscription untuk worker & DLQ dibuat di file 07, karena butuh URL Cloud Run
yang baru ada setelah deploy.

| Topic | Publisher | Subscriber |
|---|---|---|
| `atlas-uploads` | GCS bucket notification (`OBJECT_FINALIZE`, prefix `uploads/`) | push → `atlas-worker /pubsub/push` |
| `atlas-uploads-dlq` | Pub/Sub sendiri (dead-lettering dari subscription worker) | push → `atlas-api /internal/dlq` |
| `atlas-budget` | Cloud Billing budget | Eventarc trigger → function `atlas-killswitch` |

**Kenapa Pub/Sub?** Upload dan inference jadi **terpisah (decoupled)**: bucket cukup "mengumumkan" ada file baru,
tidak perlu tahu siapa yang memproses. Pub/Sub menyimpan pesan sampai di-ack, sehingga kalau worker sedang penuh
atau error, pesan otomatis di-retry → Pub/Sub berfungsi sebagai antrean tanpa server tambahan.

## Langkah 4.1 — Buat 3 topic

- **Console:** ☰ → **Pub/Sub** → **Topics** → **+ Create topic**.
- **Isian** (ulangi 3×):
  - *Topic ID*: `atlas-uploads`, lalu `atlas-uploads-dlq`, lalu `atlas-budget`.
  - **Hapus centang "Add a default subscription"** — subscription default bertipe *pull* yang tidak dibaca siapa pun
    hanya menumpuk pesan.
  - *Use a schema*: tidak. *Set message retention duration* (retensi di level topic): tidak.
  - *Encryption*: Google-managed key.
  - (cek: jika ada opsi *Message storage policy*/region, boleh dibatasi ke `europe-west9`; tidak wajib.)
- **Kenapa topic DLQ terpisah?** Pesan yang gagal berulang kali (mis. bug di worker) dipindahkan ke topic lain supaya
  tidak di-retry selamanya dan bisa ditangani terpisah (API menandai job `failed`).
- **Cek:** daftar Topics menampilkan ketiga topic dengan nama lengkap
  `projects/atlas-liver-cloud/topics/<nama>`.

<details><summary>gcloud setara</summary>

```bash
gcloud pubsub topics create atlas-uploads
gcloud pubsub topics create atlas-uploads-dlq
gcloud pubsub topics create atlas-budget
gcloud pubsub topics list
```
</details>

Lanjut ke 05: menghubungkan bucket ke topic `atlas-uploads`.
