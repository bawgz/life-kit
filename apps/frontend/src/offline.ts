// Offline support. Every change to a workout is saved on the phone first, then
// sent to the server in order, and retried until it arrives.
//
// - `ops` is the queue of changes the server hasn't confirmed.
// - A session on screen is its last server copy with its queued ops applied.
// - Things created here get a negative id. When the server assigns a real one
//   the pair is remembered in `ids`, and the app keeps using the negative one,
//   so ids never change under the page. Real ids are only used in requests.
//
// Everything is read fresh from localStorage, so two open tabs share a queue.
import { useSyncExternalStore } from "react";
import type {
  CreateSessionItemRequest,
  CreateSessionItemSetRequest,
  PlanDetail,
  Session,
  SessionDetail,
  UpdateSessionItemSetRequest,
  UpdateSessionRequest,
} from "@life-kit/shared";
import { ApiError, OfflineError, request } from "./http.js";

type IdKind = "session" | "item" | "set";

type Change =
  | { type: "create"; detail: SessionDetail }
  | { type: "update"; body: UpdateSessionRequest }
  | { type: "delete" }
  | { type: "addItem"; itemId: number; body: CreateSessionItemRequest }
  | { type: "removeItem"; itemId: number }
  | { type: "addSet"; itemId: number; setId: number; at: string; body: CreateSessionItemSetRequest }
  | { type: "updateSet"; itemId: number; setId: number; body: UpdateSessionItemSetRequest }
  | { type: "removeSet"; itemId: number; setId: number }
  | { type: "completeScheduled"; workoutId: number };

export type Op = Change & { key: string; sessionId: number };

interface State {
  /** Goes up whenever the server confirms a change. */
  rev: number;
  nextId: number;
  ids: Record<IdKind, Record<string, number>>; // our id -> server id
  ops: Op[];
  /** The server refused the first op; nothing more is sent until it's dealt with. */
  blocked: string | null;
  /** Changes dropped because their workout was deleted elsewhere. */
  lost: number;
}

/* ---------------- storage ---------------- */

const STATE_KEY = "lifekit:sync";
const CACHE = "lifekit:cache:";
const MAX_CACHED = 80;

function load(): State {
  const raw = localStorage.getItem(STATE_KEY);
  return raw
    ? (JSON.parse(raw) as State)
    : {
        rev: 0,
        nextId: -1,
        ids: { session: {}, item: {}, set: {} },
        ops: [],
        blocked: null,
        lost: 0,
      };
}

const sessionPath = (id: number) => `/sessions/${id}`;

/** Forgets the oldest saved pages, never one with unsent changes. */
function evict(keep: number): void {
  const pending = new Set(load().ops.map((op) => CACHE + sessionPath(op.sessionId)));
  const old: { key: string; at: number }[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    if (!key.startsWith(CACHE) || pending.has(key)) continue;
    if (key.startsWith(`${CACHE}/plans`) || key === `${CACHE}/sessions`) continue;
    old.push({ key, at: (JSON.parse(localStorage.getItem(key)!) as { at: number }).at });
  }
  old.sort((a, b) => b.at - a.at);
  for (const { key } of old.slice(keep)) localStorage.removeItem(key);
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    evict(0); // full: saved pages can go, unsent changes can't
    try {
      localStorage.setItem(key, value);
    } catch {
      throw new ApiError(0, "Couldn't save on this device: its storage is full or turned off.");
    }
  }
}

const save = (s: State) => write(STATE_KEY, JSON.stringify(s));

export function readCache<T>(path: string): T | null {
  const raw = localStorage.getItem(CACHE + path);
  return raw ? (JSON.parse(raw) as { data: T }).data : null;
}

export function writeCache(path: string, data: unknown): void {
  try {
    write(CACHE + path, JSON.stringify({ at: Date.now(), data }));
    evict(MAX_CACHED);
  } catch {
    /* only a copy for later; the page still has the data */
  }
}

export function dropCache(path: string): void {
  localStorage.removeItem(CACHE + path);
}

/** Forgets saved pages at sign-out. */
export function clearCache(): void {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(CACHE)) localStorage.removeItem(key);
  }
}

/* ---------------- ids ---------------- */

