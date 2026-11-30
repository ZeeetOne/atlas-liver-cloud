import { useEffect, useState } from 'react'
import { getStatus } from '../api'

export default function PausedBanner() {
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    let active = true
    getStatus()
      .then((s) => {
        if (active) setPaused(s.paused)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])
  if (!paused) return null
  return (
    <div className="banner" role="alert">
      Layanan sedang dijeda sementara karena batas anggaran tercapai. Unggahan baru tidak dapat
      diproses saat ini.
    </div>
  )
}
