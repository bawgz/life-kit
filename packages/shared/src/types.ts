// Core domain types shared across backend, frontend, and the MCP server.
// These mirror the SQLite schema in apps/backend/src/db/schema.sql.

export type Id = number;
export type ISODateTime = string; // e.g. "2026-09-22T14:30:00.000Z"
export type ISODate = string; // e.g. "2026-09-22"

export type ScheduledWorkoutStatus = "planned" | "completed" | "skipped";

/**
 * How an exercise is measured:
 * - "weighted": weight × reps.
 * - "bodyweight": reps at bodyweight; weight, if set, is added load (BW + 25).
 * - "timed": held or performed for a duration (durationSeconds); weight optional.
 */
export type ExerciseType = "weighted" | "bodyweight" | "timed";

/** Arbitrary metric values that don't have a dedicated column (RPE, incline, tempo, etc.). */
export type ExtraMetrics = Record<string, string | number | boolean>;

export interface Plan {
  id: Id;
  name: string;
  description: string | null;
  /** Workout family: "upper" | "legs" | null. Drives leg-only features like knee checks. */
  kind: string | null;
  createdAt: ISODateTime;
}

export interface PlanItem {
  id: Id;
  planId: Id;
  name: string;
  exerciseType: ExerciseType;
  orderIndex: number;
  notes: string | null;
  /**
   * Progression range — reps, or seconds for timed exercises. Targets climb
   * to rangeMax, then weight goes up and reps reset to rangeMin. Null means
   * derived (from an "8-12 reps" note, else target ± 2; timed caps at 60s).
   */
  rangeMin: number | null;
  rangeMax: number | null;
  /** Why the targets last changed, e.g. "Oct 5: hit 12 reps on every set → +10 lb". */
  progressNote: string | null;
}

export interface PlanItemSet {
  id: Id;
  planItemId: Id;
  setNumber: number;
  targetReps: number | null;
  targetWeight: number | null;
  targetDurationSeconds: number | null;
  targetDistanceMeters: number | null;
  targetExtra: ExtraMetrics | null;
}

/** A plan with its items and per-set targets nested, for GET /plans/:id. */
export interface PlanDetail extends Plan {
  items: (PlanItem & {
    sets: PlanItemSet[];
    /** The latest time this was logged, preferring this plan; null if never. */
    last: LastPerformance | null;
  })[];
}

export interface ScheduledWorkout {
  id: Id;
  planId: Id | null;
  scheduledDate: ISODate;
  status: ScheduledWorkoutStatus;
  notes: string | null;
  createdAt: ISODateTime;
}

export interface Session {
  id: Id;
  scheduledWorkoutId: Id | null;
  /** Plan this session was started from (null for ad-hoc). */
  planId: Id | null;
  /** Denormalized for list views: plan name / kind via plan or scheduled workout. */
  planName: string | null;
  planKind: string | null;
  date: ISODate;
  startedAt: ISODateTime | null;
  completedAt: ISODateTime | null;
  notes: string | null;
  /** Knee pain 0-10 (leg days): during, after, next morning. */
  painDuring: number | null;
  painAfter: number | null;
  painNextMorning: number | null;
}

export interface SessionItem {
  id: Id;
  sessionId: Id;
  name: string;
  exerciseType: ExerciseType;
  orderIndex: number;
  notes: string | null;
}

export interface SessionItemSet {
  id: Id;
  sessionItemId: Id;
  setNumber: number;
  reps: number | null;
  weight: number | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  extra: ExtraMetrics | null;
  completedAt: ISODateTime | null;
  /** Target snapshot copied from the plan when the session was started (null for ad-hoc sets). */
  targetReps: number | null;
  targetWeight: number | null;
  targetDurationSeconds: number | null;
  targetDistanceMeters: number | null;
}

/** What was logged for an exercise in an earlier session. */
export interface LastPerformance {
  sessionId: Id;
  date: ISODate;
  /** Logged sets only. */
  sets: Pick<SessionItemSet, "setNumber" | "reps" | "weight" | "durationSeconds">[];
}

/** A session with its items and sets nested, for GET /sessions/:id. */
export interface SessionDetail extends Session {
  items: (SessionItem & {
    sets: SessionItemSet[];
    /** The previous time from the same plan, else from any session; null if never logged. */
    last: LastPerformance | null;
    /** Why the plan's current targets are what they are; null once the session is finished. */
    progressNote: string | null;
  })[];
}

// ---- Exercise history (GET /exercises, GET /exercises/history) ----

/**
 * The best single-set result per measure; null where it doesn't apply. For
 * bodyweight and timed exercises, weight is added load.
 */
export interface ExerciseBests {
  /** Estimated one-rep max in lb (Epley: weight × (1 + reps / 30)). Weighted only. */
  e1rm: number | null;
  weight: number | null;
  reps: number | null;
  durationSeconds: number | null;
}

/** An exercise that has been logged. Matched by name (ignoring case) and type. */
export interface ExerciseSummary {
  name: string;
  exerciseType: ExerciseType;
  sessionCount: number;
  lastDate: ISODate;
  best: ExerciseBests;
}

