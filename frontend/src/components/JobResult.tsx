import { lazy, Suspense } from 'react'
import type { ReactNode } from 'react'
import type { JobView } from '../api'
import ResultDownloads from './ResultDownloads'
import StepList from './StepList'
import SummaryCard from './SummaryCard'
import { SHOW_UNCERTAINTY } from '../features'

const Viewer = lazy(() => import('./Viewer'))

export interface ResultUrls {
  inputUrl: string
  maskUrl: string
  uncertaintyUrl?: string
}

interface Props {
  /** A done job (live or recorded). */
  job: JobView
  /** Signed URLs; null while unavailable (then `unavailable` is shown instead of viewer and downloads). */
  urls: ResultUrls | null
  unavailable: ReactNode
  breakdownOpen?: boolean
  /** Keep the summary visible without URLs (recorded example). */
  summaryWithoutUrls?: boolean
  /** When set, the input MRI is offered as a download with this label. */
  inputDownloadLabel?: string
  /** Rendered after the downloads. */
  downloadsHint?: ReactNode
}

/** Done-job layout: processing breakdown, viewer, summary and downloads. */
export default function JobResult({
  job,
  urls,
  unavailable,
  breakdownOpen = false,
  summaryWithoutUrls = false,
  inputDownloadLabel,
  downloadsHint,
}: Props) {
  const uncertaintyUrl = SHOW_UNCERTAINTY ? urls?.uncertaintyUrl : undefined
  return (
    <>
      <details className="breakdown" open={breakdownOpen}>
        <summary>Processing breakdown</summary>
        <StepList job={job} observed={{}} />
      </details>
      <div className="result-slot">
        {urls ? (
          <>
            <Suspense fallback={<p>Loading viewer...</p>}>
              <Viewer inputUrl={urls.inputUrl} maskUrl={urls.maskUrl} uncertaintyUrl={uncertaintyUrl} />
            </Suspense>
            <SummaryCard summary={job.summary} />
            <ResultDownloads
              filename={job.filename}
              maskUrl={urls.maskUrl}
              uncertaintyUrl={uncertaintyUrl}
              inputUrl={inputDownloadLabel ? urls.inputUrl : undefined}
              inputLabel={inputDownloadLabel}
            />
            {downloadsHint}
          </>
        ) : (
          <>
            {unavailable}
            {summaryWithoutUrls && <SummaryCard summary={job.summary} />}
          </>
        )}
      </div>
    </>
  )
}
