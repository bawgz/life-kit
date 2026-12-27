import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { ExerciseSummary } from "@life-kit/shared";
import { ApiError, api } from "../api.js";
import { ExerciseTypeBadge } from "../components/ExerciseFields.js";
import HistoryTabs from "../components/HistoryTabs.js";
import { exerciseHistoryPath, metricsFor } from "../exerciseMetrics.js";
import { shortDate } from "../format.js";

export default function Exercises() {
  const [exercises, setExercises] = useState<ExerciseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listExercises()
      .then(setExercises)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load exercises"));
  }, []);

  return (
    <div>
      <div className="page-head">
        <p className="kicker">
          History {exercises && <span className="badge badge-lime">{exercises.length}</span>}
        </p>
        <h1 className="display">Exercises</h1>
        {error && <p className="error">{error}</p>}
      </div>
      <HistoryTabs />
      {!exercises ? (
        !error && <p className="muted">Loading...</p>
      ) : exercises.length === 0 ? (
        <p className="muted">Nothing logged yet. Exercises show up here once you log a set.</p>
      ) : (
        <ul className="exercise-list">
          {exercises.map((e) => {
            const metric = metricsFor(e)[0];
            const best = e.best[metric.key];
            return (
              <li key={`${e.exerciseType}:${e.name}`}>
                <Link className="exercise-link" to={exerciseHistoryPath(e.name, e.exerciseType)}>
                  <span className="exercise-link-main">
                    <span className="exercise-link-name">
                      {e.name} <ExerciseTypeBadge type={e.exerciseType} />
                    </span>
                    <span className="exercise-link-meta">
                      {e.sessionCount} {e.sessionCount === 1 ? "session" : "sessions"} · last{" "}
                      {shortDate(e.lastDate)}
                    </span>
                  </span>
                  {best != null && (
                    <span className="exercise-link-best">
                      <strong>{metric.format(best)}</strong>
                      <span>{metric.label}</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
