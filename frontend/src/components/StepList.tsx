import type { JobStage, JobView } from '../api'
import { formatDuration, stepStates } from '../progress'
import { useNow } from '../useNow'

const STEP_LABEL: Record<JobStage, string> = {
  downloading: 'Download',
  preprocessing: 'Preprocess',
  inference: 'Inference',
  postprocessing: 'Postprocess',
  uploading: 'Upload result',
}

const ICON = { done: '✓', active: '●', pending: '○' } as const

interface Props {
  job: JobView
  observed: Partial<Record<JobStage, number>>
}

export default function StepList({ job, observed }: Props) {
  const now = useNow(job.status === 'running')
  const steps = stepStates(job, now, observed)
  const pct = Math.round(Math.min(1, Math.max(0, job.progress ?? 0)) * 100)

  return (
    <ol className="steps" aria-label="Processing steps">
      {steps.map(({ stage, state, seconds }) => (
        <li key={stage} className={`step ${state}`} aria-current={state === 'active' ? 'step' : undefined}>
          <span className="step-icon" aria-hidden="true">
            {ICON[state]}
          </span>
          <span className="step-label">{STEP_LABEL[stage]}</span>
          <span className="step-time">
            {state === 'pending' ? '' : seconds === null ? '—' : formatDuration(seconds)}
            {state === 'active' && ' …'}
          </span>
          {state === 'active' && stage === 'inference' && (
            <span className="step-progress">
              <progress value={pct} max={100} aria-label="Inference progress" />
              <span>{pct}%</span>
            </span>
          )}
        </li>
      ))}
    </ol>
  )
}
