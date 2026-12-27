import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type {
  ExerciseType,
  LastPerformance,
  SessionDetail as SessionDetailType,
  SessionItemSet as SetType,
} from "@life-kit/shared";
import { ApiError, api } from "../api.js";
import { ExerciseTypeBadge, ExerciseTypeSelect } from "../components/ExerciseFields.js";
import {
  amountLabel,
  durationInputValue,
  formatActual,
  formatPrescription,
  parseDuration,
  parseNum,
  weightLabel,
  weightPlaceholder,
} from "../format.js";

type SessionItemDetail = SessionDetailType["items"][number];

/** Raw input text for one set row; `time` is used instead of `reps` for timed exercises. */
interface SetFields {
  weight: string;
  reps: string;
  time: string;
}

const isLogged = (s: SetType) =>
  s.weight != null || s.reps != null || s.durationSeconds != null;

const PAIN_FIELDS = ["painDuring", "painAfter", "painNextMorning"] as const;
const SET_FIELDS = ["weight", "reps", "time"] as const;

/* ---------------- form state ---------------- */

interface LogForm {
  sets: Record<number, SetFields>;
  notes: string;
  painDuring: number | null;
  painAfter: number | null;
  painNextMorning: number | null;
}

/**
 * Like the workout form: set rows start pre-filled with their goal
 * weight/reps/time so Luke only edits where actuals differ. Server actuals
 * win over targets; an empty string means no goal either.
 */
function prefilled(set: SetType, field: keyof SetFields): string {
  if (field === "time") return durationInputValue(set.durationSeconds ?? set.targetDurationSeconds);
  const actual = field === "weight" ? set.weight : set.reps;
  if (actual != null) return String(actual);
  const target = field === "weight" ? set.targetWeight : set.targetReps;
  return target != null ? String(target) : "";
}

function prefilledFields(set: SetType): SetFields {
  return {
    weight: prefilled(set, "weight"),
    reps: prefilled(set, "reps"),
    time: prefilled(set, "time"),
  };
}

/** The form as the server has it, with no unsaved edits. */
function serverForm(s: SessionDetailType): LogForm {
  const sets: Record<number, SetFields> = {};
  for (const item of s.items) {
    for (const set of item.sets) sets[set.id] = prefilledFields(set);
  }
  return {
    sets,
    notes: s.notes ?? "",
    painDuring: s.painDuring,
    painAfter: s.painAfter,
    painNextMorning: s.painNextMorning,
  };
}

/** Same value, however it was typed ("45" and "0:45", "95" and "95.0"). */
function sameField(field: keyof SetFields, a: string, b: string): boolean {
  if (a === b) return true;
  const parse = field === "time" ? parseDuration : parseNum;
  const value = parse(a);
  return value !== "invalid" && value === parse(b);
}

/** Merge a fresh server session into the form, keeping only unsaved edits. */
function mergeForm(s: SessionDetailType, prev: LogForm, old: SessionDetailType): LogForm {
  const next = serverForm(s);
  const before = serverForm(old);
  for (const [id, fields] of Object.entries(next.sets)) {
    const mine = prev.sets[Number(id)];
    const base = before.sets[Number(id)];
    if (!mine || !base) continue;
    for (const f of SET_FIELDS) {
      if (!sameField(f, mine[f], base[f])) fields[f] = mine[f];
    }
  }
  if (prev.notes !== before.notes) next.notes = prev.notes;
  for (const f of PAIN_FIELDS) {
    if (prev[f] !== before[f]) next[f] = prev[f];
  }
  return next;
}

/* ---------------- draft persistence (survives tab switches) ---------------- */

/** An unsaved edit, and the server value it was made against. */
interface Edit<T> {
  value: T;
  base: T;
}

/**
 * Only unsaved edits are stored. An edit is restored only if the server still
 * has the value it was based on, so a draft never hides newer data.
 */
interface Draft {
  version: 2;
  savedAt: number;
  sets: Record<number, Partial<Record<keyof SetFields, Edit<string>>>>;
  notes?: Edit<string>;
  pain: Partial<Record<(typeof PAIN_FIELDS)[number], Edit<number | null>>>;
}

const draftKey = (id: number) => `lifekit:draft:session:${id}`;

function loadDraft(id: number): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(id));
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    // Older drafts held the whole form, with no way to tell what was unsaved.
    if (d.version !== 2) return null;
    if (Date.now() - d.savedAt > 7 * 24 * 3600 * 1000) return null;
    return d;
  } catch {
    return null;
  }
}

