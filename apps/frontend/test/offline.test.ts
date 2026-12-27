// Drives the app's real API client against the real backend, with a fake
// phone in between: its storage, its connection, and its bad luck.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import type { SessionDetail } from "@life-kit/shared";
import { api as server, app, closeApp, createPlan, PASSWORD } from "../../backend/test/helpers.js";

/** What happens to a request: normal, never sent, or done but the answer is lost. */
type Network = "up" | "down" | "answer lost" | "wifi sign-in page";
let network: Network = "up";
let requests: string[] = [];
let cookie = "";

const store = new Map<string, string>();
const localStorage = new Proxy(
  {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  },
  { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }
);
Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });

globalThis.fetch = (async (url: string, init: RequestInit) => {
  if (network === "down") throw new TypeError("Failed to fetch");
  if (network === "wifi sign-in page") return new Response("<html>Welcome!</html>");
  requests.push(`${init.method} ${url}`);
  const res = await app.inject({
    method: init.method as "GET",
    url,
    headers: { ...(init.headers as Record<string, string>), cookie },
    payload: init.body as string | undefined,
  });
  if (network === "answer lost") throw new TypeError("Failed to fetch");
  return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode });
}) as typeof fetch;

const { api } = await import("../src/api.js");
const offline = await import("../src/offline.js");

const signIn = async () => {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { password: PASSWORD } });
  cookie = String(res.headers["set-cookie"]).split(";")[0];
};
await signIn();

let status = { pending: 0, online: true, failing: false, blocked: null as string | null, lost: 0 };
const state = () => JSON.parse(store.get("lifekit:sync") ?? '{"ops":[]}');
offline.subscribe(() => {
  const s = state();
  status = { ...status, pending: s.ops.length, blocked: s.blocked, lost: s.lost };
});

const onServer = async (date: string) => {
  const rows = (await server("GET", `/api/sessions?from=${date}&to=${date}`)).body;
  return Promise.all(
    rows.map(async (r: { id: number }) => (await server("GET", `/api/sessions/${r.id}`)).body)
  ) as Promise<SessionDetail[]>;
};
const setsOf = (s: SessionDetail) =>
  s.items.map((i) => [i.name, i.sets.map((x) => [x.setNumber, x.reps, x.weight])]);
/** The same content whatever the ids are. */
const content = (s: SessionDetail) => [setsOf(s), s.notes, s.painDuring, s.completedAt, s.startedAt];

beforeEach(() => {
  store.clear();
  network = "up";
  requests = [];
});
after(() => {
  closeApp();
  setTimeout(() => process.exit(), 200); // retry timers would keep the process alive
});

/** A whole workout: start, log, add, remove, note, finish. */
async function workout(planId: number, date: string) {
  let s = await api.createSession({ planId, date });
  const bench = s.items[0];
  await api.updateSet(s.id, bench.id, bench.sets[0].id, { reps: 5, weight: 135 });
  await api.updateSet(s.id, bench.id, bench.sets[1].id, { reps: 4, weight: 140 });
  s = await api.logSet(s.id, bench.id, { setNumber: 3 });
  await api.updateSet(s.id, bench.id, s.items[0].sets[2].id, { reps: 3, weight: 145 });
  s = await api.logSet(s.id, bench.id, { setNumber: 4 });
  await api.deleteSet(s.id, bench.id, s.items[0].sets[3].id);
  s = await api.addSessionItem(s.id, { name: "Curl", exerciseType: "weighted", orderIndex: 1 });
  s = await api.logSet(s.id, s.items[1].id, { setNumber: 1 });
  await api.updateSet(s.id, s.items[1].id, s.items[1].sets[0].id, { reps: 12, weight: 30 });
  await api.updateSession(s.id, { notes: "no signal", painDuring: 2 });
  return api.finishSession(s.id);
}
const EXPECTED = [
  ["Bench Press", [[1, 5, 135], [2, 4, 140], [3, 3, 145]]],
  ["Curl", [[1, 12, 30]]],
];

