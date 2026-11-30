export function formatMl(x: number): string {
  return `${x.toFixed(1)} mL`
}

export function formatPct(x: number): string {
  return `${x.toFixed(1)} %`
}

/** `Scan.NII.GZ` -> `Scan_mask.nii.gz` */
export function maskFilename(filename: string): string {
  const base = filename.replace(/\.nii(\.gz)?$/i, '')
  return `${base}_mask.nii.gz`
}
