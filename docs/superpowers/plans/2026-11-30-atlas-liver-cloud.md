# ATLAS Liver Cloud Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Layanan publik di GCP untuk segmentasi liver + tumor MRI 3D: upload `.nii.gz` → pipeline async (GCS → Pub/Sub → Cloud Run worker CPU) → viewer NiiVue 3D + download mask.

**Architecture:** Python monorepo `backend/` berisi 3 package: `atlas_seg` (ML murni, tanpa cloud), `atlas_cloud` (adapter Firestore/GCS/auth + fake in-memory untuk test), dan dua service FastAPI `atlas_api` (ringan, tanpa torch) & `atlas_worker` (PyTorch CPU). `functions/killswitch/` adalah Cloud Run function budget. `frontend/` React + Vite + TS + NiiVue di Firebase Hosting. Semua resource GCP dibuat **user** lewat Console mengikuti `docs/runbook/`.

**Tech Stack:** Python 3.12 (uv), PyTorch CPU (versi stabil terbaru), numpy, scipy, SimpleITK, FastAPI, pydantic-settings, google-cloud-firestore/storage/pubsub, pytest; React 18 + Vite + TypeScript + @niivue/niivue + vitest; Cloud Run, Cloud Storage, Pub/Sub, Firestore, Cloud Scheduler, Cloud Build, Artifact Registry, Cloud Billing budget, Firebase Hosting.

**Spec:** `docs/superpowers/specs/2026-11-27-atlas-liver-cloud-design.md` (+ kontrak model di `CLAUDE.md`).

## Global Constraints

- Region semua resource: `europe-west9`. Project `atlas-liver-cloud`. Bucket `atlas-liver-kautsar` (private).
- Model: `MODEL_GCS_URI=gs://atlas-liver-kautsar/models/best.pt`; `ResSEMABUNet3D(in_channels=1, num_classes=3)`, features `(32, 64, 128, 256)`, bottleneck 512, reduction 6; `load_state_dict(strict=True)`.
- Preprocessing: SimpleITK → `(z,y,x)`, spacing dibalik; crop bbox non-zero; resample ke `TARGET_SPACING = [3.0, 1.0416667, 1.0416667]` dengan `scipy.ndimage.zoom(order=3, mode="nearest")`, `new_shape = round(shape * old_spacing / new_spacing)`; z-score `(x - mean) / (std + 1e-8)`.
- Inference: patch dari checkpoint (`[48, 192, 224]`), overlap 0.5, step `max(1, int(p*0.5))`, Gaussian sigma = patch/8 dinormalisasi ke max lalu clip min 1e-3, softmax, pad volume kecil dengan 0, fp16 autocast hanya CUDA.
- Postprocess: zoom probabilitas per kelas `order=1, mode="nearest"` ke shape crop (+ fit potong/pad edge) → argmax uint8 → paste ke shape asli → `CopyInformation(input)`. Label 0 bg, 1 liver, 2 tumor.
- Summary: volume (mL) = jumlah voxel × prod(spacing asli) / 1000; `tumor_burden_pct = tumor / (liver + tumor) × 100` (0 jika liver+tumor = 0).
- Batas: upload ≤ 200 MB, ekstensi `.nii` / `.nii.gz` (case-insensitive); `DAILY_JOB_QUOTA=10`; `MAX_ACTIVE_JOBS=4` (queued+running); worker 4 vCPU / 16Gi, concurrency 1, max instances 2, timeout 900 s; api max instances 3; data & job kedaluwarsa 7 hari.
- Status job: `awaiting_upload | queued | running | done | failed`; stage: `downloading | preprocessing | inference | postprocessing | uploading`.
- Path GCS: `uploads/{job_id}/input.nii.gz` atau `uploads/{job_id}/input.nii`; `results/{job_id}/mask.nii.gz`.
- Semua konfigurasi via env var; tidak ada hardcode project/bucket di kode (kecuali default di `.env.example` dan runbook).
- Jangan commit `*.pt`, `*.nii*`, kredensial, `CLAUDE.md`. Commit tiap task tanpa atribusi AI. Claude **tidak** menjalankan perintah yang mengubah resource GCP — itu bagian user via runbook.
- Teks UI dalam bahasa Indonesia; disclaimer "Bukan untuk diagnosis klinis" selalu terlihat.

## Workflow GitHub (keputusan user)

- Repo private `ZeeetOne/atlas-liver-cloud`. Satu **issue** per task (judul `Task N: <nama>`, isi = ringkasan + link ke bagian plan).
- Tiap task dikerjakan di branch `task/NN-<slug>` dari `main` terbaru, lalu buka **PR** dengan body `Closes #<issue>`,
  ringkasan perubahan, dan output test.
- Subagent reviewer menulis review di PR (`gh pr review --comment`; approve tidak bisa untuk PR sendiri).
  Temuan diperbaiki di branch yang sama sebelum merge.
