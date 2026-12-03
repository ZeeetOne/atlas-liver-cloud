import { describe, expect, it } from 'vitest'
import type { PipelineInfo } from './api'
import { explainStage } from './explain'
import { STEPS } from './progress'

const INFO: PipelineInfo = {
  input_shape: [64, 256, 256],
  input_spacing: [2.5, 0.78125, 0.78125],
  crop_shape: [60, 230, 250],
  resampled_shape: [50, 173, 188],
  target_spacing: [3.0, 1.0416667, 1.0416667],
  patch: [48, 192, 224],
  n_windows: 186,
}

const ALL = ['queued', ...STEPS] as const

describe('explainStage', () => {
  it('includes this scan’s shapes for preprocessing', () => {
    const { body } = explainStage('preprocessing', INFO)
    expect(body).toContain('64×256×256')
    expect(body).toContain('60×230×250')
    expect(body).toContain('50×173×188')
  })

  it('includes patch, overlap and window count for inference', () => {
    const { body } = explainStage('inference', INFO)
    expect(body).toContain('48×192×224')
    expect(body).toContain('50%')
    expect(body).toContain('186 windows')
  })

  it.each(ALL)('%s has a title and clean body with and without info', (stage) => {
    for (const info of [INFO, null]) {
      const { title, body } = explainStage(stage, info)
      expect(title.length).toBeGreaterThan(0)
      expect(body.length).toBeGreaterThan(40)
      expect(body).not.toMatch(/undefined|NaN|null/)
    }
  })

  it('stays clean with a partial pipeline_info from an older job', () => {
    const partial = { patch: [48, 192, 224] } as unknown as PipelineInfo
    for (const stage of ALL) {
      expect(explainStage(stage, partial).body).not.toMatch(/undefined|NaN|null/)
    }
  })
})
