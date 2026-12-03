import { describe, expect, it } from 'vitest'
import type { JobView } from './api'
import { STEPS, elapsedSeconds, formatDuration, stepStates } from './progress'

const T0 = Date.parse('2026-12-03T10:00:00Z')
const iso = (offsetS: number) => new Date(T0 + offsetS * 1000).toISOString()

function job(over: Partial<JobView>): JobView {
  return {
    job_id: 'j1',
    status: 'running',
    stage: null,
    progress: null,
    filename: 'im4.nii.gz',
    summary: null,
    error: null,
    created_at: iso(0),
    finished_at: null,
    ...over,
  }
}

describe('formatDuration', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(59)).toBe('0:59')
    expect(formatDuration(61)).toBe('1:01')
    expect(formatDuration(3600)).toBe('1:00:00')
    expect(formatDuration(3725.9)).toBe('1:02:05')
  })
  it('clamps negative and non-finite values to 0:00', () => {
    expect(formatDuration(-5)).toBe('0:00')
    expect(formatDuration(Number.NaN)).toBe('0:00')
  })
})

describe('elapsedSeconds', () => {
  it('uses the server difference for a finished job', () => {
    const j = job({ status: 'done', finished_at: iso(252) })
    expect(elapsedSeconds(j, T0 + 999_000)).toBe(252)
  })
  it('uses the server difference for a failed job', () => {
    const j = job({ status: 'failed', finished_at: iso(30) })
    expect(elapsedSeconds(j, T0 + 999_000)).toBe(30)
  })
  it('counts from created_at for a running job', () => {
    expect(elapsedSeconds(job({}), T0 + 161_000)).toBe(161)
  })
  it('clamps to 0 when the browser clock is behind the server', () => {
    expect(elapsedSeconds(job({}), T0 - 5_000)).toBe(0)
  })
})

describe('stepStates', () => {
  it('lists the stages in pipeline order', () => {
    expect(STEPS).toEqual(['downloading', 'preprocessing', 'inference', 'postprocessing', 'uploading'])
  })

  it('marks every step done with timings for a done job', () => {
    const j = job({
      status: 'done',
      finished_at: iso(252),
      timings: { downloading: 3, preprocessing: 5, inference: 231, postprocessing: 9, uploading: 4 },
    })
    expect(stepStates(j, T0 + 300_000, {})).toEqual([
      { stage: 'downloading', state: 'done', seconds: 3 },
      { stage: 'preprocessing', state: 'done', seconds: 5 },
      { stage: 'inference', state: 'done', seconds: 231 },
      { stage: 'postprocessing', state: 'done', seconds: 9 },
      { stage: 'uploading', state: 'done', seconds: 4 },
    ])
  })

  it('shows null durations for a done job without timings', () => {
    const j = job({ status: 'done', finished_at: iso(252), timings: null })
    for (const s of stepStates(j, T0, {})) {
      expect(s.state).toBe('done')
      expect(s.seconds).toBeNull()
    }
  })

  it('after a reload only knows the active step duration', () => {
    const j = job({ stage: 'inference', stage_started_at: iso(10) })
    const states = stepStates(j, T0 + 70_000, {})
    expect(states.map((s) => s.state)).toEqual(['done', 'done', 'active', 'pending', 'pending'])
    expect(states[0].seconds).toBeNull()
    expect(states[1].seconds).toBeNull()
    expect(states[2].seconds).toBe(60)
    expect(states[3].seconds).toBeNull()
    expect(states[4].seconds).toBeNull()
  })

  it('clamps the active duration at 0 under clock skew', () => {
    const j = job({ stage: 'inference', stage_started_at: iso(10) })
    expect(stepStates(j, T0, {})[2].seconds).toBe(0)
  })

  it('derives earlier durations from consecutive observed starts', () => {
    const j = job({ stage: 'inference', stage_started_at: iso(10) })
    const observed = { downloading: T0 + 2_000, preprocessing: T0 + 5_000, inference: T0 + 10_000 }
    const states = stepStates(j, T0 + 40_000, observed)
    expect(states[0]).toEqual({ stage: 'downloading', state: 'done', seconds: 3 })
    expect(states[1]).toEqual({ stage: 'preprocessing', state: 'done', seconds: 5 })
    expect(states[2]).toEqual({ stage: 'inference', state: 'active', seconds: 30 })
  })

  it('falls back to the observed start when stage_started_at is missing', () => {
    const j = job({ stage: 'preprocessing' })
    const states = stepStates(j, T0 + 9_000, { preprocessing: T0 + 4_000 })
    expect(states[1]).toEqual({ stage: 'preprocessing', state: 'active', seconds: 5 })
  })

  it('keeps every step pending while queued', () => {
    const states = stepStates(job({ status: 'queued' }), T0 + 5_000, {})
    expect(states.every((s) => s.state === 'pending' && s.seconds === null)).toBe(true)
  })
})
