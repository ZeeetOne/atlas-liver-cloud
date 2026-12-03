import { describe, expect, it } from 'vitest'
import type { JobStage, JobView } from './api'
import { buildTimeline, formatRange } from './timeline'

const T0 = Date.parse('2026-12-03T12:00:00Z')
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString()

function job(over: Partial<JobView>): JobView {
  return {
    job_id: 'j',
    status: 'running',
    stage: null,
    progress: null,
    filename: 'a.nii.gz',
    summary: null,
    error: null,
    created_at: at(0),
    finished_at: null,
    ...over,
  }
}

describe('buildTimeline', () => {
  it('running with stage_starts, no observed', () => {
    const j = job({
      status: 'running',
      stage: 'inference',
      started_at: at(5),
      stage_starts: { downloading: at(5), preprocessing: at(5.3), inference: at(9) },
    })
    const nodes = buildTimeline(j, T0 + 72000, {})
    expect(nodes.map((n) => n.stage)).toEqual(['inference', 'preprocessing', 'downloading', 'queued'])
    expect(nodes.map((n) => n.state)).toEqual(['active', 'done', 'done', 'done'])
    expect(nodes[0]).toMatchObject({ startSec: 9, endSec: null, durationSec: 63 })
    expect(formatRange(nodes[0])).toBe('0:09 → now · 1:03')
    expect(formatRange(nodes[1])).toBe('0:05 → 0:09 · 3.7 s')
  })

  it('done without stage_starts uses timings', () => {
    const timings = { downloading: 0.3, preprocessing: 3.7, inference: 109.7, postprocessing: 3.1, uploading: 0.4 }
    const j = job({ status: 'done', stage: null, started_at: at(22), finished_at: at(139), timings })
    const nodes = buildTimeline(j, T0 + 200000, {})
    expect(nodes).toHaveLength(6)
    expect(nodes.every((n) => n.state === 'done')).toBe(true)
    expect(nodes[0].stage).toBe('uploading')
    expect(nodes[0].endSec).toBe(139)
    const inf = nodes.find((n) => n.stage === 'inference')!
    expect(inf.startSec).toBeCloseTo(26, 5)
    expect(inf.durationSec).toBe(109.7)
    for (const n of nodes) {
      for (const v of [n.startSec, n.endSec, n.durationSec]) expect(Number.isNaN(v)).toBe(false)
      expect(formatRange(n)).not.toContain('NaN')
    }
  })

  it('falls back to observed starts', () => {
    const j = job({ status: 'running', stage: 'inference', started_at: at(5), stage_starts: null })
    const observed: Partial<Record<JobStage, number>> = {
      downloading: T0 + 5000,
      preprocessing: T0 + 6000,
      inference: T0 + 10000,
    }
    const nodes = buildTimeline(j, T0 + 20000, observed)
    expect(formatRange(nodes[0])).toBe('0:10 → now · 10.0 s')
    expect(formatRange(nodes[1])).toBe('0:06 → 0:10 · 4.0 s')
    expect(formatRange(nodes[2])).toBe('0:05 → 0:06 · 1.0 s')
  })

  it('failed during inference', () => {
    const j = job({
      status: 'failed',
      stage: 'inference',
      started_at: at(5),
      finished_at: at(30),
      stage_starts: { downloading: at(5), preprocessing: at(6), inference: at(10) },
    })
    const nodes = buildTimeline(j, T0 + 60000, {})
    expect(nodes.map((n) => n.stage)).toEqual(['inference', 'preprocessing', 'downloading', 'queued'])
    expect(nodes[0].state).toBe('failed')
    expect(nodes[0]).toMatchObject({ startSec: 10, endSec: 30, durationSec: 20 })
  })

  it('falls back to a later known start when a stage start is missing', () => {
    const j = job({ status: 'running', stage: 'inference', started_at: at(5), stage_starts: null })
    const nodes = buildTimeline(j, T0 + 20000, { downloading: T0 + 5000, inference: T0 + 10000 })
    const byStage = Object.fromEntries(nodes.map((n) => [n.stage, n]))
    expect(byStage.downloading.endSec).toBe(10)
    expect(formatRange(byStage.downloading)).toBe('0:05 → 0:10 · 5.0 s')
    expect(formatRange(byStage.preprocessing)).not.toMatch(/→\s*$/)
  })

  it('ignores stale stage_starts beyond the current stage', () => {
    const j = job({
      status: 'running',
      stage: 'preprocessing',
      started_at: at(5),
      stage_starts: { downloading: at(5), preprocessing: at(6), inference: at(10) },
    })
    const nodes = buildTimeline(j, T0 + 20000, {})
    expect(nodes.map((n) => n.stage)).not.toContain('inference')
    expect(nodes[0].stage).toBe('preprocessing')
    expect(nodes[0].state).toBe('active')
  })

  it('awaiting_upload gives a single active queued node', () => {
    const nodes = buildTimeline(job({ status: 'awaiting_upload' }), T0 + 3000, {})
    expect(nodes).toHaveLength(1)
    expect(nodes[0]).toMatchObject({ stage: 'queued', state: 'active', startSec: 0, endSec: null })
  })

  it('failed before any worker stage marks queued failed', () => {
    const j = job({ status: 'failed', stage: null, finished_at: at(4) })
    const nodes = buildTimeline(j, T0 + 10000, {})
    expect(nodes).toHaveLength(1)
    expect(nodes[0].state).toBe('failed')
  })
})

describe('formatRange', () => {
  it('shows only the duration when start is unknown', () => {
    expect(formatRange({ stage: 'inference', state: 'done', startSec: null, endSec: null, durationSec: 3.7 })).toBe('3.7 s')
  })
  it('rounds before choosing the unit', () => {
    const n = { stage: 'inference', state: 'done', startSec: null, endSec: null, durationSec: 59.96 } as const
    expect(formatRange(n)).toBe('1:00')
  })
  it('never ends with a dangling arrow for a non-active node', () => {
    const n = { stage: 'inference', state: 'done', startSec: 5, endSec: null, durationSec: null } as const
    expect(formatRange(n)).toBe('')
  })
  it('is empty when nothing is known', () => {
    expect(formatRange({ stage: 'inference', state: 'done', startSec: null, endSec: null, durationSec: null })).toBe('')
  })
})
