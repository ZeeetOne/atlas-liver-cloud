import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import ArchitecturePage from './ArchitecturePage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root.render(
      <MemoryRouter>
        <ArchitecturePage />
      </MemoryRouter>,
    )
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const NODE_LABELS = [
  'Browser',
  'Firebase Hosting',
  'Cloud Run · atlas-api',
  'Cloud Storage (uploads/ · results/ · models/)',
  'Pub/Sub · atlas-uploads',
  'Cloud Run · atlas-worker (PyTorch CPU)',
  'Firestore · jobs',
  // side lane
  'Cloud Build',
  'Artifact Registry',
  'Cloud Run',
  'Cloud Scheduler',
  'sweep',
  'Pub/Sub DLQ',
  'atlas-api',
  'Budget',
  'Pub/Sub',
  'kill-switch function',
  // region
  'europe-west9 (Paris)',
]

describe('ArchitecturePage', () => {
  it('keeps the page title and has the six sections', () => {
    expect(container.querySelector('h1')?.textContent).toBe('Cloud architecture')
    const h = Array.from(container.querySelectorAll('h2')).map((e) => e.textContent ?? '')
    expect(h).toEqual([
      'Overview',
      'Life of one job',
      'Why these services',
      'Security & data',
      'Scaling & cost controls',
      'CI/CD',
    ])
  })

  it('draws the cloud diagram with every node label', () => {
    const svg = container.querySelector('.figure svg[role="img"]')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('aria-label') || svg?.getAttribute('aria-labelledby')).toBeTruthy()
    const texts = Array.from(svg!.querySelectorAll('text')).map((t) => t.textContent ?? '')
    for (const label of NODE_LABELS) expect(texts).toContain(label)
  })

  it('uses only cd-prefixed classes inside the diagram (global classes like .main would restyle SVG shapes)', () => {
    const els = Array.from(container.querySelectorAll('.figure svg [class]'))
    const stray = els.flatMap((e) => Array.from(e.classList)).filter((c) => !c.startsWith('cd-'))
    expect(stray).toEqual([])
  })

  it('walks through the seven steps of one job', () => {
    const steps = container.querySelectorAll('section[aria-labelledby="life"] ol > li')
    expect(steps).toHaveLength(7)
  })

  it('has one row per service in the "Why these services" table', () => {
    const rows = container.querySelectorAll('section[aria-labelledby="why"] table tbody tr')
    expect(rows).toHaveLength(10)
    const names = Array.from(rows).map((r) => r.querySelector('th, td')?.textContent ?? '')
    expect(names).toEqual([
      'Firebase Hosting',
      'Cloud Run · atlas-api',
      'Cloud Run · atlas-worker',
      'Cloud Storage',
      'Pub/Sub',
      'Firestore',
      'Cloud Scheduler',
      'Cloud Build',
      'Artifact Registry',
      'Budget + kill switch',
    ])
  })

  it('states the configured limits', () => {
    const text = container.querySelector('section[aria-labelledby="scaling"]')?.textContent ?? ''
    expect(text).toContain('200 MB')
    expect(text).toContain('10 jobs per day')
    expect(text).toMatch(/worker 2/)
    expect(text).toMatch(/api 3/)
  })

  it('links measured timing to the recorded example and gives no time estimates', () => {
    const links = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'))
    expect(links).toContain('/example')
    expect(container.textContent).not.toMatch(/limited rights/)
    expect(container.textContent).not.toMatch(/typically|about \d+ min|~\s*\d+\s*min/i)
  })
})
