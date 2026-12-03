import type { JobStage, JobView } from './api'

/** Worker stages in pipeline order. */
export const STEPS: JobStage[] = ['downloading', 'preprocessing', 'inference', 'postprocessing', 'uploading']

export type StepState = 'done' | 'active' | 'pending'

export interface StepInfo {
  stage: JobStage
  state: StepState
  seconds: number | null
}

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

/** Start (ms) of the current stage: server timestamp when known, else what the page observed. */
export function stageStartMs(job: JobView, observed: Partial<Record<JobStage, number>>): number | null {
  if (!job.stage) return null
  return parseMs(job.stage_started_at) ?? observed[job.stage] ?? null
}

/**
 * Per-step state and duration.
 * `observed` holds the start (ms) of each stage as seen by the page across polls; it lets
 * finished steps of a live job show a duration. Unknown durations are null.
 */
export function stepStates(
  job: JobView,
  nowMs: number,
  observed: Partial<Record<JobStage, number>>,
): StepInfo[] {
  if (job.status === 'done') {
    return STEPS.map((stage) => {
      const t = job.timings?.[stage]
      return { stage, state: 'done', seconds: typeof t === 'number' && Number.isFinite(t) ? t : null }
    })
  }

  const idx = job.stage ? STEPS.indexOf(job.stage) : -1
  if (idx < 0 || job.status !== 'running') {
    return STEPS.map((stage) => ({ stage, state: 'pending', seconds: null }))
  }

  const activeStart = stageStartMs(job, observed)
  return STEPS.map((stage, i): StepInfo => {
    if (i < idx) {
      const start = observed[stage]
      const end = i + 1 === idx ? activeStart : observed[STEPS[i + 1]]
      const seconds = start != null && end != null ? Math.max(0, (end - start) / 1000) : null
      return { stage, state: 'done', seconds }
    }
    if (i === idx) {
      const seconds = activeStart !== null ? Math.max(0, (nowMs - activeStart) / 1000) : null
      return { stage, state: 'active', seconds }
    }
    return { stage, state: 'pending', seconds: null }
  })
}
