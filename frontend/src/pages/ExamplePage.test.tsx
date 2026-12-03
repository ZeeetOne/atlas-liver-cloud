import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ExamplePage from './ExamplePage'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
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

describe('ExamplePage timeline', () => {
  it('shows real ranges for the recorded run', () => {
    act(() => {
      root.render(
        <MemoryRouter>
          <ExamplePage />
        </MemoryRouter>,
      )
    })
    const ranges = Array.from(container.querySelectorAll('.tl-range')).map((e) => e.textContent ?? '')
    // created 12:36:45.4 -> started 12:37:07.3 = 21.9 s in the queue
    expect(ranges.some((r) => r.startsWith('0:00 → 0:21'))).toBe(true)
    // inference starts after queue (21.9) + downloading (0.3) + preprocessing (3.7) = 25.9 s
    expect(ranges.some((r) => r.startsWith('0:25 → 2:15'))).toBe(true)
  })
})
