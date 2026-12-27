import type { FastifyInstance } from "fastify";
import type {
  ExerciseBests,
  ExerciseHistory,
  ExerciseSummary,
  ExerciseType,
} from "@life-kit/shared";
import { db } from "../db/index.js";
import { exerciseTypeError, isValidExerciseType } from "../exerciseType.js";
import { requireAuth } from "../middleware/auth.js";

interface LoggedSetRow {
  session_id: number;
  date: string;
  plan_name: string | null;
  name: string;
  exercise_type: ExerciseType;
  set_number: number;
  reps: number | null;
  weight: number | null;
  duration_seconds: number | null;
}

const MEASURES = ["e1rm", "weight", "reps", "durationSeconds"] as const;

const normalize = (name: string) => name.trim().toLowerCase();

/** Epley estimate, to 0.1 lb. A single is its own one-rep max. */
export function estimateOneRepMax(weight: number | null, reps: number | null): number | null {
  if (!weight || !reps || weight < 0 || reps < 0) return null;
  return Math.round(weight * (reps === 1 ? 1 : 1 + reps / 30) * 10) / 10;
}

function setBests(row: LoggedSetRow): ExerciseBests {
  const type = row.exercise_type;
  return {
    e1rm: type === "weighted" ? estimateOneRepMax(row.weight, row.reps) : null,
    weight: row.weight || null, // 0 means no load
    reps: type === "timed" ? null : row.reps,
    durationSeconds: type === "timed" ? row.duration_seconds : null,
  };
}

/** Folds `next` into `best`, returning which measures went up. */
function raise(best: ExerciseBests, next: ExerciseBests): (keyof ExerciseBests)[] {
  const raised = MEASURES.filter((m) => next[m] != null && next[m]! > (best[m] ?? -Infinity));
  for (const m of raised) best[m] = next[m];
  return raised;
}

const noBests = (): ExerciseBests => ({
  e1rm: null,
  weight: null,
  reps: null,
  durationSeconds: null,
});

/** Every logged exercise with its sessions, most recently done first. */
function loadHistories(): ExerciseHistory[] {
  const rows = db
    .prepare<[], LoggedSetRow>(
      `SELECT s.id AS session_id, s.date, COALESCE(p1.name, p2.name) AS plan_name,
              si.name, si.exercise_type,
              x.set_number, x.reps, x.weight, x.duration_seconds
       FROM session_item_sets x
       JOIN session_items si ON si.id = x.session_item_id
       JOIN sessions s ON s.id = si.session_id
       LEFT JOIN plans p1 ON p1.id = s.plan_id
       LEFT JOIN scheduled_workouts sw ON sw.id = s.scheduled_workout_id
       LEFT JOIN plans p2 ON p2.id = sw.plan_id
       WHERE CASE si.exercise_type WHEN 'timed' THEN x.duration_seconds ELSE x.reps END
             IS NOT NULL
       ORDER BY s.date, s.id, si.order_index, si.id, x.set_number`
    )
    .all();

  const histories = new Map<string, ExerciseHistory>();
  for (const row of rows) {
    const key = `${row.exercise_type}:${normalize(row.name)}`;
    let history = histories.get(key);
    if (!history) {
      history = {
        name: row.name,
        exerciseType: row.exercise_type,
        sessionCount: 0,
        lastDate: row.date,
        best: noBests(),
        sessions: [],
      };
      histories.set(key, history);
    }
    let session = history.sessions.at(-1);
    if (session?.sessionId !== row.session_id) {
      session = {
        sessionId: row.session_id,
        date: row.date,
        planName: row.plan_name,
        sets: [],
        best: noBests(),
        records: [],
      };
      history.sessions.push(session);
    }
    session!.sets.push({
      setNumber: row.set_number,
      reps: row.reps,
      weight: row.weight,
      durationSeconds: row.duration_seconds,
    });
    raise(session!.best, setBests(row));
    history.name = row.name.trim(); // the latest spelling
    history.lastDate = row.date;
  }

  for (const history of histories.values()) {
    history.sessionCount = history.sessions.length;
    history.sessions.forEach((session, i) => {
      const hadBefore = { ...history.best };
      const raised = raise(history.best, session.best);
      // A first-ever result isn't a record; there was nothing to beat.
      session.records = i === 0 ? [] : raised.filter((m) => hadBefore[m] != null);
    });
  }
  return [...histories.values()].sort(
    (a, b) => b.lastDate.localeCompare(a.lastDate) || a.name.localeCompare(b.name)
  );
}

export function registerExerciseRoutes(root: FastifyInstance): void {
  root.register(async (app) => {
    app.addHook("preHandler", requireAuth);

    app.get("/api/exercises", async (): Promise<ExerciseSummary[]> =>
      loadHistories().map(({ sessions: _sessions, ...summary }) => summary)
    );

    app.get<{ Querystring: { name?: string; type?: string } }>(
      "/api/exercises/history",
      async (request, reply) => {
        const { name, type } = request.query;
        if (!name?.trim()) return reply.code(400).send({ error: "name is required" });
        if (!isValidExerciseType(type)) return reply.code(400).send(exerciseTypeError);
        const history = loadHistories().find(
          (h) => normalize(h.name) === normalize(name) && (!type || h.exerciseType === type)
        );
        if (!history) return reply.code(404).send({ error: "Nothing logged for that exercise" });
        return history;
      }
    );
  });
}
