import { describe, expect, it } from 'vitest'
import type { JobView } from './api'
import { STEPS, elapsedSeconds, formatDuration } from './progress'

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

describe('STEPS', () => {
  it('lists the stages in pipeline order', () => {
    expect(STEPS).toEqual(['downloading', 'preprocessing', 'inference', 'postprocessing', 'uploading'])
  })
})
