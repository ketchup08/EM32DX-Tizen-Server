import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { PanelWithStatus, Playlist } from '../../web/src/api.js'

const mocks = vi.hoisted(() => ({ setPlaylist: vi.fn(), shufflePlaylist: vi.fn() }))

vi.mock('../../web/src/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../web/src/api.js')>()
  actual.api.setPlaylist = mocks.setPlaylist as typeof actual.api.setPlaylist
  actual.api.shufflePlaylist = mocks.shufflePlaylist as typeof actual.api.shufflePlaylist
  return actual
})

import { panelsShowing, usePlaylistEditor } from '../../web/src/composables/usePlaylistEditor.js'

/** A playlist of stored pictures picture-<id>, in the given order of ids (1..n by default). */
const playlist = (order: number[]): Playlist => ({
  id: 1,
  name: 'test',
  orientation: 'landscape',
  entries: order.map((id) => ({ id, type: 'image' as const, image: `picture-${id}`, url: null, options: {}, picture: `picture-${id}` })),
})

// The store is left as it was on purpose: the editor follows the server's answers, not the live update.
const makeEditor = () =>
  usePlaylistEditor(
    ref([]),
    async (what) => {
      try {
        await what()
        return true
      } catch {
        return false
      }
    },
  )

const images = (editor: ReturnType<typeof makeEditor>) => editor.open.value!.entries.map((e) => e.image)

describe('the playlist editor', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('saves and closes the dialog', async () => {
    const editor = makeEditor()
    editor.edit(playlist([1, 2]))
    mocks.setPlaylist.mockResolvedValue(playlist([1, 2]))

    await editor.save()

    expect(mocks.setPlaylist).toHaveBeenCalledTimes(1)
    expect(editor.open.value).toBeNull()
  })

  it('sends the entries there were with their ids, new ones without, so panels stay at their pictures', async () => {
    const editor = makeEditor()
    editor.edit(playlist([1, 2]))
    editor.move(0, 1)
    editor.addPicture(new File(['x'], 'new.jpg'))
    mocks.setPlaylist.mockResolvedValue(playlist([2, 1, 3]))
    await editor.save()
    const input = mocks.setPlaylist.mock.calls[0]![1] as { entries: { id?: number }[] }
    expect(input.entries.map((e) => e.id)).toEqual([2, 1, undefined])
  })

  it('saves the orientation as set in the dialog', async () => {
    const editor = makeEditor()
    editor.edit(playlist([1]))
    editor.open.value!.orientation = 'portrait'
    mocks.setPlaylist.mockResolvedValue(playlist([1]))
    await editor.save()
    expect(mocks.setPlaylist.mock.calls[0]![1]).toMatchObject({ orientation: 'portrait' })
  })

  it('names the panels whose schedule shows a playlist', () => {
    const panel = (name: string, picked: number | null) =>
      ({ panel: { name }, status: { scheduler: { entries: [{ type: 'playlist', playlist: picked }] } } }) as unknown as PanelWithStatus
    expect(panelsShowing({ id: 1 }, [panel('Hall', 1), panel('Kitchen', 2), panel('Attic', null)]).map((p) => p.panel.name)).toEqual(['Hall'])
  })

  it('keeps the dialog open when the save fails', async () => {
    const editor = makeEditor()
    editor.edit(playlist([1, 2]))
    mocks.setPlaylist.mockRejectedValue(new Error('no'))

    await editor.save()

    expect(editor.open.value).not.toBeNull()
  })

  it('saves the editor first, then takes the new order from the server', async () => {
    const editor = makeEditor()
    editor.edit(playlist([1, 2, 3]))
    editor.move(0, 1) // the draft's order is now 2,1,3 — not what is stored
    mocks.setPlaylist.mockResolvedValue(playlist([2, 1, 3]))
    mocks.shufflePlaylist.mockResolvedValue(playlist([3, 1, 2]))

    await editor.shuffle()

    // The editor's own order is what gets saved first.
    expect(mocks.setPlaylist).toHaveBeenCalledTimes(1)
    const input = mocks.setPlaylist.mock.calls[0]![1] as { name: string; entries: { id?: number; image: string }[] }
    expect(input.name).toBe('test')
    expect(input.entries.map((e) => e.image)).toEqual(['picture-2', 'picture-1', 'picture-3'])
    // Then the server picks the order, and the draft follows its answer.
    expect(mocks.shufflePlaylist).toHaveBeenCalledWith(1)
    expect(images(editor)).toEqual(['picture-3', 'picture-1', 'picture-2'])
  })

  it('does not ask the server to shuffle when the save fails', async () => {
    const editor = makeEditor()
    editor.edit(playlist([1, 2, 3]))
    mocks.setPlaylist.mockRejectedValueOnce(new Error('no'))

    await editor.shuffle()

    expect(mocks.shufflePlaylist).not.toHaveBeenCalled()
    expect(editor.open.value).not.toBeNull()
  })

  it('keeps the saved draft when the shuffle fails, so its new pictures are not uploaded again', async () => {
    const editor = makeEditor()
    editor.edit(playlist([1, 2]))
    editor.addPicture(new File(['x'], 'new.jpg'))
    mocks.setPlaylist.mockResolvedValue(playlist([1, 2, 3])) // the new file stored as picture-3
    mocks.shufflePlaylist.mockRejectedValue(new Error('no'))

    await editor.shuffle()

    expect(editor.open.value!.entries.every((e) => e.file === null)).toBe(true)
    expect(images(editor)).toEqual(['picture-1', 'picture-2', 'picture-3'])
  })
})
