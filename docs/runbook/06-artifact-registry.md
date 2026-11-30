# 06 — Artifact Registry

**Kenapa?** Cloud Run menjalankan *container image*. Image hasil Cloud Build harus disimpan di registry yang bisa
dibaca Cloud Run — Artifact Registry adalah registry privat milik project (pengganti Container Registry). Repo di
region yang sama dengan Cloud Run (`europe-west9`) → pull image saat cold start lebih cepat dan tanpa biaya egress
antar-region.

`cloudbuild.yaml` mendorong image ke:

```
europe-west9-docker.pkg.dev/atlas-liver-cloud/atlas/atlas-api:<BUILD_ID>
europe-west9-docker.pkg.dev/atlas-liver-cloud/atlas/atlas-worker:<BUILD_ID>
```

> Di project sudah ada repo **`atlas-repo`** (kosong, dari percobaan lama). `cloudbuild.yaml` memakai nama **`atlas`**
> (substitution `_REPO`), jadi kita buat repo baru. `atlas-repo` boleh dihapus (file 11).

## Langkah 6.1 — Buat repository `atlas`

- **Console:** ☰ → **Artifact Registry** → **Repositories** → **+ Create repository**.
- **Isian:**
  - *Name*: `atlas`
  - *Format*: **Docker**
  - *Mode*: **Standard**
  - *Location type*: **Region** → `europe-west9 (Paris)`
  - *Description*: `ATLAS Liver Cloud images`
  - *Encryption*: Google-managed
  - *Immutable image tags*: off (default)
  - *Cleanup policies*: lihat 6.2 (boleh diisi sekarang atau nanti).
- **Cek:** repo `atlas` · Docker · europe-west9 muncul di daftar.

<details><summary>gcloud setara</summary>

```bash
gcloud artifacts repositories create atlas \
  --repository-format=docker --location=$REGION \
  --description="ATLAS Liver Cloud images"
gcloud artifacts repositories list --location=$REGION
```
</details>

## Langkah 6.2 — (Disarankan) Cleanup policy

Image worker berisi PyTorch (±1–2 GB). Tiap build menambah satu tag `$BUILD_ID`; tanpa pembersihan, storage
Artifact Registry (berbayar per GB-bulan di atas kuota gratis) terus naik.

- **Console:** repo `atlas` → **Edit repository** → bagian **Cleanup policies** (cek: letak persisnya) →
  **Add a cleanup policy**:
  1. *Name* `keep-recent`, *Policy type* **Conditional keep / Keep most recent versions**, *Keep count* `3`.
  2. *Name* `delete-old`, *Policy type* **Conditional delete**, *Tag state* **Any**, *Older than* `7d`.
  - Mulai dengan **Dry run** dicentang untuk melihat efeknya di log, lalu matikan dry run.
- **Kenapa?** Delete-policy menghapus image yang lebih tua dari 7 hari, keep-policy melindungi 3 versi terbaru
  (keep selalu menang atas delete) → revision Cloud Run yang aktif tidak kehilangan image-nya.
- **Cek:** tab/section Cleanup policies menampilkan dua policy.

<details><summary>gcloud setara</summary>

```bash
cat > cleanup.json <<'EOF'
[
  {"name": "keep-recent", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 3}},
  {"name": "delete-old", "action": {"type": "Delete"}, "condition": {"tagState": "ANY", "olderThan": "7d"}}
]
EOF
gcloud artifacts repositories set-cleanup-policies atlas --location=$REGION \
  --policy=cleanup.json --dry-run      # hapus --dry-run setelah yakin
```
</details>
