import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createJob, getExample, getJob, messageForDetail, validateFile } from './api'

const KNOWN = [
  'busy',
  'daily_quota_reached',
  'service_paused',
  'file_too_large',
  'invalid_extension',
  'rate_limited',
  'size_mismatch',
  'upload_missing',
  'not_found',
  'example_unavailable',
]

function fakeFile(name: string, size: number): File {
  const f = new File(['x'], name)
  Object.defineProperty(f, 'size', { value: size })
  return f
}

afterEach(() => vi.unstubAllGlobals())

describe('messageForDetail', () => {
  it('maps every backend detail code to a distinct English message', () => {
    const msgs = KNOWN.map((d) => messageForDetail(d))
    expect(new Set(msgs).size).toBe(KNOWN.length)
    for (const m of msgs) expect(m).not.toMatch(/unknown|error|[Ss]erver sedang|Silakan/)
  })

  it('falls back to a generic message for unknown or missing codes', () => {
    expect(messageForDetail('wat')).toBe(messageForDetail(undefined))
    expect(messageForDetail('wat')).toMatch(/something went wrong/i)
  })
})

describe('validateFile', () => {
  it('accepts .nii and .nii.gz case-insensitively', () => {
    expect(validateFile(fakeFile('a.nii', 10))).toBeNull()
    expect(validateFile(fakeFile('A.NII.GZ', 10))).toBeNull()
  })
  it('rejects bad extension and oversize', () => {
    expect(validateFile(fakeFile('a.png', 10))).toBe(messageForDetail('invalid_extension'))
    expect(validateFile(fakeFile('a.nii', 200 * 1024 * 1024 + 1))).toBe(
      messageForDetail('file_too_large'),
    )
    expect(validateFile(fakeFile('a.nii', 200 * 1024 * 1024))).toBeNull()
  })
})

describe('requests', () => {
  it('createJob posts filename and size and returns the body', async () => {
    const body = { job_id: 'j1', upload_url: 'u', upload_method: 'PUT', upload_headers: {}, expires_in: 900 }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    const res = await createJob(fakeFile('a.nii.gz', 5))
    expect(res.job_id).toBe('j1')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/jobs')
    expect(JSON.parse(init.body)).toEqual({ filename: 'a.nii.gz', size_bytes: 5 })
  })

  it('maps HTTP error detail to an ApiError with an English message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'busy' }), { status: 503 })),
    )
    await expect(createJob(fakeFile('a.nii', 5))).rejects.toMatchObject({
      name: 'ApiError',
      detail: 'busy',
      status: 503,
      message: messageForDetail('busy'),
    })
  })

  it('handles non-JSON error bodies with the generic message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 502 })))
    const err = await getJob('x').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.message).toBe(messageForDetail(undefined))
  })

  it('maps network failures to a connection message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const err = await getJob('x').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.detail).toBe('network')
    expect(err.message).toMatch(/connect/i)
  })

  it('getExample returns the signed URLs from /api/example', async () => {
    const body = { input_url: 'i', mask_url: 'm', uncertainty_url: 'u' }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(getExample()).resolves.toEqual(body)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/example')
  })

  it('getExample maps 404 example_unavailable to an ApiError with an English message', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ detail: 'example_unavailable' }), { status: 404 }),
        ),
    )
    const err = await getExample().catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(404)
    expect(err.detail).toBe('example_unavailable')
    expect(err.message).toBe('The example is not available yet.')
  })
})
