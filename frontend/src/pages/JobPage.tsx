import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, getJob } from '../api'
import CaseBadge from '../components/CaseBadge'
import ElapsedTimer from '../components/ElapsedTimer'
import ResultDownloads from '../components/ResultDownloads'
import StepList from '../components/StepList'
import SummaryCard from '../components/SummaryCard'
import { explainStage } from '../explain'
import type { JobStage, JobStatus, JobView } from '../api'

const Viewer = lazy(() => import('../components/Viewer'))

const POLL_MS = 3000

const STATUS_LABEL: Record<JobStatus, string> = {
  awaiting_upload: 'Waiting for upload',
  queued: 'Queued',
  running: 'Processing',
  done: 'Done',
  failed: 'Failed',
}

type Observed = Partial<Record<JobStage, number>>

/** Remember when each stage started (server time if known, else now), the first time we see it. */
function observeStage(prev: Observed, j: JobView): Observed {
  if (!j.stage || prev[j.stage] !== undefined) return prev
  const server = j.stage_started_at ? Date.parse(j.stage_started_at) : Number.NaN
  return { ...prev, [j.stage]: Number.isFinite(server) ? server : Date.now() }
}

export default function JobPage() {
  const { id } = useParams()
  // Keyed on the id so all job state (job, observed stage starts) resets when navigating between jobs.
  return <JobDetails key={id} id={id} />
}

function JobDetails({ id }: { id: string | undefined }) {
  const [job, setJob] = useState<JobView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [observed, setObserved] = useState<Observed>({})

  useEffect(() => {
    if (!id) return
    const jobId = id
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined

    async function poll() {
      try {
        const j = await getJob(jobId)
        if (!active) return
        setJob(j)
        setObserved((prev) => observeStage(prev, j))
        setError(null)
        if (j.status === 'done' || j.status === 'failed') return
      } catch (e) {
        if (!active) return
        if (e instanceof ApiError && e.status === 404) {
          setError('Job not found or expired.')
          return
        }
        setError(e instanceof ApiError ? e.message : 'Something went wrong.')
      }
      timer = setTimeout(poll, POLL_MS)
    }
    poll()

    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id])

  return (
    <>
      <p>
        <Link to="/">&larr; Back</Link>
      </p>
      <h1>Job status</h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {job && (
        <section>
          <div className="job-head">
            <div className="job-file">
              <strong>{job.filename}</strong>
              <CaseBadge filename={job.filename} />
            </div>
            <ElapsedTimer job={job} />
          </div>
          <p>
            Status: <span className={`badge ${job.status}`}>{STATUS_LABEL[job.status]}</span>
          </p>
          {(job.status === 'queued' || job.status === 'running') && (
            <>
              <StepList job={job} observed={observed} />
              <ExplainPanel job={job} />
            </>
          )}
          {job.status === 'done' && (
            <details className="breakdown">
              <summary>Processing breakdown</summary>
              <StepList job={job} observed={observed} />
            </details>
          )}
          {job.status === 'failed' && <p className="error">{job.error ?? 'Processing failed.'}</p>}
          {job.status === 'done' && (
            <div className="result-slot">
              {job.input_url && job.mask_url ? (
                <>
                  <Suspense fallback={<p>Loading viewer...</p>}>
                    <Viewer
                      inputUrl={job.input_url}
                      maskUrl={job.mask_url}
                      uncertaintyUrl={job.uncertainty_url}
                    />
                  </Suspense>
                  <SummaryCard summary={job.summary} />
                  <ResultDownloads
                    filename={job.filename}
                    maskUrl={job.mask_url}
                    uncertaintyUrl={job.uncertainty_url}
                  />
                </>
              ) : (
                <p className="error">Results are not available yet. Please reload the page.</p>
              )}
            </div>
          )}
        </section>
      )}
    </>
  )
}

function ExplainPanel({ job }: { job: JobView }) {
  const stage = job.status === 'running' && job.stage ? job.stage : 'queued'
  const { title, body } = explainStage(stage, job.pipeline_info ?? null)
  return (
    <section className="explain" aria-live="polite">
      <h2>What is happening now</h2>
      <p className="explain-title">{title}</p>
      <p>{body}</p>
    </section>
  )
}
