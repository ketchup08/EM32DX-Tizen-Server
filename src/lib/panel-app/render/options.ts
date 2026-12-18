import type { z } from 'zod'

/*
 * A render task's settings, declared where they are read (proposal 14):
 * each option's type, range and default, where it may be set and how
 * prominently the web UI shows it. Validation, the defaults, and later the
 * API's schema, its docs and the web UI's form all come from these.
 *
 * No Node imports: the web UI may describe the options from here too.
 */

/** Who the file is for: the panel (graded for its inks), or a view of it in the web UI (the preview). */
export type Target = 'panel' | 'view'

/** Where a value may be stored: with the panel (its room, its look), or with an entry (how this picture is shown). */
export type Level = 'panel' | 'entry'

/** The web UI: in the form, behind "Advanced", or not at all (set over the API only). */
export type UiLevel = 'main' | 'advanced' | 'api'

export interface RenderOption<S extends z.ZodType = z.ZodType> {
  label: string
  /** Type, range, choices: checks a value, and later documents it and picks its form field. */
  schema: S
  /** When nothing overrides it; a function when it differs per target. */
  default: z.output<S> | ((target: Target) => z.output<S>)
  /** Where it may be stored; a request (the preview) may override any. */
  levels: readonly Level[]
  ui: UiLevel
  unit?: string
  description?: string
  /** Words for a choice's values (an enum), for the form: `{ fill: 'Fill the screen' }`. */
  labels?: Record<string, string>
  /** It matters only while the choice `key` has the value `is` (the layout's shares, while `type` is `auto`). */
  when?: { key: string; is: string }
}

export type Options = Record<string, RenderOption>

/** The values of a set of options, typed by their schemas. */
export type ValuesOf<O extends Options> = { [K in keyof O]: z.output<O[K]['schema']> }

/** An option, its default typed by its schema. */
export const option = <S extends z.ZodType>(o: RenderOption<S>): RenderOption<S> => o

/** The option's default for `target`. */
export function defaultOf<S extends z.ZodType>(o: RenderOption<S>, target: Target): z.output<S> {
  return typeof o.default === 'function' ? (o.default as (target: Target) => z.output<S>)(target) : o.default
}
