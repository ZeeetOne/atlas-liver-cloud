export type ThemeChoice = 'auto' | 'light' | 'dark'

const KEY = 'atlas-theme'

const NEXT: Record<ThemeChoice, ThemeChoice> = { auto: 'light', light: 'dark', dark: 'auto' }

export function nextTheme(choice: ThemeChoice): ThemeChoice {
  return NEXT[choice]
}

/** Stored choice; anything missing, invalid or unreadable counts as Auto. */
export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

/** Sets `data-theme` on <html> (removed for Auto) and persists the choice. */
export function applyTheme(choice: ThemeChoice): void {
  const el = document.documentElement
  if (choice === 'auto') el.removeAttribute('data-theme')
  else el.setAttribute('data-theme', choice)
  try {
    if (choice === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    // Storage unavailable (private mode): the choice just won't persist.
  }
}
