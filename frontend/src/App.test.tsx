import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

// Tell React this is a test environment so act() works without warnings.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  // JobPage and PausedBanner call the API; never let them reach the network.
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function renderAt(path: string) {
  act(() => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    )
  })
}

function navLinks(): HTMLAnchorElement[] {
  return Array.from(container.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Main"] a'))
}

describe('App shell', () => {
  it('shows the six nav items in order', () => {
    renderAt('/')
    expect(navLinks().map((a) => a.textContent)).toEqual([
      'Home',
      'Upload',
      'Example',
      'Dataset',
      'Model',
      'Architecture',
    ])
  })

  it('marks Upload active on a job page', () => {
    renderAt('/jobs/abc')
    const upload = navLinks().find((a) => a.textContent === 'Upload')
    expect(upload?.classList.contains('active')).toBe(true)
    const home = navLinks().find((a) => a.textContent === 'Home')
    expect(home?.classList.contains('active')).toBe(false)
  })

  it('renders the Home page at /', () => {
    renderAt('/')
    expect(container.querySelector('h1')?.textContent).toBe(
      'Liver & tumor segmentation from 3D MRI, on Google Cloud',
    )
  })

  it('renders the Upload page at /upload', () => {
    renderAt('/upload')
    expect(container.querySelector('h1')?.textContent).toBe('Liver & Tumor Segmentation from MRI')
  })

  it('renders the Dataset page', () => {
    renderAt('/dataset')
    expect(container.querySelector('h1')?.textContent).toBe('Dataset')
  })

  it('renders the Architecture page', () => {
    renderAt('/architecture')
    expect(container.querySelector('h1')?.textContent).toBe('Cloud architecture')
  })

  it('scrolls to the hash target on navigation', () => {
    const scrollIntoView = vi.fn()
    const scrollTo = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo
    renderAt('/dataset#splits')
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect((scrollIntoView.mock.contexts[0] as HTMLElement).id).toBe('splits')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('scrolls to the top when there is no hash', () => {
    const scrollTo = vi.fn()
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo
    renderAt('/dataset')
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
  })
})
