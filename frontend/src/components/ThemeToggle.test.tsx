import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import ThemeToggle from './ThemeToggle'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

function mount() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<ThemeToggle />))
}

function button(): HTMLButtonElement {
  return container.querySelector('button') as HTMLButtonElement
}

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

describe('ThemeToggle', () => {
  it('starts as Auto with empty storage', () => {
    mount()
    expect(button().textContent).toContain('Auto')
    expect(button().type).toBe('button')
    expect(button().getAttribute('aria-label')).toContain('Switch to light')
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })

  it('cycles Auto -> Light -> Dark -> Auto and updates the attribute', () => {
    mount()
    const expected: [string, string | undefined][] = [
      ['Light', 'light'],
      ['Dark', 'dark'],
      ['Auto', undefined],
    ]
    for (const [label, attr] of expected) {
      act(() => button().click())
      expect(button().textContent).toContain(label)
      expect(document.documentElement.dataset.theme).toBe(attr)
    }
  })

  it('starts as Dark when storage says dark', () => {
    localStorage.setItem('atlas-theme', 'dark')
    mount()
    expect(button().textContent).toContain('Dark')
  })
})
