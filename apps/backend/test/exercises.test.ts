import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import type { ExerciseHistory, ExerciseSummary, SessionDetail } from "@life-kit/shared";
import { api, app, closeApp } from "./helpers.js";

const { estimateOneRepMax } = await import("../src/routes/exercises.js");

after(closeApp);

/** Logs one exercise in a new ad-hoc session. */
async function log(date: string, name: string, exerciseType: string, sets: object[]) {
  const s = (await api<SessionDetail>("POST", "/api/sessions", { date })).body;
  const item = (
    await api<SessionDetail>("POST", `/api/sessions/${s.id}/items`, {
      name,
      exerciseType,
      orderIndex: 0,
    })
  ).body.items[0];
  for (const [i, set] of sets.entries()) {
    await api("POST", `/api/sessions/${s.id}/items/${item.id}/sets`, { setNumber: i + 1, ...set });
  }
  return s.id;
}
const history = (name: string, type = "") =>
  api<ExerciseHistory>(
    "GET",
    `/api/exercises/history?name=${encodeURIComponent(name)}${type && `&type=${type}`}`
  );

describe("exercise history", () => {
  it("estimates a one-rep max", () => {
    assert.equal(estimateOneRepMax(150, 10), 200);
    assert.equal(estimateOneRepMax(225, 1), 225);
    assert.equal(estimateOneRepMax(null, 10), null);
    assert.equal(estimateOneRepMax(0, 10), null);
  });

  it("orders sessions by date and marks records", async () => {
    // Logged out of order, and with different spellings.
    await log("2030-01-15", "bench press ", "weighted", [{ reps: 8, weight: 100 }]);
    const first = await log("2030-01-01", "Bench Press", "weighted", [
      { reps: 5, weight: 100 },
      { reps: 6, weight: 95 },
    ]);
    await log("2030-01-08", "Bench Press", "weighted", [{ reps: 5, weight: 100 }]);
    await log("2030-01-22", "Bench Press", "weighted", [{ reps: 1, weight: 110 }]);
    await log("2030-01-23", "Bench Press", "weighted", [{}]); // nothing logged

    const h = (await history("BENCH PRESS")).body;
    assert.equal(h.name, "Bench Press");
    assert.equal(h.sessionCount, 4);
    assert.equal(h.lastDate, "2030-01-22");
    assert.equal(h.sessions[0].sessionId, first);
    assert.deepEqual(h.sessions[0].best, {
      e1rm: 116.7,
      weight: 100,
      reps: 6,
      durationSeconds: null,
    });
    assert.deepEqual(
      h.sessions.map((s) => s.records),
      [[], [], ["e1rm", "reps"], ["weight"]]
    );
    assert.deepEqual(h.best, { e1rm: 126.7, weight: 110, reps: 8, durationSeconds: null });
  });

  it("keeps types apart and measures each its own way", async () => {
    await log("2030-02-01", "Split Squat", "bodyweight", [{ reps: 12 }]);
    await log("2030-02-02", "Split Squat", "timed", [{ durationSeconds: 40, weight: 25 }]);
    assert.deepEqual((await history("split squat", "bodyweight")).body.best, {
      e1rm: null,
      weight: null,
      reps: 12,
      durationSeconds: null,
    });
    assert.deepEqual((await history("split squat")).body.best, {
      e1rm: null,
      weight: 25,
      reps: null,
      durationSeconds: 40,
    });
  });

  it("lists logged exercises, latest first, without their sessions", async () => {
    const list = (await api<ExerciseSummary[]>("GET", "/api/exercises")).body;
    assert.deepEqual(
      list.map((e) => [e.name, e.exerciseType]),
      [
        ["Split Squat", "timed"],
        ["Split Squat", "bodyweight"],
        ["Bench Press", "weighted"],
      ]
    );
    assert.ok(!("sessions" in list[0]));
  });

  it("validates input and requires auth", async () => {
    assert.equal((await api("GET", "/api/exercises/history")).status, 400);
    assert.equal((await history("Bench Press", "cardio")).status, 400);
    assert.equal((await history("Nope")).status, 404);
    assert.equal((await app.inject({ method: "GET", url: "/api/exercises" })).statusCode, 401);
  });
});
