import { useEffect, useState } from 'react'

/** Current time in ms, refreshed every `intervalMs` while `ticking` is true. */
export function useNow(ticking: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [ticking, intervalMs])
  return now
}
