import type { Db } from '../../db.js'

/**
 * Runs `work` in one SQLite transaction: the repositories' writes inside it
 * are all made or none (better-sqlite3 is synchronous, so `work` must not
 * await; a transaction inside another becomes a savepoint).
 *
 * The operations that write in one:
 * - PanelRegistry.add: the panel, its state row and its default scheduler;
 * - SchedulerEditor (replace, add, update): the new pictures and the scheduler change;
 * - UrlPictureFetcher: a downloaded picture and the url's record of it;
 * - AppConversation.commit: the state after a question and the removal of a now entry that is over.
 *
 * Files are written inside them before their rows (PictureRepo, PackageRepo):
 * a rolled-back transaction can leave a file without a row, which is harmless
 * (the same picture writes the same file again), never a row without its file.
 *
 * Pruning (PicturePruner) runs after these, outside any transaction: it
 * deletes files, which cannot be rolled back. Each of its steps leaves the
 * store consistent on its own, and what a failed one leaves is pruned at the
 * next change. Logs and battery records are written on their own too.
 */
export type Transaction = <T>(work: () => T) => T

export function transactionOf(db: Db): Transaction {
  return (work) => db.transaction(() => work())
}
