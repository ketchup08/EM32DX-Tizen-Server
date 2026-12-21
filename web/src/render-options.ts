import { onScopeDispose, ref, type Ref, watch } from 'vue'
import { api, type RenderOptionInfo, type RenderOptions } from './api'

/*
 * The render options as the server describes them (GET /api/render-options),
 * and the helpers the forms and previews share: reading and setting an
 * option by its dotted key, and the preview's "show raw" switch.
 */

let loading: Promise<RenderOptionInfo[]> | null = null

/** The options, loaded once per page (an empty list until they come). */
export function useRenderOptions(): Ref<RenderOptionInfo[]> {
  const options = ref<RenderOptionInfo[]>([])
  loading ??= api.renderOptions().catch((err) => {
    loading = null
    throw err
  })
  loading.then((list) => (options.value = list)).catch(() => {})
  return options
}

type Tree = Record<string, unknown>
const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The value at `key` (`layout.mat.colour`) in `options`; undefined when not set. */
export function valueAt(options: RenderOptions | undefined, key: string): unknown {
  let at: unknown = options
  for (const part of key.split('.')) at = isTree(at) ? at[part] : undefined
  return at
}

/** `options` with `key` set to `value`, or taken out when `value` is undefined (and objects left empty with it). */
export function withValue(options: RenderOptions, key: string, value: unknown): RenderOptions {
  const set = (tree: Tree, [part, ...rest]: string[]): Tree => {
    const out = { ...tree }
    const below = rest.length ? set(isTree(out[part!]) ? (out[part!] as Tree) : {}, rest) : value
    if (below === undefined || (isTree(below) && !Object.keys(below).length)) delete out[part!]
    else out[part!] = below
    return out
  }
  return set(options as Tree, key.split('.')) as RenderOptions
}

/** `over` put over `base`, object by object, as the server layers options. */
export function layered(base: RenderOptions, over: RenderOptions): RenderOptions {
  const merge = (a: Tree, b: Tree): Tree => {
    const out = { ...a }
    for (const [k, v] of Object.entries(b)) if (v !== undefined) out[k] = isTree(v) && isTree(out[k]) ? merge(out[k] as Tree, v) : v
    return out
  }
  return merge(base as Tree, over as Tree) as RenderOptions
}

/** The value an option has for `target`: the last of `layers` that sets it, else its default. */
export function effectiveValue(info: RenderOptionInfo, layers: (RenderOptions | undefined)[], target: 'panel' | 'view' = 'panel'): unknown {
  for (let i = layers.length - 1; i >= 0; i--) {
    const v = valueAt(layers[i], info.key)
    if (v !== undefined) return v
  }
  return info.default[target]
}

/** Whether an option matters with these layers: a variant's only while its choice is made. */
export function applies(info: RenderOptionInfo, all: RenderOptionInfo[], layers: (RenderOptions | undefined)[]): boolean {
  if (!info.when) return true
  const choice = all.find((o) => o.key === info.when!.key)
  return !!choice && effectiveValue(choice, layers) === info.when.is
}

const RAW_KEY = 'preview.raw'
/** Previews as the panel gets them (graded for its inks, the room's lift) instead of as the web shows pictures: for checking. */
// No localStorage outside a browser (the tests run in Node).
const storage = typeof localStorage === 'undefined' ? null : localStorage
export const showRaw = ref(storage?.getItem(RAW_KEY) === '1')
watch(showRaw, (raw) => storage?.setItem(RAW_KEY, raw ? '1' : '0'))

/** `source`, following it `ms` after its last change (the first value at once). */
export function debounced<T>(source: () => T, ms = 300): Ref<T> {
  const value = ref(source()) as Ref<T>
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(source, (now) => {
    clearTimeout(timer)
    timer = setTimeout(() => (value.value = now), ms)
  })
  onScopeDispose(() => clearTimeout(timer))
  return value
}
