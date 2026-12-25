import { and, asc, eq, notInArray } from 'drizzle-orm'
import type { UrlPicture } from '../../api-schemas.js'
import type { Db } from '../../db.js'
import { urlPictures } from '../../schema.js'
import type { Downloads } from '../scheduler/timeline.js'

/*
 * The last picture downloaded per url entry's URL (`url_pictures`): its file
 * id (a picture in PictureRepo) and the entry time it was for.
 */

export class UrlPictureRepo {
  constructor(private readonly db: Db) {}

  list(panelId: string): UrlPicture[] {
    return this.db
      .select({ url: urlPictures.url, fileId: urlPictures.fileId, forAt: urlPictures.forAt, fetchedAt: urlPictures.fetchedAt })
      .from(urlPictures)
      .where(eq(urlPictures.panelId, panelId))
      .all()
  }

  /** The last downloads, by url, as the timeline takes them. */
  downloaded(panelId: string): Downloads {
    return new Map(this.list(panelId).map((p) => [p.url, { fileId: p.fileId, forAt: Date.parse(p.forAt) }]))
  }

  /** The picture (file id) downloaded last for each url, by any panel: what the web UI shows of a playlist's url entry. */
  latest(): ReadonlyMap<string, string> {
    const rows = this.db.select({ url: urlPictures.url, fileId: urlPictures.fileId }).from(urlPictures).orderBy(asc(urlPictures.fetchedAt)).all()
    return new Map(rows.map((r) => [r.url, r.fileId]))
  }

  /** The url's picture is now `picture` (replacing the one before). */
  put(panelId: string, picture: UrlPicture): void {
    const { url, ...row } = picture
    this.db
      .insert(urlPictures)
      .values({ panelId, url, ...row })
      .onConflictDoUpdate({ target: [urlPictures.panelId, urlPictures.url], set: row })
      .run()
  }

  /** The downloads of every url but `urls` go. */
  keepOnly(panelId: string, urls: ReadonlySet<string>): void {
    this.db
      .delete(urlPictures)
      .where(and(eq(urlPictures.panelId, panelId), notInArray(urlPictures.url, [...urls])))
      .run()
  }
}
