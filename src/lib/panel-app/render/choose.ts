import { z } from 'zod'
import { option, type RenderOption } from './options.js'
import type { AnyTask, Task } from './pipeline.js'

/*
 * A task that is one of several (the layout: fill or mat). Its own option,
 * `type`, says which; each variant's options are its options too, under the
 * variant's name (`layout.mat.colour`), and matter only while it is chosen.
 */

type VariantValues<V extends Record<string, AnyTask>> = { [K in keyof V]: V[K] extends Task<any, infer W> ? W : never }

/** The values of a choice: which variant, and each variant's values. */
export type ChoiceValues<V extends Record<string, AnyTask>> = { type: keyof V & string } & VariantValues<V>

type TypeOption<K extends string> = RenderOption<z.ZodType<K>>

/** A choice called `name` between `variants`; `meta` describes its `type` option. */
export function choose<const N extends string, V extends Record<string, AnyTask>>(
  name: N,
  meta: Omit<TypeOption<keyof V & string>, 'schema'>,
  variants: V,
): Task<{ type: TypeOption<keyof V & string> }, ChoiceValues<V>> & { name: N; variants: V } {
  const keys = Object.keys(variants) as [keyof V & string, ...(keyof V & string)[]]
  return {
    name,
    targets: [...new Set(Object.values(variants).flatMap((v) => v.targets))],
    options: { type: option({ ...meta, schema: z.enum(keys) as unknown as z.ZodType<keyof V & string> }) },
    variants,
    apply: (render, values) => variants[values.type]!.apply(render, values[values.type]),
  }
}
