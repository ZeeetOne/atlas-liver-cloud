import { describe, expect, it } from 'vitest'
import { caseKind } from './cases'
import split from './data/split.json'

describe('caseKind', () => {
  it('recognises training cases', () => {
    expect(caseKind('im7.nii.gz')).toBe('train')
  })
  it('recognises held-out cases case-insensitively', () => {
    expect(caseKind('IM4.NII')).toBe('heldout')
    expect(caseKind('im55.nii.gz')).toBe('heldout')
  })
  it('returns null for unknown names and IDs', () => {
    expect(caseKind('scan.nii.gz')).toBeNull()
    expect(caseKind('im999.nii.gz')).toBeNull()
    expect(caseKind('my_im4.nii.gz')).toBeNull()
  })
  it('split has 52 train and 8 disjoint held-out IDs', () => {
    expect(split.train).toHaveLength(52)
    expect(split.heldout).toHaveLength(8)
    expect(split.train.filter((id) => split.heldout.includes(id))).toEqual([])
  })
})