- Merge oleh Claude secara otomatis (`gh pr merge --squash --delete-branch`) setelah review lolos **dan** CI hijau.
- Task 1 menambahkan GitHub Actions `.github/workflows/ci.yml` (job `backend`: `uv sync --all-extras` + `pytest`;
  test yang butuh model/ref repo otomatis skip). Task 10 menambahkan job `frontend` (`npm ci`, `npm test`, `npm run build`).
- Commit/PR tanpa atribusi AI.

## Review Focus

1. **Volume seluruhnya nol / tidak ada voxel non-zero** → job `failed` dengan pesan "Volume kosong", bukan crash `argwhere.min()` (test di Task 3).
2. **File rusak, bukan NIfTI, atau bukan 3D (2D / 4D)** → job `failed` dengan pesan jelas, pesan Pub/Sub di-ack, tidak di-retry (test di Task 3 & Task 7).
3. **Pub/Sub mengirim pesan yang sama dua kali** (redelivery saat job `running`/`done`) → tidak diproses ulang, respons 2xx (test di Task 7).
4. **Volume setelah resample lebih kecil dari patch di salah satu sumbu** → di-pad, hasil shape tetap sama dengan input (test di Task 2).
5. **User menutup tab sebelum upload selesai / tidak pernah upload** → job `awaiting_upload` di-expire sweeper setelah 30 menit dan tidak dihitung sebagai aktif selamanya (test di Task 6).

---

## Fase 1 — Inti ML (lokal, tanpa cloud)

### Task 1: Scaffold backend + definisi model + loader checkpoint

**Files:**
- Create: `backend/pyproject.toml`, `backend/.python-version` (`3.12`), `backend/src/atlas_seg/__init__.py`, `backend/src/atlas_seg/model.py`, `backend/src/atlas_seg/checkpoint.py`, `backend/src/atlas_seg/errors.py`, `backend/tests/conftest.py`, `backend/tests/test_model.py`, `backend/.env.example`
- Modify: `.gitignore` (tambah `backend/.venv/`, `models/`, `.env`, `node_modules/`, `dist/`)
- Create: `.github/workflows/ci.yml` (job `backend`, trigger `pull_request` + `push` ke `main`)

**Interfaces:**
- Produces:
  - `atlas_seg.model.ResSEMABUNet3D(in_channels=1, num_classes=3, features=(32,64,128,256), bottleneck=512, reduction=6)` — nama atribut & urutan modul identik dengan `modelling/model_rmau.py` referensi (`enc`, `pool`, `bottleneck`, `up`, `dec`, `final_mab`, `head`; kelas `ResSeBlock3D`, `Channel_Attention`, `Spatial_Attention`, `MAB3D`).
  - `atlas_seg.checkpoint.detect_arch(state_dict: Mapping[str, Tensor]) -> Literal["resmab", "unet"]`
  - `atlas_seg.checkpoint.LoadedModel` (dataclass): `model: nn.Module` (eval, di device), `patch: tuple[int,int,int]`, `epoch: int | None`, `arch: str`
  - `atlas_seg.checkpoint.load_model(path: Path, device: torch.device) -> LoadedModel` — `torch.load(map_location="cpu", weights_only=True)`; raise `UnsupportedCheckpointError` jika arch bukan `resmab`.
  - `atlas_seg.errors`: `AtlasSegError(Exception)`, `UnsupportedCheckpointError`, `InvalidInputError` (pesan berbahasa Indonesia, aman ditampilkan ke user).
- Fixture pytest (di `conftest.py`): `model_path` dari env `ATLAS_MODEL_PATH` (default `../models/best.pt`), `ref_repo` dari env `ATLAS_REF_REPO`; test yang butuh file itu di-`skip` jika tidak ada.

- [ ] **Step 1:** `pyproject.toml` dengan uv: package `src/` layout (atlas_seg, atlas_cloud, atlas_api, atlas_worker), extras `ml` (torch CPU via index `https://download.pytorch.org/whl/cpu`, numpy, scipy, SimpleITK), `cloud` (google-cloud-firestore, google-cloud-storage, google-auth, pydantic-settings), `api` (fastapi, uvicorn), dev group (pytest, httpx, ruff). Jalankan `uv sync --all-extras` di `backend/`. Expected: sukses, `uv run python -c "import torch; print(torch.__version__)"` mencetak versi CPU.
- [ ] **Step 2:** User/Claude download model untuk dev: `gcloud storage cp gs://atlas-liver-kautsar/models/best.pt models/best.pt` (read-only, boleh dijalankan Claude). Expected: file 65 MB di `models/` (ignored).
- [ ] **Step 3: Tulis test gagal** di `tests/test_model.py`:
  - `test_resmab_forward_shape`: input `torch.zeros(1,1,48,192,224)` → output shape `(1,3,48,192,224)` (pakai `torch.no_grad()`).
  - `test_detect_arch`: `{"enc.0.x": ..}` → `"resmab"`, `{"final_mab.x": ..}` → `"resmab"`, `{"encoder.0.x": ..}` → `"unet"`.
  - `test_load_best_checkpoint_strict` (skip tanpa model): `load_model(model_path, cpu)` → `arch == "resmab"`, `patch == (48,192,224)`, `isinstance(epoch, int)`.
  - `test_unet_checkpoint_rejected`: state_dict palsu dengan key `encoder.` disimpan ke `tmp_path` → `UnsupportedCheckpointError`.
