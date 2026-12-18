import { z } from 'zod'
import { defaultOf, type Level, type Target } from './options.js'
import type { AnyTask, Task } from './pipeline.js'

/*
 * A pipeline's values: every task's under its name, every variant's under
 * the variant's (`{ layout: { type, mat: { colour } }, sharpen: { amount } }`).
 * Each is the last one given in its layers: the option's default, then the
 * panel's, then the entry's, then a request's (proposal 14, section 5).
 */

/** A task's values (its options', and its variants' if it is a choice). */
export type TaskValues<T extends AnyTask> = T extends Task<any, infer V> ? V : never

/** A pipeline's values, by task name. */
export type PipelineValues<P extends readonly AnyTask[]> = { [T in P[number] as T['name']]: TaskValues<T> }

/** Some values, to put over others: any part may be left out. */
export type Overrides<V> = { [K in keyof V]?: V[K] extends Record<string, unknown> ? Overrides<V[K]> : V[K] }

/** Every value at its default for `target`. */
export function defaults<P extends readonly AnyTask[]>(pipeline: P, target: Target): PipelineValues<P> {
  return Object.fromEntries(pipeline.map((t) => [t.name, taskDefaults(t, target)])) as PipelineValues<P>
}

/** The schema of a pipeline's whole values: each task's options, nothing else. */
export function valuesSchema(pipeline: readonly AnyTask[]): z.ZodType {
  return z.strictObject(Object.fromEntries(pipeline.map((t) => [t.name, taskSchema(t)])))
}

/** The values for `target`: the defaults with `layers` over them in order, checked. */
export function resolve<P extends readonly AnyTask[]>(pipeline: P, target: Target, ...layers: Overrides<PipelineValues<P>>[]): PipelineValues<P> {
  let values: Record<string, unknown> = defaults(pipeline, target)
  for (const layer of layers) values = merged(values, layer as Record<string, unknown>)
  return valuesSchema(pipeline).parse(values) as PipelineValues<P>
}

/**
 * The values `target`'s render reads: those of the tasks that run for it,
 * of a choice only the chosen variant's (choose.ts: `type`); when the choice
 * is `auto`, the picture decides at render time, so all variants are read.
 * Two renders with the same read values are the same picture.
 */
export function readValues(pipeline: readonly AnyTask[], target: Target, values: Record<string, unknown>): Record<string, unknown> {
  const read: Record<string, unknown> = {}
  for (const t of pipeline) if (t.targets.includes(target)) read[t.name] = taskRead(t, values[t.name] as Record<string, unknown>)
  return read
}

function taskRead(t: AnyTask, values: Record<string, unknown>): Record<string, unknown> {
  if (!t.variants) return values
  const chosen = values.type as string
  if (t.auto && chosen === t.auto.value) {
    // The picture decides which variant runs: all of them are read, and the choice's own options (the shares) with them.
    const own = Object.fromEntries(Object.keys(t.options).filter((key) => key !== 'type').map((key) => [key, values[key]]))
    return { ...own, type: chosen, ...Object.fromEntries(Object.entries(t.variants).map(([key, v]) => [key, taskRead(v, values[key] as Record<string, unknown>)])) }
  }
  return { type: chosen, [chosen]: taskRead(t.variants[chosen]!, values[chosen] as Record<string, unknown>) }
}

/**
 * The schema of overrides that may be stored at `level` (all options when
 * none: a request may override any): each task's options of that level,
 * all optional; a task with none at that level is left out.
 */
export function overridesSchema(pipeline: readonly AnyTask[], level?: Level): z.ZodType {
  const shape: Record<string, z.ZodType> = {}
  for (const t of pipeline) {
    const own = taskOverrides(t, level)
    if (own) shape[t.name] = own.optional()
  }
  return z.strictObject(shape)
}

/**
 * Overrides as stored, read leniently (an older copy, a setting since
 * removed): each task's part is kept when it is valid at `level`, dropped
 * when it is not.
 */
export function readOverrides(pipeline: readonly AnyTask[], level: Level, raw: unknown): Record<string, unknown> {
  const given = isObject(raw) ? raw : {}
  const read: Record<string, unknown> = {}
  for (const t of pipeline) {
    const schema = taskOverrides(t, level)
    const checked = schema && given[t.name] !== undefined ? schema.safeParse(given[t.name]) : null
    if (checked?.success) read[t.name] = checked.data
  }
  return read
}

/**
 * Overrides without the values of a choice's variants not chosen (when no
 * `type` is given, the default's is chosen; `auto` keeps them all, for the
 * picture may choose any).
 */
export function activeOnly(pipeline: readonly AnyTask[], overrides: Record<string, unknown>): Record<string, unknown> {
  const out = { ...overrides }
  for (const t of pipeline) {
    const own = out[t.name]
    if (!t.variants || !isObject(own)) continue
    const chosen = (own.type ?? defaultOf(t.options.type!, 'panel')) as string
    const kept = t.auto && chosen === t.auto.value ? Object.keys(t.variants) : [chosen]
    out[t.name] = Object.fromEntries(Object.entries(own).filter(([key]) => key === 'type' || kept.includes(key) || !(key in t.variants!)))
  }
  return out
}

/** A task's overrides at `level`: its options of that level, its variants' (and `type`, if of that level); null when it has none. */
function taskOverrides(t: AnyTask, level: Level | undefined): z.ZodObject | null {
  const shape: Record<string, z.ZodType> = {}
  for (const [key, o] of Object.entries(t.options)) if (!level || o.levels.includes(level)) shape[key] = o.schema.optional()
  for (const [key, variant] of Object.entries(t.variants ?? {})) {
    const own = taskOverrides(variant, level)
    if (own) shape[key] = own.optional()
  }
  return Object.keys(shape).length ? z.strictObject(shape) : null
}

function taskDefaults(t: AnyTask, target: Target): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const [key, o] of Object.entries(t.options)) values[key] = defaultOf(o, target)
  for (const [key, variant] of Object.entries(t.variants ?? {})) values[key] = taskDefaults(variant, target)
  return values
}

function taskSchema(t: AnyTask): z.ZodType {
  const shape: Record<string, z.ZodType> = {}
  for (const [key, o] of Object.entries(t.options)) shape[key] = o.schema
  for (const [key, variant] of Object.entries(t.variants ?? {})) shape[key] = taskSchema(variant)
  return z.strictObject(shape)
}

/** `over` put over `base`: objects merged key by key, anything else (null too) replaced; undefined leaves it. */
function merged(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out = { ...base }
  for (const [key, value] of Object.entries(over)) {
    if (value === undefined) continue
    const below = out[key]
    out[key] = isObject(value) && isObject(below) ? merged(below, value) : value
  }
  return out
}

/** `over` put over `base`, object by object, as the layers resolve — two sets of options as one. */
export function layered(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  return merged(base, over)
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
