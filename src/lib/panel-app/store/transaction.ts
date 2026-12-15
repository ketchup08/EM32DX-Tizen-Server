import type { Db } from '../../db.js'

/**
 * Runs `work` in one SQLite transaction: the repositories' writes inside it
 * are all made or none (better-sqlite3 is synchronous, so `work` must not
 * await; a transaction inside another becomes a savepoint).
 */
export type Transaction = <T>(work: () => T) => T

export function transactionOf(db: Db): Transaction {
  return (work) => db.transaction(() => work())
}
