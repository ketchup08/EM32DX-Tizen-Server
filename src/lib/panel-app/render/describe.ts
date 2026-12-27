import { z } from 'zod'
import { defaultOf, type Level, type RenderOption, type Target, type UiLevel } from './options.js'
import type { AnyTask } from './pipeline.js'

/*
 * The pipeline's options, described for clients (GET /api/render-options):
 * the web UI builds its forms from this, so a new option needs no web code.
 */

/** The form field an option takes: from its schema. */
export type OptionInput =
  | { kind: 'choice'; values: string[]; labels: Record<string, string> }
  | { kind: 'number'; min: number | null; max: number | null; integer: boolean; nullable: boolean }
  | { kind: 'toggle' }
  | { kind: 'text'; max: number | null }
  /** A part of the picture (fill's crop by hand): `{ x, y, w, h }` in shares of it, or null. Set by the web UI's crop, not a field. */
  | { kind: 'area' }

export interface OptionInfo {
  /** Its place in the options, dotted: `layout.mat.colour`. */
  key: string
  label: string
  description: string | null
  unit: string | null
  input: OptionInput
  default: Record<Target, unknown>
  levels: Level[]
  ui: UiLevel
  /** The renders that read it: an option only the panel's reads shows in the panel's copy only. */
  targets: Target[]
  /** It matters only while a choice has this value (a variant's options): `{ key: 'layout.type', is: 'mat' }`. */
  when: { key: string; is: string } | null
}

/** Every option of `pipeline`, in order: each task's own, then its variants'. */
export function describe(pipeline: readonly AnyTask[]): OptionInfo[] {
  return pipeline.flatMap((t) => describeTask(t, [t.name], null))
}

function describeTask(t: AnyTask, at: string[], when: OptionInfo['when']): OptionInfo[] {
  const own = Object.entries(t.options).map(([key, o]) => describeOption(o, [...at, key], t.targets, when))
  const variants = Object.entries(t.variants ?? {}).flatMap(([key, v]) => describeTask(v, [...at, key], { key: [...at, 'type'].join('.'), is: key }))
  return [...own, ...variants]
}

function describeOption(o: RenderOption, at: string[], targets: readonly Target[], when: OptionInfo['when']): OptionInfo {
  const key = at.join('.')
  return {
    key,
    label: o.label,
    description: o.description ?? null,
    unit: o.unit ?? null,
    input: inputOf(z.toJSONSchema(o.schema) as Json, key, o.labels),
    default: { panel: defaultOf(o, 'panel'), view: defaultOf(o, 'view') },
    levels: [...o.levels],
    ui: o.ui,
    targets: [...targets],
    when: o.when ?? when,
  }
}

type Json = { type?: string; enum?: unknown[]; minimum?: number; maximum?: number; maxLength?: number; anyOf?: Json[] }

function inputOf(schema: Json, key: string, labels: Record<string, string> = {}): OptionInput {
  if (schema.enum) {
    const values = schema.enum.map(String)
    return { kind: 'choice', values, labels: Object.fromEntries(values.map((v) => [v, labels[v] ?? v])) }
  }
  const others = schema.anyOf?.filter((s) => s.type !== 'null')
  if (others?.length === 1 && schema.anyOf!.length === 2) {
    const inner = inputOf(others[0]!, key, labels)
    if (inner.kind === 'number') return { ...inner, nullable: true }
    if (inner.kind === 'area') return inner
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return { kind: 'number', min: schema.minimum ?? null, max: schema.maximum ?? null, integer: schema.type === 'integer', nullable: false }
  }
  if (schema.type === 'string') return { kind: 'text', max: schema.maxLength ?? null }
  if (schema.type === 'boolean') return { kind: 'toggle' }
  if (schema.type === 'object') return { kind: 'area' }
  throw new Error(`render option ${key}: no form field for its schema`)
}
