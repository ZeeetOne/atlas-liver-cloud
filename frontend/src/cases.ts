import split from './data/split.json'

export type CaseKind = 'train' | 'heldout'

const TRAIN = new Set<string>(split.train)
const HELDOUT = new Set<string>(split.heldout)

/** ATLAS case from the filename (`im<N>.nii[.gz]`, case-insensitive): seen in training, held out, or unknown. */
export function caseKind(filename: string): CaseKind | null {
  const m = /^im(\d+)\.nii(\.gz)?$/i.exec(filename)
  if (!m) return null
  const id = `im${m[1]}`
  if (TRAIN.has(id)) return 'train'
  if (HELDOUT.has(id)) return 'heldout'
  return null
}
