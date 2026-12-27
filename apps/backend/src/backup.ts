// Writes a gzipped copy of the live database to stdout. Safe while the server
// is running. Used by .github/workflows/backup.yml:
//   docker compose exec -T backend node apps/backend/dist/backup.js > backup.sqlite.gz
import { createReadStream, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { snapshot } from "./db/snapshot.js";

const dir = mkdtempSync(join(tmpdir(), "life-kit-backup-"));
try {
  const file = join(dir, "backup.sqlite");
  await snapshot(resolve(process.env.DB_PATH ?? "./data/life-kit.sqlite"), file);
  await pipeline(createReadStream(file), createGzip({ level: 9 }), process.stdout);
} catch (err) {
  console.error(`Backup failed: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
