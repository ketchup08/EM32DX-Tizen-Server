import type { Directive } from 'vue'

/*
 * Retries a picture that failed to load — a 503 while the server's preview
 * queue was full, say — a couple of times instead of leaving a broken image:
 * waits, then reloads with a cache-buster. Gives up after two tries and lets
 * the browser show its own broken image; a picture that is really missing
 * costs two extra loads, then the same error the browser would show.
 */

const timers = new WeakMap<HTMLImageElement, ReturnType<typeof setTimeout>>()

export const retryImage: Directive<HTMLImageElement> = {
  mounted(el) {
    let attempts = 0
    const reload = () => {
      const src = el.src
      el.src = `${src}${src.includes('?') ? '&' : '?'}_=${Date.now()}`
    }
    const onError = () => {
      if (attempts >= 2) return
      attempts += 1
      const timer = setTimeout(() => {
        timers.delete(el)
        reload()
      }, 1000 * attempts)
      timers.set(el, timer)
    }
    // A picture that loads (the next one, after a retry) gets a fresh budget.
    const onLoad = () => {
      attempts = 0
      const timer = timers.get(el)
      if (timer) clearTimeout(timer)
      timers.delete(el)
    }
    el.addEventListener('error', onError)
    el.addEventListener('load', onLoad)
  },
  unmounted(el) {
    const timer = timers.get(el)
    if (timer) clearTimeout(timer)
    timers.delete(el)
  },
}