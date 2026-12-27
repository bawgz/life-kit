// Replaces the database with a gzipped backup read from stdin. The server must
// be stopped first, so run infra/restore.sh rather than this directly.
import { createWriteStream, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { restore } from "./db/snapshot.js";

const dir = mkdtempSync(join(tmpdir(), "life-kit-restore-"));
try {
  const file = join(dir, "backup.sqlite");
  await pipeline(process.stdin, createGunzip(), createWriteStream(file));
  const kept = await restore(file, resolve(process.env.DB_PATH ?? "./data/life-kit.sqlite"));
  console.log(kept ? `Restored. The replaced database was kept at ${kept}` : "Restored.");
} catch (err) {
  console.error(`Restore failed, nothing was replaced: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
