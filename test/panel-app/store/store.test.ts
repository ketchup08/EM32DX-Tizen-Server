import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ImageInfo } from '../../../src/lib/api-schemas.js'
import { type Db, openDb } from '../../../src/lib/db.js'
import { panelDir } from '../../../src/lib/panel-app/paths.js'
import type { SchedulerEntry } from '../../../src/lib/panel-app/scheduler/model.js'
import { PackageRepo } from '../../../src/lib/panel-app/store/package-repo.js'
import { PanelStateRepo } from '../../../src/lib/panel-app/store/panel-state-repo.js'
import { PictureRepo } from '../../../src/lib/panel-app/store/picture-repo.js'
import { SchedulerRepo } from '../../../src/lib/panel-app/store/scheduler-repo.js'
import { transactionOf } from '../../../src/lib/panel-app/store/transaction.js'
import { UrlPictureRepo } from '../../../src/lib/panel-app/store/url-picture-repo.js'
import { PanelRegistry } from '../../../src/lib/panels/registry.js'
import { tempDir } from '../../helpers/certs.js'

let db: Db
let dataDir: string
let cleanup: () => void
let panelId: string

beforeEach(() => {
  const tmp = tempDir()
  ;({ dir: dataDir, cleanup } = tmp)
  db = openDb(':memory:')
  panelId = new PanelRegistry(db).add({ name: 'P', host: '10.0.0.5' }).id
})
afterEach(() => cleanup())

const entry = (type: SchedulerEntry['type'], fields: Partial<Pick<SchedulerEntry, 'cron' | 'image' | 'setAt'>> = {}): SchedulerEntry => ({
  id: 0,
  type,
  cron: type === 'now' ? null : '0 7 * * *',
  image: null,
  url: null,
  playlist: null,
  options: {},
  setAt: null,
  takenAt: null,
  ...fields,
})

describe('SchedulerRepo', () => {
  it('appends after the last entry, also after one in between was removed', () => {
    const repo = new SchedulerRepo(db)
    repo.replace(panelId, { standby: 'wifi', entries: [entry('wake'), entry('wake', { cron: '0 8 * * *' }), entry('wake', { cron: '0 9 * * *' })] })
    const [, middle] = repo.get(panelId).entries
    expect(repo.remove(panelId, middle!.id)).toBe(true)
    expect(repo.remove(panelId, middle!.id)).toBe(false)
    repo.append(panelId, entry('wake', { cron: '0 10 * * *' }))
    expect(repo.get(panelId).entries.map((e) => e.cron)).toEqual(['0 7 * * *', '0 9 * * *', '0 10 * * *'])
  })

  it('removes a now entry only while it is the same one, and replaces one when another becomes the now entry', () => {
    const repo = new SchedulerRepo(db)
    repo.replace(panelId, { standby: 'wifi', entries: [entry('now', { image: 'a', setAt: '2026-10-28T10:00:00.000Z' }), entry('wake')] })
    const [now, wake] = repo.get(panelId).entries
    repo.removeNowIf(panelId, { ...now!, setAt: '2026-10-28T09:00:00.000Z' }) // an older one: set anew meanwhile
    expect(repo.get(panelId).entries).toHaveLength(2)

    repo.update(panelId, wake!.id, entry('now', { image: 'b', setAt: '2026-10-28T11:00:00.000Z' }), { replacingNow: now!.id })
    expect(repo.get(panelId).entries).toMatchObject([{ id: wake!.id, type: 'now', image: 'b' }])
    repo.removeNowIf(panelId, repo.get(panelId).entries[0]!)
    expect(repo.get(panelId).entries).toEqual([])
  })

  it('never makes a scheduler for a panel that is not there', () => {
    expect(() => new SchedulerRepo(db).get('nope')).toThrow('no panel nope')
  })

  it('writes all or nothing in a transaction', () => {
    const repo = new SchedulerRepo(db)
    const before = repo.get(panelId)
    expect(() =>
      transactionOf(db)(() => {
        repo.replace(panelId, { standby: 'wifi', entries: [] })
        throw new Error('later step failed')
      }),
    ).toThrow('later step failed')
    expect(repo.get(panelId)).toEqual(before)
  })
})

