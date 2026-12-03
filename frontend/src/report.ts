import raw from './data/model-report.json'

/** Shape of `data/model-report.json`, written by `backend/scripts/build_model_report.py`. */
export interface ConfigItem {
  value: unknown
  source: string
  note?: string
}

export interface LogRow {
  epoch: number
  lr: number
  train_loss: number
  val_loss: number
  dice_liver: number
  dice_tumor: number
  seconds: number
}

export interface DatasetCase {
  id: string
  liver_ml: number
  tumor_ml: number
  burden_pct: number
  split: 'train' | 'heldout'
}

export interface EvalCase {
  id: string
  /** Official ATLAS definition: whole liver including tumour (labels 1+2). */
  dice_liver: number
  /** Tumour (label 2). */
  dice_tumor: number
  /** Liver parenchyma only (label 1); secondary metric. */
  dice_liver_parenchyma: number
  tumor_ml_true: number
  tumor_ml_pred: number
}

export interface Evaluation {
  method: string
  cases: EvalCase[]
  mean: DiceTriple
  std: DiceTriple
  readme_im4: Record<'baseline' | 'resmab', { liver: number; tumor: number }>
}

type Range = { min: number; max: number }
type DiceTriple = { dice_liver: number; dice_tumor: number; dice_liver_parenchyma: number }

export interface ModelReport {
  generated_at: string
  model_epoch: number
  sources?: Record<string, string>
  training: {
    epochs_logged: number
    best_epoch: number
    config: Record<string, ConfigItem>
    log: LogRow[]
  }
  dataset: {
    n_cases: number
    licence: string
    citation: { text: string; doi: string; source: string }
    split: { train: number; heldout: number }
    scanners: Record<string, number>
    sequences: Record<string, number>
    phases: Record<string, number>
    spacing: { z: Range; y: Range; x: Range }
    cases: DatasetCase[]
  }
  /** `null` until the evaluation run has been generated. */
  evaluation: Evaluation | null
}

export const report = raw as unknown as ModelReport

/** im4 Dice from the reference README (single case); same values the generator writes to `evaluation.readme_im4`. */
export const README_IM4: Evaluation['readme_im4'] = {
  baseline: { liver: 0.934, tumor: 0.439 },
  resmab: { liver: 0.949, tumor: 0.588 },
}

export type Series = { name: string; points: [number, number][] }
export type Bar = { label: string; value: number }

export function lossSeries(r: ModelReport = report): Series[] {
  const log = r.training.log
  return [
    { name: 'Train loss', points: log.map((row) => [row.epoch, row.train_loss]) },
    { name: 'Validation loss', points: log.map((row) => [row.epoch, row.val_loss]) },
  ]
}

export function diceSeries(r: ModelReport = report): Series[] {
  const log = r.training.log
  return [
    { name: 'Liver', points: log.map((row) => [row.epoch, row.dice_liver]) },
    { name: 'Tumor', points: log.map((row) => [row.epoch, row.dice_tumor]) },
  ]
}

/** Known typos in the dataset metadata, fixed for display only. */
const LABEL_FIXES: Record<string, string> = { unkown: 'unknown' }

/** Category counts -> bars, largest first (ties alphabetical). */
export function countsToBars(record: Record<string, number>): Bar[] {
  return Object.entries(record)
    .map(([label, value]) => ({ label: LABEL_FIXES[label] ?? label, value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
}

/**
 * Fixed-width bins up to the bin holding the maximum, ascending; empty bins kept.
 * Starts at 0, or at the bin holding the minimum when `fromMin` is set.
 */
export function histogram(values: number[], width: number, unit = '', fromMin = false): Bar[] {
  const first = fromMin && values.length ? Math.floor(Math.min(...values) / width) : 0
  const nBins = Math.floor(Math.max(0, ...values) / width) + 1 - first
  const counts = new Array<number>(nBins).fill(0)
  for (const v of values) counts[Math.floor(v / width) - first]++
  return counts.map((value, i) => ({
    label: `${(first + i) * width}–${(first + i + 1) * width}${unit}`,
    value,
  }))
}

/** Fraction -> percent with 1 decimal, e.g. 0.9487 -> "94.9%". */
export function formatPct(v: number): string {
  return `${(v * 100).toFixed(1)}%`
}

/** Mean ± std of fractions as percent, e.g. "94.1 ± 2.0%". */
export function formatMeanStd(mean: number, std: number): string {
  return `${(mean * 100).toFixed(1)} ± ${(std * 100).toFixed(1)}%`
}

export interface EvalRow {
  id: string
  diceLiver: string
  diceTumor: string
  diceParenchyma: string
  tumorTrue: string
  tumorPred: string
}

export function evaluationRows(
  r: ModelReport = report,
): { cases: EvalRow[]; mean: Pick<EvalRow, 'diceLiver' | 'diceTumor' | 'diceParenchyma'> } | null {
  const e = r.evaluation
  if (!e) return null
  return {
    cases: e.cases.map((c) => ({
      id: c.id,
      diceLiver: formatPct(c.dice_liver),
      diceTumor: formatPct(c.dice_tumor),
      diceParenchyma: formatPct(c.dice_liver_parenchyma),
      tumorTrue: c.tumor_ml_true.toFixed(1),
      tumorPred: c.tumor_ml_pred.toFixed(1),
    })),
    mean: {
      diceLiver: formatMeanStd(e.mean.dice_liver, e.std.dice_liver),
      diceTumor: formatMeanStd(e.mean.dice_tumor, e.std.dice_tumor),
      diceParenchyma: formatMeanStd(e.mean.dice_liver_parenchyma, e.std.dice_liver_parenchyma),
    },
  }
}

/** True if some case has no tumor in either truth or prediction (its tumor Dice counts as 1.0). */
export function hasBothEmptyTumorCase(e: Evaluation): boolean {
  return e.cases.some((c) => c.tumor_ml_true === 0 && c.tumor_ml_pred === 0)
}
