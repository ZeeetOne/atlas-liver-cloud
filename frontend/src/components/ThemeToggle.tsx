import { useState } from 'react'
import { applyTheme, nextTheme, readTheme } from '../theme'
import type { ThemeChoice } from '../theme'

const LABEL: Record<ThemeChoice, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' }
const DESCRIPTION: Record<ThemeChoice, string> = {
  auto: 'Theme: Auto (follows device)',
  light: 'Theme: Light',
  dark: 'Theme: Dark',
}

export default function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme)
  const next = nextTheme(choice)
  const hint = `${DESCRIPTION[choice]}. Switch to ${next}`

  function onClick() {
    applyTheme(next)
    setChoice(next)
  }

  return (
    <button type="button" className="theme-toggle" onClick={onClick} aria-label={hint} title={hint}>
      Theme: {LABEL[choice]}
    </button>
  )
}
