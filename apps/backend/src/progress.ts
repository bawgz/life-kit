// Applies the progression engine to a plan: loads each exercise's recent
// history, computes next targets, and writes them back to the template.
// Recomputes from the latest logged session each time, so running it twice
// for the same history gives the same targets.
import type { ExerciseType, ProgressChange } from "@life-kit/shared";
import { db } from "./db/index.js";
import {
  PAIN_LIMIT,
  progressItem,
  type HistorySession,
  type HistorySet,
  type TemplateSet,
} from "./progression.js";

interface ItemRow {
  id: number;
  name: string;
  exercise_type: ExerciseType;
  notes: string | null;
  range_min: number | null;
  range_max: number | null;
}

interface HistoryItemRow {
  session_item_id: number;
  session_id: number;
  completed_at: string | null;
  date: string;
  pain_during: number | null;
  pain_after: number | null;
  pain_next_morning: number | null;
}

/** How many past sessions the engine looks at (latest, plus one for the deload rule). */
const HISTORY_DEPTH = 2;

interface LoggedSession extends HistorySession {
  sessionId: number;
  completed: boolean;
}

type PainScores = Pick<HistoryItemRow, "pain_during" | "pain_after" | "pain_next_morning">;

/** Highest pain score recorded, or null if none. */
function maxPain(row: PainScores): number | null {
  const pains = [row.pain_during, row.pain_after, row.pain_next_morning].filter(
    (p): p is number => p != null
  );
  return pains.length ? Math.max(...pains) : null;
}

function loadHistory(planId: number, name: string): LoggedSession[] {
  const items = db
    .prepare<[number, string], HistoryItemRow>(
      `SELECT si.id AS session_item_id, s.id AS session_id, s.completed_at, s.date,
              s.pain_during, s.pain_after, s.pain_next_morning
       FROM session_items si
       JOIN sessions s ON s.id = si.session_id
       LEFT JOIN scheduled_workouts sw ON sw.id = s.scheduled_workout_id
       WHERE COALESCE(s.plan_id, sw.plan_id) = ?
         AND lower(trim(si.name)) = lower(trim(?))
       ORDER BY s.date DESC, s.id DESC`
    )
    .all(planId, name);
  const setsStmt = db.prepare<[number], HistorySet>(
    `SELECT set_number AS setNumber, reps, weight, duration_seconds AS durationSeconds,
            target_reps AS targetReps, target_weight AS targetWeight,
            target_duration_seconds AS targetDurationSeconds
     FROM session_item_sets WHERE session_item_id = ? ORDER BY set_number`
  );

  const history: LoggedSession[] = [];
  for (const row of items) {
    const sets = setsStmt.all(row.session_item_id);
    // Only sessions where this exercise was actually logged count.
    if (!sets.some((s) => s.reps != null || s.durationSeconds != null)) continue;
    history.push({
      sessionId: row.session_id,
      completed: row.completed_at != null,
      date: row.date,
      maxPain: maxPain(row),
      sets,
    });
    if (history.length === HISTORY_DEPTH) break;
  }
  return history;
}

/**
 * Recomputes targets in a plan from its logged history: every exercise, or
 * only those `include` accepts.
 */
export function applyProgression(
  planId: number,
  include: (name: string, history: LoggedSession[]) => boolean = () => true
): ProgressChange[] {
  const plan = db
    .prepare<[number], { kind: string | null }>("SELECT kind FROM plans WHERE id = ?")
    .get(planId);
  if (!plan) return [];

  const items = db
    .prepare<[number], ItemRow>(
      `SELECT id, name, exercise_type, notes, range_min, range_max
       FROM plan_items WHERE plan_id = ? ORDER BY order_index`
    )
    .all(planId);
  const setsStmt = db.prepare<[number], TemplateSet>(
    `SELECT id, set_number AS setNumber, target_reps AS targetReps,
            target_weight AS targetWeight, target_duration_seconds AS targetDurationSeconds
     FROM plan_item_sets WHERE plan_item_id = ? ORDER BY set_number`
  );
  const updateSet = db.prepare(
    `UPDATE plan_item_sets
     SET target_reps = ?, target_weight = ?, target_duration_seconds = ?
     WHERE id = ?`
  );
  const updateNote = db.prepare("UPDATE plan_items SET progress_note = ? WHERE id = ?");

  const changes: ProgressChange[] = [];
  db.transaction(() => {
    for (const item of items) {
      const history = loadHistory(planId, item.name);
      if (!include(item.name, history)) continue;
      const sets = setsStmt.all(item.id);
      const result = progressItem(
        {
          name: item.name,
          exerciseType: item.exercise_type,
          notes: item.notes,
          rangeMin: item.range_min,
          rangeMax: item.range_max,
          sets,
        },
        plan.kind,
        history
      );
      if (!result) continue;

      let changed = false;
      result.sets.forEach((next, i) => {
        const before = sets[i];
        if (
          next.targetReps !== before.targetReps ||
          next.targetWeight !== before.targetWeight ||
          next.targetDurationSeconds !== before.targetDurationSeconds
        ) {
          changed = true;
          updateSet.run(next.targetReps, next.targetWeight, next.targetDurationSeconds, next.id);
        }
      });
      updateNote.run(result.note, item.id);
      changes.push({ planItemId: item.id, name: item.name, note: result.note, changed });
    }
  })();
  return changes;
}

const normalize = (name: string) => name.trim().toLowerCase();

/**
 * Re-applies progression after a finished session is corrected, but only
 * where the correction can matter, so hand-edited targets aren't overwritten
 * for nothing. `depth` is how many of the latest sessions the edited one must
 * be among. A newer unfinished session wins: finishing it recalculates anyway.
 */
function recalculate(sessionId: number, depth: number, itemName?: string): void {
  const session = db
    .prepare<[number], { date: string; completed_at: string | null; plan_id: number | null }>(
      `SELECT s.date, s.completed_at, COALESCE(s.plan_id, sw.plan_id) AS plan_id
       FROM sessions s
       LEFT JOIN scheduled_workouts sw ON sw.id = s.scheduled_workout_id
       WHERE s.id = ?`
    )
    .get(sessionId);
  if (!session?.completed_at || !session.plan_id) return;

  applyProgression(session.plan_id, (name, history) => {
    if (itemName != null && normalize(name) !== normalize(itemName)) return false;
    const newer = history.filter(
      (h) => h.date > session.date || (h.date === session.date && h.sessionId > sessionId)
    );
    return newer.length < depth && newer.every((h) => h.completed);
  });
}

/** Call after an exercise's logged sets change. */
export function recalculateAfterSetEdit(sessionId: number, itemName: string): void {
  recalculate(sessionId, HISTORY_DEPTH, itemName);
}

/** Call after pain scores change (e.g. the next-morning score comes in). */
export function recalculateAfterPainEdit(
  sessionId: number,
  before: PainScores,
  after: PainScores
): void {
  const [a, b] = [maxPain(before), maxPain(after)];
  if (a === b || Math.max(a ?? 0, b ?? 0) <= PAIN_LIMIT) return;
  recalculate(sessionId, 1); // only the latest session's pain counts
}
