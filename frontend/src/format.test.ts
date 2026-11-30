import { describe, expect, it } from 'vitest'
import { formatMl, formatPct, maskFilename } from './format'

describe('format', () => {
  it('formatMl uses one decimal and unit', () => {
    expect(formatMl(1234.56)).toBe('1234.6 mL')
    expect(formatMl(0)).toBe('0.0 mL')
  })
  it('formatPct uses one decimal and unit', () => {
    expect(formatPct(0)).toBe('0.0 %')
    expect(formatPct(3.14159)).toBe('3.1 %')
  })
  it('maskFilename strips nifti extensions case-insensitively', () => {
    expect(maskFilename('Scan.NII.GZ')).toBe('Scan_mask.nii.gz')
    expect(maskFilename('a.nii')).toBe('a_mask.nii.gz')
    expect(maskFilename('im4.nii.gz')).toBe('im4_mask.nii.gz')
    expect(maskFilename('weird')).toBe('weird_mask.nii.gz')
  })
})