/** The id this app uses for something the server calls `serverId`. */
function toClient(s: State, kind: IdKind, serverId: number): number {
  for (const [mine, theirs] of Object.entries(s.ids[kind])) {
    if (theirs === serverId) return Number(mine);
  }
  return serverId;
}

/** The server's id, or null if it was never created there. */
function toServer(s: State, kind: IdKind, id: number): number | null {
  return id >= 0 ? id : (s.ids[kind][id] ?? null);
}

export const clientSessionId = (id: number) => toClient(load(), "session", id);

function detailToClient(s: State, d: SessionDetail): SessionDetail {
  const sessionId = toClient(s, "session", d.id);
  return {
    ...d,
    id: sessionId,
    items: d.items.map((item) => {
      const itemId = toClient(s, "item", item.id);
      return {
        ...item,
        id: itemId,
        sessionId,
        sets: item.sets.map((set) => ({
          ...set,
          id: toClient(s, "set", set.id),
          sessionItemId: itemId,
        })),
      };
    }),
  };
}

/* ---------------- applying a change locally ---------------- */

/** What the server will do with a change, done here. Applying one twice is harmless. */
function apply(d: SessionDetail | null, op: Op): SessionDetail | null {
  if (op.type === "create") return d ?? op.detail;
  if (op.type === "delete") return null;
  if (!d) return null;
  const inItem = (
    itemId: number,
    fn: (item: SessionDetail["items"][number]) => SessionDetail["items"][number]
  ) => ({ ...d, items: d.items.map((i) => (i.id === itemId ? fn(i) : i)) });

  switch (op.type) {
    case "update":
      return { ...d, ...op.body };
    case "addItem":
      if (d.items.some((i) => i.id === op.itemId)) return d;
      return {
        ...d,
        items: [
          ...d.items,
          {
            id: op.itemId,
            sessionId: d.id,
            name: op.body.name,
            exerciseType: op.body.exerciseType ?? "weighted",
            orderIndex: op.body.orderIndex,
            notes: op.body.notes ?? null,
            sets: [],
            last: null,
            progressNote: null,
          },
        ],
      };
    case "removeItem":
      return { ...d, items: d.items.filter((i) => i.id !== op.itemId) };
    case "addSet":
      return inItem(op.itemId, (item) =>
        item.sets.some((x) => x.id === op.setId)
          ? item
          : {
              ...item,
              sets: [
                ...item.sets,
                {
                  id: op.setId,
                  sessionItemId: item.id,
                  setNumber: op.body.setNumber,
                  reps: op.body.reps ?? null,
                  weight: op.body.weight ?? null,
                  durationSeconds: op.body.durationSeconds ?? null,
                  distanceMeters: op.body.distanceMeters ?? null,
                  extra: op.body.extra ?? null,
                  completedAt: op.at,
                  targetReps: null,
                  targetWeight: null,
                  targetDurationSeconds: null,
                  targetDistanceMeters: null,
                },
              ],
            }
      );
    case "updateSet":
      return inItem(op.itemId, (item) => ({
        ...item,
        sets: item.sets.map((x) => (x.id === op.setId ? { ...x, ...op.body } : x)),
      }));
    case "removeSet":
      return inItem(op.itemId, (item) => ({
        ...item,
        sets: item.sets.filter((x) => x.id !== op.setId),
      }));
    case "completeScheduled":
      return d;
  }
}

/** A session with its unsent changes, or null if this device has no copy (or deleted it). */
export function localSession(id: number): SessionDetail | null {
  return load()
    .ops.filter((op) => op.sessionId === id)
    .reduce(apply, readCache<SessionDetail>(sessionPath(id)));
}

export const pendingFor = (id: number) => load().ops.filter((op) => op.sessionId === id).length;

/* ---------------- status ---------------- */

export interface SyncStatus {
  pending: number;
  /** False after a request couldn't reach the server, until one does. */
  online: boolean;
  /** The server answered with an error; it's being retried. */
  failing: boolean;
  blocked: string | null;
  lost: number;
}

let online = true;
let failing = false;
let status: SyncStatus = { pending: 0, online, failing, blocked: null, lost: 0 };
const listeners = new Set<() => void>();

