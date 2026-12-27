import type {
  CreatePlanItemInput,
  CreatePlanItemSetInput,
  CreatePlanRequest,
  CreateScheduledWorkoutRequest,
  CreateSessionItemRequest,
  CreateSessionItemSetRequest,
  ExerciseHistory,
  ExerciseSummary,
  ExerciseType,
  KneeTrend,
  Plan,
  PlanDetail,
  ProgressResult,
  ScheduledWorkout,
  UpdatePlanItemInput,
  UpdatePlanItemSetInput,
  UpdatePlanRequest,
  UpdateScheduledWorkoutRequest,
  UpdateSessionItemSetRequest,
  UpdateSessionRequest,
} from "@life-kit/shared";

import { ApiError, OfflineError, request } from "./http.js";
import {
  cachedGet,
  changeSession,
  dropCache,
  getSession,
  listSessions,
  readCache,
  removeSession,
  startSession,
  writeCache,
} from "./offline.js";

export { ApiError };

const planPath = (id: number) => `/plans/${id}`;

/** Remembers an edited plan, so a workout started offline uses the new targets. */
async function keepPlan(plan: Promise<PlanDetail>): Promise<PlanDetail> {
  const p = await plan;
  writeCache(planPath(p.id), p);
  return p;
}

export const api = {
  login: (password: string) => request<{ ok: true }>("POST", "/auth/login", { password }),
  logout: () => request<{ ok: true }>("POST", "/auth/logout"),
  me: () => request<{ ok: true }>("GET", "/auth/me", undefined, { timeoutMs: 8000 }),

  listPlans: () => cachedGet<Plan[]>("/plans"),
  getPlan: (id: number) => cachedGet<PlanDetail>(planPath(id)),
  createPlan: (body: CreatePlanRequest) => keepPlan(request<PlanDetail>("POST", "/plans", body)),
  updatePlan: (id: number, body: UpdatePlanRequest) =>
    keepPlan(request<PlanDetail>("PATCH", `/plans/${id}`, body)),
  deletePlan: async (id: number) => {
    await request<void>("DELETE", planPath(id));
    dropCache(planPath(id));
    const list = readCache<Plan[]>("/plans");
    if (list) writeCache("/plans", list.filter((p) => p.id !== id));
  },
  progressPlan: async (id: number) => {
    const result = await request<ProgressResult>("POST", `/plans/${id}/progress`);
    writeCache(planPath(id), result.plan);
    return result;
  },
  addPlanItem: (planId: number, body: CreatePlanItemInput) =>
    keepPlan(request<PlanDetail>("POST", `/plans/${planId}/items`, body)),
  updatePlanItem: (planId: number, itemId: number, body: UpdatePlanItemInput) =>
    keepPlan(request<PlanDetail>("PATCH", `/plans/${planId}/items/${itemId}`, body)),
  deletePlanItem: (planId: number, itemId: number) =>
    request<void>("DELETE", `/plans/${planId}/items/${itemId}`),
  addPlanItemSet: (planId: number, itemId: number, body: CreatePlanItemSetInput) =>
    keepPlan(request<PlanDetail>("POST", `/plans/${planId}/items/${itemId}/sets`, body)),
  updatePlanItemSet: (
    planId: number,
    itemId: number,
    setId: number,
    body: UpdatePlanItemSetInput
  ) =>
    keepPlan(
      request<PlanDetail>("PATCH", `/plans/${planId}/items/${itemId}/sets/${setId}`, body)
    ),
  deletePlanItemSet: (planId: number, itemId: number, setId: number) =>
    request<void>("DELETE", `/plans/${planId}/items/${itemId}/sets/${setId}`),

  listScheduledWorkouts: (from?: string, to?: string) => {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const qs = params.toString();
    return request<ScheduledWorkout[]>("GET", `/scheduled-workouts${qs ? `?${qs}` : ""}`);
  },
  createScheduledWorkout: (body: CreateScheduledWorkoutRequest) =>
    request<ScheduledWorkout>("POST", "/scheduled-workouts", body),
  updateScheduledWorkout: (id: number, body: UpdateScheduledWorkoutRequest) =>
    request<ScheduledWorkout>("PATCH", `/scheduled-workouts/${id}`, body),

  listExercises: () => cachedGet<ExerciseSummary[]>("/exercises"),
  getExerciseHistory: (name: string, type?: ExerciseType) => {
    const params = new URLSearchParams({ name });
    if (type) params.set("type", type);
    return cachedGet<ExerciseHistory>(`/exercises/history?${params}`);
  },

  getKneeTrend: () => cachedGet<KneeTrend>("/knee-trend"),

  // Everything below works offline: see offline.ts.
  listSessions,
  getSession,

  /** Starts a workout from a plan. Works offline once the plan has been loaded. */
  createSession: async (input: {
    planId: number | null;
    date: string;
    scheduledWorkoutId?: number;
  }) => {
    if (input.planId == null) return startSession(null, input);
    const plan = await cachedGet<PlanDetail>(planPath(input.planId)).catch((e) => {
      throw e instanceof OfflineError
        ? new OfflineError("Open this workout once with signal, then it can be started offline.")
        : e;
    });
    return startSession(plan, input);
  },
  updateSession: (id: number, body: UpdateSessionRequest) =>
    changeSession(id, () => ({ type: "update", body })),
  /** Marks a workout done, along with the scheduled workout it came from. */
  finishSession: async (id: number) => {
    const session = await changeSession(id, () => ({
      type: "update",
      body: { completedAt: new Date().toISOString() },
    }));
    const workoutId = session.scheduledWorkoutId;
    return workoutId ? changeSession(id, () => ({ type: "completeScheduled", workoutId })) : session;
  },
  deleteSession: async (id: number) => removeSession(id),
  addSessionItem: (id: number, body: CreateSessionItemRequest) =>
    changeSession(id, (newId) => ({ type: "addItem", itemId: newId(), body })),
  deleteSessionItem: (id: number, itemId: number) =>
    changeSession(id, () => ({ type: "removeItem", itemId })),
  logSet: (id: number, itemId: number, body: CreateSessionItemSetRequest) =>
    changeSession(id, (newId) => ({
      type: "addSet",
      itemId,
      setId: newId(),
      at: new Date().toISOString(),
      body,
    })),
  updateSet: (id: number, itemId: number, setId: number, body: UpdateSessionItemSetRequest) =>
    changeSession(id, () => ({ type: "updateSet", itemId, setId, body })),
  deleteSet: (id: number, itemId: number, setId: number) =>
    changeSession(id, () => ({ type: "removeSet", itemId, setId })),
};
