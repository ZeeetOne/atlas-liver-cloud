import { describe, expect, it } from 'vitest'
import placeholder from './data/example.json'
import { exampleDate, parseExample } from './example'

const populated = {
  source_job_id: 'abc123',
  job_id: 'abc123',
  status: 'done',
  stage: null,
  progress: 1,
  error: null,
  filename: 'im4.nii.gz',
  summary: {
    liver_ml: 1500.2,
    tumor_ml: 12.3,
    tumor_burden_pct: 0.8,
    confidence: { liver_mean: 0.97, tumor_mean: 0.8, uncertain_pct: 3.1 },
  },
  timings: { downloading: 2.1, preprocessing: 10.5, inference: 200.4, postprocessing: 8, uploading: 1.2 },
  pipeline_info: {
    input_shape: [64, 256, 256],
    input_spacing: [3, 1.5, 1.5],
    crop_shape: [60, 250, 250],
    resampled_shape: [60, 360, 360],
    target_spacing: [3, 1.0416667, 1.0416667],
    patch: [48, 192, 224],
    n_windows: 27,
  },
  model_epoch: 87,
  created_at: '2026-12-04T09:00:00+00:00',
  finished_at: '2026-12-04T09:04:10+00:00',
}

describe('parseExample', () => {
  it('returns null for the committed placeholder (no source job yet)', () => {
    expect(parseExample(placeholder)).toBeNull()
  })

  it('normalises a captured job into a done JobView keyed by the source job id', () => {
    const ex = parseExample(populated)
    expect(ex).not.toBeNull()
    expect(ex).toMatchObject({
      job_id: 'abc123',
      source_job_id: 'abc123',
      status: 'done',
      stage: null,
      error: null,
      filename: 'im4.nii.gz',
      model_epoch: 87,
      created_at: '2026-12-04T09:00:00+00:00',
      finished_at: '2026-12-04T09:04:10+00:00',
    })
    expect(ex?.summary).toEqual(populated.summary)
    expect(ex?.timings).toEqual(populated.timings)
    expect(ex?.pipeline_info).toEqual(populated.pipeline_info)
  })

  it('never carries signed URLs, even if present in the file', () => {
    const ex = parseExample({ ...populated, input_url: 'x', mask_url: 'y', uncertainty_url: 'z' })
    expect(ex).not.toHaveProperty('input_url')
    expect(ex).not.toHaveProperty('mask_url')
    expect(ex).not.toHaveProperty('uncertainty_url')
  })

  it('drops non-numeric timings and malformed optional fields', () => {
    const ex = parseExample({
      ...populated,
      timings: { downloading: 'fast', inference: 200, bogus: 3 },
      pipeline_info: 'n/a',
      model_epoch: '87',
    })
    expect(ex?.timings).toEqual({ inference: 200 })
    expect(ex?.pipeline_info).toBeNull()
    expect(ex?.model_epoch).toBeNull()
  })

  it('rejects records missing required fields', () => {
    expect(parseExample(null)).toBeNull()
    expect(parseExample('x')).toBeNull()
    expect(parseExample({ ...populated, source_job_id: '' })).toBeNull()
    expect(parseExample({ ...populated, filename: 42 })).toBeNull()
    expect(parseExample({ ...populated, created_at: null })).toBeNull()
    expect(parseExample({ ...populated, finished_at: 'not a date' })).toBeNull()
    expect(parseExample({ ...populated, summary: null })).toBeNull()
  })
})

describe('exampleDate', () => {
  it('formats the finish date in UTC as a long English date', () => {
    const ex = parseExample(populated)!
    expect(exampleDate(ex)).toBe('December 4, 2026')
  })
})
