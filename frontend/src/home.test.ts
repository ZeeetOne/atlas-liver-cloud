import { describe, expect, it } from 'vitest'
import exampleRaw from './data/example.json'
import { homeStats } from './home'
import { report } from './report'

describe('homeStats', () => {
  it('takes Dice from the model report and the run time from the recorded example', () => {
    expect(homeStats(report, exampleRaw)).toEqual({
      liverDice: '93.8%',
      tumorDice: '62.6%',
      exampleRun: '2:19',
    })
  })

  it('gives no run time for the placeholder example', () => {
    expect(homeStats(report, { source_job_id: null }).exampleRun).toBeNull()
  })
})