- [ ] **Step 4:** `uv run pytest tests/test_model.py -v` → FAIL (module tidak ada).
- [ ] **Step 5:** Tulis ulang `model.py` dari pemahaman `model_rmau.py` referensi (struktur identik, boleh tambah docstring/type hint); implement `checkpoint.py` & `errors.py`.
- [ ] **Step 6:** `uv run pytest tests/test_model.py -v` → PASS (termasuk strict load, tidak di-skip di mesin dev).
- [ ] **Step 7:** Commit `feat: add ResSEMABUNet3D model and checkpoint loader`.

### Task 2: Preprocessing, sliding window, postprocessing

**Files:**
- Create: `backend/src/atlas_seg/preprocess.py`, `backend/src/atlas_seg/inference.py`, `backend/src/atlas_seg/postprocess.py`, `backend/tests/test_preprocess.py`, `backend/tests/test_inference.py`

**Interfaces:**
- Consumes: `LoadedModel` (Task 1).
- Produces:
  - `preprocess.TARGET_SPACING: np.ndarray` = `[3.0, 1.0416667, 1.0416667]`
  - `preprocess.read_nifti(path: Path) -> tuple[sitk.Image, np.ndarray, np.ndarray]` → (image, array float32 `(z,y,x)`, spacing `(z,y,x)`); raise `InvalidInputError` jika gagal dibaca atau `image.GetDimension() != 3`.
  - `preprocess.nonzero_bbox(arr: np.ndarray) -> tuple[slice, slice, slice]`; raise `InvalidInputError("Volume kosong ...")` jika tidak ada voxel non-zero.
  - `preprocess.resample_image(arr, old_spacing, new_spacing) -> np.ndarray` (order 3, float32)
  - `preprocess.zscore(arr) -> np.ndarray`
  - `inference.gaussian_map(patch: tuple[int,int,int], sigma_scale: float = 1/8) -> np.ndarray`
  - `inference.window_starts(dim: int, p: int, step: int) -> list[int]`
  - `inference.sliding_window(model: nn.Module, vol: np.ndarray, patch, device, overlap=0.5, n_classes=3, on_progress: Callable[[float], None] | None = None) -> np.ndarray` → prob `(n_classes, *vol.shape)`; `on_progress(done/total)` dipanggil per patch.
  - `postprocess.probs_to_labels(prob: np.ndarray, target_shape: tuple[int,int,int]) -> np.ndarray` (uint8)
  - `postprocess.paste(labels: np.ndarray, bbox, full_shape) -> np.ndarray`

- [ ] **Step 1: Tulis test gagal:**
  - `test_read_nifti_reverses_spacing`: tulis `sitk.Image` 3D dengan spacing `(0.8, 0.9, 2.5)` (x,y,z) ke `tmp_path/a.nii.gz` → spacing hasil `[2.5, 0.9, 0.8]`, array shape `(z,y,x)`.
  - `test_read_nifti_rejects_2d` dan `test_read_nifti_rejects_garbage` (file berisi bytes acak) → `InvalidInputError`.
  - `test_nonzero_bbox` (blok non-zero di `[2:5, 3:7, 1:4]`) dan `test_nonzero_bbox_empty_raises`.
  - `test_resample_shape`: shape `(10, 100, 100)` spacing `[3.0, 0.78125, 0.78125]` → shape `(10, 75, 75)`.
  - `test_zscore`: mean ≈ 0, std ≈ 1.
  - `test_gaussian_map`: max == 1.0, min ≥ 1e-3, nilai tengah > nilai sudut.
  - `test_window_starts`: `(100, 48, 24)` → `[0, 24, 48, 52]`; `(40, 48, 24)` → `[0]`.
  - `test_sliding_window_small_volume_padded`: model dummy `nn.Conv3d(1,3,1)`, vol `(20, 50, 60)`, patch `(48,192,224)` → prob shape `(3,20,50,60)`, jumlah per voxel ≈ 1, `on_progress` terakhir == 1.0.
  - `test_probs_to_labels_and_paste`: prob kelas 2 dominan di satu blok → label 2 di blok itu setelah resize; paste ke shape penuh menaruh label di bbox, nol di luar.
- [ ] **Step 2:** `uv run pytest tests/test_preprocess.py tests/test_inference.py -v` → FAIL.
- [ ] **Step 3:** Implement ketiga modul sesuai Global Constraints (tulis ulang, jangan copy referensi).
- [ ] **Step 4:** Test yang sama → PASS.
- [ ] **Step 5:** Commit `feat: add preprocessing, sliding window and postprocessing`.

### Task 3: Pipeline `segment`, summary, CLI, regression test, ukur waktu CPU

