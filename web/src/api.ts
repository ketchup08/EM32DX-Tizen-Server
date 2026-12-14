// Small typed client for the server's JSON API. The shapes are the server's own
// (src/lib/api-schemas.ts, derived from the database schema); this import is
// type-only, so no server code reaches the browser bundle.
import type {
  AppState,
  AppStatus,
  CertificatesView as Certificates,
  ImageInfo,
  LogEntry,
  PanelView as Panel,
  PanelInput,
  PanelWithStatus,
  Settings,
} from '../../src/lib/api-schemas'

export type { AppState, AppStatus, Certificates, ImageInfo, LogEntry, Panel, PanelInput, PanelWithStatus, Settings }

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method }
  if (body instanceof FormData) init.body = body
  else if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.headers = { 'Content-Type': 'application/json' }
  }
  const res = await fetch(path, init)
  if (res.status === 204) return undefined as T
  const data = (await res.json().catch(() => ({}))) as { error?: string; issues?: { path?: unknown[]; message?: string }[] }
  if (!res.ok) {
    const issues = (data.issues ?? []).map((i) => `${(i.path ?? []).join('.')}: ${i.message}`).join('; ')
    throw new ApiError(res.status, [data.error ?? `HTTP ${res.status}`, issues].filter(Boolean).join(' — '))
  }
  return data as T
}

export const api = {
  panels: () => request<PanelWithStatus[]>('GET', '/api/panels'),
  panel: (id: string) => request<PanelWithStatus>('GET', `/api/panels/${id}`),
  addPanel: (input: PanelInput) => request<PanelWithStatus>('POST', '/api/panels', input),
  updatePanel: (id: string, input: PanelInput) => request<PanelWithStatus>('PUT', `/api/panels/${id}`, input),
  deletePanel: (id: string) => request<void>('DELETE', `/api/panels/${id}`),
  install: (id: string) => request<AppStatus>('POST', `/api/panels/${id}/install`),
  events: (id: string) => request<LogEntry[]>('GET', `/api/panels/${id}/events?limit=30`),
  setImage: (id: string, file: File, title: string) => {
    const form = new FormData()
    form.append('file', file)
    form.append('title', title)
    return request<ImageInfo>('POST', `/api/panels/${id}/image`, form)
  },
  certificates: () => request<Certificates>('GET', '/api/certificates'),
  uploadP12: (author: File, distributor: File, password: string, newAuthor = false) => {
    const form = new FormData()
    form.append('author', author)
    form.append('distributor', distributor)
    form.append('password', password)
    form.append('newAuthor', String(newAuthor))
    return request<Certificates>('PUT', '/api/certificates', form)
  },
  settings: () => request<Settings>('GET', '/api/settings'),
}

export function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString() : '—'
}
