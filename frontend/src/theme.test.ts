import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyTheme, nextTheme, readTheme } from './theme'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

describe('nextTheme', () => {
  it('cycles auto -> light -> dark -> auto', () => {
    expect(nextTheme('auto')).toBe('light')
    expect(nextTheme('light')).toBe('dark')
    expect(nextTheme('dark')).toBe('auto')
  })
})

describe('readTheme', () => {
  it('is auto with nothing stored', () => {
    expect(readTheme()).toBe('auto')
  })
  it('reads light and dark', () => {
    localStorage.setItem('atlas-theme', 'light')
    expect(readTheme()).toBe('light')
    localStorage.setItem('atlas-theme', 'dark')
    expect(readTheme()).toBe('dark')
  })
  it('treats garbage as auto', () => {
    localStorage.setItem('atlas-theme', 'purple')
    expect(readTheme()).toBe('auto')
  })
  it('does not throw when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(readTheme()).toBe('auto')
  })
})

describe('applyTheme', () => {
  it('sets attribute and storage for light and dark', () => {
    applyTheme('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('atlas-theme')).toBe('light')
    applyTheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('atlas-theme')).toBe('dark')
  })
  it('removes attribute and storage for auto', () => {
    applyTheme('dark')
    applyTheme('auto')
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem('atlas-theme')).toBeNull()
  })
  it('does not throw when storage throws, and still sets the attribute', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(() => applyTheme('dark')).not.toThrow()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(() => applyTheme('auto')).not.toThrow()
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })
})
