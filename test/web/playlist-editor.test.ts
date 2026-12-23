import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref, type Ref } from 'vue'
import type { Playlist } from '../../web/src/api.js'

const mocks = vi.hoisted(() => ({ setPlaylist: vi.fn(), shufflePlaylist: vi.fn() }))

vi.mock('../../web/src/api.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../web/src/api.js')>()
  actual.api.setPlaylist = mocks.setPlaylist as typeof actual.api.setPlaylist
  actual.api.shufflePlaylist = mocks.shufflePlaylist as typeof actual.api.shufflePlaylist
  return actual
})

import { usePlaylistEditor } from '../../web/src/composables/usePlaylistEditor.js'

const playlist = (n: number, order?: number[]): Playlist => ({
  id: 1,
  name: 'test',
  entries: Array.from({ length: n }, (_, i) => {
    const id = order ? order[i]! : i + 1
    return { id, type: 'image' as const, image: `picture-${id}`, url: null, options: {} }
  }),
  next: [],
  cursor: 0,
  lastTakenAt: null,
})

const makeEditor = (stored: Ref<Playlist[]>, reload: () => Promise<void>) =>
  usePlaylistEditor(
    () => 'panel',
    computed(() => null),
    computed(() => stored.value),
    reload,
    async (what) => {
      try {
        await what()
        return true
      } catch {
        return false
      }
    },
  )

describe('the playlist editor', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('saves and closes the dialog', async () => {
    const editor = makeEditor(ref([playlist(2)]), async () => {})
    editor.edit(playlist(2))

    await editor.save()

    expect(mocks.setPlaylist).toHaveBeenCalledTimes(1)
    expect(editor.open.value).toBeNull()
  })

  it('saves the editor first, then takes the new order from the server', async () => {
    const stored = ref<Playlist[]>([playlist(3)])
    let shuffled: Playlist | null = null
    const reload = vi.fn(async () => {
      if (shuffled) stored.value = [shuffled]
    })
    const editor = makeEditor(stored, reload)
    editor.edit(playlist(3))
    editor.move(0, 1) // the draft's order is now 2,1,3 — not what is stored

    shuffled = playlist(3, [3, 1, 2])
    mocks.shufflePlaylist.mockImplementation(async () => shuffled)

    await editor.shuffle()

    // The editor's own order is what gets saved first (new pictures included).
    expect(mocks.setPlaylist).toHaveBeenCalledTimes(1)
    const input = mocks.setPlaylist.mock.calls[0]![2] as { name: string; entries: { image: string }[] }
    expect(input.name).toBe('test')
    expect(input.entries.map((e) => e.image)).toEqual(['picture-2', 'picture-1', 'picture-3'])
    // Then the server picks the order, and the draft follows it.
    expect(mocks.shufflePlaylist).toHaveBeenCalledWith('panel', 1)
    expect(editor.open.value!.entries.map((e) => e.image)).toEqual(['picture-3', 'picture-1', 'picture-2'])
  })

  it('does not ask the server to shuffle when the save fails', async () => {
    const editor = makeEditor(ref([playlist(3)]), async () => {})
    editor.edit(playlist(3))
    mocks.setPlaylist.mockRejectedValueOnce(new Error('no'))

    await editor.shuffle()

    expect(mocks.shufflePlaylist).not.toHaveBeenCalled()
    expect(editor.open.value).not.toBeNull()
  })
})
