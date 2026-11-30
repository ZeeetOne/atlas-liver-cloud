import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, getJob } from '../api'
import SummaryCard from '../components/SummaryCard'
import { maskFilename } from '../format'
import type { JobStage, JobStatus, JobView } from '../api'

const Viewer = lazy(() => import('../components/Viewer'))

const POLL_MS = 3000

const STATUS_LABEL: Record<JobStatus, string> = {
  awaiting_upload: 'Menunggu unggahan',
  queued: 'Dalam antrean',
  running: 'Sedang diproses',
  done: 'Selesai',
  failed: 'Gagal',
}

const STAGE_LABEL: Record<JobStage, string> = {
  downloading: 'Mengunduh file',
  preprocessing: 'Pra-pemrosesan',
  inference: 'Inferensi model',
  postprocessing: 'Pasca-pemrosesan',
  uploading: 'Mengunggah hasil',
}

export default function JobPage() {
  const { id } = useParams()
  const [job, setJob] = useState<JobView | null>(null)
  const [error, setError] = useState<string | null>(null)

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
        setError(null)
        if (j.status === 'done' || j.status === 'failed') return
      } catch (e) {
        if (!active) return
        if (e instanceof ApiError && e.status === 404) {
          setError('Job tidak ditemukan atau sudah kedaluwarsa')
          return
        }
        setError(e instanceof ApiError ? e.message : 'Terjadi kesalahan.')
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
        <Link to="/">&larr; Kembali</Link>
      </p>
      <h1>Status job</h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {job && (
        <section>
          <p>
            <strong>{job.filename}</strong>
          </p>
          <p>
            Status: <span className={`badge ${job.status}`}>{STATUS_LABEL[job.status]}</span>
          </p>
          {job.stage && job.status === 'running' && <p>Tahap: {STAGE_LABEL[job.stage]}</p>}
          {job.status === 'running' && (
            <div>
              <progress value={job.progress ?? 0} max={1} aria-label="Progres pemrosesan" />
              <span> {Math.round((job.progress ?? 0) * 100)}%</span>
            </div>
          )}
          {job.status === 'failed' && <p className="error">{job.error ?? 'Pemrosesan gagal.'}</p>}
          {job.status === 'done' && (
            <div className="result-slot">
              {job.input_url && job.mask_url ? (
                <>
                  <Suspense fallback={<p>Memuat viewer...</p>}>
                    <Viewer inputUrl={job.input_url} maskUrl={job.mask_url} />
                  </Suspense>
                  <SummaryCard summary={job.summary} />
                  <p>
                    <a
                      className="button-link"
                      href={job.mask_url}
                      download={maskFilename(job.filename)}
                    >
                      Unduh mask (.nii.gz)
                    </a>
                  </p>
                </>
              ) : (
                <p className="error">Hasil belum tersedia. Coba muat ulang halaman.</p>
              )}
            </div>
          )}
        </section>
      )}
    </>
  )
}
