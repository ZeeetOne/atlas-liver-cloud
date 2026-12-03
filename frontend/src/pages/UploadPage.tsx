import { useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError, createJob, markUploaded, uploadFile, validateFile } from '../api'
import { addJob, listJobs } from '../history'

export default function UploadPage() {
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [dragging, setDragging] = useState(false)
  const history = listJobs()

  function choose(f: File | undefined) {
    if (!f) return
    const err = validateFile(f)
    setError(err)
    setFile(err ? null : f)
    setProgress(0)
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    if (!busy) choose(e.dataTransfer.files[0])
  }

  async function start() {
    if (!file) return
    setBusy(true)
    setError(null)
    setProgress(0)
    try {
      const resp = await createJob(file)
      await uploadFile(resp, file, setProgress)
      try {
        await markUploaded(resp.job_id)
      } catch {
        // The file is already uploaded and the worker also accepts awaiting_upload jobs;
        // retrying would burn another daily quota slot, so continue to the job page.
      }
      addJob(resp.job_id, file.name)
      navigate(`/jobs/${resp.job_id}`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
      setBusy(false)
    }
  }

  return (
    <>
      <h1>Liver &amp; Tumor Segmentation from MRI</h1>
      <p>Upload a 3D MRI scan (T1 CE-MRI) in .nii or .nii.gz format, up to 200 MB.</p>
      <p className="muted">
        Want to see a result first? <Link to="/example">View an example →</Link>
      </p>

      <div
        className={`dropzone${dragging ? ' dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <p>{file ? file.name : 'Drag and drop a file here'}</p>
        <input
          ref={inputRef}
          type="file"
          accept=".nii,.gz,.nii.gz"
          hidden
          onChange={(e) => choose(e.target.files?.[0])}
        />
        <button type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
          Choose file
        </button>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {busy && (
        <div>
          <progress value={progress} max={1} aria-label="Upload progress" />
          <span> {Math.round(progress * 100)}%</span>
        </div>
      )}

      <button type="button" className="primary" disabled={!file || busy} onClick={start}>
        {busy ? 'Uploading...' : error && file ? 'Try again' : 'Upload & process'}
      </button>

      {history.length > 0 && (
        <section>
          <h2>History</h2>
          <ul className="history">
            {history.map((h) => (
              <li key={h.id}>
                <Link to={`/jobs/${h.id}`}>{h.filename}</Link>
                <time dateTime={h.createdAt}>{new Date(h.createdAt).toLocaleString('en-US')}</time>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