**Files:**
- Create: `backend/src/atlas_seg/pipeline.py`, `backend/src/atlas_seg/predict.py` (CLI `python -m atlas_seg.predict`), `backend/tests/test_pipeline.py`, `backend/tests/test_regression.py`, `docs/notes/cpu-benchmark.md`

**Interfaces:**
- Consumes: Task 1–2.
- Produces:
  - `pipeline.Summary` (dataclass, `to_dict()`): `liver_ml: float, tumor_ml: float, tumor_burden_pct: float, shape: list[int], spacing: list[float]` (shape & spacing asli `(z,y,x)`).
  - `pipeline.compute_summary(labels: np.ndarray, spacing_zyx: np.ndarray) -> Summary`
  - `pipeline.Stage = Literal["preprocessing", "inference", "postprocessing"]`
  - `pipeline.segment(image_path: Path, loaded: LoadedModel, device: torch.device, on_stage: Callable[[Stage], None] | None = None, on_progress: Callable[[float], None] | None = None) -> tuple[sitk.Image, Summary]` — mask image sudah `CopyInformation`.
  - CLI: `python -m atlas_seg.predict IN OUT --model PATH [--device cpu|cuda] [--threads N]` mencetak summary JSON dan durasi tiap stage.

- [ ] **Step 1: Tulis test gagal:**
  - `test_compute_summary`: labels dengan 1000 voxel liver, 250 voxel tumor, spacing `[2.0, 1.0, 1.0]` → `liver_ml == 2.0`, `tumor_ml == 0.5`, `tumor_burden_pct == 20.0`; semua nol → burden 0.0.
  - `test_segment_empty_volume_raises`: NIfTI semua nol → `InvalidInputError`.
  - `test_segment_copies_geometry`: model dummy (`LoadedModel` dengan `nn.Conv3d(1,3,1)`, patch kecil `(16,32,32)`), input sintetis dengan origin/direction non-default → mask punya size, spacing, origin, direction identik dengan input, dtype uint8.
  - `test_regression_im4` (skip tanpa model/ref repo): `segment(ref_repo/"modelling/test_data/im4.nii.gz", load_model(best.pt), cpu)` vs `ref_repo/"pred/resmab/im4.nii.gz"` → Dice label 1 ≥ 0.999 dan label 2 ≥ 0.99, shape sama.
- [ ] **Step 2:** `uv run pytest tests/test_pipeline.py tests/test_regression.py -v` → FAIL.
- [ ] **Step 3:** Implement `pipeline.py` dan `predict.py`.
- [ ] **Step 4:** Test yang sama → PASS (regression tidak boleh di-skip di mesin dev).
- [ ] **Step 5: Ukur waktu CPU** setara Cloud Run 4 vCPU: `uv run python -m atlas_seg.predict <ref>/modelling/test_data/im4.nii.gz %TEMP%/im4_pred.nii.gz --model ../models/best.pt --device cpu --threads 4`. Catat durasi tiap stage + peak RAM di `docs/notes/cpu-benchmark.md`. **Gate:** jika total > 7 menit, berhenti dan laporkan ke user sebelum lanjut Fase 2 (opsi di spec: batasi ukuran volume, atau Cloud Tasks).
- [ ] **Step 6:** Commit `feat: add segmentation pipeline, CLI and regression test`.

## Fase 2 — Service cloud

### Task 4: `atlas_cloud` — settings, path, job store, blob store, auth

**Files:**
- Create: `backend/src/atlas_cloud/{__init__,settings,paths,jobs,storage,model_fetch,auth,deps}.py`, `backend/tests/test_paths.py`, `backend/tests/test_jobs_inmemory.py`, `backend/tests/test_model_fetch.py`

