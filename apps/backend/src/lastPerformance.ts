import type { ExerciseType, LastPerformance } from "@life-kit/shared";
import { db } from "./db/index.js";

/**
 * The most recent session where this exercise was logged, before `before` if
 * given. Prefers the same plan, whose numbers the goal is built from (a heavy
 * and a light day can share an exercise name).
 */
export function loadLastPerformance(
  item: { name: string; exercise_type: ExerciseType },
  planId: number | null,
  before?: { id: number; date: string }
): LastPerformance | null {
  const date = before?.date ?? "9999-12-31";
  const last = db
    .prepare<unknown[], { item_id: number; session_id: number; date: string }>(
      `SELECT si.id AS item_id, s.id AS session_id, s.date
       FROM session_items si
       JOIN sessions s ON s.id = si.session_id
       LEFT JOIN scheduled_workouts sw ON sw.id = s.scheduled_workout_id
       WHERE lower(trim(si.name)) = lower(trim(?))
         AND si.exercise_type = ?
         AND (s.date < ? OR (s.date = ? AND s.id < ?))
         AND EXISTS (SELECT 1 FROM session_item_sets x WHERE x.session_item_id = si.id
                     AND (x.reps IS NOT NULL OR x.duration_seconds IS NOT NULL))
       ORDER BY COALESCE(s.plan_id, sw.plan_id) IS ? DESC, s.date DESC, s.id DESC
       LIMIT 1`
    )
    .get(item.name, item.exercise_type, date, date, before?.id ?? 0, planId);
  if (!last) return null;
  const sets = db
    .prepare<[number], LastPerformance["sets"][number]>(
      `SELECT set_number AS setNumber, reps, weight, duration_seconds AS durationSeconds
       FROM session_item_sets
       WHERE session_item_id = ? AND (reps IS NOT NULL OR duration_seconds IS NOT NULL)
       ORDER BY set_number`
    )
    .all(last.item_id);
  return { sessionId: last.session_id, date: last.date, sets };
}
