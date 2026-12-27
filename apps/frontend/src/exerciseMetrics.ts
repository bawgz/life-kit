import type { ExerciseBests, ExerciseSummary, ExerciseType } from "@life-kit/shared";
import { durationInputValue, formatDuration } from "./format.js";

export type MetricKey = keyof ExerciseBests;

export interface Metric {
  key: MetricKey;
  label: string;
  format: (v: number) => string;
  /** Compact form for the chart's axis. */
  axis: (v: number) => string;
}

const lb = (v: number) => `${Math.round(v * 10) / 10} lb`;
const plain = (v: number) => String(v);

const E1RM: Metric = {
  key: "e1rm",
  label: "Est. 1-rep max",
  format: (v) => `${Math.round(v)} lb`,
  axis: plain,
};
const WEIGHT: Metric = { key: "weight", label: "Top weight", format: lb, axis: plain };
const ADDED: Metric = { ...WEIGHT, label: "Added weight", format: (v) => `+${lb(v)}` };
const REPS: Metric = {
  key: "reps",
  label: "Most reps",
  format: (v) => `${v} ${v === 1 ? "rep" : "reps"}`,
  axis: plain,
};
const HOLD: Metric = {
  key: "durationSeconds",
  label: "Longest hold",
  format: formatDuration,
  axis: durationInputValue,
};

/** The measures worth showing for an exercise, most useful first. */
export function metricsFor({ exerciseType, best }: ExerciseSummary): Metric[] {
  if (exerciseType === "timed") return best.weight ? [HOLD, ADDED] : [HOLD];
  if (exerciseType === "bodyweight") return best.weight ? [REPS, ADDED] : [REPS];
  return best.weight ? [E1RM, WEIGHT] : [REPS];
}

export function exerciseHistoryPath(name: string, type: ExerciseType): string {
  return `/exercises/history?${new URLSearchParams({ name, type })}`;
}
