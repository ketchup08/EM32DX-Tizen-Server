import { describe, expect, expectTypeOf, it } from 'vitest'
import type { MatColour } from '../../../src/lib/panel-app/render/mat-board.js'
import {
  activeOptions,
  entryOptionsSchema,
  panelOptionsSchema,
  PIPELINE,
  readEntryOptions,
  RENDER_OPTIONS,
  type RenderValues,
  requestOptionsSchema,
  resolveValues,
  sameOptions,
} from '../../../src/lib/panel-app/render/index.js'
import type { AnyTask } from '../../../src/lib/panel-app/render/pipeline.js'
import { defaults, valuesSchema } from '../../../src/lib/panel-app/render/values.js'

describe("the pipeline's options", () => {
  it('have typed values, by task name', () => {
    const values = resolveValues('panel')
    expectTypeOf(values.layout.type).toEqualTypeOf<'fill' | 'mat' | 'auto'>()
    expectTypeOf(values.layout.mat.colour).toEqualTypeOf<MatColour>()
    expectTypeOf(values.layout.mat.margin).toEqualTypeOf<number>()
    expectTypeOf(values.lift.roomLux).toEqualTypeOf<number | null>()
    expectTypeOf(values.sharpen.amount).toEqualTypeOf<number>()
    expectTypeOf(values.grade.contrast).toEqualTypeOf<number>()
    expectTypeOf(values).toEqualTypeOf<RenderValues>()
  })

  it('default to auto: the picture itself as the passe-partout, at the two shares', () => {
      expect(defaults(PIPELINE, 'panel')).toEqual({
        layout: { type: 'auto', cropShare: 85, matShare: 20, fill: { strategy: 'entropy', area: null }, mat: { colour: 'self', margin: 20, bevel: 0.006 } },
      lift: { roomLux: null },
      sharpen: { amount: 0.6 },
      grade: { gamma: 1, shadows: 0, highlights: 0, contrast: 1.05, saturation: 1.05, whitePoint: 0.93, highlightChroma: 0.55, tint: 0.006, temperature: -0.003 },
      shadow: { size: 0.006 },
      grain: { strength: 0.003 },
      ink: {},
      crease: {},
      caption: { text: '', corner: 'bottom-right', size: 4, strength: 70 },
      jpeg: { quality: 95 },
    })
    expect(defaults(PIPELINE, 'view').jpeg).toEqual({ quality: 92 })
  })

  it('have valid defaults, for both targets', () => {
    for (const target of ['panel', 'view'] as const) expect(valuesSchema(PIPELINE).safeParse(defaults(PIPELINE, target)).success).toBe(true)
  })

  it('each have a path of their own', () => {
    const names = PIPELINE.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    const disjoint = (t: AnyTask): void => {
      const variants = Object.keys(t.variants ?? {})
      expect(Object.keys(t.options).filter((k) => variants.includes(k))).toEqual([])
      Object.values(t.variants ?? {}).forEach(disjoint)
    }
    PIPELINE.forEach(disjoint)
  })

  it('come from their layers, the last given winning', () => {
    const panel = { lift: { roomLux: 28 }, sharpen: { amount: 1 } }
    const entry = { layout: { type: 'mat' as const, mat: { colour: 'cream' as const } }, sharpen: { amount: 0 } }
    const values = resolveValues('panel', panel, entry)
    expect(values.layout).toEqual({ type: 'mat', cropShare: 85, matShare: 20, fill: { strategy: 'entropy', area: null }, mat: { colour: 'cream', margin: 20, bevel: 0.006 } })
    expect(values.lift.roomLux).toBe(28)
    expect(values.sharpen.amount).toBe(0)
    // null is a value (no lift), undefined leaves the one below.
    expect(resolveValues('panel', panel, { lift: { roomLux: null } }).lift.roomLux).toBeNull()
    expect(resolveValues('panel', panel, { lift: { roomLux: undefined } }).lift.roomLux).toBe(28)
  })

  it('are checked: an impossible value or an unknown option is refused', () => {
    expect(() => resolveValues('panel', { sharpen: { amount: 7 } })).toThrow()
    expect(() => resolveValues('panel', { layout: { type: 'mat', mat: { colour: 'pink' as MatColour } } })).toThrow()
    expect(() => resolveValues('panel', { sharpen: { strength: 1 } } as never)).toThrow()
  })

  it('are checked by level: the panel and an entry may set only their own', () => {
    expect(entryOptionsSchema.safeParse({ layout: { type: 'mat', mat: { colour: 'black' } }, sharpen: { amount: 1 } }).success).toBe(true)
    expect(entryOptionsSchema.safeParse({ jpeg: { quality: 90 } }).success).toBe(false) // the panel's only
    expect(entryOptionsSchema.safeParse({ layout: { cropShare: 50 } }).success).toBe(false) // auto's shares are the panel's, not the picture's
    expect(panelOptionsSchema.safeParse({ lift: { roomLux: 28 }, jpeg: { quality: 90 } }).success).toBe(true)
    expect(panelOptionsSchema.safeParse({ layout: { type: 'fill' } }).success).toBe(false) // an entry's only
    expect(panelOptionsSchema.safeParse({ layout: { cropShare: 50, matShare: 10 } }).success).toBe(true)
    expect(requestOptionsSchema.safeParse({ layout: { type: 'fill' }, jpeg: { quality: 90 } }).success).toBe(true)
  })

  it('are read leniently as stored: what is not valid any more is dropped, task by task', () => {
    expect(readEntryOptions({ layout: { type: 'mat', mat: { colour: 'pink' } }, sharpen: { amount: 1 }, gone: { x: 1 } })).toEqual({ sharpen: { amount: 1 } })
    expect(readEntryOptions(null)).toEqual({})
  })

  it('are kept without the settings of a layout not chosen', () => {
    expect(activeOptions({ layout: { type: 'fill', mat: { colour: 'black' } } })).toEqual({ layout: { type: 'fill' } })
    expect(activeOptions({ layout: { mat: { colour: 'black' } } })).toEqual({ layout: { mat: { colour: 'black' } } }) // auto is the default: the picture may choose mat
    expect(activeOptions({ layout: { type: 'auto', mat: { colour: 'black' }, cropShare: 90 } })).toEqual({
      layout: { type: 'auto', mat: { colour: 'black' }, cropShare: 90 },
    }) // auto keeps them all: the picture decides
    expect(sameOptions({}, { layout: { type: 'auto', mat: { colour: 'self', margin: 20 } } })).toBe(true)
    expect(sameOptions({}, { layout: { type: 'auto', mat: { colour: 'white', margin: 20 } } })).toBe(false) // white is no longer the default
    expect(sameOptions({}, { layout: { type: 'mat', mat: { colour: 'self', margin: 20 } } })).toBe(false) // mat is no longer the default
    expect(sameOptions({}, { layout: { type: 'fill' } })).toBe(false)
    expect(sameOptions({ layout: { type: 'auto' } }, { layout: { type: 'auto', cropShare: 50 } })).toBe(false) // the shares are read too
  })
})

