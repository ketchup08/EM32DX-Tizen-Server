/**
 * A new order of the entries, picked at random; the array itself is left as
 * it was. Fisher-Yates, so every order is equally likely.
 */
export function shuffleEntries<T>(entries: readonly T[]): T[] {
  const shuffled = [...entries]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const swap = shuffled[i]!
    shuffled[i] = shuffled[j]!
    shuffled[j] = swap
  }
  return shuffled
}