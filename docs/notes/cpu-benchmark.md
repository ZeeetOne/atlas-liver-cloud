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
