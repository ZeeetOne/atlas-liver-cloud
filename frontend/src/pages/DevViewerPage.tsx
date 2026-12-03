import { Suspense, lazy } from 'react'
import SummaryCard from '../components/SummaryCard'

const Viewer = lazy(() => import('../components/Viewer'))

const FAKE_SUMMARY = {
  liver_ml: 1523.4,
  tumor_ml: 48.7,
  tumor_burden_pct: 3.2,
}

/** Dev-only manual check; files live in public/dev-data (git-ignored). */
export default function DevViewerPage() {
  return (
    <>
      <h1>Dev viewer</h1>
      <Suspense fallback={<p>Loading viewer...</p>}>
        <Viewer inputUrl="/dev-data/im4.nii.gz" maskUrl="/dev-data/im4_mask.nii.gz" />
      </Suspense>
      <SummaryCard summary={FAKE_SUMMARY} />
    </>
  )
}
