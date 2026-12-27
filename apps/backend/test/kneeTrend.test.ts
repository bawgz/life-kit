import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import type { KneeTrend, SessionDetail } from "@life-kit/shared";
import { api, app, closeApp, createPlan } from "./helpers.js";

after(closeApp);

async function session(
  body: object,
  exercises: Record<string, object[]> = {}
): Promise<number> {
  const s = (await api<SessionDetail>("POST", "/api/sessions", body)).body;
  for (const [name, sets] of Object.entries(exercises)) {
    const items = (
      await api<SessionDetail>("POST", `/api/sessions/${s.id}/items`, { name, orderIndex: 1 })
    ).body.items;
    const item = items.find((i) => i.name === name)!;
    for (const [i, set] of sets.entries()) {
      await api("POST", `/api/sessions/${s.id}/items/${item.id}/sets`, { setNumber: i + 1, ...set });
    }
  }
  return s.id;
}

describe("knee trend", () => {
  it("lines up pain and load, and counts bad days per exercise", async () => {
    const legs = await createPlan({ name: "Legs", kind: "legs", items: [] });
    const upper = await createPlan({ name: "Upper", kind: "upper", items: [] });
    const squat = [{ reps: 5, weight: 100 }, { reps: 5, weight: 110 }];

    const bad = await session(
      { planId: legs.id, date: "2030-01-08", painDuring: 2, painNextMorning: 5 },
      { Squat: squat, Lunge: [{ reps: 10 }] }
    );
    const fine = await session(
      { planId: legs.id, date: "2030-01-01", painAfter: 3 },
      { squat: squat.slice(0, 1) }
    );
    const unscored = await session({ planId: legs.id, date: "2030-01-15" }, { Squat: squat });
    await session({ planId: legs.id, date: "2030-01-16" }); // never used
    await session({ planId: upper.id, date: "2030-01-17" }, { Bench: squat }); // not legs
    const sore = await session({ date: "2030-01-18", painDuring: 0 }); // ad-hoc, but scored

    const { status, body } = await api<KneeTrend>("GET", "/api/knee-trend");
    assert.equal(status, 200);
    assert.equal(body.painLimit, 3);
    assert.deepEqual(
      body.sessions.map((s) => [s.sessionId, s.worstPain, s.volume, s.exercises]),
      [
        [fine, 3, 500, ["squat"]],
        [bad, 5, 1050, ["Squat", "Lunge"]],
        [unscored, null, 1050, ["Squat"]],
        [sore, 0, 0, []],
      ]
    );
    // 3/10 is within the limit; Lunge has only one scored day.
    assert.deepEqual(body.exercises, [{ name: "Squat", scoredDays: 2, daysOver: 1 }]);
  });

  it("requires auth", async () => {
    assert.equal((await app.inject({ method: "GET", url: "/api/knee-trend" })).statusCode, 401);
  });
});