**Interfaces:**
- Produces:
  - `settings.Settings` (pydantic-settings, dari env): `gcp_project: str`, `gcs_bucket: str`, `model_gcs_uri: str = ""`, `daily_job_quota: int = 10`, `max_active_jobs: int = 4`, `max_upload_bytes: int = 200*1024*1024`, `job_ttl_days: int = 7`, `allowed_origins: list[str] = []`, `signing_sa_email: str = ""`, `push_auth_audience: str = ""`, `push_auth_emails: list[str] = []`, `use_fakes: bool = False`. `get_settings()` di-cache.
  - `paths.upload_path(job_id: str, ext: Literal[".nii", ".nii.gz"]) -> str`, `paths.result_path(job_id) -> str`, `paths.parse_upload_path(object_name: str) -> tuple[str, str] | None`, `paths.normalize_ext(filename: str) -> str | None` (case-insensitive).
  - `jobs.JobStatus` (StrEnum), `jobs.Job` (pydantic): `id, status, stage, progress, filename, size_bytes, input_path, mask_path, summary: dict | None, error: str | None, attempts: int, model_epoch, created_at, started_at, finished_at, expire_at`.
  - `jobs.JobStore` (Protocol): `create(job: Job) -> None`, `get(job_id) -> Job | None`, `update(job_id, **fields) -> None`, `try_claim(job_id) -> Job | None` (atomik: hanya dari `awaiting_upload`/`queued` → `running`, `attempts += 1`, set `started_at`; else None), `mark_queued(job_id) -> bool` (hanya dari `awaiting_upload`), `count_active() -> int`, `reserve_daily_slot(day: str, limit: int) -> bool` (atomik increment `counters/{day}`), `is_paused() -> bool` (`config/service.paused`), `find_stale(running_older_than: timedelta, awaiting_older_than: timedelta, now: datetime) -> list[Job]`.
  - Implementasi `jobs.InMemoryJobStore`, `jobs.FirestoreJobStore` (koleksi `jobs`, `counters`, `config`; `try_claim`/`reserve_daily_slot` pakai transaksi).
  - `storage.BlobStore` (Protocol): `signed_put_url(path, content_type, expires: timedelta) -> str`, `signed_get_url(path, expires) -> str`, `exists(path) -> bool`, `size(path) -> int | None`, `download(path, dest: Path) -> None`, `upload(src: Path, path, content_type) -> None`. Implementasi `GcsBlobStore` (signing via IAM `signBlob` memakai `signing_sa_email` + access token ADC) dan `LocalBlobStore(root: Path)` (URL `file://`, untuk test).
  - `model_fetch.fetch_model(uri: str, cache_dir: Path) -> Path` (terima `gs://` atau path lokal).
  - `auth.verify_push_token(authorization: str | None, audience: str, allowed_emails: list[str]) -> None` → raise `PermissionError` jika token OIDC Google tidak valid / email tidak diizinkan (pakai `google.oauth2.id_token.verify_oauth2_token`).
  - `deps.build_stores(settings) -> tuple[JobStore, BlobStore]` (fakes jika `use_fakes`).

- [ ] **Step 1: Tulis test gagal:** `parse_upload_path("uploads/abc/input.nii.gz") == ("abc", ".nii.gz")`, `parse_upload_path("results/abc/mask.nii.gz") is None`, `normalize_ext("Scan.NII.GZ") == ".nii.gz"`, `normalize_ext("x.zip") is None`; InMemoryJobStore: `try_claim` kedua kali → None, `mark_queued` dari `running` → False, `reserve_daily_slot` ke-11 dengan limit 10 → False, `count_active` hanya menghitung queued+running, `find_stale` mengembalikan job `awaiting_upload` berumur 31 menit dan `running` 21 menit saja; `fetch_model` path lokal → path yang sama.
- [ ] **Step 2:** `uv run pytest tests/test_paths.py tests/test_jobs_inmemory.py tests/test_model_fetch.py -v` → FAIL.
- [ ] **Step 3:** Implement. `FirestoreJobStore` & `GcsBlobStore` tidak di-unit-test (diverifikasi di Task 12).
- [ ] **Step 4:** Test → PASS.
- [ ] **Step 5:** Commit `feat: add cloud adapters for jobs and storage`.

### Task 5: `atlas_api` — endpoint publik

**Files:**
- Create: `backend/src/atlas_api/{__init__,main,routes_jobs,ratelimit}.py`, `backend/tests/test_api_jobs.py`

**Interfaces:**
- Consumes: Task 4.
- Produces (HTTP, semua di bawah `/api`):
  - `POST /api/jobs` body `{filename: str, size_bytes: int}` → 201 `{job_id, upload_url, upload_method: "PUT", upload_headers: {"Content-Type": "application/octet-stream"}, expires_in: 900}`. Urutan cek: paused → 503 `{"detail": "service_paused"}`; ekstensi → 400 `invalid_extension`; ukuran > max → 413 `file_too_large`; rate limit per IP (10 req/menit, in-memory) → 429 `rate_limited`; `count_active() >= max_active_jobs` → 503 `busy`; `reserve_daily_slot` gagal → 429 `daily_quota_reached`. Job baru: `expire_at = created_at + job_ttl_days`.
  - `POST /api/jobs/{id}/uploaded` → cek object ada & ukuran ≤ max → `mark_queued` → 200 `{status}`; object tidak ada → 409 `upload_missing`; 404 jika job tidak ada.
  - `GET /api/jobs/{id}` → 200 `{job_id, status, stage, progress, filename, summary, error, created_at, finished_at, input_url?, mask_url?}` (URL signed 1 jam hanya saat `done`); 404 jika tidak ada.
  - `GET /api/status` → `{paused: bool}`; `GET /api/healthz` → `{ok: true}`.
  - `main.create_app(settings: Settings | None = None, jobs: JobStore | None = None, blobs: BlobStore | None = None) -> FastAPI`; CORS dari `allowed_origins`.

- [ ] **Step 1: Tulis test gagal** (TestClient + InMemoryJobStore + LocalBlobStore): create sukses (201, job `awaiting_upload`, upload_url ada); setiap jalur error di atas memberi status & `detail` persis seperti tertulis; `uploaded` sebelum object ada → 409, sesudah (tulis file ke LocalBlobStore) → `queued`; GET job `done` menyertakan `mask_url`, job `running` tidak; GET id tak dikenal → 404.
- [ ] **Step 2:** `uv run pytest tests/test_api_jobs.py -v` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Test → PASS.
- [ ] **Step 5:** Commit `feat: add public job API`.

