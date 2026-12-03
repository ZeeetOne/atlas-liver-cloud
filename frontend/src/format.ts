export function formatMl(x: number): string {
  return `${x.toFixed(1)} mL`
}

export function formatPct(x: number): string {
  return `${x.toFixed(1)} %`
}

function niftiBase(filename: string): string {
  return filename.replace(/\.nii(\.gz)?$/i, '')
}

/** `Scan.NII.GZ` -> `Scan_mask.nii.gz` */
export function maskFilename(filename: string): string {
  return `${niftiBase(filename)}_mask.nii.gz`
}

/** `Scan.NII.GZ` -> `Scan_uncertainty.nii.gz` */
export function uncertaintyFilename(filename: string): string {
  return `${niftiBase(filename)}_uncertainty.nii.gz`
}

export interface ConfidenceView {
  liver: string
  tumor: string
  uncertain: string
}

const DASH = '—'

function finite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** Display strings for `summary.confidence` (means are 0–1, `uncertain_pct` is already a percentage); null for old jobs. */
export function confidenceView(summary: Record<string, unknown> | null): ConfidenceView | null {
  const c = summary?.confidence
  if (!c || typeof c !== 'object') return null
  const conf = c as Record<string, unknown>
  const mean = (v: unknown) => {
    const n = finite(v)
    return n === null ? DASH : `${(n * 100).toFixed(0)}%`
  }
  const pct = finite(conf.uncertain_pct)
  return {
    liver: mean(conf.liver_mean),
    tumor: mean(conf.tumor_mean),
    uncertain: pct === null ? DASH : `${pct.toFixed(1)}%`,
  }
}
