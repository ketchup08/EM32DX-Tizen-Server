import { ref } from 'vue'

/** What a page does, one action at a time (`busy`); each says how it went (`notice` or `error`). */
export function useActions() {
  const busy = ref(false)
  const error = ref('')
  const notice = ref('')

  /** Runs an action and says `done` once it went through. */
  async function run(what: () => Promise<unknown>, done?: string): Promise<boolean> {
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      await what()
      if (done) notice.value = done
      return true
    } catch (err) {
      error.value = (err as Error).message
      return false
    } finally {
      busy.value = false
    }
  }

  return { busy, error, notice, run }
}
