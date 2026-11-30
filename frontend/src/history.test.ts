import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addJob, listJobs } from './history'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('history', () => {
  it('stores jobs newest first with filename and createdAt', () => {
    addJob('a', 'a.nii')
    addJob('b', 'b.nii.gz')
    const jobs = listJobs()
    expect(jobs.map((j) => j.id)).toEqual(['b', 'a'])
    expect(jobs[0].filename).toBe('b.nii.gz')
    expect(Number.isNaN(Date.parse(jobs[0].createdAt))).toBe(false)
  })

  it('keeps at most 20 most recent entries', () => {
    for (let i = 0; i < 25; i++) addJob(`id${i}`, `f${i}.nii`)
    const jobs = listJobs()
    expect(jobs).toHaveLength(20)
    expect(jobs[0].id).toBe('id24')
    expect(jobs[19].id).toBe('id5')
  })

  it('deduplicates by id', () => {
    addJob('a', 'a.nii')
    addJob('a', 'a.nii')
    expect(listJobs()).toHaveLength(1)
  })

  it('does not crash when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => addJob('a', 'a.nii')).not.toThrow()
    expect(listJobs()).toEqual([])
  })

  it('returns [] for corrupt stored data', () => {
    localStorage.setItem('atlas.jobs', '{not json')
    expect(listJobs()).toEqual([])
    localStorage.setItem('atlas.jobs', '{"a":1}')
    expect(listJobs()).toEqual([])
  })
})