describe("logging workouts offline", () => {
  it("starts, logs and finishes a workout with no signal, then syncs it exactly once", async () => {
    const plan = await createPlan();
    await api.getPlan(plan.id);
    network = "down";
    const mine = await workout(plan.id, "2032-01-01");
    assert.deepEqual(setsOf(mine), EXPECTED);
    assert.deepEqual(await onServer("2032-01-01"), []);
    // Shown in History even though the list was never loaded here.
    assert.deepEqual((await api.listSessions()).map((r) => r.id), [mine.id]);

    network = "up";
    await offline.sync();
    const [saved, ...extra] = await onServer("2032-01-01");
    assert.equal(extra.length, 0);
    assert.deepEqual(content(saved), content(mine));
    assert.equal(status.pending, 0);
    // The page keeps its ids, and finishing moved the plan's targets on.
    const reopened = await api.getSession(mine.id);
    assert.deepEqual(reopened, offline.localSession(mine.id));
    assert.equal(reopened.items[0].sets[0].id, mine.items[0].sets[0].id);
    assert.equal((await api.getSession(saved.id)).id, mine.id);
    const after = (await server("GET", `/api/plans/${plan.id}`)).body;
    assert.match(after.items[0].progressNote ?? "", /./);
  });

  it("never duplicates when the server saved a change but the answer was lost", async () => {
    const plan = await createPlan();
    await api.getPlan(plan.id);
    network = "down";
    const mine = await workout(plan.id, "2032-01-02");
    // Every request gets through once, its answer lost, before one works.
    while (state().ops.length) {
      network = "answer lost";
      await offline.sync();
      network = "up";
      const next = state().ops[0].key;
      const original = globalThis.fetch;
      let calls = 0;
      globalThis.fetch = (async (...a: Parameters<typeof fetch>) => {
        if (calls++) throw new TypeError("Failed to fetch");
        return original(...a);
      }) as typeof fetch;
      await offline.sync();
      globalThis.fetch = original;
      assert.notEqual(state().ops[0]?.key, next, "made progress");
    }
    const saved = await onServer("2032-01-02");
    assert.equal(saved.length, 1);
    assert.deepEqual(content(saved[0]), content(mine));
    assert.equal(status.lost, 0);
  });

  it("keeps its place when signal drops partway through", async () => {
    const plan = await createPlan();
    let s = await api.createSession({ planId: plan.id, date: "2032-01-03" });
    await offline.sync();
    const [set1, set2] = s.items[0].sets;
    network = "down";
    await api.updateSet(s.id, s.items[0].id, set1.id, { reps: 5, weight: 100 });
    network = "up";
    await api.updateSet(s.id, s.items[0].id, set2.id, { reps: 6, weight: 100 });
    await offline.sync();
    s = (await onServer("2032-01-03"))[0];
    assert.deepEqual(setsOf(s)[0][1], [[1, 5, 100], [2, 6, 100]]);
  });

  it("shows saved copies offline, with unsent changes in the list", async () => {
    const plan = await createPlan();
    const old = (await server("POST", "/api/sessions", { planId: plan.id, date: "2032-01-04" })).body;
    const gone = (await server("POST", "/api/sessions", { planId: plan.id, date: "2032-01-04" })).body;
    await api.listPlans();
    await api.getPlan(plan.id);
    await api.listSessions();
    await api.getSession(old.id);
    network = "down";
    assert.equal((await api.getPlan(plan.id)).id, plan.id);
    assert.equal((await api.getSession(old.id)).id, old.id);
    const fresh = await api.createSession({ planId: plan.id, date: "2032-01-05" });
    await api.updateSession(old.id, { notes: "later" });
    await api.deleteSession(gone.id);
    const list = await api.listSessions();
    assert.equal(list[0].id, fresh.id);
    assert.equal(list.find((r) => r.id === old.id)?.notes, "later");
    assert.ok(!list.some((r) => r.id === gone.id));
    await assert.rejects(api.getSession(gone.id));

    network = "up";
    await offline.sync();
    assert.equal((await onServer("2032-01-04")).length, 1);
    const synced = await api.listSessions();
    assert.equal(synced.filter((r) => r.date === "2032-01-05").length, 1);
  });

  it("discards a workout started and deleted offline", async () => {
    const plan = await createPlan();
    await api.getPlan(plan.id);
    network = "down";
    const s = await api.createSession({ planId: plan.id, date: "2032-01-06" });
    await api.deleteSession(s.id);
    network = "up";
    await offline.sync();
    assert.deepEqual(await onServer("2032-01-06"), []);
    assert.equal(status.pending, 0);
  });

  it("keeps logging if the login expires mid-workout, and sends it after signing in", async () => {
    const plan = await createPlan();
    const s = await api.createSession({ planId: plan.id, date: "2032-01-07" });
    await offline.sync();
    cookie = "";
    const { id: itemId, sets } = s.items[0];
    await api.updateSet(s.id, itemId, sets[0].id, { reps: 5, weight: 135 });
    const mine = await api.finishSession(s.id);
    await offline.sync();
    assert.equal(status.pending, 2);
    await signIn();
    await offline.sync();
    assert.deepEqual(content((await onServer("2032-01-07"))[0]), content(mine));
  });

  it("isn't fooled by a Wi-Fi sign-in page", async () => {
    const plan = await createPlan();
    await api.getPlan(plan.id);
    network = "wifi sign-in page";
    assert.equal((await api.getPlan(plan.id)).id, plan.id);
    await api.createSession({ planId: plan.id, date: "2032-01-08" });
    await offline.sync();
    assert.equal(status.pending, 1);
    network = "up";
    await offline.sync();
    assert.equal((await onServer("2032-01-08")).length, 1);
  });

  it("moves on when the workout was deleted elsewhere", async () => {
    const plan = await createPlan();
    const s = await api.createSession({ planId: plan.id, date: "2032-01-09" });
    await offline.sync();
    network = "down";
    await api.updateSession(s.id, { notes: "x" });
    await server("DELETE", `/api/sessions/${(await onServer("2032-01-09"))[0].id}`);
    network = "up";
    const other = await api.createSession({ planId: plan.id, date: "2032-01-10" });
    await offline.sync();
    assert.equal(status.lost, 1);
    assert.equal((await onServer("2032-01-10")).length, 1);
    assert.ok(offline.localSession(other.id));
  });

  it("stops at a refused change without losing what follows", async () => {
    const s = await api.createSession({ planId: null, date: "2032-01-11" });
    await api.addSessionItem(s.id, { name: "Bad", exerciseType: "nope" as "timed", orderIndex: 0 });
    await api.updateSession(s.id, { notes: "still here" });
    await offline.sync();
    assert.ok(status.blocked);
    assert.equal(status.pending, 2);
    offline.discardBlocked();
    await offline.sync();
    assert.equal(status.pending, 0);
    const [saved] = await onServer("2032-01-11");
    assert.deepEqual([saved.notes, saved.items.length], ["still here", 0]);
  });

  it("starts from a template edited on this device moments ago", async () => {
    const plan = await createPlan();
    await api.updatePlanItemSet(plan.id, plan.items[0].id, plan.items[0].sets[0].id, { targetWeight: 200 });
    network = "down";
    const s = await api.createSession({ planId: plan.id, date: "2032-01-12" });
    assert.equal(s.items[0].sets[0].targetWeight, 200);
  });

  it("says so when a workout was never loaded on this device", async () => {
    network = "down";
    await assert.rejects(api.createSession({ planId: 999, date: "2032-01-13" }), /once with signal/);
  });
});
