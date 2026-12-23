import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import type { Playlist } from '../../web/src/api.js'

const mocks = vi.hoisted(() => ({ setPlaylist: vi.fn(), shufflePlaylist: vi.fn() }))

vi.mock('../../web/src/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../web/src/api.js')>()
  actual.api.setPlaylist = mocks.setPlaylist as typeof actual.api.setPlaylist
  actual.api.shufflePlaylist = mocks.shufflePlaylist as typeof actual.api.shufflePlaylist
  return actual
})

import { activeIndex, usePlaylistEditor } from '../../web/src/composables/usePlaylistEditor.js'

/** A playlist of stored pictures picture-<id>, in the given order of ids (1..n by default). */
const playlist = (order: number[]): Playlist => ({
  id: 1,
  name: 'test',
  entries: order.map((id) => ({ id, type: 'image' as const, image: `picture-${id}`, url: null, options: {} })),
  next: [],
  active: order.length ? 0 : null,
  cursor: 0,
  lastTakenAt: null,
})

// The store is left as it was on purpose: the editor follows the server's answers, not the live update.
const makeEditor = () =>
  usePlaylistEditor(
    () => 'panel',
    computed(() => null),
    computed(() => [playlist([1, 2, 3])]),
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

  it('marks the picture shown now, keeps it through moves, and saves the one picked', async () => {
    const editor = makeEditor()
    editor.edit({ ...playlist([1, 2, 3]), active: 1 })
    const shown = () => editor.open.value!.entries[activeIndex(editor.open.value!)]!.image
    expect(shown()).toBe('picture-2')

    editor.move(1, 1) // picture-2 moves down: still the one shown
    expect(shown()).toBe('picture-2')
    editor.setActive(0)
    expect(shown()).toBe('picture-1')

    mocks.setPlaylist.mockResolvedValue(playlist([1, 3, 2]))
    await editor.save()
    expect((mocks.setPlaylist.mock.calls[0]![2] as { active: number }).active).toBe(0)
  })

  it('falls back to the first picture when the one shown is taken out', async () => {
    const editor = makeEditor()
    editor.edit({ ...playlist([1, 2, 3]), active: 2 })
    editor.drop(2)
    mocks.setPlaylist.mockResolvedValue(playlist([1, 2]))
    await editor.save()
    expect((mocks.setPlaylist.mock.calls[0]![2] as { active: number }).active).toBe(0)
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
    const input = mocks.setPlaylist.mock.calls[0]![2] as { name: string; entries: { image: string }[] }
    expect(input.name).toBe('test')
    expect(input.entries.map((e) => e.image)).toEqual(['picture-2', 'picture-1', 'picture-3'])
    // Then the server picks the order, and the draft follows its answer.
    expect(mocks.shufflePlaylist).toHaveBeenCalledWith('panel', 1)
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
