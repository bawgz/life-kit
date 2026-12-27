import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { ExerciseHistory as History, ExerciseType } from "@life-kit/shared";
import { ApiError, api } from "../api.js";
import { ExerciseTypeBadge } from "../components/ExerciseFields.js";
import ProgressChart, { type ChartPoint } from "../components/ProgressChart.js";
import { metricsFor, type MetricKey } from "../exerciseMetrics.js";
import { formatLoggedSets, shortDate } from "../format.js";

export default function ExerciseHistory() {
  const [params] = useSearchParams();
  const name = params.get("name") ?? "";
  const type = (params.get("type") as ExerciseType | null) ?? undefined;
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<MetricKey | null>(null);

  useEffect(() => {
    let cancelled = false;
    setHistory(null);
    setError(null);
    setPicked(null);
    api
      .getExerciseHistory(name, type)
      .then((h) => {
        if (!cancelled) setHistory(h);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof ApiError ? e.message : "Failed to load history");
      });
    return () => {
      cancelled = true;
    };
  }, [name, type]);

  const back = (
    <p style={{ marginTop: "1rem" }}>
      <Link to="/exercises" className="link-button">
        ← All exercises
      </Link>
    </p>
  );

  if (!history) {
    return (
      <div>
        <p className="kicker">Exercise</p>
        <h1 className="display">{name}</h1>
        {error ? <p className="error">{error}</p> : <p className="muted">Loading...</p>}
        {back}
      </div>
    );
  }

  const metrics = metricsFor(history);
  const metric = metrics.find((m) => m.key === picked) ?? metrics[0];
  const points: ChartPoint[] = history.sessions.flatMap((s) => {
    const value = s.best[metric.key];
    if (value == null) return [];
    return {
      id: s.sessionId,
      date: s.date,
      value,
      record: s.records.includes(metric.key),
      detail: formatLoggedSets(s.sets, history.exerciseType),
    };
  });

  return (
    <div>
      <div className="page-head">
        <p className="kicker">Exercise</p>
        <h1 className="display">{history.name}</h1>
        <p className="muted" style={{ margin: "0.4rem 0 0" }}>
          {history.sessionCount} {history.sessionCount === 1 ? "session" : "sessions"}{" "}
          <ExerciseTypeBadge type={history.exerciseType} />
        </p>
      </div>

      <div className="stat-row">
        {metrics.map((m) => {
          const best = history.best[m.key];
          const when = history.sessions.find((s) => s.best[m.key] === best);
          return (
            <div className="stat-tile" key={m.key}>
              <span className="stat-label">{m.label}</span>
              <span className="stat-value">{best == null ? "–" : m.format(best)}</span>
              {best != null && when && <span className="stat-note">{shortDate(when.date)}</span>}
            </div>
          );
        })}
      </div>

      {metrics.length > 1 && (
        <div className="segmented" role="group" aria-label="Chart measure">
          {metrics.map((m) => (
            <button
              type="button"
              key={m.key}
              aria-pressed={m.key === metric.key}
              className={m.key === metric.key ? "active" : undefined}
              onClick={() => setPicked(m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>
      )}

      <div className="card">
        <p className="section-label">{metric.label} per session</p>
        {points.length > 1 ? (
          <ProgressChart key={metric.key} points={points} metric={metric} />
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            The chart starts once there are two sessions to compare.
          </p>
        )}
        {metric.key === "e1rm" && (
          <p className="muted chart-note">
            Estimated from weight and reps. It's most reliable for sets of about 10 reps or fewer.
          </p>
        )}
      </div>

      <p className="section-label">Every session</p>
      <div className="card">
        <ul className="history-log">
          {[...history.sessions].reverse().map((s) => {
            const records = metrics.filter((m) => s.records.includes(m.key));
            return (
              <li key={s.sessionId}>
                <Link to={`/sessions/${s.sessionId}`}>{shortDate(s.date)}</Link>
                <div>
                  <span className="mono">{formatLoggedSets(s.sets, history.exerciseType)}</span>
                  {records.length > 0 && (
                    <span className="history-log-record">
                      <span className="badge badge-lime">New best</span>{" "}
                      {records
                        .map((m) => `${m.label.toLowerCase()} ${m.format(s.best[m.key]!)}`)
                        .join(", ")}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {back}
    </div>
  );
}
