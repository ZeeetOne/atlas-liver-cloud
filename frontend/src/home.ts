import { parseExample } from './example'
import { elapsedSeconds, formatDuration } from './progress'
import type { ModelReport } from './report'

/** Headline numbers on the Home page. An empty string or null means: omit that tile. */
export interface HomeStats {
  /** Mean whole-liver Dice over the held-out cases, e.g. "93.8%"; "" when not evaluated yet. */
  liverDice: string
  /** Mean tumor Dice over the held-out cases, e.g. "62.6%"; "" when not evaluated yet. */
  tumorDice: string
  /** Total time of the recorded example run (created → finished), e.g. "2:19"; null without one. */
  exampleRun: string | null
}

function pct(x: number | undefined): string {
  return typeof x === 'number' && Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : ''
}

export function homeStats(r: ModelReport, exampleRaw: unknown): HomeStats {
  const mean = r.evaluation?.mean
  const ex = parseExample(exampleRaw)
  return {
    liverDice: pct(mean?.dice_liver),
    tumorDice: pct(mean?.dice_tumor),
    // Done record: elapsedSeconds uses finished_at − created_at, so `now` is unused.
    exampleRun: ex ? formatDuration(elapsedSeconds(ex, Date.parse(ex.finished_at))) : null,
  }
}
