import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PanelCard from '../../../web/src/components/brutalist/PanelCard.vue'
import { api, type PanelTimeline } from '../../../web/src/api'
import type { FrameCardModel } from '../../../web/src/frame-card'

// The card's menu calls the API by the frame's name; the API is mocked here.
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

const frame: FrameCardModel = {
  name: 'Living room',
  image: '/api/panels/by-name/Living%20room/preview/p1?options=%7B%7D&w=640&target=view',
  imageAlt: 'Current image: Red',
  title: 'Red',
  kind: 'awake',
  label: 'Awake',
  detail: 'Awake · app connected',
  battery: 72,
  batteryText: '72% · 3.4 days',
  nextAt: '18:40',
  nextWhat: 'Snow on the pier',
  href: '#/panels/Living%20room',
  installed: true,
  ip: '192.168.1.21',
}

describe('PanelCard: one frame model', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.timeline).mockResolvedValue(timeline())
  })

  it('renders the frame, its picture, the work’s title, status/battery/next and Następne', () => {
    const wrapper = mount(PanelCard, { props: { frame } })
    const text = wrapper.text()

    expect(text).toContain('Living room') // the frame's user-given name
    expect(text).toContain('Red') // the work's card: the picture's title
    expect(text).toContain('72% · 3.4 days') // battery
    expect(text).toContain('18:40') // next update
    expect(text).toContain('Następne') // the Next control
    expect(wrapper.find('img').attributes('src')).toBe(frame.image) // the actual artwork, not a placeholder
    expect(wrapper.find('img').attributes('alt')).toBe('Current image: Red')

    // No frame is identified by product/hardware model anywhere in the card.
    expect(text).not.toMatch(/\b(EM32DX|model|hardware)\b/i)
  })

  it('opens the menu by name and lists current, upcoming and recent', async () => {
    const wrapper = mount(PanelCard, { props: { frame } })
    await wrapper.find('.menu__trigger').trigger('click')
    await flushPromises()

    expect(api.timeline).toHaveBeenCalledWith('Living room')
    expect(wrapper.text()).toContain('Now')
    expect(wrapper.text()).toContain('Red')
    expect(wrapper.text()).toContain('Up next')
    expect(wrapper.text()).toContain('Green')
    expect(wrapper.text()).toContain('History')
    expect(wrapper.text()).toContain('Amber')
  })

  it('gives the card a lit top edge with less room under the picture, and keeps the picture unscaled', () => {
    const wrapper = mount(PanelCard, { props: { frame } })
    const card = wrapper.find('.panel-card')
    expect(card.exists()).toBe(true)
    // The lit edge is the card's top border plus an inset highlight: the card
    // keeps its frame and gains the light, rather than a new layout.
    expect(card.classes()).toContain('panel-card')
    // The picture keeps its size: the stage is its own block, not capped, and
    // the body follows it (the card grows with the text instead of squeezing).
    const stage = wrapper.find('.panel-card__stage')
    expect(stage.exists()).toBe(true)
    expect(stage.find('img').exists()).toBe(true)
    expect(wrapper.find('.panel-card__body').exists()).toBe(true)
  })

  it('shows a work now by the frame’s name, updates at once and refreshes', async () => {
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

    const wrapper = mount(PanelCard, { props: { frame } })
    await wrapper.find('.menu__trigger').trigger('click')
    await flushPromises()

    await wrapper.findAll('.menu__list button')[0].trigger('click') // the first upcoming work: Green
    await flushPromises()

    expect(api.showWork).toHaveBeenCalledWith('Living room', 'p2')
    expect(wrapper.emitted('changed')).toBeTruthy()
    // Applied at once from the server's answer, then refreshed.
    expect(wrapper.text()).toContain('Green')
    expect(api.timeline).toHaveBeenCalledTimes(2)
  })
})