import type { JobStage, JobView, PipelineInfo } from './api'
import raw from './data/example.json'
import { STEPS } from './progress'

/** A recorded done job (from `data/example.json`), without signed URLs. */
export type ExampleRecord = JobView & { status: 'done'; source_job_id: string; finished_at: string }

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isDate(v: unknown): v is string {
  return typeof v === 'string' && Number.isFinite(Date.parse(v))
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function timingsOf(v: unknown): Partial<Record<JobStage, number>> | null {
  if (!isObject(v)) return null
  const out: Partial<Record<JobStage, number>> = {}
  for (const stage of STEPS) {
    const t = v[stage]
    if (finite(t)) out[stage] = t
  }
  return out
}

function pipelineInfoOf(v: unknown): PipelineInfo | null {
  if (!isObject(v)) return null
  const arrays = ['input_shape', 'input_spacing', 'crop_shape', 'resampled_shape', 'target_spacing', 'patch']
  const ok = arrays.every((k) => Array.isArray(v[k]) && (v[k] as unknown[]).every(finite))
  return ok && finite(v.n_windows) ? (v as unknown as PipelineInfo) : null
}

/**
 * Validate and normalise `example.json`. Returns null for the placeholder
 * (`source_job_id: null`) or any record missing the fields the page needs.
 */
export function parseExample(data: unknown): ExampleRecord | null {
  if (!isObject(data)) return null
  const id = data.source_job_id
  if (typeof id !== 'string' || !id) return null
  if (typeof data.filename !== 'string' || !data.filename) return null
  if (!isDate(data.created_at) || !isDate(data.finished_at)) return null
  if (!isObject(data.summary)) return null
  return {
    job_id: id,
    source_job_id: id,
    status: 'done',
    stage: null,
    progress: 1,
    error: null,
    filename: data.filename,
    summary: data.summary,
    timings: timingsOf(data.timings),
    pipeline_info: pipelineInfoOf(data.pipeline_info),
    model_epoch: finite(data.model_epoch) ? data.model_epoch : null,
    created_at: data.created_at,
    started_at: isDate(data.started_at) ? data.started_at : null,
    finished_at: data.finished_at,
  }
}

/** Finish date of the recorded run, e.g. "December 4, 2026" (UTC so it does not shift per viewer). */
export function exampleDate(ex: ExampleRecord): string {
  return new Date(ex.finished_at).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

/** The committed example, or null while it is still the placeholder. */
export const example = parseExample(raw)
