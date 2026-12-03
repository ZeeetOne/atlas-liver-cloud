import type { JobView } from '../api'
import { elapsedSeconds, formatDuration } from '../progress'
import { useNow } from '../useNow'

const EXPECTED_HINT = 'typically about 4 minutes on Cloud Run'

export default function ElapsedTimer({ job }: { job: JobView }) {
  const finished = job.status === 'done' || job.status === 'failed'
  const now = useNow(!finished)
  const elapsed = formatDuration(elapsedSeconds(job, now))

  if (job.status === 'done') {
    return (
      <p className="elapsed" role="timer">
        Completed in <strong>{elapsed}</strong>
      </p>
    )
  }
  if (job.status === 'failed') {
    return (
      <p className="elapsed" role="timer">
        Stopped after <strong>{elapsed}</strong>
      </p>
    )
  }
  return (
    <p className="elapsed" role="timer">
      Elapsed <strong>{elapsed}</strong> <span className="muted">· {EXPECTED_HINT}</span>
    </p>
  )
}
