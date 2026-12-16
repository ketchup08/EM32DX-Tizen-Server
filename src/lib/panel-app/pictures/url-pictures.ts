import type { Clock } from '../../clock.js'
import { toIso } from '../../time.js'
import type { PanelEvents } from '../events.js'
import { asPicture, checkImage } from './image-file.js'
import type { PanelLog } from '../store/panel-log.js'
import type { PictureLibrary } from './library.js'
import type { Transaction } from '../store/transaction.js'
import type { UrlPictureRepo } from '../store/url-picture-repo.js'
import type { Timings } from '../timings.js'

/*
 * The url entries' pictures: downloaded when they are due (which ones, the
 * timeline says: dueDownloads), kept as the panel's pictures, and the last
 * one per url remembered (UrlPictureRepo) with the entry time it was for.
 * One download at a time per url; a failed one is tried again later.
 */

export interface UrlPictureFetcherOptions {
  /** How a picture is downloaded; default: fetch, at most `fetch.maxBytes`. */
  download?: (url: string, signal: AbortSignal) => Promise<Uint8Array>
}

export class UrlPictureFetcher {
  /** The downloads going on (and the entry time each is for), per panel and url. */
  private readonly downloads = new PerPanelUrl<{ run: Promise<void>; forAt: number }>()
  /** When the last download of each url failed (ms), per panel: tried again `fetch.retryMs` later at the earliest. */
  private readonly failedAt = new PerPanelUrl<number>()
  private readonly download: (url: string, signal: AbortSignal) => Promise<Uint8Array>

  constructor(
    private readonly repo: UrlPictureRepo,
    private readonly transaction: Transaction,
    private readonly pictures: PictureLibrary,
    private readonly panelLog: PanelLog,
    private readonly clock: Clock,
    private readonly timings: Timings['fetch'],
    private readonly log: (panelId: string, message: string) => void,
    private readonly events: PanelEvents,
    options: UrlPictureFetcherOptions = {},
  ) {
    this.download = options.download ?? ((url, signal) => downloadPicture(url, signal, timings.maxBytes))
  }

  /** Whether a url entry's picture is being downloaded for the panel. */
  downloading(panelId: string): boolean {
    return this.downloads.has(panelId)
  }

  /**
   * Downloads the pictures that are due. Waits `fetch.waitMs` at most (a
   * longer download goes on). Never throws: a download that fails is logged,
   * and the picture before it stays.
   */
  async fetch(panelId: string, due: { url: string; forAt: number }[]): Promise<void> {
    if (!due.length) return
    let stop: (() => void) | undefined
    const waited = new Promise<void>((resolve) => (stop = this.clock.setTimeout(resolve, this.timings.waitMs)))
    await Promise.race([Promise.all(due.map(({ url, forAt }) => this.fetchUrl(panelId, url, forAt))), waited])
    stop?.()
  }

  /**
   * Downloads a url entry's picture and keeps it as the url's, once at a
   * time per url. One going on for an earlier time of the entry is not this
   * one's: another follows it.
   */
  private fetchUrl(panelId: string, url: string, forAt: number): Promise<void> {
    const going = this.downloads.get(panelId, url)
    if (going && going.forAt >= forAt) return going.run
    if (going) return going.run.then(() => this.fetchUrl(panelId, url, forAt))
    const failed = this.failedAt.get(panelId, url)
    if (failed !== undefined && this.clock.now() - failed < this.timings.retryMs) return Promise.resolve()
    const run = this.download(url, AbortSignal.timeout(this.timings.timeoutMs))
      .then(asPicture)
      .then((data) => {
        const picture = { data, title: url, ...checkImage(data) }
        this.transaction(() => {
          this.pictures.store(panelId, picture)
          this.repo.put(panelId, { url, fileId: picture.fileId, forAt: toIso(forAt), fetchedAt: toIso(this.clock.now()) })
        })
        this.failedAt.delete(panelId, url)
        this.log(panelId, `downloaded ${url} (${data.length} bytes, picture ${picture.fileId})`)
        this.events.emit({ type: 'urlPictureStored', panelId, url, fileId: picture.fileId })
      })
      .catch((err: Error) => {
        this.failedAt.set(panelId, url, this.clock.now())
        this.log(panelId, `downloading ${url} failed: ${err.message}`)
        try {
          this.panelLog.add(panelId, 'download', JSON.stringify({ url, error: err.message }))
        } catch {
          // the panel is gone
        }
      })
      .finally(() => {
        if (this.downloads.get(panelId, url)?.run === run) this.downloads.delete(panelId, url)
      })
    this.downloads.set(panelId, url, { run, forAt })
    return run
  }
}

/**
 * A picture from a URL, never from a cache on the way: the same URL may give
 * a different picture every time.
 */
async function downloadPicture(url: string, signal: AbortSignal, maxBytes: number): Promise<Uint8Array> {
  const res = await fetch(url, { signal, headers: { Accept: 'image/*', 'Cache-Control': 'no-cache', Pragma: 'no-cache' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw new Error('the picture is too large')
  const data = new Uint8Array(await res.arrayBuffer())
  if (data.length > maxBytes) throw new Error('the picture is too large')
  return data
}

/** Values per panel and url (the url entries' downloads). */
class PerPanelUrl<V> {
  private readonly byPanel = new Map<string, Map<string, V>>()

  get(panelId: string, url: string): V | undefined {
    return this.byPanel.get(panelId)?.get(url)
  }

  set(panelId: string, url: string, value: V): void {
    let urls = this.byPanel.get(panelId)
    if (!urls) this.byPanel.set(panelId, (urls = new Map()))
    urls.set(url, value)
  }

  delete(panelId: string, url: string): void {
    const urls = this.byPanel.get(panelId)
    if (!urls) return
    urls.delete(url)
    if (!urls.size) this.byPanel.delete(panelId)
  }

  /** Whether the panel has any. */
  has(panelId: string): boolean {
    return this.byPanel.has(panelId)
  }
}