function changed(): void {
  const { ops, blocked, lost } = load();
  status = { pending: ops.length, online, failing, blocked, lost };
  for (const fn of [...listeners]) fn();
}

/** Calls `fn` after anything here changes: a local save, a sync, or the connection. */
export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const useSyncStatus = (): SyncStatus => useSyncExternalStore(subscribe, () => status);

function setOnline(value: boolean): void {
  if (online === value) return;
  online = value;
  changed();
}

/* ---------------- changing a workout ---------------- */

function push(change: Change, sessionId: number, s = load()): SessionDetail | null {
  s.ops.push({ ...change, key: crypto.randomUUID(), sessionId });
  save(s); // throws if it can't be stored, so nothing looks saved when it isn't
  changed();
  void sync();
  return localSession(sessionId);
}

/** Saves a change on the device and queues it. Returns the session as it is now. */
export async function changeSession(
  id: number,
  make: (newId: () => number) => Change
): Promise<SessionDetail> {
  if (!localSession(id)) await fetchSession(id);
  const s = load();
  const change = make(() => s.nextId--);
  return push(change, id, s)!;
}

export function removeSession(id: number): void {
  push({ type: "delete" }, id);
}

/** Starts a workout from a plan's targets (or an empty one) without needing the server. */
export function startSession(
  plan: PlanDetail | null,
  input: { date: string; scheduledWorkoutId?: number | null }
): SessionDetail {
  const s = load();
  const id = s.nextId--;
  const detail: SessionDetail = {
    id,
    scheduledWorkoutId: input.scheduledWorkoutId ?? null,
    planId: plan?.id ?? null,
    planName: plan?.name ?? null,
    planKind: plan?.kind ?? null,
    date: input.date,
    startedAt: new Date().toISOString(),
    completedAt: null,
    notes: null,
    painDuring: null,
    painAfter: null,
    painNextMorning: null,
    items: (plan?.items ?? []).map((item) => {
      const itemId = s.nextId--;
      return {
        id: itemId,
        sessionId: id,
        name: item.name,
        exerciseType: item.exerciseType,
        orderIndex: item.orderIndex,
        notes: item.notes,
        last: item.last,
        progressNote: item.progressNote,
        sets: item.sets.map((set) => ({
          id: s.nextId--,
          sessionItemId: itemId,
          setNumber: set.setNumber,
          reps: null,
          weight: null,
          durationSeconds: null,
          distanceMeters: null,
          extra: null,
          completedAt: null,
          targetReps: set.targetReps,
          targetWeight: set.targetWeight,
          targetDurationSeconds: set.targetDurationSeconds,
          targetDistanceMeters: set.targetDistanceMeters,
        })),
      };
    }),
  };
  return push({ type: "create", detail }, id, s)!;
}

/* ---------------- reading ---------------- */

/** Short when there's a saved copy to show instead of waiting on a weak signal. */
const readTimeout = (hasCopy: boolean) => (hasCopy ? 4000 : 20_000);

/** GET that remembers its answer, and gives that back when the server can't be reached. */
export async function cachedGet<T>(path: string): Promise<T> {
  await settled(); // so a page opened right after a change includes it
  const copy = readCache<T>(path);
  try {
    const data = await request<T>("GET", path, undefined, { timeoutMs: readTimeout(!!copy) });
    setOnline(true);
    writeCache(path, data);
    return data;
  } catch (e) {
    if (e instanceof OfflineError) {
      wentOffline();
      if (copy) return copy;
    }
    throw e;
  }
}

async function fetchSession(id: number): Promise<SessionDetail> {
  const before = load();
  const serverId = toServer(before, "session", id);
  if (serverId == null) throw new ApiError(404, "This workout isn't on this device.");
  const copy = localSession(id);
  try {
    const fresh = await request<SessionDetail>("GET", sessionPath(serverId), undefined, {
      timeoutMs: readTimeout(!!copy),
    });
    setOnline(true);
    const s = load();
    // If a change was confirmed meanwhile, this answer may be from before it.
    if (!copy || s.rev === before.rev) writeCache(sessionPath(id), detailToClient(s, fresh));
    return localSession(id) ?? detailToClient(s, fresh);
  } catch (e) {
    if (e instanceof OfflineError) {
      wentOffline();
      if (copy) return copy;
    }
    if (e instanceof ApiError && e.status === 404) dropCache(sessionPath(id));
    throw e;
  }
}

