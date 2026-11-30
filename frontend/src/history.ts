const KEY = 'atlas.jobs'
const MAX = 20

export interface HistoryEntry {
  id: string
  filename: string
  createdAt: string
}

export function listJobs(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const data: unknown = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    return data
      .filter((e) => e && typeof e.id === 'string' && typeof e.filename === 'string')
      .slice(0, MAX)
  } catch {
    return []
  }
}

export function addJob(id: string, filename: string): void {
  try {
    const rest = listJobs().filter((e) => e.id !== id)
    const next = [{ id, filename, createdAt: new Date().toISOString() }, ...rest].slice(0, MAX)
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* storage unavailable */
  }
}