function persistDraft(s: SessionDetailType, form: LogForm) {
  const server = serverForm(s);
  const draft: Draft = { version: 2, savedAt: Date.now(), sets: {}, pain: {} };
  let dirty = false;
  for (const [id, base] of Object.entries(server.sets)) {
    const mine = form.sets[Number(id)];
    if (!mine) continue;
    for (const f of SET_FIELDS) {
      if (sameField(f, mine[f], base[f])) continue;
      (draft.sets[Number(id)] ??= {})[f] = { value: mine[f], base: base[f] };
      dirty = true;
    }
  }
  if (form.notes !== server.notes) {
    draft.notes = { value: form.notes, base: server.notes };
    dirty = true;
  }
  for (const f of PAIN_FIELDS) {
    if (form[f] === server[f]) continue;
    draft.pain[f] = { value: form[f], base: server[f] };
    dirty = true;
  }
  if (!dirty) {
    clearDraft(s.id);
    return;
  }
  try {
    localStorage.setItem(draftKey(s.id), JSON.stringify(draft));
  } catch {
    /* storage unavailable — the workout still saves to the server */
  }
}

function clearDraft(id: number) {
  try {
    localStorage.removeItem(draftKey(id));
  } catch {
    /* ignore */
  }
}

function initialForm(s: SessionDetailType): LogForm {
  const form = serverForm(s);
  const draft = loadDraft(s.id);
  if (!draft) return form;
  for (const [id, fields] of Object.entries(form.sets)) {
    const edits = draft.sets[Number(id)];
    for (const f of SET_FIELDS) {
      const edit = edits?.[f];
      if (edit && edit.base === fields[f]) fields[f] = edit.value;
    }
  }
  if (draft.notes && draft.notes.base === form.notes) form.notes = draft.notes.value;
  for (const f of PAIN_FIELDS) {
    const edit = draft.pain[f];
    if (edit && edit.base === form[f]) form[f] = edit.value;
  }
  return form;
}

/** The reps (or seconds) entered for a set. */
function enteredAmount(item: SessionItemDetail, fields: SetFields) {
  return item.exerciseType === "timed" ? parseDuration(fields.time) : parseNum(fields.reps);
}

/** Sets with reps or a time filled in that were never logged. */
function unloggedSets(s: SessionDetailType, form: LogForm) {
  return s.items.flatMap((item) =>
    item.sets
      .filter((set) => !isLogged(set) && enteredAmount(item, form.sets[set.id]) != null)
      .map((set) => ({ item, set }))
  );
}

function prettyDate(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function shortDate(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/** Last time's sets on one line, in the same style as the goal. */
function formatLast(last: LastPerformance, type: ExerciseType): string {
  return formatPrescription(
    last.sets.map((s) => ({
      targetReps: s.reps,
      targetWeight: s.weight,
      targetDurationSeconds: s.durationSeconds,
    })),
    type
  );
}

function workoutText(s: SessionDetailType): string {
  const lines = [`${s.planName ?? "Workout"} — ${s.date}`];
  for (const item of s.items) {
    const done = item.sets.filter(isLogged);
    if (done.length > 0) {
      lines.push(`${item.name}: ${done.map((x) => formatActual(x, item.exerciseType)).join(", ")}`);
    }
  }
  const pains = [s.painDuring, s.painAfter, s.painNextMorning];
  if (pains.some((p) => p != null)) {
    lines.push(`Knee: ${pains.map((p) => (p == null ? "–" : `${p}/10`)).join(" · ")}`);
  }
  if (s.notes) lines.push(`Notes: ${s.notes}`);
  return lines.join("\n");
}

/** True if the exercise came from a plan with any goal set. */
function hasTargets(item: SessionItemDetail): boolean {
  return item.sets.some(
    (s) => s.targetWeight != null || s.targetReps != null || s.targetDurationSeconds != null
  );
}

/* ---------------- small components ---------------- */

function PainStepper({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
}) {
  const over = value != null && value > 3;
  return (
    <div className={`pain-cell${over ? " over" : ""}`}>
      <span className="p-label">{label}</span>
      <div className="stepper">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={value == null || value <= 0}
          onClick={() => onChange(value == null ? 0 : Math.max(0, value - 1))}
        >
          −
        </button>
        <span className="p-value">{value == null ? "–" : value}</span>
        <span className="p-max">/10</span>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={value != null && value >= 10}
          onClick={() => onChange(value == null ? 1 : Math.min(10, value + 1))}
        >
          +
        </button>
      </div>
      {value != null && (
        <button type="button" className="link-button" onClick={() => onChange(null)}>
          clear
        </button>
      )}
    </div>
  );
}

/* ---------------- set timer (timed exercises) ---------------- */

/**
 * One countdown at a time, for a timed set (e.g. a 45s Spanish squat hold).
 * `endsAt` lives in a ref so the countdown stays true even if the tab is
 * throttled; `remaining` is just what's on screen.
 */
interface ActiveTimer {
  itemId: number;
  setId: number;
  totalSeconds: number;
  remaining: number;
  running: boolean;
}

/** Three short beeps on the context the Start tap created (autoplay rules). */
function playTimerDone(ctx: AudioContext | null) {
  try {
    navigator.vibrate?.([200, 100, 200]);
  } catch {
    /* not supported — the beeps are the main signal */
  }
  if (!ctx) return;
  try {
    const t0 = ctx.currentTime;
    for (const off of [0, 0.28, 0.56]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, t0 + off);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + off + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + off);
      osc.stop(t0 + off + 0.24);
    }
  } catch {
    /* audio is a bonus; the set still logs itself */
  }
}

