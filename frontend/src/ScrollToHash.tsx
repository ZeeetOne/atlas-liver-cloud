import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

/** Scrolls to the #hash target after navigation, or to the top when there is no hash. */
export default function ScrollToHash() {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)))
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView()
    } else if (typeof window.scrollTo === 'function') {
      window.scrollTo(0, 0)
    }
  }, [pathname, hash])
  return null
}
