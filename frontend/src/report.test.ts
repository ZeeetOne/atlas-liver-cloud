import { describe, expect, it } from 'vitest'
import {
  countsToBars,
  diceSeries,
  evaluationRows,
  formatMeanStd,
  formatPct,
  hasBothEmptyTumorCase,
  histogram,
  lossSeries,
  type ModelReport,
} from './report'

const log = [
  { epoch: 0, lr: 0.01, train_loss: 1.0, val_loss: 1.1, dice_liver: 0.5, dice_tumor: 0, seconds: 170 },
  { epoch: 1, lr: 0.009, train_loss: 0.9, val_loss: 0.95, dice_liver: 0.6, dice_tumor: 0.2, seconds: 154 },
  { epoch: 2, lr: 0.008, train_loss: 0.8, val_loss: 0.9, dice_liver: 0.7, dice_tumor: 0.3, seconds: 154 },
]

function fixture(evaluation: ModelReport['evaluation']): ModelReport {
  return {
    generated_at: '2026-12-03T00:00:00+00:00',
    model_epoch: 2,
    training: { epochs_logged: 3, best_epoch: 2, config: {}, log },
    dataset: {
      n_cases: 2,
      licence: 'CC BY-NC-SA 4.0',
      citation: { text: 'x', doi: 'https://doi.org/x', source: 'README.md' },
      split: { train: 1, heldout: 1 },
      scanners: {},
      sequences: {},
      phases: {},
      spacing: { z: { min: 2, max: 4 }, y: { min: 0.7, max: 1.4 }, x: { min: 0.7, max: 1.4 } },
      cases: [],
    },
    evaluation,
  }
}

const evaluation = {
  method: 'Our pipeline on full volumes.',
  cases: [
    {
      id: 'im4',
      dice_liver: 0.9512,
      dice_tumor: 0.5871,
      dice_liver_parenchyma: 0.9301,
      tumor_ml_true: 185.827,
      tumor_ml_pred: 120.4,
    },
    { id: 'im16', dice_liver: 0.93, dice_tumor: 0.4, dice_liver_parenchyma: 0.9, tumor_ml_true: 17.3, tumor_ml_pred: 5.25 },
  ],
  mean: { dice_liver: 0.9406, dice_tumor: 0.4936, dice_liver_parenchyma: 0.915 },
  std: { dice_liver: 0.0106, dice_tumor: 0.0936, dice_liver_parenchyma: 0.0151 },
  readme_im4: { baseline: { liver: 0.934, tumor: 0.439 }, resmab: { liver: 0.949, tumor: 0.588 } },
}

describe('lossSeries / diceSeries', () => {
  it('diceSeries returns liver and tumor series of length epochs_logged', () => {
    const r = fixture(null)
    const s = diceSeries(r)
    expect(s.map((x) => x.name)).toEqual(['Liver', 'Tumor'])
    for (const series of s) expect(series.points).toHaveLength(r.training.epochs_logged)
    expect(s[1].points[2]).toEqual([2, 0.3])
  })
  it('lossSeries returns train and validation loss per epoch', () => {
    const s = lossSeries(fixture(null))
    expect(s.map((x) => x.name)).toEqual(['Train loss', 'Validation loss'])
    expect(s[0].points[0]).toEqual([0, 1.0])
    expect(s[1].points[1]).toEqual([1, 0.95])
  })
})

describe('countsToBars', () => {
  it('sorts descending by value', () => {
    expect(countsToBars({ a: 2, b: 9, c: 5 })).toEqual([
      { label: 'b', value: 9 },
      { label: 'c', value: 5 },
      { label: 'a', value: 2 },
    ])
  })
  it('fixes the "unkown" typo from the dataset metadata', () => {
    expect(countsToBars({ unkown: 7 })).toEqual([{ label: 'unknown', value: 7 }])
  })
  it('breaks ties alphabetically for a stable order', () => {
    expect(countsToBars({ z: 1, a: 1 }).map((b) => b.label)).toEqual(['a', 'z'])
  })
})

describe('evaluationRows', () => {
  it('returns null when evaluation has not been generated', () => {
    expect(evaluationRows(fixture(null))).toBeNull()
  })
  it('formats per-case rows and the mean ± std row as percent with 1 decimal', () => {
    const rows = evaluationRows(fixture(evaluation))!
    expect(rows.cases).toEqual([
      {
        id: 'im4',
        diceLiver: '95.1%',
        diceTumor: '58.7%',
        diceParenchyma: '93.0%',
        tumorTrue: '185.8',
        tumorPred: '120.4',
      },
      { id: 'im16', diceLiver: '93.0%', diceTumor: '40.0%', diceParenchyma: '90.0%', tumorTrue: '17.3', tumorPred: '5.3' },
    ])
    expect(rows.mean).toEqual({ diceLiver: '94.1 ± 1.1%', diceTumor: '49.4 ± 9.4%', diceParenchyma: '91.5 ± 1.5%' })
  })
  it('formatMeanStd formats percent like "94.1 ± 2.0%"', () => {
    expect(formatMeanStd(0.9412, 0.0198)).toBe('94.1 ± 2.0%')
  })
  it('formatPct uses the same convention as the README table', () => {
    expect(formatPct(0.949)).toBe('94.9%')
    expect(formatPct(0.439)).toBe('43.9%')
  })
})

describe('hasBothEmptyTumorCase', () => {
  it('is false when every case has tumor in truth or prediction', () => {
    expect(hasBothEmptyTumorCase(evaluation)).toBe(false)
  })
  it('is true when a case has no tumor in truth and prediction', () => {
    const e = { ...evaluation, cases: [{ ...evaluation.cases[0], tumor_ml_true: 0, tumor_ml_pred: 0 }] }
    expect(hasBothEmptyTumorCase(e)).toBe(true)
  })
})

describe('histogram', () => {
  it('bins values into labelled fixed-width bins in ascending order', () => {
    expect(histogram([1, 4, 5, 12], 5, '%')).toEqual([
      { label: '0–5%', value: 2 },
      { label: '5–10%', value: 1 },
      { label: '10–15%', value: 1 },
    ])
  })
  it('keeps empty bins between occupied ones', () => {
    expect(histogram([0, 20], 10, ' mL').map((b) => b.value)).toEqual([1, 0, 1])
  })
  it('starts at the bin holding the minimum when asked', () => {
    expect(histogram([930, 1260], 250, ' mL', true)).toEqual([
      { label: '750–1000 mL', value: 1 },
      { label: '1000–1250 mL', value: 0 },
      { label: '1250–1500 mL', value: 1 },
    ])
  })
})