### Task 6: `atlas_api` — endpoint internal (DLQ & sweeper)

**Files:**
- Create: `backend/src/atlas_api/routes_internal.py`, `backend/tests/test_api_internal.py`

**Interfaces:**
- Consumes: `auth.verify_push_token`, `JobStore.find_stale`, `paths.parse_upload_path`.
- Produces:
  - `POST /internal/dlq` (body format Pub/Sub push; atribut `objectId`) → job terkait `failed` dengan `error="Gagal diproses setelah beberapa kali percobaan"` (jika belum `done`); selalu 204 untuk pesan valid supaya tidak di-retry.
  - `POST /internal/sweep` → job `running` > 20 menit → `failed` (`"Proses melebihi batas waktu"`); `awaiting_upload` > 30 menit → `failed` (`"Upload tidak diselesaikan"`); response `{expired: int}`.
  - Kedua endpoint wajib `Authorization: Bearer <OIDC>` → 401 jika `verify_push_token` gagal. Di test, `verify_push_token` di-override lewat dependency FastAPI.

- [ ] **Step 1: Tulis test gagal:** tanpa header → 401; DLQ untuk job `running` → `failed`, untuk job `done` → tetap `done`; sweep dengan job `awaiting_upload` umur 31 menit + `running` umur 21 menit + `running` umur 5 menit → hanya dua pertama `failed`, response `{"expired": 2}`, dan `count_active()` turun.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: add DLQ handler and stale job sweeper`.

### Task 7: `atlas_worker` — push handler & job runner

**Files:**
- Create: `backend/src/atlas_worker/{__init__,main,runner}.py`, `backend/tests/test_worker.py`

**Interfaces:**
- Consumes: `atlas_seg.pipeline.segment`, `atlas_seg.checkpoint.load_model`, `atlas_cloud.*`.
- Produces:
  - `runner.run_job(job_id: str, ext: str, jobs: JobStore, blobs: BlobStore, loaded: LoadedModel, device, workdir: Path) -> None`: `try_claim` → None berarti return (duplikat); stage `downloading` → `preprocessing` → `inference` (progress di-update tiap kenaikan ≥ 0.1) → `postprocessing` → `uploading` → `done` dengan `summary`, `mask_path`, `finished_at`, `model_epoch`. `InvalidInputError` → `failed` dengan pesan error itu; exception lain → `failed` dengan `"Terjadi kesalahan internal"` + log stack trace. Tidak pernah re-raise. File sementara dihapus.
  - `main.create_app(...)`: lifespan memuat model sekali (`fetch_model` → `load_model`, `torch.set_num_threads(os.cpu_count())`); `POST /pubsub/push` → verifikasi OIDC → abaikan (204) event selain `OBJECT_FINALIZE` atau path bukan upload → `run_job` sinkron → 204. `GET /healthz`.

- [ ] **Step 1: Tulis test gagal** (pipeline di-monkeypatch untuk kasus cepat; satu test memakai model dummy nyata):
  - `test_push_processes_job`: job `queued` + file di LocalBlobStore → setelah push: `done`, `results/{id}/mask.nii.gz` ada, summary terisi.
  - `test_duplicate_push_is_noop`: job sudah `running`/`done` → 204, pipeline tidak dipanggil.
  - `test_invalid_input_marks_failed`: pipeline raise `InvalidInputError("Volume kosong")` → `failed`, error persis itu, respons 204.
  - `test_unexpected_error_marks_failed`: pipeline raise `RuntimeError` → `failed`, error `"Terjadi kesalahan internal"`, respons 204.
  - `test_ignores_non_upload_objects`: objectId `results/x/mask.nii.gz` → 204, tidak ada perubahan.
  - `test_push_requires_auth` → 401.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: add inference worker`.

### Task 8: Container images + Cloud Build

**Files:**
- Create: `backend/Dockerfile.api`, `backend/Dockerfile.worker`, `backend/.dockerignore`, `cloudbuild.yaml`

**Interfaces:**
- Produces: image `europe-west9-docker.pkg.dev/atlas-liver-cloud/atlas/atlas-api:$SHORT_SHA` dan `.../atlas-worker:$SHORT_SHA`; keduanya listen `$PORT` (default 8080) via uvicorn. Image api tidak berisi torch (install extras `cloud,api`); worker install `ml,cloud,api` dengan torch CPU wheel. Base `python:3.12-slim`, non-root user.
- `cloudbuild.yaml`: step `pytest` (tanpa test yang butuh model/ref repo) → build 2 image → push → `gcloud run deploy` api & worker (region `europe-west9`, flag resource sesuai Global Constraints, `--no-allow-unauthenticated` untuk worker, service account `atlas-api-sa` / `atlas-worker-sa`). Substitution `_REGION`, `_REPO`, `_BUCKET`.

