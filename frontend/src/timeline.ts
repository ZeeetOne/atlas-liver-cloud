import type { JobStage, JobView } from './api'
import { STEPS, formatDuration } from './progress'

export type TimelineStage = 'queued' | JobStage
export type NodeState = 'done' | 'active' | 'failed'

export interface TimelineNode {
  stage: TimelineStage
  state: NodeState
  /** Seconds since job.created_at. */
  startSec: number | null
  /** Null while active or unknown. */
  endSec: number | null
  durationSec: number | null
}

function parseMs(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** Start (epoch ms) of each shown worker stage; null where unknown. */
function workerStarts(
  job: JobView,
  stages: JobStage[],
  observed: Partial<Record<JobStage, number>>,
): (number | null)[] {
  const startedAt = parseMs(job.started_at)
  let cumulative: number | null = startedAt
  return stages.map((stage) => {
    const known = parseMs(job.stage_starts?.[stage]) ?? finiteNumber(observed[stage])
    let start = known
    if (start === null && job.status === 'done') start = cumulative
    const t = finiteNumber(job.timings?.[stage])
    cumulative = cumulative !== null && t !== null ? cumulative + t * 1000 : null
    return start
  })
}

/** Nodes for the processing timeline, newest first. */
export function buildTimeline(
  job: JobView,
  nowMs: number,
  observed: Partial<Record<JobStage, number>>,
): TimelineNode[] {
  const created = parseMs(job.created_at)
  if (created === null) return []
  const rel = (ms: number | null) => (ms === null ? null : (ms - created) / 1000)
  const finished = parseMs(job.finished_at)
  const startedAt = parseMs(job.started_at)
  const { status } = job

  // Which worker stages are shown.
  let stages: JobStage[] = []
  if (status === 'done') {
    stages = [...STEPS]
  } else if (status === 'running' || status === 'failed') {
    if (job.stage) {
      stages = STEPS.slice(0, STEPS.indexOf(job.stage) + 1)
    } else if (status === 'failed') {
      stages = STEPS.filter((s) => parseMs(job.stage_starts?.[s]) !== null || finiteNumber(observed[s]) !== null)
    }
  }
  const starts = workerStarts(job, stages, observed)

  const nodes: TimelineNode[] = []
  const terminal = status === 'done' || status === 'failed'

  // queued node
  const firstWorkerStart = starts.length > 0 ? starts[0] : null
  const queuedEnd = startedAt ?? firstWorkerStart
  const queuedActive = status === 'awaiting_upload' || status === 'queued'
  const queuedFailed = status === 'failed' && stages.length === 0
  const queuedEndMs = queuedActive ? null : (queuedEnd ?? (queuedFailed ? finished : null))
  nodes.push({
    stage: 'queued',
    state: queuedActive ? 'active' : queuedFailed ? 'failed' : 'done',
    startSec: 0,
    endSec: rel(queuedEndMs),
    durationSec: queuedActive
      ? Math.max(0, (nowMs - created) / 1000)
      : queuedEndMs !== null
        ? Math.max(0, (queuedEndMs - created) / 1000)
        : null,
  })

  stages.forEach((stage, i) => {
    const last = i === stages.length - 1
    const start = starts[i]
    const state: NodeState = last ? (status === 'failed' ? 'failed' : status === 'done' ? 'done' : 'active') : 'done'
    let end: number | null = starts.slice(i + 1).find((v) => v !== null) ?? null
    if (end === null && terminal) end = finished
    if (state === 'active') end = null

    let duration: number | null = null
    const timing = finiteNumber(job.timings?.[stage])
    if (state === 'done' && status === 'done' && timing !== null) duration = timing
    else if (state === 'active') duration = start !== null ? Math.max(0, (nowMs - start) / 1000) : null
    else if (start !== null && end !== null) duration = Math.max(0, (end - start) / 1000)

    nodes.push({ stage, state, startSec: rel(start), endSec: rel(end), durationSec: duration })
  })

  return nodes.reverse()
}

function formatSeconds(sec: number): string {
  const rounded = Math.round(sec * 10) / 10
  return rounded < 60 ? `${rounded.toFixed(1)} s` : formatDuration(rounded)
}

/** "0:05 → 0:09 · 3.7 s", "0:09 → now · 1:03", "3.7 s" when start unknown, "" when nothing known. */
export function formatRange(node: TimelineNode): string {
  const dur = node.durationSec !== null ? formatSeconds(node.durationSec) : null
  if (node.startSec === null) return dur ?? ''
  const start = formatDuration(node.startSec)
  const end = node.endSec !== null ? formatDuration(node.endSec) : node.state === 'active' ? 'now' : null
  if (end === null) return dur ?? ''
  const range = `${start} → ${end}`
  return dur !== null ? `${range} · ${dur}` : range
}