describe('PictureRepo', () => {
  const info = (fileId: string, fileName = `${fileId}.png`): ImageInfo => ({ id: 0, playlistId: null, fileId, fileName, mime: 'image/png', title: '', uploadedAt: '2026-10-28T10:00:00.000Z' })

  it('keeps a picture’s row and file together', () => {
    const repo = new PictureRepo(db, dataDir)
    repo.save(panelId, info('a'), Buffer.from('A'))
    repo.save(panelId, info('b'), Buffer.from('B'))
    expect(repo.get(panelId, 'a')).toMatchObject({ ...info('a'), id: expect.any(Number) })
    expect(repo.byName(panelId, 'b.png')).toMatchObject({ ...info('b'), id: expect.any(Number) })
    expect(repo.get(panelId, 'c')).toBeNull()
    expect(repo.read(panelId, info('a'))).toEqual(Buffer.from('A'))
    repo.delete(panelId, [info('a')])
    expect(repo.list(panelId)).toEqual([expect.objectContaining({ ...info('b'), id: expect.any(Number) })])
    expect(existsSync(join(panelDir(dataDir, panelId), 'scheduler-images', 'a.png'))).toBe(false)
  })

  it('reads nothing for a row whose file is gone', () => {
    const repo = new PictureRepo(db, dataDir)
    repo.save(panelId, info('a'), Buffer.from('A'))
    rmSync(join(panelDir(dataDir, panelId), 'scheduler-images', 'a.png'))
    expect(repo.read(panelId, info('a'))).toBeNull()
  })
})

describe('UrlPictureRepo', () => {
  it('keeps the last picture per url, and forgets the urls no entry has', () => {
    const repo = new UrlPictureRepo(db)
    const at = (h: number) => `2026-10-28T${String(h).padStart(2, '0')}:00:00.000Z`
    repo.put(panelId, { url: 'https://a', fileId: 'a1', forAt: at(7), fetchedAt: at(7) })
    repo.put(panelId, { url: 'https://a', fileId: 'a2', forAt: at(8), fetchedAt: at(8) })
    repo.put(panelId, { url: 'https://b', fileId: 'b1', forAt: at(7), fetchedAt: at(7) })
    expect(repo.downloaded(panelId)).toEqual(
      new Map([
        ['https://a', { fileId: 'a2', forAt: Date.parse(at(8)) }],
        ['https://b', { fileId: 'b1', forAt: Date.parse(at(7)) }],
      ]),
    )
    repo.keepOnly(panelId, new Set(['https://b']))
    expect(repo.list(panelId).map((p) => p.url)).toEqual(['https://b'])
    repo.keepOnly(panelId, new Set())
    expect(repo.list(panelId)).toEqual([])
  })
})

describe('PackageRepo', () => {
  it('has a package only while its file is there', () => {
    const repo = new PackageRepo(db, dataDir)
    const info = { version: '2.0.0', size: 3, source: 'abc', builtAt: '2026-10-28T10:00:00.000Z' }
    expect(repo.get(panelId)).toBeNull()
    repo.save(panelId, info, Buffer.from('wgt'))
    expect(repo.get(panelId)).toEqual(info)
    expect(repo.read(panelId)).toEqual(Buffer.from('wgt'))
    expect(existsSync(`${repo.path(panelId)}.part`)).toBe(false)
    rmSync(repo.path(panelId))
    expect(repo.get(panelId)).toBeNull()
    expect(repo.read(panelId)).toBeNull()
  })
})

describe('PanelStateRepo', () => {
  it('reads the row the panel got when it was added, and never makes one', () => {
    const repo = new PanelStateRepo(db)
    const state = repo.get(panelId)
    repo.put(panelId, { ...state, shown: 'abc' })
    expect(repo.get(panelId).shown).toBe('abc')
    expect(() => repo.get('nope')).toThrow('no panel nope')
  })
})
