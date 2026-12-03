import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { JobView } from '../api'
import { explainStage } from '../explain'
import ElapsedTimer from './ElapsedTimer'
import Timeline from './Timeline'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const T0 = Date.now() - 72_000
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

const running = job({
  stage: 'inference',
  progress: 0.42,
  started_at: at(5),
  stage_starts: { downloading: at(5), preprocessing: at(5.3), inference: at(9) },
})

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const items = () => Array.from(container.querySelectorAll('li'))

describe('Timeline', () => {
  it('lists a running job newest first with the active node marked', () => {
    act(() => root.render(<Timeline job={running} observed={{}} />))
    const titles = [
      explainStage('inference', null).title,
      explainStage('preprocessing', null).title,
      explainStage('downloading', null).title,
      explainStage('queued', null).title,
    ]
    const lis = items()
    expect(lis).toHaveLength(4)
    lis.forEach((li, i) => expect(li.textContent).toContain(titles[i]))
    expect(lis[0].getAttribute('aria-current')).toBe('step')
    expect(lis[0].textContent).toContain('→ now')
    expect(lis.slice(1).every((li) => !li.hasAttribute('aria-current'))).toBe(true)
    expect(container.querySelector('ol')?.getAttribute('aria-label')).toBe('Processing timeline')
  })

  it('shows range and full explanation on finished nodes', () => {
    act(() => root.render(<Timeline job={running} observed={{}} />))
    const pre = items()[1]
    expect(pre.textContent).toContain('0:05 → 0:09')
    expect(pre.textContent).toContain(explainStage('preprocessing', null).body)
  })

  it('shows a progress bar only in the active inference node', () => {
    act(() => root.render(<Timeline job={running} observed={{}} />))
    const bars = items().map((li) => li.querySelector('progress') !== null)
    expect(bars).toEqual([true, false, false, false])
  })

  it('has one stable live region with only the newest title', () => {
    act(() => root.render(<Timeline job={running} observed={{}} />))
    const live = container.querySelectorAll('[aria-live]')
    expect(live).toHaveLength(1)
    expect(live[0].textContent).toBe(explainStage('inference', null).title)
    expect(live[0].textContent).not.toContain('→ now')
    expect(live[0].querySelector('progress')).toBeNull()
    expect(container.querySelector('li[aria-live]')).toBeNull()
  })

  it('renders six done nodes, none current, for a done job', () => {
    const done = job({
      status: 'done',
      started_at: at(5),
      finished_at: at(60),
      timings: { downloading: 1, preprocessing: 4, inference: 40, postprocessing: 3, uploading: 1 },
    })
    act(() => root.render(<Timeline job={done} observed={{}} />))
    expect(items()).toHaveLength(6)
    expect(container.querySelector('[aria-current]')).toBeNull()
  })

  it('marks the last node failed for a failed job', () => {
    const failed = job({
      status: 'failed',
      stage: 'preprocessing',
      started_at: at(5),
      finished_at: at(20),
      stage_starts: { downloading: at(5), preprocessing: at(6) },
    })
    act(() => root.render(<Timeline job={failed} observed={{}} />))
    expect(items()[0].className).toContain('failed')
    expect(items()[0].textContent).toContain('✕')
  })
})

describe('ElapsedTimer', () => {
  it('does not show a static time estimate while running', () => {
    act(() => root.render(<ElapsedTimer job={running} />))
    expect(container.textContent).toContain('Elapsed')
    expect(container.textContent).not.toMatch(/typical|minutes on/)
  })
})
