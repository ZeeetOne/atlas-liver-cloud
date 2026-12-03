import type { JobStage, JobView } from './api'

/** Worker stages in pipeline order. */
export const STEPS: JobStage[] = ['downloading', 'preprocessing', 'inference', 'postprocessing', 'uploading']

/** "m:ss", or "h:mm:ss" from one hour; negative or invalid values give "0:00". */
export function formatDuration(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

function parseMs(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

/** Total job time: server difference once finished, otherwise time since creation (clamped ≥ 0). */
export function elapsedSeconds(job: JobView, nowMs: number): number {
  const created = parseMs(job.created_at)
  if (created === null) return 0
  const finished = parseMs(job.finished_at)
  if ((job.status === 'done' || job.status === 'failed') && finished !== null) {
    return Math.max(0, (finished - created) / 1000)
  }
  return Math.max(0, (nowMs - created) / 1000)
}
