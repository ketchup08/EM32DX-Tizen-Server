import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import NastepneMenu from '../../../web/src/components/brutalist/NastepneMenu.vue'
import { api, ApiError, type PanelTimeline } from '../../../web/src/api'

// The menu calls the API by the frame's name; the API is mocked here.
vi.mock('../../../web/src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../web/src/api')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      timeline: vi.fn(),
      showWork: vi.fn(),
      skipNext: vi.fn(),
      back: vi.fn(),
    },
  }
})

const timeline = (overrides: Partial<PanelTimeline> = {}): PanelTimeline => ({
  current: { pictureId: 'p1', title: 'Red' },
  upcoming: [
    { pictureId: 'p2', title: 'Green' },
    { pictureId: 'p3', title: 'Blue' },
  ],
  recent: [
    { at: '2026-12-15T10:00:00Z', event: 'shown', pictureId: 'p1', title: 'Red', action: null },
    { at: '2026-12-15T09:00:00Z', event: 'timeline', pictureId: 'p0', title: 'Amber', action: 'show' },
  ],
  ...overrides,
})

async function openMenu() {
  const wrapper = mount(NastepneMenu, { props: { name: 'Living room' } })
  await wrapper.find('.menu__trigger').trigger('click')
  await flushPromises()
  return wrapper
}

describe('NastepneMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.timeline).mockResolvedValue(timeline())
  })

  it('lists the current work, the upcoming works and the recent history', async () => {
    const wrapper = await openMenu()
    const text = wrapper.text()

    expect(api.timeline).toHaveBeenCalledWith('Living room')
    expect(text).toContain('Now')
    expect(text).toContain('Red') // current, highlighted
    expect(text).toContain('Up next')
    expect(text).toContain('Green')
    expect(text).toContain('Blue')
    expect(text).toContain('History')
    expect(text).toContain('Amber')
    // Every entry is a label on one line with its detail under it (separate elements).
    const entry = wrapper.find('.entry--current')
    expect(entry.find('.entry__label').exists()).toBe(true)
    expect(entry.find('.entry__detail').exists()).toBe(true)
  })

  it('shows a work now by name, applies the answer and refreshes', async () => {
    const updated = timeline({
      current: { pictureId: 'p2', title: 'Green' },
      upcoming: [{ pictureId: 'p3', title: 'Blue' }],
      recent: [
        { at: '2026-12-15T10:05:00Z', event: 'timeline', pictureId: 'p2', title: 'Green', action: 'show' },
        ...timeline().recent,
      ],
    })
    vi.mocked(api.timeline).mockResolvedValueOnce(timeline()).mockResolvedValue(updated)
    vi.mocked(api.showWork).mockResolvedValue(updated)

    const wrapper = await openMenu()
    await wrapper.findAll('.menu__list button')[0].trigger('click') // the first upcoming work
    await flushPromises()

    expect(api.showWork).toHaveBeenCalledWith('Living room', 'p2')
    expect(wrapper.emitted('changed')).toBeTruthy()
    expect(wrapper.text()).toContain('Green')
  })

  it('skips to the next work and goes back by name', async () => {
    const skipped = timeline({ current: { pictureId: 'p2', title: 'Green' } })
    const backed = timeline({ current: { pictureId: 'p1', title: 'Red' } })
    vi.mocked(api.skipNext).mockResolvedValue(skipped)
    vi.mocked(api.back).mockResolvedValue(backed)

    const wrapper = await openMenu()
    const actions = () => wrapper.findAll('.menu__actions button')
    expect(actions()).toHaveLength(2)
    await actions()[0].trigger('click') // Skip next
    await flushPromises()
    expect(api.skipNext).toHaveBeenCalledWith('Living room')
    expect(wrapper.text()).toContain('Green')

    await actions()[1].trigger('click') // Back
    await flushPromises()
    expect(api.back).toHaveBeenCalledWith('Living room')
    expect(wrapper.text()).toContain('Red')
  })

  it('keeps a long frame name and a long work title on one line with the detail under it', async () => {
    vi.mocked(api.timeline).mockResolvedValue(
      timeline({
        upcoming: [{ pictureId: 'px', title: 'A very long work title that must not wrap in the menu' }],
      }),
    )
    const wrapper = mount(NastepneMenu, {
      props: { name: 'A very long frame name that stays on one line' },
    })
    await wrapper.find('.menu__trigger').trigger('click')
    await flushPromises()

    // The frame's name is in the menu head, on one line (ellipsis, never a wrap).
    expect(wrapper.find('.menu__title').text()).toContain('A very long frame name')

    // The entry: the label is its own line and the detail is the next block, so
    // the detail line cannot push the label off.
    const entry = wrapper.findAll('.entry')[1] // the first upcoming work
    const label = entry.find('.entry__label')
    const detail = entry.find('.entry__detail')
    expect(label.text()).toContain('A very long work title')
    expect(detail.text()).toContain('Show now')
    expect(label.element.nextElementSibling).toBe(detail.element)
  })

  it('says so when there is nothing to skip to, and keeps the timeline', async () => {
    vi.mocked(api.skipNext).mockRejectedValue(new ApiError(409, 'No next work'))

    const wrapper = await openMenu()
    const buttons = wrapper.findAll('.menu__actions button')
    await buttons[0].trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Nothing to skip to.')
    expect(wrapper.text()).toContain('Red') // the previous timeline is back
  })
})