/**
 * Controls for the running timer, pinned to the bottom of the screen: easy to
 * read and tap mid-hold, and the set rows never have to make room for them.
 */
function TimerDock({
  timer,
  label,
  onToggle,
  onReset,
  onLog,
}: {
  timer: ActiveTimer;
  label: string;
  onToggle: () => void;
  onReset: () => void;
  onLog: () => void;
}) {
  const elapsed = timer.totalSeconds - timer.remaining;
  return (
    <section className={`timer-dock${timer.running ? "" : " paused"}`} aria-label="Set timer">
      <div className="timer-dock-inner">
        <div className="timer-dock-head">
          <span className="timer-dock-label">{label}</span>
          <span className="timer-dock-state">
            {timer.running ? `of ${durationInputValue(timer.totalSeconds)}` : "Paused"}
          </span>
        </div>
        <div className="timer-dock-time" role="timer">
          {durationInputValue(timer.remaining)}
        </div>
        <div className="timer-dock-bar" aria-hidden>
          <span style={{ transform: `scaleX(${timer.remaining / timer.totalSeconds})` }} />
        </div>
        <div className="timer-dock-actions">
          <button type="button" className="btn" onClick={onReset}>
            Reset
          </button>
          <button type="button" className="btn btn-primary" onClick={onToggle}>
            {timer.running ? "Pause" : "Resume"}
          </button>
          <button type="button" className="btn" onClick={onLog} disabled={elapsed < 1}>
            Log {durationInputValue(elapsed)}
          </button>
        </div>
      </div>
    </section>
  );
}

/* ---------------- rest timer ---------------- */

/** A rest that started when a set was logged. It ends at a clock time, so it can't drift. */
interface Rest {
  setId: number;
  exercise: string;
  endsAt: number;
  totalSeconds: number;
}

const DEFAULT_REST_SECONDS = 90;
const REST_STEP_SECONDS = 15;
const REST_KEY = "lifekit:rest-seconds";

/** Rest lengths Luke has picked, by exercise name. */
function restPrefs(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(REST_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

const restName = (exercise: string) => exercise.trim().toLowerCase();

function saveRestPref(exercise: string, seconds: number) {
  try {
    localStorage.setItem(
      REST_KEY,
      JSON.stringify({ ...restPrefs(), [restName(exercise)]: seconds })
    );
  } catch {
    /* storage unavailable — the change still applies to this rest */
  }
}

/** The next set to do after this one: later in the workout first, then any skipped. */
function nextUnlogged(s: SessionDetailType, setId: number) {
  const all = s.items.flatMap((item) => item.sets.map((set) => ({ item, set })));
  const at = all.findIndex((x) => x.set.id === setId);
  return [...all.slice(at + 1), ...all.slice(0, at + 1)].find((x) => !isLogged(x.set)) ?? null;
}

function RestDock({
  rest,
  next,
  onAdjust,
  onDone,
  onClose,
}: {
  rest: Rest;
  next: string | null;
  onAdjust: (seconds: number) => void;
  onDone: () => void;
  onClose: () => void;
}) {
  const left = () => Math.max(0, Math.ceil((rest.endsAt - Date.now()) / 1000));
  const [, tick] = useState(0);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const iv = setInterval(() => {
      const remaining = left();
      tick(remaining);
      if (remaining === 0) {
        clearInterval(iv);
        doneRef.current();
      }
    }, 200);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rest.endsAt]);

  const remaining = left();
  const over = remaining === 0;
  useWakeLock(!over);
  return (
    <section className="timer-dock rest" aria-label="Rest timer">
      <div className="timer-dock-inner">
        <div className="timer-dock-head">
          <span className="timer-dock-label">{next ? `Next: ${next}` : "Rest"}</span>
          <span className="timer-dock-state">
            {over ? "Rest over" : `Rest ${durationInputValue(rest.totalSeconds)}`}
          </span>
        </div>
        <div className="timer-dock-time" role="timer">
          {over ? "Go" : durationInputValue(remaining)}
        </div>
        <div className="timer-dock-bar" aria-hidden>
          <span style={{ transform: `scaleX(${Math.min(1, remaining / rest.totalSeconds)})` }} />
        </div>
        <div className="timer-dock-actions">
          <button
            type="button"
            className="btn"
            onClick={() => onAdjust(-REST_STEP_SECONDS)}
            disabled={over || rest.totalSeconds <= REST_STEP_SECONDS}
            aria-label="Rest 15 seconds less"
          >
            −0:15
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {over ? "Close" : "Skip rest"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onAdjust(REST_STEP_SECONDS)}
            aria-label="Rest 15 seconds more"
          >
            +0:15
          </button>
        </div>
      </div>
    </section>
  );
}

