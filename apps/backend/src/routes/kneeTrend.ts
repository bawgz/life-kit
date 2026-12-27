import type { FastifyInstance } from "fastify";
import type { KneeTrend, KneeTrendExercise, KneeTrendSession } from "@life-kit/shared";
import { db } from "../db/index.js";
import { requireAuth } from "../middleware/auth.js";
import { PAIN_LIMIT } from "../progression.js";

interface SessionRow {
  id: number;
  date: string;
  plan_name: string | null;
  pain_during: number | null;
  pain_after: number | null;
  pain_next_morning: number | null;
}

/** One scored day says nothing about an exercise. */
const MIN_SCORED_DAYS = 2;

function loadKneeTrend(): KneeTrend {
  const rows = db
    .prepare<[], SessionRow>(
      `SELECT s.id, s.date, COALESCE(p1.name, p2.name) AS plan_name,
              s.pain_during, s.pain_after, s.pain_next_morning
       FROM sessions s
       LEFT JOIN plans p1 ON p1.id = s.plan_id
       LEFT JOIN scheduled_workouts sw ON sw.id = s.scheduled_workout_id
       LEFT JOIN plans p2 ON p2.id = sw.plan_id
       WHERE COALESCE(p1.kind, p2.kind) = 'legs'
          OR COALESCE(s.pain_during, s.pain_after, s.pain_next_morning) IS NOT NULL
       ORDER BY s.date, s.id`
    )
    .all();
  const exercisesStmt = db.prepare<[number], { name: string; volume: number }>(
    `SELECT trim(si.name) AS name, SUM(COALESCE(x.weight, 0) * COALESCE(x.reps, 0)) AS volume
     FROM session_items si
     JOIN session_item_sets x ON x.session_item_id = si.id
     WHERE si.session_id = ? AND (x.reps IS NOT NULL OR x.duration_seconds IS NOT NULL)
     GROUP BY si.id
     ORDER BY si.order_index, si.id`
  );

  const sessions: KneeTrendSession[] = [];
  const byExercise = new Map<string, KneeTrendExercise>();
  for (const row of rows) {
    const items = exercisesStmt.all(row.id);
    const scores = [row.pain_during, row.pain_after, row.pain_next_morning].filter(
      (p): p is number => p != null
    );
    if (items.length === 0 && scores.length === 0) continue; // started, never used
    const worstPain = scores.length ? Math.max(...scores) : null;
    // The same exercise twice in a session is still one day.
    const names = new Map(items.map((i) => [i.name.toLowerCase(), i.name]));
    sessions.push({
      sessionId: row.id,
      date: row.date,
      planName: row.plan_name,
      painDuring: row.pain_during,
      painAfter: row.pain_after,
      painNextMorning: row.pain_next_morning,
      worstPain,
      volume: items.reduce((sum, i) => sum + i.volume, 0),
      exercises: [...names.values()],
    });
    if (worstPain == null) continue;
    for (const [key, name] of names) {
      const seen = byExercise.get(key) ?? { name, scoredDays: 0, daysOver: 0 };
      seen.name = name; // the latest spelling
      seen.scoredDays++;
      if (worstPain > PAIN_LIMIT) seen.daysOver++;
      byExercise.set(key, seen);
    }
  }

  return {
    painLimit: PAIN_LIMIT,
    sessions,
    exercises: [...byExercise.values()]
      .filter((e) => e.scoredDays >= MIN_SCORED_DAYS)
      .sort(
        (a, b) =>
          b.daysOver / b.scoredDays - a.daysOver / a.scoredDays ||
          b.scoredDays - a.scoredDays ||
          a.name.localeCompare(b.name)
      ),
  };
}

export function registerKneeTrendRoutes(root: FastifyInstance): void {
  root.register(async (app) => {
    app.addHook("preHandler", requireAuth);
    app.get("/api/knee-trend", async () => loadKneeTrend());
  });
}
