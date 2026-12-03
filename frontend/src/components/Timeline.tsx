import type { JobStage, JobView } from '../api'
import { explainStage } from '../explain'
import { buildTimeline, formatRange } from '../timeline'
import { useNow } from '../useNow'

const ICON = { done: '✓', active: '', failed: '✕' } as const

interface Props {
  job: JobView
  /** Stage -> epoch ms, as seen while polling (fallback when the backend sends no stage_starts). */
  observed: Partial<Record<JobStage, number>>
}

/** Persistent processing timeline: one node per started stage, newest on top. */
export default function Timeline({ job, observed }: Props) {
  const live = job.status === 'queued' || job.status === 'running'
  const now = useNow(live)
  const nodes = buildTimeline(job, now, observed)
  const pct = Math.round(Math.min(1, Math.max(0, job.progress ?? 0)) * 100)

  const newest = nodes[0]
  const newestTitle = newest ? explainStage(newest.stage, job.pipeline_info ?? null).title : ''

  return (
    <>
    <p className="sr-only" aria-live="polite">
      {newestTitle}
    </p>
    <ol className="timeline" aria-label="Processing timeline">
      {nodes.map((node) => {
        const { title, body } = explainStage(node.stage, job.pipeline_info ?? null)
        const range = formatRange(node)
        return (
          <li
            key={node.stage}
            className={`tl-node ${node.state}`}
            aria-current={node.state === 'active' ? 'step' : undefined}
          >
            <span className="tl-dot" aria-hidden="true">
              {ICON[node.state]}
            </span>
            <div className="tl-content">
              <div className="tl-head">
                <span className="tl-title">{title}</span>
                {range && <span className="tl-range">{range}</span>}
              </div>
              <p className="tl-body">{body}</p>
              {node.state === 'active' && node.stage === 'inference' && (
                <span className="tl-progress">
                  <progress value={pct} max={100} aria-label="Inference progress" />
                  <span>{pct}%</span>
                </span>
              )}
            </div>
          </li>
        )
      })}
    </ol>
    </>
  )
}
