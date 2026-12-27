// Backup and restore of the SQLite file, used by the backup.ts and restore.ts
// commands. Deliberately doesn't import ./index.js: that opens (and creates,
// and migrates) the live database.
import Database from "better-sqlite3";
import { copyFileSync, existsSync, renameSync, rmSync } from "node:fs";

/** SQLite's side files, which belong to one exact copy of the main file. */
const SIDE_FILES = ["-wal", "-shm"];

function removeDatabase(path: string): void {
  for (const suffix of ["", ...SIDE_FILES]) rmSync(path + suffix, { force: true });
}

/** Throws unless the file is an intact life-kit database with something in it. */
export function assertUsable(path: string): void {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const result = db.pragma("integrity_check", { simple: true });
    if (result !== "ok") throw new Error(`integrity check failed: ${result}`);
    const { n } = db
      .prepare("SELECT (SELECT COUNT(*) FROM plans) + (SELECT COUNT(*) FROM sessions) AS n")
      .get() as { n: number };
    if (n === 0) throw new Error("the database has no plans or sessions");
  } finally {
    db.close();
  }
}

/** Copies a database that may be in use to `to`, as a single self-contained file. */
export async function snapshot(from: string, to: string): Promise<void> {
  removeDatabase(to);
  const db = new Database(from, { readonly: true, fileMustExist: true });
  try {
    await db.backup(to);
  } finally {
    db.close();
  }
  // Drop WAL mode from the copy, so opening it never needs side files.
  const copy = new Database(to);
  copy.pragma("journal_mode = DELETE");
  copy.close();
  assertUsable(to);
}

/**
 * Puts `from` in place of the live database. The server must be stopped.
 * Returns where the replaced database was kept, or null if there wasn't one.
 */
export async function restore(from: string, live: string): Promise<string | null> {
  assertUsable(from);

  let kept: string | null = null;
  if (existsSync(live)) {
    kept = `${live}.before-restore-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    // Plain copies, side files included: the live file may be the damaged one,
    // and a damaged database can't be relied on to back itself up.
    for (const suffix of ["", ...SIDE_FILES]) {
      if (existsSync(live + suffix)) copyFileSync(live + suffix, kept + suffix);
    }
  }

  // Staged next to the live file so the final rename is atomic.
  const staged = `${live}.restoring`;
  removeDatabase(staged);
  copyFileSync(from, staged);
  for (const suffix of SIDE_FILES) rmSync(live + suffix, { force: true });
  renameSync(staged, live);
  return kept;
}