export interface ExerciseHistorySession {
  sessionId: Id;
  date: ISODate;
  planName: string | null;
  sets: LastPerformance["sets"];
  best: ExerciseBests;
  /** Measures that beat every earlier session. Empty for the first session. */
  records: (keyof ExerciseBests)[];
}

export interface ExerciseHistory extends ExerciseSummary {
  /** Oldest first. */
  sessions: ExerciseHistorySession[];
}

// ---- Knee trend (GET /knee-trend) ----

/** A leg day, or any other session with a pain score. */
export interface KneeTrendSession {
  sessionId: Id;
  date: ISODate;
  planName: string | null;
  painDuring: number | null;
  painAfter: number | null;
  painNextMorning: number | null;
  /** The highest of the three scores; null if none was recorded. */
  worstPain: number | null;
  /** Total lb lifted (weight × reps). Bodyweight reps and holds add nothing. */
  volume: number;
  exercises: string[];
}

export interface KneeTrendExercise {
  name: string;
  /** Sessions with this exercise that have a pain score. */
  scoredDays: number;
  /** Of those, how many went over the limit. */
  daysOver: number;
}

export interface KneeTrend {
  /** Scores above this hold progression (3 out of 10). */
  painLimit: number;
  /** Oldest first. */
  sessions: KneeTrendSession[];
  /** Exercises done on at least two scored days, most often over the limit first. */
  exercises: KneeTrendExercise[];
}

// ---- API request bodies ----

export interface CreatePlanItemSetInput {
  setNumber: number;
  targetReps?: number | null;
  targetWeight?: number | null;
  targetDurationSeconds?: number | null;
  targetDistanceMeters?: number | null;
  targetExtra?: ExtraMetrics | null;
}

export interface CreatePlanItemInput {
  name: string;
  exerciseType?: ExerciseType; // defaults to "weighted"
  orderIndex: number;
  notes?: string | null;
  rangeMin?: number | null;
  rangeMax?: number | null;
  sets: CreatePlanItemSetInput[];
}

export interface UpdatePlanItemInput {
  name?: string;
  exerciseType?: ExerciseType;
  rangeMin?: number | null;
  rangeMax?: number | null;
  orderIndex?: number;
  notes?: string | null;
}

/** One exercise's outcome from POST /plans/:id/progress (or finishing a session). */
export interface ProgressChange {
  planItemId: Id;
  name: string;
  note: string;
  changed: boolean;
}

export interface ProgressResult {
  plan: PlanDetail;
  changes: ProgressChange[];
}

export type UpdatePlanItemSetInput = Partial<CreatePlanItemSetInput>;

export interface CreatePlanRequest {
  name: string;
  description?: string | null;
  kind?: string | null;
  items?: CreatePlanItemInput[];
}

export type UpdatePlanRequest = Partial<
  Pick<CreatePlanRequest, "name" | "description" | "kind">
>;

export interface CreateScheduledWorkoutRequest {
  planId?: Id | null;
  scheduledDate: ISODate;
  notes?: string | null;
}

export interface UpdateScheduledWorkoutRequest {
  scheduledDate?: ISODate;
  status?: ScheduledWorkoutStatus;
  notes?: string | null;
}

export interface CreateSessionRequest {
  scheduledWorkoutId?: Id | null;
  planId?: Id | null; // if set (and no scheduledWorkoutId), pre-populate items from this plan
  date: ISODate;
  startedAt?: ISODateTime; // defaults to now; set when a workout started offline is synced later
  /** The exact exercises to start with, instead of copying the plan as it is now. */
  items?: CreateSessionItemSnapshot[];
  notes?: string | null;
  painDuring?: number | null;
  painAfter?: number | null;
  painNextMorning?: number | null;
}

/** An exercise as it stood in the plan when a workout was started offline. */
export interface CreateSessionItemSnapshot {
  name: string;
  exerciseType: ExerciseType;
  orderIndex: number;
  notes: string | null;
  sets: Pick<
    SessionItemSet,
    "setNumber" | "targetReps" | "targetWeight" | "targetDurationSeconds" | "targetDistanceMeters"
  >[];
}

export interface UpdateSessionRequest {
  notes?: string | null;
  completedAt?: ISODateTime | null;
  painDuring?: number | null;
  painAfter?: number | null;
  painNextMorning?: number | null;
}

export interface CreateSessionItemRequest {
  name: string;
  exerciseType?: ExerciseType; // defaults to "weighted"
  orderIndex: number;
  notes?: string | null;
}

export interface CreateSessionItemSetRequest {
  setNumber: number;
  reps?: number | null;
  weight?: number | null;
  durationSeconds?: number | null;
  distanceMeters?: number | null;
  extra?: ExtraMetrics | null;
}

export type UpdateSessionItemSetRequest = Partial<CreateSessionItemSetRequest>;

export interface LoginRequest {
  password: string;
}

export interface ApiErrorBody {
  error: string;
}