- [ ] **Step 1:** `docker build -f backend/Dockerfile.api -t atlas-api backend` dan `docker build -f backend/Dockerfile.worker -t atlas-worker backend` → sukses; catat ukuran image (`docker images`), worker target < 2.5 GB.
- [ ] **Step 2:** `docker run --rm -p 8080:8080 -e USE_FAKES=true -e GCP_PROJECT=x -e GCS_BUCKET=x atlas-api` lalu `curl http://localhost:8080/api/healthz` → `{"ok":true}`.
- [ ] **Step 3:** Worker lokal dengan model lokal: `docker run --rm -p 8081:8080 -e USE_FAKES=true -e MODEL_GCS_URI=/models/best.pt -v <repo>/models:/models:ro atlas-worker` → log menunjukkan model `resmab` ter-load; `curl :8081/healthz` OK.
- [ ] **Step 4:** Commit `build: add Dockerfiles and Cloud Build pipeline`.

### Task 9: Kill switch function

**Files:**
- Create: `functions/killswitch/main.py`, `functions/killswitch/requirements.txt`, `functions/killswitch/test_main.py`

**Interfaces:**
- Produces: entry point `killswitch(cloud_event)` (functions-framework, trigger Pub/Sub `atlas-budget`). Payload budget: JSON `costAmount`, `budgetAmount`. Jika `costAmount >= budgetAmount` dan belum paused: set Firestore `config/service` `{paused: true, paused_at, reason}` lalu `modify_push_config(WORKER_SUBSCRIPTION, PushConfig())` (push → pull). Env: `GCP_PROJECT`, `WORKER_SUBSCRIPTION` (full path). Fungsi pure `should_pause(payload: dict) -> bool` dipisah untuk test.

