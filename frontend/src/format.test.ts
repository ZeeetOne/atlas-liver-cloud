import { describe, expect, it } from 'vitest'
import { confidenceView, formatMl, formatPct, maskFilename, uncertaintyFilename } from './format'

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
  it('uncertaintyFilename strips nifti extensions case-insensitively', () => {
    expect(uncertaintyFilename('Scan.NII.GZ')).toBe('Scan_uncertainty.nii.gz')
    expect(uncertaintyFilename('a.nii')).toBe('a_uncertainty.nii.gz')
  })
})

describe('confidenceView', () => {
  it('formats full confidence data', () => {
    const summary = { confidence: { liver_mean: 0.9712, tumor_mean: 0.806, uncertain_pct: 3.24 } }
    expect(confidenceView(summary)).toEqual({ liver: '97%', tumor: '81%', uncertain: '3.2%' })
  })
  it('shows a dash for a null tumor mean', () => {
    const summary = { confidence: { liver_mean: 0.95, tumor_mean: null, uncertain_pct: 0 } }
    expect(confidenceView(summary)).toEqual({ liver: '95%', tumor: '—', uncertain: '0.0%' })
  })
  it('shows a dash for missing numbers', () => {
    expect(confidenceView({ confidence: {} })).toEqual({ liver: '—', tumor: '—', uncertain: '—' })
  })
  it('returns null without confidence', () => {
    expect(confidenceView({ liver_ml: 1 })).toBeNull()
    expect(confidenceView(null)).toBeNull()
  })
})