export async function getSession(anyId: number): Promise<SessionDetail> {
  const id = clientSessionId(anyId);
  await settled();
  // While changes are unsent, this device has the newest version.
  if (pendingFor(id) > 0) {
    const mine = localSession(id);
    if (mine) return mine;
  }
  return fetchSession(id);
}

/** Session list with unsent changes included. */
export async function listSessions(): Promise<Session[]> {
  const rows = await cachedGet<Session[]>("/sessions").catch((e) => {
    // Never loaded here, but a workout just logged offline should still show.
    if (e instanceof OfflineError && load().ops.length > 0) return [];
    throw e;
  });
  const s = load();
  const byId = new Map(
    rows.map((r) => {
      const id = toClient(s, "session", r.id);
      return [id, { ...r, id }];
    })
  );
  for (const id of new Set(s.ops.map((op) => op.sessionId))) {
    const mine = localSession(id);
    if (mine) {
      const { items: _items, ...row } = mine;
      byId.set(id, row);
    } else if (s.ops.some((op) => op.sessionId === id && op.type === "delete")) {
      byId.delete(id);
    }
  }
  return [...byId.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/* ---------------- sending ---------------- */

/** The request for a change, or null if it's about something the server never got. */
function send(op: Op, s: State): Promise<SessionDetail | undefined> | null {
  if (op.type === "create") {
    const { planId, scheduledWorkoutId, date, startedAt, items } = op.detail;
    const body = {
      planId,
      scheduledWorkoutId,
      date,
      startedAt,
      items: items.map(({ name, exerciseType, orderIndex, notes, sets }) => ({
        name,
        exerciseType,
        orderIndex,
        notes,
        sets: sets.map((x) => ({
          setNumber: x.setNumber,
          targetReps: x.targetReps,
          targetWeight: x.targetWeight,
          targetDurationSeconds: x.targetDurationSeconds,
          targetDistanceMeters: x.targetDistanceMeters,
        })),
      })),
    };
    return request("POST", "/sessions", body, { key: op.key });
  }
  if (op.type === "completeScheduled") {
    return request<void>("PATCH", `/scheduled-workouts/${op.workoutId}`, {
      status: "completed",
    }).then(() => undefined);
  }

  const session = toServer(s, "session", op.sessionId);
  if (session == null) return null;
  const base = sessionPath(session);
  if (op.type === "update") return request("PATCH", base, op.body);
  if (op.type === "delete") return request("DELETE", base);
  if (op.type === "addItem") return request("POST", `${base}/items`, op.body, { key: op.key });

  const item = toServer(s, "item", op.itemId);
  if (item == null) return null;
  if (op.type === "removeItem") return request("DELETE", `${base}/items/${item}`);
  if (op.type === "addSet") {
    return request("POST", `${base}/items/${item}/sets`, op.body, { key: op.key });
  }

  const set = toServer(s, "set", op.setId);
  if (set == null) return null;
  const path = `${base}/items/${item}/sets/${set}`;
  return op.type === "updateSet" ? request("PATCH", path, op.body) : request("DELETE", path);
}

/** Pairs our ids with the ones the server just assigned (it numbers upwards). */
function learnIds(s: State, op: Op, res: SessionDetail): void {
  const byId = <T extends { id: number }>(rows: T[]) => [...rows].sort((a, b) => a.id - b.id);
  if (op.type === "create") {
    s.ids.session[op.sessionId] = res.id;
    const items = byId(res.items);
    op.detail.items.forEach((item, i) => {
      if (!items[i]) return;
      s.ids.item[item.id] = items[i].id;
      const sets = byId(items[i].sets);
      item.sets.forEach((set, j) => {
        if (sets[j]) s.ids.set[set.id] = sets[j].id;
      });
    });
  } else if (op.type === "addItem") {
    const item = byId(res.items).at(-1);
    if (item) s.ids.item[op.itemId] = item.id;
  } else if (op.type === "addSet") {
    const sets = res.items.find((i) => i.id === toServer(s, "item", op.itemId))?.sets ?? [];
    const set = byId(sets).at(-1);
    if (set) s.ids.set[op.setId] = set.id;
  }
}

function confirm(op: Op, res: SessionDetail | undefined): void {
  const s = load();
  const path = sessionPath(op.sessionId);
  if (res) {
    learnIds(s, op, res);
    writeCache(path, detailToClient(s, res));
  } else {
    const next = apply(readCache<SessionDetail>(path), op);
    if (next) writeCache(path, next);
    else dropCache(path);
  }
  s.ops = s.ops.filter((x) => x.key !== op.key);
  s.rev++;
  save(s);
}

function drop(op: Op): void {
  const s = load();
  s.ops = s.ops.filter((x) => x.key !== op.key);
  // Deleting something that's already gone is what was wanted.
  if (!["delete", "removeItem", "removeSet"].includes(op.type)) s.lost++;
  save(s);
}

async function drain(): Promise<void> {
  for (;;) {
    const s = load();
    const op = s.ops[0];
    if (!op || s.blocked) {
      failing = false;
      return;
    }
    try {
      const sent = send(op, s);
      if (sent) confirm(op, await sent);
      else drop(op);
      online = true;
      failing = false;
      retries = 0;
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e instanceof OfflineError) {
        online = false;
        retryLater();
        return;
      }
      online = true;
      if (e.status === 401) return; // resumes after signing in
      if (e.status === 404) {
        drop(op);
      } else if (e.status >= 500 || e.status === 429 || e.status === 408) {
        failing = true;
        retryLater();
        return;
      } else {
        save({ ...load(), blocked: e.message });
        return;
      }
    } finally {
      changed();
    }
  }
}

let running: Promise<void> | null = null;
let again = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retries = 0;

function retryLater(): void {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(reconnect, Math.min(60_000, 3000 * 2 ** retries++));
}

function wentOffline(): void {
  setOnline(false);
  retryLater();
}

/** Sends everything that's waiting. One tab at a time, one change at a time. */
export function sync(): Promise<void> {
  // A call during a run gets a fresh attempt after it: the run may already be
  // failing on a connection that has just come back.
  again = running != null;
  running ??= (async () => {
    try {
      do {
        again = false;
        if (navigator.locks) await navigator.locks.request("lifekit:sync", drain);
        else await drain();
      } while (again && load().ops.length > 0);
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Waits a moment for changes on their way out. Returns at once when offline. */
async function settled(): Promise<void> {
  if (!running || !online) return;
  await Promise.race([running, new Promise((r) => setTimeout(r, 2500))]);
}

/** Tries again after a lost connection, or when the app comes back to the front. */
async function reconnect(): Promise<void> {
  if (load().ops.length) return sync();
  if (online) return;
  try {
    await request("GET", "/health", undefined, { timeoutMs: 8000 });
    retries = 0;
    setOnline(true);
  } catch {
    retryLater();
  }
}

/** Try the refused change again. */
export function retryBlocked(): void {
  save({ ...load(), blocked: null });
  changed();
  void sync();
}

/** Give up on the refused change (a refused new workout takes its sets with it). */
export function discardBlocked(): void {
  const s = load();
  const [bad, ...rest] = s.ops;
  if (!bad) return;
  s.ops = bad.type === "create" ? rest.filter((op) => op.sessionId !== bad.sessionId) : rest;
  s.blocked = null;
  save(s);
  changed();
  void sync();
}

export function dismissLost(): void {
  save({ ...load(), lost: 0 });
  changed();
}

/** Starts syncing whenever the connection or the app comes back. */
export function startSync(): void {
  const wake = () => {
    retries = 0;
    void reconnect();
  };
  window.addEventListener("online", wake);
  window.addEventListener("offline", wentOffline);
  window.addEventListener("storage", (e) => {
    if (e.key === STATE_KEY) changed(); // another tab
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") wake();
  });
  // Ask the browser not to clear unsent workouts when space runs low.
  void navigator.storage?.persist?.();
  if (!navigator.onLine) online = false;
  changed();
  wake();
}