/** Keeps the screen on while `active`, or the phone locks and the beep is lost. */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (stopped) void next.release();
        else lock = next;
      } catch {
        /* refused, e.g. low battery — the timer still runs */
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire); // released when hidden
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, [active]);
}

/* ---------------- page ---------------- */

export default function SessionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const sessionId = Number(id);

  const [session, setSession] = useState<SessionDetailType | null>(null);
  const [form, setForm] = useState<LogForm | null>(null);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [newItemName, setNewItemName] = useState("");
  const [newItemType, setNewItemType] = useState<ExerciseType>("weighted");
  const [confirmRemoveSet, setConfirmRemoveSet] = useState<number | null>(null);
  const [confirmRemoveItem, setConfirmRemoveItem] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [askUnlogged, setAskUnlogged] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [timer, setTimer] = useState<ActiveTimer | null>(null);
  const [rest, setRest] = useState<Rest | null>(null);
  useWakeLock(!!timer?.running);
  const timerRef = useRef<ActiveTimer | null>(null);
  const endsAtRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const finishingTimerRef = useRef(false);
  const sessionRef = useRef<SessionDetailType | null>(null);
  const formRef = useRef<LogForm | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    timerRef.current = timer;
  }, [timer]);

  // The refs update right away, so queued saves always see the latest values.
  function updateForm(fn: (prev: LogForm) => LogForm) {
    if (!formRef.current) return;
    formRef.current = fn(formRef.current);
    setForm(formRef.current);
  }

  function applySession(s: SessionDetailType) {
    const old = sessionRef.current;
    formRef.current =
      formRef.current && old?.id === s.id ? mergeForm(s, formRef.current, old) : initialForm(s);
    sessionRef.current = s;
    setSession(s);
    setForm(formRef.current);
  }

  useEffect(() => {
    let cancelled = false;
    api
      .getSession(sessionId)
      .then((s) => {
        if (!cancelled) applySession(s);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof ApiError ? e.message : "Failed to load session");
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  useEffect(() => {
    if (session && form) persistDraft(session, form);
  }, [session, form]);

  function errMsg(e: unknown): string {
    return e instanceof ApiError ? e.message : "Something went wrong";
  }

  /**
   * Run a mutation: tracks busy state, surfaces errors, stamps last-saved.
   * Mutations run one at a time, so an older response can't land last and
   * undo a newer one. `fn` returns null when there's nothing to save.
   */
  function mutate(
    fn: () => Promise<SessionDetailType> | null
  ): Promise<SessionDetailType | null> {
    const run = queueRef.current.then(async () => {
      const request = fn();
      if (!request) return sessionRef.current;
      setBusy((b) => b + 1);
      setError(null);
      try {
        const updated = await request;
        applySession(updated);
        setLastSaved(new Date());
        return updated;
      } catch (e) {
        setError(errMsg(e));
        return null;
      } finally {
        setBusy((b) => b - 1);
      }
    });
    queueRef.current = run;
    return run;
  }

  function setSetField(setId: number, field: keyof SetFields, value: string) {
    updateForm((prev) => ({
      ...prev,
      sets: { ...prev.sets, [setId]: { ...prev.sets[setId], [field]: value } },
    }));
  }

  /** Saves what's entered for a set, which logs it. False if it couldn't be saved. */
  async function saveSet(item: SessionItemDetail, set: SetType): Promise<boolean> {
    if (!formRef.current) return false;
    const timed = item.exerciseType === "timed";
    const cur = formRef.current.sets[set.id] ?? prefilledFields(set);
    const weight = parseNum(cur.weight);
    const amount = enteredAmount(item, cur);
    if (weight === "invalid" || amount === "invalid") {
      // Revert to the server value (or the goal it was prefilled with).
      updateForm((prev) => ({
        ...prev,
        sets: { ...prev.sets, [set.id]: prefilledFields(set) },
      }));
      setError(
        amount === "invalid" && timed
          ? "Time must be seconds (45) or minutes:seconds (1:30)."
          : "Numbers only in weight / reps."
      );
      return false;
    }
    const saved = await mutate(() => {
      const latest = sessionRef.current?.items
        .find((i) => i.id === item.id)
        ?.sets.find((x) => x.id === set.id);
      if (!latest) return null;
      // Send only what changed, so an edit made elsewhere isn't overwritten.
      const patch: { weight?: number | null; reps?: number | null; durationSeconds?: number | null } =
        {};
      if (weight !== latest.weight) patch.weight = weight;
      if (timed && amount !== latest.durationSeconds) patch.durationSeconds = amount;
      if (!timed && amount !== latest.reps) patch.reps = amount;
      if (Object.keys(patch).length === 0) return null;
      return api.updateSet(sessionId, item.id, set.id, patch);
    });
    return saved != null;
  }

  /**
   * Leaving a field saves edits to a logged set. An unlogged set waits for its
   * Log button (the draft keeps what was typed), so changing the weight before
   * lifting doesn't log the set or start the rest timer.
   */
  function leaveField(item: SessionItemDetail, set: SetType) {
    const fields = formRef.current?.sets[set.id];
    const invalid =
      fields &&
      (parseNum(fields.weight) === "invalid" || enteredAmount(item, fields) === "invalid");
    if (isLogged(set) || invalid) void saveSet(item, set);
  }

  async function logSet(item: SessionItemDetail, set: SetType) {
    ensureAudio(); // must happen in the tap for the rest beep to be allowed
    const loggedAt = Date.now();
    if (await saveSet(item, set)) startRest(item, set.id, loggedAt);
  }

  /* ---------------- rest timer controls ---------------- */

  function startRest(item: SessionItemDetail, setId: number, from: number) {
    const s = sessionRef.current;
    // Not while a hold is being timed, after the last set, or when filling in an old workout.
    if (!s || s.completedAt || timerRef.current || !nextUnlogged(s, setId)) return;
    if (!s.startedAt || Date.now() - Date.parse(s.startedAt) > 12 * 3600 * 1000) return;
    const seconds = restPrefs()[restName(item.name)] ?? DEFAULT_REST_SECONDS;
    setRest({
      setId,
      exercise: item.name,
      endsAt: from + seconds * 1000,
      totalSeconds: seconds,
    });
  }

  /** Changes this rest, and the length used for this exercise from now on. */
  function adjustRest(seconds: number) {
    if (!rest) return;
    ensureAudio();
    const totalSeconds = rest.totalSeconds + seconds;
    saveRestPref(rest.exercise, totalSeconds);
    // Once a rest is over, more time counts from now.
    const base = seconds > 0 ? Math.max(rest.endsAt, Date.now()) : rest.endsAt;
    setRest({ ...rest, totalSeconds, endsAt: base + seconds * 1000 });
  }

  /* ---------------- set timer controls ---------------- */

  function ensureAudio() {
    try {
      if (!audioCtxRef.current) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctor) audioCtxRef.current = new Ctor();
      }
      void audioCtxRef.current?.resume();
    } catch {
      /* sound is optional; the timer still logs the set */
    }
  }

  function startTimer(item: SessionItemDetail, set: SetType) {
    const cur = form?.sets[set.id] ?? prefilledFields(set);
    const parsed = parseDuration(cur.time);
    const total =
      typeof parsed === "number" && parsed > 0 ? parsed : (set.targetDurationSeconds ?? null);
    if (parsed === "invalid" || total == null || total <= 0) {
      setError("Set a time for this set first, then start the timer.");
      return;
    }
    setError(null);
    ensureAudio();
    setRest(null);
    finishingTimerRef.current = false;
    endsAtRef.current = Date.now() + total * 1000;
    setTimer({ itemId: item.id, setId: set.id, totalSeconds: total, remaining: total, running: true });
  }

  function toggleTimer(item: SessionItemDetail, set: SetType) {
    if (!timer || timer.setId !== set.id) {
      startTimer(item, set);
      return;
    }
    if (timer.running) {
      const left = endsAtRef.current
        ? Math.max(1, Math.ceil((endsAtRef.current - Date.now()) / 1000))
        : timer.remaining;
      endsAtRef.current = null;
      setTimer({ ...timer, remaining: left, running: false });
    } else {
      ensureAudio();
      endsAtRef.current = Date.now() + timer.remaining * 1000;
      setTimer({ ...timer, running: true });
    }
  }

  function resetTimer() {
    endsAtRef.current = null;
    finishingTimerRef.current = false;
    setTimer(null);
  }

  /** Logs the held time: the full duration at zero (with a beep), or less if stopped early. */
  async function finishTimer(early = false) {
    if (finishingTimerRef.current) return;
    finishingTimerRef.current = true;
    const t = timerRef.current;
    endsAtRef.current = null;
    setTimer(null);
    timerRef.current = null;
    if (!t) return;
    const endedAt = Date.now();
    const held = early ? t.totalSeconds - t.remaining : t.totalSeconds;
    if (!early) playTimerDone(audioCtxRef.current);
    const s = sessionRef.current;
    const f = formRef.current;
    const item = s?.items.find((i) => i.id === t.itemId);
    const set = item?.sets.find((x) => x.id === t.setId);
    if (!item || !set || !f) return;
    const cur = f.sets[set.id] ?? prefilledFields(set);
    const wRaw = parseNum(cur.weight);
    const w = wRaw === "invalid" ? set.weight : wRaw;
    setSetField(set.id, "time", durationInputValue(held));
    const saved = await mutate(() =>
      api.updateSet(sessionId, item.id, set.id, { weight: w, durationSeconds: held })
    );
    if (saved) startRest(item, set.id, endedAt);
  }

  useEffect(() => {
    if (!timer?.running) return;
    const iv = setInterval(() => {
      if (endsAtRef.current == null) return;
      const left = Math.ceil((endsAtRef.current - Date.now()) / 1000);
      if (left <= 0) {
        clearInterval(iv);
        void finishTimer();
      } else {
        setTimer((prev) =>
          prev && prev.remaining !== left ? { ...prev, remaining: left } : prev
        );
      }
    }, 200);
    return () => clearInterval(iv);
    // finishTimer reads everything through refs, so it's stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timer?.running, timer?.setId]);

  async function addSet(item: SessionItemDetail) {
    const next = item.sets.reduce((m, s) => Math.max(m, s.setNumber), 0) + 1;
    await mutate(() => api.logSet(sessionId, item.id, { setNumber: next }));
  }

  async function removeSet(itemId: number, set: SetType) {
    if (timerRef.current?.setId === set.id) resetTimer();
    const logged = isLogged(set);
    if (logged && confirmRemoveSet !== set.id) {
      setConfirmRemoveSet(set.id);
      return;
    }
    setConfirmRemoveSet(null);
    await mutate(async () => {
      await api.deleteSet(sessionId, itemId, set.id);
      return api.getSession(sessionId);
    });
  }

  async function addItem(e: FormEvent) {
    e.preventDefault();
    if (!session || !newItemName.trim()) return;
    const name = newItemName.trim();
    setNewItemName("");
    await mutate(() =>
      api.addSessionItem(sessionId, {
        name,
        exerciseType: newItemType,
        orderIndex: session.items.length,
      })
    );
  }

  async function removeItem(item: SessionItemDetail) {
    if (timerRef.current?.itemId === item.id) resetTimer();
    const logged = item.sets.some(isLogged);
    if (logged && confirmRemoveItem !== item.id) {
      setConfirmRemoveItem(item.id);
      return;
    }
    setConfirmRemoveItem(null);
    await mutate(() => api.deleteSessionItem(sessionId, item.id));
  }

  async function saveNotes(): Promise<boolean> {
    if (!formRef.current) return false;
    const { notes } = formRef.current;
    const saved = await mutate(() =>
      notes === (sessionRef.current?.notes ?? "")
        ? null
        : api.updateSession(sessionId, { notes: notes || null })
    );
    return saved != null;
  }

  function setPainField(field: (typeof PAIN_FIELDS)[number], v: number | null) {
    updateForm((prev) => ({ ...prev, [field]: v }));
    void mutate(() => api.updateSession(sessionId, { [field]: v }));
  }

  /** Retries edits that never reached the server, e.g. after a dropped connection. */
  async function saveUnsavedEdits(): Promise<boolean> {
    const s = sessionRef.current;
    const f = formRef.current;
    if (!s || !f) return false;
    const server = serverForm(s);
    for (const item of s.items) {
      for (const set of item.sets) {
        const edited = SET_FIELDS.some(
          (k) => !sameField(k, f.sets[set.id][k], server.sets[set.id][k])
        );
        if (isLogged(set) && edited && !(await saveSet(item, set))) return false;
      }
    }
    if (!(await saveNotes())) return false;
    const pain = Object.fromEntries(
      PAIN_FIELDS.filter((k) => f[k] !== server[k]).map((k) => [k, f[k]])
    );
    if (Object.keys(pain).length === 0) return true;
    return (await mutate(() => api.updateSession(sessionId, pain))) != null;
  }

  /** `unlogged` is the answer to the "sets aren't logged" question, once asked. */
  async function finishWorkout(unlogged?: "log" | "skip") {
    if (!session || session.completedAt) return;
    setFinishing(true);
    try {
      await queueRef.current; // let a save from the field just left finish first
      if (!(await saveUnsavedEdits())) return;
      const open = unloggedSets(sessionRef.current!, formRef.current!);
      if (open.length > 0 && !unlogged) {
        setAskUnlogged(true);
        return;
      }
      if (unlogged === "log") {
        for (const { item, set } of open) {
          if (!(await saveSet(item, set))) return;
        }
      }
      const updated = await api.updateSession(sessionId, {
        completedAt: new Date().toISOString(),
      });
      if (updated.scheduledWorkoutId) {
        await api.updateScheduledWorkout(updated.scheduledWorkoutId, {
          status: "completed",
        });
      }
      clearDraft(sessionId);
      navigate("/sessions");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setFinishing(false);
    }
  }

  async function deleteSession() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      await api.deleteSession(sessionId);
      clearDraft(sessionId);
      navigate("/sessions");
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function copyWorkout() {
    if (!session) return;
    const text = workoutText(session);
    const done = () => {
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 2000);
    };
    try {
      await navigator.clipboard.writeText(text);
      done();
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        done();
      } catch {
        setCopyState("error");
        setTimeout(() => setCopyState("idle"), 2000);
      }
      ta.remove();
    }
  }

  if (!session || !form) {
    return (
      <div>
        <p className="kicker">Loading</p>
        {error && <p className="error">{error}</p>}
        {!error && <p className="muted">Loading session...</p>}
      </div>
    );
  }

  const showPain =
    session.planKind === "legs" ||
    form.painDuring != null ||
    form.painAfter != null ||
    form.painNextMorning != null;
  const unlogged = unloggedSets(session, form);
  const timerItem = timer && session.items.find((i) => i.id === timer.itemId);
  const timerSet = timerItem?.sets.find((x) => x.id === timer?.setId);
  const next = rest && nextUnlogged(session, rest.setId);
  const painOver =
    (form.painDuring ?? 0) > 3 || (form.painAfter ?? 0) > 3 || (form.painNextMorning ?? 0) > 3;

  return (
    <div className={timer || rest ? "with-timer-dock" : undefined}>
      <div className="page-head">
        <p className="kicker">01 / Log</p>
        <h1 className="display">{session.planName ?? "Ad-hoc workout"}</h1>
        <p className="muted" style={{ margin: "0.4rem 0 0" }}>
          {prettyDate(session.date)}
          {session.completedAt && <span className="badge badge-completed"> completed</span>}
          {busy > 0 && <span className="save-state"> · Saving…</span>}
          {busy === 0 && lastSaved && (
            <span className="save-state ok">
              {" "}· Saved {lastSaved.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
            </span>
          )}
        </p>
        {error && <p className="error">{error}</p>}
      </div>

      <p className="section-label">02 / Sets</p>
      {session.items.map((item) => (
        <div className="card exercise-block" key={item.id}>
          <div className="exercise-head">
            <h2 className="exercise-name">
              {item.name} <ExerciseTypeBadge type={item.exerciseType} />
            </h2>
            <button
              type="button"
              className={`link-button${confirmRemoveItem === item.id ? " danger" : ""}`}
              onClick={() => removeItem(item)}
            >
              {confirmRemoveItem === item.id ? "Confirm remove" : "Remove"}
            </button>
          </div>
          {hasTargets(item) && (
            <p className="exercise-goal">
              Goal <span className="mono">{formatPrescription(item.sets, item.exerciseType)}</span>
            </p>
          )}
          {item.last && (
            <p className="exercise-last">
              Last <span className="mono">{formatLast(item.last, item.exerciseType)}</span>{" "}
              <span className="muted">· {shortDate(item.last.date)}</span>
            </p>
          )}
          {item.progressNote && <p className="exercise-note">{item.progressNote}</p>}
          {item.notes && <p className="exercise-note">{item.notes}</p>}

          <div
            className={`set-row set-header ${item.exerciseType === "timed" ? "has-timer" : "has-log"}`}
            aria-hidden
          >
            <span>Set</span>
            <span>{weightLabel(item.exerciseType)}</span>
            <span>{amountLabel(item.exerciseType)}</span>
            {item.exerciseType === "timed" && <span>Timer</span>}
            <span />
            <span />
          </div>
          {item.sets.map((set) => {
            const f = form.sets[set.id] ?? prefilledFields(set);
            const done = isLogged(set);
            const timed = item.exerciseType === "timed";
            const confirming = confirmRemoveSet === set.id;
            const timerForSet = timer?.setId === set.id ? timer : null;
            return (
              <div className={`set-row ${timed ? "has-timer" : "has-log"}`} key={set.id}>
                <span className="set-num">{set.setNumber}</span>
                <input
                  className="mono"
                  inputMode="decimal"
                  placeholder={weightPlaceholder(item.exerciseType)}
                  aria-label={`${item.name} set ${set.setNumber} ${weightLabel(item.exerciseType)}`}
                  value={f.weight}
                  onChange={(e) => setSetField(set.id, "weight", e.target.value)}
                  onBlur={() => leaveField(item, set)}
                />
                {timed ? (
                  <input
                    className={`mono${timerForSet ? " timer-counting" : ""}`}
                    placeholder="0:45"
                    aria-label={`${item.name} set ${set.setNumber} time`}
                    value={timerForSet ? durationInputValue(timerForSet.remaining) : f.time}
                    disabled={!!timerForSet}
                    onChange={(e) => setSetField(set.id, "time", e.target.value)}
                    onBlur={() => leaveField(item, set)}
                  />
                ) : (
                  <input
                    className="mono"
                    inputMode="decimal"
                    placeholder="reps"
                    aria-label={`${item.name} set ${set.setNumber} reps`}
                    value={f.reps}
                    onChange={(e) => setSetField(set.id, "reps", e.target.value)}
                    onBlur={() => leaveField(item, set)}
                  />
                )}
                {timed && (
                  <button
                    type="button"
                    className={`timer-btn${timerForSet ? (timerForSet.running ? " running" : " paused") : ""}`}
                    onClick={() => toggleTimer(item, set)}
                    aria-label={
                      timerForSet
                        ? timerForSet.running
                          ? `Pause timer for ${item.name} set ${set.setNumber}`
                          : `Resume timer for ${item.name} set ${set.setNumber}`
                        : `Start timer for ${item.name} set ${set.setNumber}`
                    }
                  >
                    {timerForSet?.running ? "⏸\uFE0E" : "▶\uFE0E"}
                  </button>
                )}
                {done ? (
                  <span className="set-done">✓</span>
                ) : (
                  <button
                    type="button"
                    className="set-log"
                    onClick={() => logSet(item, set)}
                    disabled={!!timerForSet || enteredAmount(item, f) == null}
                    aria-label={`Log ${item.name} set ${set.setNumber}`}
                  >
                    Log
                  </button>
                )}
                <button
                  type="button"
                  className={confirming ? "set-remove confirm" : "set-remove"}
                  aria-label={confirming ? "Confirm remove set" : "Remove set"}
                  onClick={() => removeSet(item.id, set)}
                  onBlur={() => setConfirmRemoveSet(null)}
                >
                  {confirming ? "Sure?" : "×"}
                </button>
              </div>
            );
          })}

          <div className="add-set-row">
            <button type="button" className="link-button" onClick={() => addSet(item)}>
              + Add set
            </button>
          </div>
        </div>
      ))}

      <form className="card" onSubmit={addItem}>
        <p className="section-label">Add exercise</p>
        <div className="inline-form">
          <input
            placeholder="Exercise name"
            value={newItemName}
            onChange={(e) => setNewItemName(e.target.value)}
            style={{ flex: 1, minWidth: "10rem" }}
          />
          <ExerciseTypeSelect label="Exercise type" value={newItemType} onChange={setNewItemType} />
          <button type="submit" className="btn btn-small">
            Add
          </button>
        </div>
      </form>

      {showPain && (
        <>
          <p className="section-label">03 / Knee check</p>
          <div className="card">
            <div className="pain-grid">
              <PainStepper
                label="During"
                value={form.painDuring}
                onChange={(v) => setPainField("painDuring", v)}
              />
              <PainStepper
                label="After"
                value={form.painAfter}
                onChange={(v) => setPainField("painAfter", v)}
              />
              <PainStepper
                label="Next morning"
                value={form.painNextMorning}
                onChange={(v) => setPainField("painNextMorning", v)}
              />
            </div>
            {painOver && (
              <div className="warn-box">
                <strong>Above your 3/10 rule</strong>
                Hold or reduce knee loading until it settles — no jumping while it's
                elevated.
              </div>
            )}
          </div>
        </>
      )}

      <p className="section-label">04 / Notes</p>
      <div className="card">
        <textarea
          placeholder="How did it feel? Anything to remember next time?"
          value={form.notes}
          onChange={(e) => {
            const notes = e.target.value;
            updateForm((prev) => ({ ...prev, notes }));
          }}
          onBlur={saveNotes}
        />
      </div>

      {error && <p className="error">{error}</p>}
      {askUnlogged && !session.completedAt && unlogged.length > 0 && (
        <div className="card" role="group" aria-label="Unlogged sets">
          <p style={{ marginTop: 0 }}>
            <strong>
              {unlogged.length === 1 ? "1 set isn't" : `${unlogged.length} sets aren't`} logged.
            </strong>{" "}
            Log {unlogged.length === 1 ? "it" : "them"} with the numbers shown above, or finish
            without {unlogged.length === 1 ? "it" : "them"}?
          </p>
          <div className="button-row">
            <button
              className="btn btn-primary"
              onClick={() => finishWorkout("log")}
              disabled={finishing}
            >
              Log and finish
            </button>
            <button className="btn" onClick={() => finishWorkout("skip")} disabled={finishing}>
              Finish without
            </button>
            <button className="btn" onClick={() => setAskUnlogged(false)} disabled={finishing}>
              Keep going
            </button>
          </div>
        </div>
      )}

      <div className="button-row">
        {!session.completedAt && !(askUnlogged && unlogged.length > 0) && (
          <button
            className="btn btn-primary"
            onClick={() => finishWorkout()}
            disabled={finishing}
          >
            {finishing ? "Finishing..." : "Finish workout"}
          </button>
        )}
        <button className="btn" onClick={copyWorkout}>
          {copyState === "copied" ? "Copied ✓" : copyState === "error" ? "Copy failed" : "Copy workout"}
        </button>
        <button
          className={`btn ${confirmDelete ? "btn-danger" : ""}`}
          onClick={deleteSession}
        >
          {confirmDelete ? "Confirm delete" : "Delete"}
        </button>
      </div>
      {confirmDelete && (
        <p className="muted" style={{ marginTop: "0.5rem" }}>
          This deletes the session and every set in it. This can't be undone.
        </p>
      )}

      {timer && timerItem && timerSet && (
        <TimerDock
          timer={timer}
          label={`${timerItem.name} · set ${timerSet.setNumber}`}
          onToggle={() => toggleTimer(timerItem, timerSet)}
          onReset={resetTimer}
          onLog={() => finishTimer(true)}
        />
      )}
      {rest && !timer && (
        <RestDock
          rest={rest}
          next={next ? `${next.item.name} · set ${next.set.setNumber}` : null}
          onAdjust={adjustRest}
          onDone={() => playTimerDone(audioCtxRef.current)}
          onClose={() => setRest(null)}
        />
      )}
    </div>
  );
}
