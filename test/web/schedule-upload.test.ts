import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope } from 'vue'
import type { PanelWithStatus, SchedulerEntry } from '../../web/src/api.js'

const mocks = vi.hoisted(() => ({ addEntry: vi.fn() }))

vi.mock('../../web/src/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../web/src/api.js')>()
  actual.api.addEntry = mocks.addEntry as typeof actual.api.addEntry
  return actual
})

import { useScheduleEditor } from '../../web/src/composables/useScheduleEditor.js'
import { stashPicture, takePicture } from '../../web/src/pending-picture.js'

const nowEntry = { id: 7, type: 'now', cron: null, image: 'old', url: null, playlist: null, options: {} } as unknown as SchedulerEntry

/** Just what the editor reads of a panel: its scheduler's entries and stored pictures. */
const panel = (entries: SchedulerEntry[]) =>
  ({ status: { scheduler: { entries, standby: 'wifi' }, schedulerImages: [], urlPictures: [] }, panel: { options: {} } }) as unknown as PanelWithStatus

const picture = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'sunset.png', { type: 'image/png' })

let scope = effectScope()
const makeEditor = (entries: SchedulerEntry[]) =>
  scope.run(() =>
    useScheduleEditor(
      () => 'panel',
      computed(() => panel(entries)),
      async (what) => {
        await what()
        return true
      },
      computed(() => []),
    ),
  )!

describe('uploading a picture through the entry dialog', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    scope = effectScope()
  })
  afterEach(() => scope.stop())

  it('opens a new now entry with the picture, and sends it with the options set', async () => {
    const editor = makeEditor([])
    const file = picture()
    editor.add('now', file)

    expect(editor.open.value).toMatchObject({ id: null, upload: true, draft: { type: 'now', picture: { file } } })
    expect(editor.problem.value).toBeNull()

    editor.open.value!.draft.picture.options = { fit: 'contain' } as never
    await editor.save()

    expect(mocks.addEntry).toHaveBeenCalledWith('panel', { type: 'now', options: { fit: 'contain' } }, file)
    expect(editor.open.value).toBeNull()
  })

  it('replaces the now entry there is instead of being barred by it', () => {
    const editor = makeEditor([nowEntry])
    editor.add('now', picture())
    expect(editor.otherNow.value).toBe(false)
    expect(editor.replacesNow.value).toBe(true)

    editor.open.value!.draft.type = 'image'
    expect(editor.replacesNow.value).toBe(false)
  })

  it('still bars a second now entry added without an upload', () => {
    const editor = makeEditor([nowEntry])
    editor.add('now')
    expect(editor.otherNow.value).toBe(true)
    expect(editor.replacesNow.value).toBe(false)
  })
})

describe('the pending picture', () => {
  it('is taken once', () => {
    const file = picture()
    stashPicture(file)
    expect(takePicture()).toBe(file)
    expect(takePicture()).toBeNull()
  })
})
