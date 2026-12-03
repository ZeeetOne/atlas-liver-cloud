import type { JobStage, PipelineInfo } from './api'
import { SHOW_UNCERTAINTY } from './features'

export interface StageExplanation {
  title: string
  body: string
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/** `[64, 256, 256]` -> `64×256×256`; null when the value is not a list of finite numbers. */
function shape(v: unknown): string | null {
  return Array.isArray(v) && v.length > 0 && v.every(isNum) ? v.join('×') : null
}

/** Spacing in mm with two decimals, e.g. `2.50 × 0.78 × 0.78 mm`. */
function spacing(v: unknown): string | null {
  return Array.isArray(v) && v.length > 0 && v.every(isNum)
    ? `${v.map((x) => x.toFixed(2)).join(' × ')} mm`
    : null
}

/** Plain-English description of what the pipeline does in a stage, filled with this scan's numbers when known. */
export function explainStage(stage: JobStage | 'queued', info: PipelineInfo | null): StageExplanation {
  switch (stage) {
    case 'queued':
      return {
        title: 'Waiting for a worker',
        body:
          'The job has been published to a Pub/Sub topic, which pushes it to a private Cloud Run worker. ' +
          'If no worker is running, Cloud Run starts a new container first (a cold start): it boots and ' +
          'downloads the model weights from Cloud Storage, which can add some time to the first job.',
      }
    case 'downloading':
      return {
        title: 'Downloading the scan',
        body:
          'The worker fetches the uploaded NIfTI file from the private Cloud Storage bucket. ' +
          'The scan is copied inside Google Cloud, and the bucket is not publicly readable.',
      }
    case 'preprocessing': {
      const input = shape(info?.input_shape)
      const crop = shape(info?.crop_shape)
      const resampled = shape(info?.resampled_shape)
      const inSpacing = spacing(info?.input_spacing)
      let body =
        'The NIfTI volume is read and cropped to the bounding box of its non-zero voxels. It is then ' +
        'resampled to the training voxel spacing of 3.0 × 1.04 × 1.04 mm (z, y, x) with cubic ' +
        'interpolation, and the intensities are z-score normalised (zero mean, unit variance).'
      if (input && crop && resampled) {
        body +=
          ` For this scan: ${input} voxels${inSpacing ? ` at ${inSpacing}` : ''} → cropped to ${crop}` +
          ` → resampled to ${resampled} (z×y×x).`
      }
      return { title: 'Preprocessing', body }
    }
    case 'inference': {
      const patch = shape(info?.patch) ?? '48×192×224'
      const n = isNum(info?.n_windows) ? info.n_windows : null
      const windows = n !== null ? `, ${n} windows in total for this scan` : ''
      return {
        title: 'Running the 3D network',
        body:
          `The 3D Res-SE-MAB U-Net scans the volume with a ${patch} window and 50% overlap${windows}. ` +
          'Each window outputs background, liver and tumor probabilities (softmax). Overlapping windows ' +
          'are blended with Gaussian weights, so predictions near a window edge count less. ' +
          'This runs on CPU (4 vCPU), which is why it is the longest step.',
      }
    }
    case 'postprocessing':
      return {
        title: 'Postprocessing',
        body:
          'The probabilities are resampled back to the cropped size with linear interpolation, the most ' +
          'likely class per voxel is taken (argmax), and the labels are pasted into the original scan ' +
          'geometry.' +
          (SHOW_UNCERTAINTY
            ? ' From the same probabilities a per-voxel uncertainty map (normalized entropy) is computed.'
            : ''),
      }
    case 'uploading':
      return {
        title: 'Saving the results',
        body:
          (SHOW_UNCERTAINTY
            ? 'The mask and the uncertainty map are written as NIfTI files and stored in the private bucket. '
            : 'The segmentation mask is written as a NIfTI file and stored in the private bucket. ') +
          'The page then receives short-lived signed URLs to view and download them.',
      }
  }
}
