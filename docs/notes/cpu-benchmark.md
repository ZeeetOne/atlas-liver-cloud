# Benchmark CPU (setara Cloud Run 4 vCPU)

Perintah: `uv run python -m atlas_seg.predict im4.nii.gz out.nii.gz --model ../models/best.pt --device cpu --threads 4`

- Mesin: Intel Core i5-9300H @ 2.40 GHz (4 core / 8 thread), RAM 15.9 GB, Windows 11
- Input: im4 (shape 96x352x512, spacing 2.0 x 0.742 x 0.742 mm)
- Model: Res-SE-MAB `best.pt`, torch CPU, fp32

| Stage | Durasi (s) |
|---|---|
| load_model | 0.2 |
| preprocessing | 3.1 |
| inference | 142.4 |
| postprocessing | 2.9 |
| **Total (tanpa load_model)** | **148.4 (~2,5 menit)** |

- Peak RAM (RSS proses + child): 2,87 GB
- Gate 7 menit: lolos (jauh di bawah). Catatan: i5-9300H dengan 4 thread; vCPU Cloud Run bisa berbeda kecepatannya.
- Regression Dice vs referensi: liver 0.99997, tumor 0.99980.

## Cloud Run (job pertama, 2026-12-02)

`atlas-worker` 4 vCPU / 16Gi, execution environment default. Input **im7** (shape 80x276x352, 10 MB),
lebih kecil dari im4 di benchmark lokal:

| Stage | Durasi (s) |
|---|---|
| cold start (instance start → model loaded) | ~20 |
| preprocessing | 5.8 |
| inference | 486.1 |
| postprocessing + upload | 2.2 |
| **Total request push** | **514** |

Inference 486 s untuk volume yang lebih kecil dari im4 (lokal 142 s), jadi selisih sebenarnya lebih dari 3,4×. Log worker menulis `threads=8`: di Cloud Run
`sched_getaffinity` melaporkan CPU host, bukan kuota 4 vCPU, sehingga PyTorch memakai 8 thread di 4 vCPU
(oversubscription). Total 514 s juga mendekati ack deadline Pub/Sub 600 s.
Perbaikan (#31): jumlah thread dari `WORKER_THREADS` (di-set 4 oleh `cloudbuild.yaml`) atau min(affinity, kuota
cgroup), plus `--execution-environment=gen2` (CPU lebih cepat).


## Cloud Run setelah perbaikan (#32, 2026-12-02)

Revision `atlas-worker-00003` (gen2, `threads=4`), input yang sama (**im7**):

| Stage | Sebelum (`threads=8`) | Sesudah (`threads=4`, gen2) |
|---|---|---|
| preprocessing | 5.8 | 5.3 |
| inference | 486.1 | **244.2** |
| postprocessing + upload | 2.2 | 1.9 |
| **Total job (preprocessing → done)** | **494** | **251** |

- Inference ~2× lebih cepat; total jauh di bawah ack deadline Pub/Sub 600 s.
- Ringkasan hasil identik dengan job sebelumnya (liver 1713.2 mL, tumor 196.06 mL, burden 10.27%).
- Masih ~1,7× lebih lambat dari lokal (im4 142 s pada i5-9300H, volume lebih besar): vCPU Cloud Run
  lebih lambat per core dibanding laptop. Opsi berikutnya bila perlu: `--cpu=8` (biaya per detik naik)
  atau GPU.
- Catatan: upload yang masuk selama build berjalan tetap diproses revision lama sampai selesai.