describe('the options, described for clients', () => {
  it('describe every option once, with its field, its defaults and when it matters', () => {
    const keys = RENDER_OPTIONS.map((o) => o.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toEqual(expect.arrayContaining(['layout.type', 'layout.cropShare', 'layout.matShare', 'layout.fill.strategy', 'layout.mat.colour', 'layout.mat.margin', 'lift.roomLux', 'jpeg.quality']))
    const byKey = Object.fromEntries(RENDER_OPTIONS.map((o) => [o.key, o]))
    expect(byKey['layout.type']).toMatchObject({
      input: { kind: 'choice', values: ['fill', 'mat', 'auto'], labels: { fill: 'Fill the screen', mat: 'Passe-partout', auto: 'Auto' } },
      default: { panel: 'auto', view: 'auto' },
      when: null,
    })
    expect(byKey['layout.cropShare']).toMatchObject({
      input: { kind: 'number', min: 0, max: 100, integer: false },
      unit: '%',
      default: { panel: 85, view: 85 },
      levels: ['panel'],
      ui: 'advanced',
      when: { key: 'layout.type', is: 'auto' },
    })
    expect(byKey['layout.matShare']).toMatchObject({
      input: { kind: 'number', min: 0, max: 100, integer: false },
      unit: '%',
      default: { panel: 20, view: 20 },
      when: { key: 'layout.type', is: 'auto' },
    })
    expect(byKey['layout.fill.strategy']).toMatchObject({
      input: { kind: 'choice', values: ['centre', 'entropy', 'attention', 'manual'] },
      default: { panel: 'entropy', view: 'entropy' },
      when: { key: 'layout.type', is: 'fill' },
    })
    // The crop by hand: set by the web UI's frame, no field of its own.
    expect(byKey['layout.fill.area']).toMatchObject({ input: { kind: 'area' }, default: { panel: null, view: null }, levels: ['entry'], ui: 'api' })
    expect(byKey['layout.mat.margin']).toMatchObject({ input: { kind: 'number', min: 0, max: 100, integer: false }, unit: 'mm', when: { key: 'layout.type', is: 'mat' } })
    expect(byKey['layout.mat.colour']).toMatchObject({ input: { kind: 'choice', values: ['white', 'cream', 'grey', 'black', 'self'] } })
    expect(byKey['jpeg.quality']).toMatchObject({ input: { kind: 'number', integer: true }, default: { panel: 95, view: 92 }, levels: ['panel'] })
    expect(byKey['caption.text']).toMatchObject({ input: { kind: 'text', max: 200 }, default: { panel: '', view: '' }, levels: ['entry'], ui: 'main' })
    expect(byKey['sharpen.amount']).toMatchObject({ ui: 'advanced', targets: ['panel'] })
  })
})
