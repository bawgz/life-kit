import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { api, closeApp, createPlan } from "./helpers.js";

const { db } = await import("../src/db/index.js");
const dir = mkdtempSync(join(tmpdir(), "life-kit-backup-test-"));
after(async () => {
  rmSync(dir, { recursive: true, force: true });
  await closeApp();
});

const run = (script: string, DB_PATH: string, input?: Buffer) =>
  spawnSync(process.execPath, ["--import", "tsx", `src/${script}.ts`], {
    env: { ...process.env, DB_PATH },
    input,
    maxBuffer: 50 * 1024 * 1024,
  });
const planNames = (path: string) => {
  const d = new Database(path, { readonly: true });
  const names = d.prepare("SELECT name FROM plans ORDER BY id").pluck().all();
  d.close();
  return names;
};

describe("backup and restore", () => {
  it("backs up a live database and restores it over another", async () => {
    await createPlan({ name: "Kept" });
    // The app still has the database open, and this row is only in its WAL.
    assert.ok(existsSync(`${process.env.DB_PATH}-wal`));
    const backup = run("backup", process.env.DB_PATH!);
    assert.equal(backup.status, 0, backup.stderr.toString());
    assert.equal(gunzipSync(backup.stdout).subarray(0, 15).toString(), "SQLite format 3");

    const live = join(dir, "live.sqlite");
    const other = new Database(live);
    other.pragma("journal_mode = WAL");
    other.exec("CREATE TABLE plans (id INTEGER, name TEXT); INSERT INTO plans VALUES (1, 'Old')");
    other.close();

    const restored = run("restore", live, backup.stdout);
    assert.equal(restored.status, 0, restored.stderr.toString());
    assert.deepEqual(planNames(live), ["Kept"]);
    const kept = readdirSync(dir).find((f) => f.includes("before-restore"));
    assert.deepEqual(planNames(join(dir, kept!)), ["Old"]);
  });

  it("restores onto a server with no database yet", () => {
    const backup = run("backup", process.env.DB_PATH!);
    const fresh = join(dir, "fresh.sqlite");
    assert.equal(run("restore", fresh, backup.stdout).status, 0);
    assert.deepEqual(planNames(fresh), ["Kept"]);
  });

  it("refuses a bad backup and leaves the live database alone", () => {
    const live = join(dir, "live.sqlite");
    const before = readFileSync(live);
    const good = run("backup", process.env.DB_PATH!).stdout;
    for (const bad of [
      Buffer.from("not gzip"),
      gzipSync(Buffer.from("not a database")),
      good.subarray(0, good.length / 2), // a cut-off download
      Buffer.alloc(0),
    ]) {
      const res = run("restore", live, bad);
      assert.equal(res.status, 1);
      assert.match(res.stderr.toString(), /nothing was replaced/);
      assert.deepEqual(readFileSync(live), before);
    }
  });

  it("fails rather than backing up a missing or empty database", async () => {
    const missing = run("backup", join(dir, "missing.sqlite"));
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout.length, 0);
    assert.ok(!existsSync(join(dir, "missing.sqlite")), "doesn't create one");

    for (const { id } of (await api("GET", "/api/plans")).body) {
      await api("DELETE", `/api/plans/${id}`);
    }
    assert.equal(db.prepare("SELECT COUNT(*) FROM plans").pluck().get(), 0);
    const empty = run("backup", process.env.DB_PATH!);
    assert.equal(empty.status, 1);
    assert.match(empty.stderr.toString(), /no plans or sessions/);
  });
});
