import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import type { PlanDetail, SessionDetail } from "@life-kit/shared";
import { API_TOKEN, api, app, closeApp, createPlan } from "./helpers.js";

after(closeApp);

const post = (url: string, key: string, payload: object, token = API_TOKEN) =>
  app.inject({
    method: "POST",
    url,
    payload,
    headers: { authorization: `Bearer ${token}`, "idempotency-key": key },
  });

describe("requests an offline phone sends later", () => {
  it("repeats the first answer to a retried POST instead of adding again", async () => {
    const plan = await createPlan();
    const first = await post("/api/sessions", "k1", { planId: plan.id, date: "2031-01-01" });
    const retry = await post("/api/sessions", "k1", { planId: plan.id, date: "2031-01-01" });
    assert.equal(retry.statusCode, 201);
    assert.deepEqual(retry.json(), first.json());
    assert.equal((await api("GET", "/api/sessions?from=2031-01-01&to=2031-01-01")).body.length, 1);

    const s = first.json() as SessionDetail;
    const sets = `/api/sessions/${s.id}/items/${s.items[0].id}/sets`;
    await post(sets, "k2", { setNumber: 3 });
    await post(sets, "k2", { setNumber: 3 });
    await post(sets, "k3", { setNumber: 4 });
    const now = (await api<SessionDetail>("GET", `/api/sessions/${s.id}`)).body;
    assert.deepEqual(now.items[0].sets.map((x) => x.setNumber), [1, 2, 3, 4]);
  });

  it("doesn't remember failures, or answer without a login", async () => {
    assert.equal((await post("/api/sessions", "k4", {})).statusCode, 400);
    assert.equal((await post("/api/sessions", "k4", { date: "2031-01-02" })).statusCode, 201);
    assert.equal((await post("/api/sessions", "k4", {}, "wrong")).statusCode, 401);
  });

  it("starts from the exercises sent, even if the plan has changed or gone", async () => {
    const plan = (await createPlan()) as PlanDetail;
    const items = [
      {
        name: "Old Press",
        exerciseType: "weighted",
        orderIndex: 0,
        notes: "slow",
        sets: [
          {
            setNumber: 1,
            targetReps: 8,
            targetWeight: 95,
            targetDurationSeconds: null,
            targetDistanceMeters: null,
          },
        ],
      },
    ];
    const startedAt = "2031-02-01T15:00:00.000Z";
    const body = { planId: plan.id, date: "2031-02-01", startedAt, items };
    const s = (await api<SessionDetail>("POST", "/api/sessions", body)).body;
    assert.equal(s.planId, plan.id);
    assert.equal(s.startedAt, startedAt);
    assert.deepEqual(s.items.map((i) => [i.name, i.notes, i.sets[0].targetWeight]), [
      ["Old Press", "slow", 95],
    ]);

    await api("DELETE", `/api/plans/${plan.id}`);
    const later = await api<SessionDetail>("POST", "/api/sessions", body);
    assert.equal(later.status, 201);
    assert.equal(later.body.planId, null);
    assert.equal(later.body.items.length, 1);

    const bad = { ...body, items: [{ ...items[0], exerciseType: "nope" }] };
    assert.equal((await api("POST", "/api/sessions", bad)).status, 400);
  });

  it("gives plans the last logged numbers", async () => {
    const plan = (await createPlan({
      items: [{ name: "Row", orderIndex: 0, sets: [{ setNumber: 1, targetReps: 5 }] }],
    })) as PlanDetail;
    assert.equal(plan.items[0].last, null);
    const s = (
      await api<SessionDetail>("POST", "/api/sessions", { planId: plan.id, date: "2031-03-01" })
    ).body;
    await api("PATCH", `/api/sessions/${s.id}/items/${s.items[0].id}/sets/${s.items[0].sets[0].id}`, {
      reps: 6,
      weight: 100,
    });
    const last = (await api<PlanDetail>("GET", `/api/plans/${plan.id}`)).body.items[0].last;
    assert.equal(last?.sessionId, s.id);
    assert.deepEqual(last?.sets, [{ setNumber: 1, reps: 6, weight: 100, durationSeconds: null }]);
  });
});
