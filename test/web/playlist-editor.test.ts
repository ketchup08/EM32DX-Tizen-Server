import { describe, expect, it } from 'vitest'
import { computed } from 'vue'
import type { Playlist } from '../../web/src/api.js'
import { shuffleEntries, usePlaylistEditor } from '../../web/src/composables/usePlaylistEditor.js'

const playlist = (n: number): Playlist => ({
  id: 1,
  name: 'test',
  entries: Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    type: 'image',
    image: `picture-${i + 1}`,
    url: null,
    options: {},
  })),
  next: [],
  cursor: 0,
  lastTakenAt: null,
})

const keys = (editor: ReturnType<typeof usePlaylistEditor>) => editor.open.value!.entries.map((e) => e.key)

describe('shuffleEntries', () => {
  it('keeps every entry and only changes the order', () => {
    const entries = ['a', 'b', 'c', 'd']
    const shuffled = shuffleEntries(entries)
    expect(shuffled).toHaveLength(entries.length)
    expect([...shuffled].sort()).toEqual([...entries].sort())
    expect(entries).toEqual(['a', 'b', 'c', 'd'])
  })

  it('leaves nothing to move when there is one or none', () => {
    expect(shuffleEntries([])).toEqual([])
    expect(shuffleEntries(['a'])).toEqual(['a'])
  })

  it('does not always keep the order', () => {
    const orders = new Set(Array.from({ length: 20 }, () => shuffleEntries([1, 2, 3, 4]).join(',')))
    expect(orders.size).toBeGreaterThan(1)
  })
})

describe('the playlist editor', () => {
  const makeEditor = () =>
    usePlaylistEditor(
      () => 'panel',
      computed(() => null),
      computed(() => []),
      async () => {},
      async () => true,
    )

  it('randomizes the draft order without touching the entries themselves', () => {
    const editor = makeEditor()
    editor.edit(playlist(4))
    const before = keys(editor)

    const orders = new Set<string>()
    for (let i = 0; i < 30; i++) {
      editor.shuffle()
      const after = keys(editor)
      expect(after).toHaveLength(before.length)
      expect([...after].sort()).toEqual([...before].sort())
      orders.add(after.join(','))
    }

    expect(orders.size).toBeGreaterThan(1)
  })

  it('keeps a single picture in place', () => {
    const editor = makeEditor()
    editor.edit(playlist(1))
    const before = keys(editor)
    editor.shuffle()
    expect(keys(editor)).toEqual(before)
  })
})