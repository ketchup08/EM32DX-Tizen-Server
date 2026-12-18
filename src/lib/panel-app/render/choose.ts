import { z } from 'zod'
import { option, type Options, type RenderOption, type ValuesOf } from './options.js'
import type { AnyTask, Task } from './pipeline.js'

/*
 * A task that is one of several (the layout: fill or mat). Its own option,
 * `type`, says which; each variant's options are its options too, under the
 * variant's name (`layout.mat.colour`), and matter only while it is chosen.
 *
 * A choice may add `auto`: a `type` value that is no variant — the layout's
 * auto — resolved to one per picture (`pick`, from the picture's own pixels
 * and the screen), with options of its own beside `type` (the shares).
 */

type VariantValues<V extends Record<string, AnyTask>> = { [K in keyof V]: V[K] extends Task<any, infer W> ? W : never }

/** The values of a choice: which variant, and each variant's values. */
export type ChoiceValues<V extends Record<string, AnyTask>, A extends string = never> = { type: keyof V & string | A } & VariantValues<V>

type TypeOption<K extends string> = RenderOption<z.ZodType<K>>

/** A choice called `name` between `variants`; `meta` describes its `type` option. `extra`: options of its own, and `auto` — a `type` value that is no variant. */
export function choose<
  const N extends string,
  V extends Record<string, AnyTask>,
  A extends string = never,
  O extends Options = {},
>(
  name: N,
  meta: Omit<TypeOption<keyof V & string | A>, 'schema'>,
  variants: V,
  extra?: { options?: O; auto?: NonNullable<Task['auto']> & { value: A } },
): Task<{ type: TypeOption<keyof V & string | A> } & O, ChoiceValues<V, A> & ValuesOf<O>> & { name: N; variants: V } {
  const keys = Object.keys(variants) as [keyof V & string, ...(keyof V & string)[]]
  const types = extra?.auto ? ([...keys, extra.auto.value] as [string, ...string[]]) : keys
  const type = option({ ...meta, schema: z.enum(types) as unknown as z.ZodType<keyof V & string | A> })
  return {
    name,
    targets: [...new Set(Object.values(variants).flatMap((v) => v.targets))],
    // The cast: TS cannot see that `extra.options` (O) joins the choice's own `type` option.
    options: { type, ...extra?.options } as { type: TypeOption<keyof V & string | A> } & O,
    variants,
    ...(extra?.auto ? { auto: extra.auto } : {}),
    apply: async (render, values) => {
      const type = values.type
      const chosen =
        extra?.auto && type === extra.auto.value
          ? await extra.auto.pick(render.source, { width: render.width, height: render.height }, values)
          : type
      await variants[chosen as keyof V]!.apply(render, values[chosen as keyof V])
    },
  }
}