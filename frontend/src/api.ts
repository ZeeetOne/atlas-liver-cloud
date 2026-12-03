const BASE = import.meta.env.VITE_API_BASE_URL ?? ''

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

const MESSAGES: Record<string, string> = {
  busy: 'The server is busy with other jobs. Please try again in a few minutes.',
  daily_quota_reached: 'The daily quota has been reached. Please try again tomorrow.',
  service_paused: 'The service is temporarily paused. Please try again later.',
  file_too_large: 'The file exceeds the 200 MB size limit.',
  invalid_extension: 'Unsupported file format. Please use a .nii or .nii.gz file.',
  rate_limited: 'Too many requests. Please wait a moment and try again.',
  size_mismatch: 'The uploaded file size does not match. Please upload the file again.',
  upload_missing: 'The file was not uploaded. Please upload it again.',
  not_found: 'Job not found or expired.',
  example_unavailable: 'The example is not available yet.',
  network: 'Could not connect to the server. Please check your internet connection.',
}
const GENERIC = 'Something went wrong while processing your request. Please try again.'

export function messageForDetail(detail: string | undefined): string {
  return (detail && MESSAGES[detail]) || GENERIC
}

export class ApiError extends Error {
  readonly detail: string | undefined
  readonly status: number
  constructor(detail: string | undefined, status: number) {
    super(messageForDetail(detail))
    this.name = 'ApiError'
    this.detail = detail
    this.status = status
  }
}

export type JobStatus = 'awaiting_upload' | 'queued' | 'running' | 'done' | 'failed'
export type JobStage = 'downloading' | 'preprocessing' | 'inference' | 'postprocessing' | 'uploading'

export interface CreateJobResponse {
  job_id: string
  upload_url: string
  upload_method: string
  upload_headers: Record<string, string>
  expires_in: number
}

export interface JobView {
  job_id: string
  status: JobStatus
  stage: JobStage | null
  progress: number | null
  filename: string
  summary: Record<string, unknown> | null
  error: string | null
  created_at: string
  finished_at: string | null
  input_url?: string
  mask_url?: string
  uncertainty_url?: string
  started_at?: string | null
  stage_started_at?: string | null
  /** ISO start time per stage; older backends omit it. */
  stage_starts?: Partial<Record<JobStage, string>> | null
  /** Seconds per stage; only present once the job is done. */
  timings?: Partial<Record<JobStage, number>> | null
  /** Set once inference starts; shapes and spacings are in z,y,x order. */
  pipeline_info?: PipelineInfo | null
  model_epoch?: number | null
}

export interface PipelineInfo {
  input_shape: number[]
  input_spacing: number[]
  crop_shape: number[]
  resampled_shape: number[]
  target_spacing: number[]
  patch: number[]
  n_windows: number
}

/** Client-side pre-check; returns an English error message or null if OK. */
export function validateFile(file: File): string | null {
  if (!/\.nii(\.gz)?$/i.test(file.name)) return messageForDetail('invalid_extension')
  if (file.size > MAX_UPLOAD_BYTES) return messageForDetail('file_too_large')
  return null
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, init)
  } catch {
    throw new ApiError('network', 0)
  }
  if (!res.ok) {
    let detail: string | undefined
    try {
      const data = await res.json()
      if (typeof data?.detail === 'string') detail = data.detail
    } catch {
      /* non-JSON body */
    }
    throw new ApiError(detail, res.status)
  }
  return (await res.json()) as T
}

export function createJob(file: File): Promise<CreateJobResponse> {
  return request('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, size_bytes: file.size }),
  })
}

export function uploadFile(
  resp: CreateJobResponse,
  file: File,
  onProgress: (frac: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(resp.upload_method || 'PUT', resp.upload_url)
    for (const [k, v] of Object.entries(resp.upload_headers)) xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1)
        resolve()
      } else {
        reject(new ApiError(undefined, xhr.status))
      }
    }
    xhr.onerror = () => reject(new ApiError('network', 0))
    xhr.onabort = () => reject(new ApiError('network', 0))
    xhr.send(file)
  })
}

export function markUploaded(jobId: string): Promise<{ status: JobStatus }> {
  return request(`/api/jobs/${encodeURIComponent(jobId)}/uploaded`, { method: 'POST' })
}

export function getJob(jobId: string): Promise<JobView> {
  return request(`/api/jobs/${encodeURIComponent(jobId)}`)
}

export interface ExampleUrls {
  input_url: string
  mask_url: string
  uncertainty_url: string
}

/** Signed URLs for the recorded example; 404 `example_unavailable` until it is published. */
export function getExample(): Promise<ExampleUrls> {
  return request('/api/example')
}

export function getStatus(): Promise<{ paused: boolean }> {
  return request('/api/status')
}
