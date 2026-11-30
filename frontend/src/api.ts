const BASE = import.meta.env.VITE_API_BASE_URL ?? ''

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

const MESSAGES: Record<string, string> = {
  busy: 'Server sedang sibuk memproses job lain. Coba lagi beberapa menit lagi.',
  daily_quota_reached: 'Kuota harian sudah habis. Silakan coba lagi besok.',
  service_paused: 'Layanan sedang dijeda sementara. Silakan coba lagi nanti.',
  file_too_large: 'Ukuran file melebihi batas 200 MB.',
  invalid_extension: 'Format file tidak didukung. Gunakan file .nii atau .nii.gz.',
  rate_limited: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.',
  size_mismatch: 'Ukuran file yang terunggah tidak sesuai. Silakan unggah ulang.',
  upload_missing: 'File belum terunggah. Silakan unggah ulang.',
  not_found: 'Job tidak ditemukan atau sudah kedaluwarsa.',
  network: 'Gagal terhubung ke server. Periksa koneksi internet Anda.',
}
const GENERIC = 'Terjadi kesalahan. Gagal memproses permintaan, silakan coba lagi.'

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
}

/** Client-side pre-check; returns an Indonesian error message or null if OK. */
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

export function getStatus(): Promise<{ paused: boolean }> {
  return request('/api/status')
}
