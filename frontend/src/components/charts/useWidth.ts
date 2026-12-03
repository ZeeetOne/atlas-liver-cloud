import { useEffect, useRef, useState } from 'react'

/** Tracks an element's content width so SVG charts draw at real pixel size (text stays legible on phones). */
export function useWidth<T extends HTMLElement>(fallback = 640) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setWidth(Math.max(240, Math.floor(el.clientWidth)))
    update()
    // Not available in very old browsers or jsdom: keep the first measured width.
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** Clean, evenly spaced ticks from 0 to at least `max`. */
export function niceTicks(max: number, target = 5): number[] {
  if (max <= 0) return [0]
  const raw = max / target
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag
  const ticks: number[] = []
  for (let i = 0; i * step < max + step * 0.999; i++) ticks.push(Number((i * step).toFixed(6)))
  return ticks
}