- [ ] **Step 1: Tulis test gagal:** `should_pause({"costAmount": 85000, "budgetAmount": 85000}) is True`, `84999.9` → False, payload tanpa field → False; handler dengan client Firestore & Pub/Sub di-mock memanggil keduanya sekali saat over budget dan tidak memanggil apa pun di bawah budget.
- [ ] **Step 2:** `uv run --with functions-framework --with google-cloud-firestore --with google-cloud-pubsub pytest functions/killswitch -v` → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat: add budget kill switch function`.

## Fase 3 — Frontend

### Task 10: Scaffold frontend, API client, upload & halaman status job

**Files:**
- Create: `frontend/` (Vite React TS), `frontend/src/api.ts`, `frontend/src/history.ts`, `frontend/src/pages/UploadPage.tsx`, `frontend/src/pages/JobPage.tsx`, `frontend/src/components/{Disclaimer,PausedBanner}.tsx`, `frontend/src/api.test.ts`, `frontend/src/history.test.ts`, `frontend/.env.example` (`VITE_API_BASE_URL=`)
- Modify: `.github/workflows/ci.yml` (tambah job `frontend`)

**Interfaces:**
- Consumes: kontrak HTTP Task 5.
- Produces:
  - `api.createJob(file: File) -> Promise<CreateJobResponse>`; `api.uploadFile(resp, file, onProgress: (frac: number) => void) -> Promise<void>` (XHR PUT ke signed URL dengan header dari response); `api.markUploaded(jobId)`; `api.getJob(jobId) -> Promise<JobView>`; `api.getStatus()`. Base URL = `import.meta.env.VITE_API_BASE_URL ?? ""`. Error `detail` dipetakan ke pesan Indonesia (`busy`, `daily_quota_reached`, `service_paused`, `file_too_large`, `invalid_extension`, `rate_limited`).
  - `history.addJob(id, filename)`, `history.listJobs() -> {id, filename, createdAt}[]` (localStorage `atlas.jobs`, max 20, try/catch).
  - Route: `/` (upload + riwayat), `/jobs/:id` (polling `getJob` tiap 3 s sampai `done`/`failed`, tampilkan status/stage/progress).

- [ ] **Step 1: Tulis test gagal (vitest):** pemetaan `detail` → pesan; `history` menyimpan maksimal 20 entri terbaru dan tidak crash jika `localStorage` throw.
- [ ] **Step 2:** `npm test` → FAIL. **Step 3:** Implement. **Step 4:** `npm test` → PASS; `npm run build` sukses.
- [ ] **Step 5:** Manual: jalankan api lokal (`USE_FAKES=true`) + `npm run dev`, upload file kecil → diarahkan ke `/jobs/:id` dengan status `queued`.
- [ ] **Step 6:** Commit `feat: add frontend upload flow and job status page`.

### Task 11: Viewer NiiVue, ringkasan, download

**Files:**
- Create: `frontend/src/components/Viewer.tsx`, `frontend/src/components/SummaryCard.tsx`, `frontend/src/format.ts`, `frontend/src/format.test.ts`
- Modify: `frontend/src/pages/JobPage.tsx`

**Interfaces:**
- Consumes: `JobView.input_url`, `mask_url`, `summary`.
- Produces: `<Viewer inputUrl maskUrl />` memuat volume dengan `{url, name: "input.nii.gz"}` / `{url, name: "mask.nii.gz"}` (nama eksplisit karena signed URL punya query string). Mask memakai label colormap: 0 transparan, 1 hijau (liver), 2 merah (tumor). Kontrol: mode axial / coronal / sagittal / multiplanar / 3D render, slider opacity overlay, toggle liver/tumor. `<SummaryCard summary />` menampilkan volume liver (mL), volume tumor (mL), tumor burden (%), dan info model (Dice validasi liver 94.9%, tumor 58.8%; tumor cenderung under-segmented). Tombol download memakai `mask_url`, nama file `<nama-asli>_mask.nii.gz`.
- `format.formatMl(x) -> string` (1 desimal + " mL"), `format.formatPct(x)` (1 desimal + " %").

- [ ] **Step 1:** Test gagal `format.test.ts` (`formatMl(1234.56) === "1234.6 mL"`, `formatPct(0) === "0.0 %"`). **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS + `npm run build`.
- [ ] **Step 5:** Manual: buka `/jobs/<id>` dengan job `done` palsu (LocalBlobStore diisi `im4.nii.gz` + prediksi referensi, disajikan lewat static server lokal) → overlay hijau/merah tampil di 2D dan 3D, download berfungsi.
- [ ] **Step 6:** Commit `feat: add NiiVue viewer, summary and download`.

## Fase 4 — Deploy (dijalankan user, dipandu Claude)

### Task 12: Runbook Console + file konfigurasi pendukung, lalu deploy bersama user

**Files:**
- Create: `docs/runbook/00-konsep.md` … `docs/runbook/11-mematikan-resource.md`, `infra/cors.json`, `infra/lifecycle.json`, `infra/.env.cloudrun.example`

**Isi** (urutan & isi tiap file sesuai spec §6.4): 00 konsep & diagram; 01 enable API (run, cloudbuild, artifactregistry, firestore, pubsub, cloudscheduler, iam, iamcredentials, billingbudgets, cloudfunctions/eventarc); 02 service accounts & IAM (`atlas-api-sa`, `atlas-worker-sa`, `atlas-pubsub-invoker`, `atlas-killswitch-sa`, izin Cloud Build) — termasuk `roles/iam.serviceAccountTokenCreator` untuk `atlas-api-sa` pada dirinya sendiri dan `roles/iam.serviceAccountTokenCreator` untuk service agent Pub/Sub; 03 Firestore (Native, `europe-west9`, TTL `expire_at`); 04 Pub/Sub topic `atlas-uploads`, `atlas-uploads-dlq`, `atlas-budget`; 05 bucket: CORS, lifecycle 7 hari untuk `uploads/` & `results/`, notification `OBJECT_FINALIZE` prefix `uploads/` (Cloud Shell); 06 Artifact Registry `atlas`; 07 Cloud Build + deploy Cloud Run api & worker, lalu push subscription (OIDC, ack 600 s, max attempts 20, DLQ) ke `/pubsub/push` dan DLQ push ke api `/internal/dlq`; 08 Cloud Scheduler sweep tiap 10 menit (OIDC); 09 budget Rp 85.000 + notifikasi Pub/Sub + deploy function kill switch + cara menyalakan kembali; 10 Firebase Hosting (cek dukungan rewrite ke `europe-west9`, fallback `VITE_API_BASE_URL` + `ALLOWED_ORIGINS`); 11 mematikan resource. Setiap langkah: menu Console, isian field, konsep yang dipelajari, cara verifikasi, `gcloud` setara.

- [ ] **Step 1:** Tulis runbook + file `infra/`. Commit `docs: add GCP setup runbook`.
- [ ] **Step 2:** Pandu user menjalankan runbook 01→10 satu file per sesi; setelah tiap file, Claude memverifikasi dengan perintah **read-only** (`gcloud ... describe/list`) dan memperbaiki runbook jika ada langkah yang beda dengan Console saat ini (commit `docs: fix runbook step ...`).

### Task 13: Smoke test end-to-end + dokumentasi laporan

**Files:**
- Create: `docs/architecture.md` (diagram final, alur data, alasan pemilihan layanan, keamanan), `docs/cost-estimate.md` (biaya per job dari durasi benchmark × harga vCPU/GiB-s Cloud Run `europe-west9`, Firestore/GCS/Pub/Sub, estimasi bulanan demo), `docs/notes/smoke-test.md`

- [ ] **Step 1:** User upload `im4.nii.gz` lewat URL Firebase Hosting → status berjalan `queued → running → done`; viewer menampilkan overlay; mask terunduh. Claude memverifikasi via read-only: dokumen Firestore `done`, object `results/{id}/mask.nii.gz` ada, log worker tanpa error; Dice mask hasil cloud vs `pred/resmab/im4.nii.gz` ≥ 0.99 (dihitung lokal dari mask yang diunduh).
- [ ] **Step 2:** Uji jalur gagal: upload file `.nii.gz` rusak → `failed` dengan pesan; upload ke-11 di hari yang sama → pesan kuota.
- [ ] **Step 3:** Tulis `architecture.md` & `cost-estimate.md` dari hasil nyata. Commit `docs: add architecture and cost estimate`.
