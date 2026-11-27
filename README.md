# ATLAS Liver Cloud

Implementasi **cloud computing** untuk model segmentasi liver & tumor liver (MRI 3D, ATLAS Challenge):
model yang sudah dilatih di-serve di **Google Cloud** dengan web interface.

Dibangun dari nol. Repo deep learning
[`tumour-liver-segmentation-atlas-project`](../../../03_collaboration_projects/tumour-liver-segmentation-atlas-project)
hanya dipakai sebagai referensi (arsitektur model, preprocessing, inference).

Status: **tahap perencanaan**.

## Rencana singkat

- **Model**: Res-SE-MAB 3D U-Net (`best.pt`), disimpan di Cloud Storage
- **Serving + UI**: Cloud Run (container Docker), UI Gradio (kandidat)
- **Storage**: Cloud Storage (model, upload, hasil mask)
- **Build**: Cloud Build → Artifact Registry
- **Opsional**: Firestore (riwayat), pipeline async (Pub/Sub/Eventarc), GPU L4, CI/CD
