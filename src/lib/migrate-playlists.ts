import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Db } from './db.js'
import { panelDir, playlistDir } from './panel-app/paths.js'

/**
 * The playlists migration, after the schema moved (drizzle/0001): the old
 * `panel_playlists` rows become the global `playlists` (names unique ignoring
 * case, duplicates disambiguated), their per-panel cursors become
 * `panel_playlist_rotation` rows, the entries and scheduler entries are
 * copied, and the pictures a playlist entry shows become owned by their
 * playlist — their bytes are copied into playlists/<playlistId>/ (the file id
 * is a content hash, so any panel's copy has the same bytes; a picture
 * already there is left alone). Then the legacy tables go.
 *
 * A fresh database has no legacy tables, so nothing happens. Runs once, on
 * every start, and is a no-op when the legacy tables are gone.
 */
export function migratePlaylists(db: Db, dataDir: string): void {
  const exists = (table: string): boolean =>
    db.$client.prepare('SELECT 1 FROM sqlite_master WHERE type = \'table\' AND name = ?').get(table) !== undefined
  if (!exists('panel_playlists_legacy')) return

  db.transaction(() => {
    const copy = (sql: string, ...params: unknown[]): void => {
      db.$client.prepare(sql).run(...params)
    }

    // The playlists, keeping the old ids, names unique ignoring case.
    const old = db.$client.prepare('SELECT id, name FROM panel_playlists_legacy ORDER BY id').all() as { id: number; name: string }[]
    const seen = new Map<string, number>()
    for (const row of old) {
      const key = row.name.toLowerCase()
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      copy('INSERT INTO playlists (id, name) VALUES (?, ?)', row.id, n > 1 ? `${row.name} (${n})` : row.name)
    }

    // Each old playlist row's cursor for its panel.
    copy('INSERT INTO panel_playlist_rotation (panel_id, playlist_id, cursor, taken_at) SELECT panel_id, id, cursor, taken_at FROM panel_playlists_legacy')
    // Entries and scheduler entries (the playlist ids are the old ones, kept).
    copy('INSERT INTO playlist_entries (id, playlist_id, position, type, image, url, render_options) SELECT id, playlist_id, position, type, image, url, render_options FROM playlist_entries_legacy')
    copy(
      'INSERT INTO scheduler_entries (id, panel_id, position, type, cron, image, url, playlist, render_options, set_at) SELECT id, panel_id, position, type, cron, image, url, playlist, render_options, set_at FROM scheduler_entries_legacy',
    )
    // Pictures: a picture a playlist entry shows belongs to that playlist (the
    // oldest one when several show it), and one row per file is enough; every
    // other picture stays with its panel.
    copy(`
      INSERT INTO scheduler_images (panel_id, playlist_id, file_id, file_name, mime, title, uploaded_at)
      SELECT NULL,
        (SELECT pp.id FROM playlist_entries_legacy pe JOIN panel_playlists_legacy pp ON pe.playlist_id = pp.id WHERE pe.image = s.file_id ORDER BY pp.id LIMIT 1),
        s.file_id, s.file_name, s.mime, s.title, s.uploaded_at
      FROM scheduler_images_legacy s
      WHERE s.rowid = (SELECT MIN(s2.rowid) FROM scheduler_images_legacy s2 WHERE s2.file_id = s.file_id)
        AND EXISTS (SELECT 1 FROM playlist_entries_legacy pe WHERE pe.image = s.file_id)
      UNION ALL
      SELECT s.panel_id, NULL, s.file_id, s.file_name, s.mime, s.title, s.uploaded_at
      FROM scheduler_images_legacy s
      WHERE NOT EXISTS (SELECT 1 FROM playlist_entries_legacy pe WHERE pe.image = s.file_id)
    `)

    movePlaylistPictureBytes(db, dataDir)

    // The old tables are only copies now.
    db.$client.exec('DROP TABLE panel_playlists_legacy; DROP TABLE playlist_entries_legacy; DROP TABLE scheduler_images_legacy; DROP TABLE scheduler_entries_legacy')
  })
}

/** Copy a playlist-owned picture into playlists/<playlistId>/<file>, from any panel's folder (the file id is a content hash). */
function movePlaylistPictureBytes(db: Db, dataDir: string): void {
  const rows = db.$client
    .prepare('SELECT file_id, playlist_id, file_name FROM scheduler_images WHERE playlist_id IS NOT NULL')
    .all() as { file_id: string; playlist_id: number; file_name: string }[]
  if (rows.length === 0) return
  const panelIds = db.$client.prepare('SELECT id FROM panels').all() as { id: string }[]
  for (const row of rows) {
    const dest = join(playlistDir(dataDir, row.playlist_id), row.file_name)
    if (existsSync(dest)) continue
    for (const { id } of panelIds) {
      const dir = join(panelDir(dataDir, id), 'scheduler-images')
      let found: string | undefined
      try {
        found = readdirSync(dir).find((name) => name.startsWith(`${row.file_id}.`))
      } catch {
        continue // no such panel folder
      }
      if (!found) continue
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(join(dir, found), dest)
      break
    }
  }
}