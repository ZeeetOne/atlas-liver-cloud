import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import DatasetPage from './DatasetPage'
import ModelPage from './ModelPage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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

function render(el: React.ReactElement) {
  act(() => {
    root.render(<MemoryRouter>{el}</MemoryRouter>)
  })
}

function headings(): string[] {
  return Array.from(container.querySelectorAll('h2')).map((h) => h.textContent ?? '')
}

function hrefs(): string[] {
  return Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? '')
}

describe('DatasetPage', () => {
  it('has the six sections', () => {
    render(<DatasetPage />)
    const h = headings()
    expect(h.some((t) => t.startsWith('About'))).toBe(true)
    expect(h).toContain('Acquisition')
    expect(h).toContain('Annotations')
    expect(h).toContain('Splits')
    expect(h).toContain('Our copy: the 60 training cases')
    expect(h).toContain('Licence & citation')
    expect(container.querySelector('h1')?.textContent).toBe('Dataset')
  })

  it('credits the licence, the paper and the official site', () => {
    render(<DatasetPage />)
    expect(container.textContent).toContain('CC BY-NC-SA 4.0')
    const links = hrefs()
    expect(links).toContain('https://doi.org/10.3390/data8050079')
    expect(links).toContain('https://atlas-challenge.u-bourgogne.fr/dataset')
    expect(links).toContain('https://creativecommons.org/licenses/by-nc-sa/4.0/')
  })

  it('shows the project split from split.json', () => {
    render(<DatasetPage />)
    const splits = container.querySelector('section[aria-labelledby="splits"]')
    expect(splits?.textContent).toContain('52')
    expect(splits?.textContent).toContain('8')
    expect(splits?.textContent).toContain('im55')
  })

  it('displays the phase label "unkown" as "unknown"', () => {
    render(<DatasetPage />)
    expect(container.textContent).toContain('unknown')
    expect(container.textContent).not.toContain('unkown')
  })
})

describe('ModelPage', () => {
  it('no longer has a dataset section and links to the Dataset page', () => {
    render(<ModelPage />)
    expect(container.querySelector('#dataset')).toBeNull()
    expect(hrefs()).toContain('/dataset')
    expect(container.textContent).not.toMatch(/\d\s*[–-]\s*\d+ minutes/)
  })
})
