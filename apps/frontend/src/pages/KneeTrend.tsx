import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { KneeTrend as Trend } from "@life-kit/shared";
import { ApiError, api } from "../api.js";
import HistoryTabs from "../components/HistoryTabs.js";
import KneeChart from "../components/KneeChart.js";
import { shortDate } from "../format.js";

const score = (v: number | null) => (v == null ? "–" : String(v));

export default function KneeTrend() {
  const [trend, setTrend] = useState<Trend | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getKneeTrend()
      .then(setTrend)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load knee trend"));
  }, []);

  const scored = trend?.sessions.filter((s) => s.worstPain != null) ?? [];
  const latest = scored[scored.length - 1];
  const over = trend ? scored.filter((s) => s.worstPain! > trend.painLimit) : [];

  return (
    <div>
      <div className="page-head">
        <p className="kicker">History</p>
        <h1 className="display">Knee</h1>
        {error && <p className="error">{error}</p>}
      </div>
      <HistoryTabs />
      {!trend ? (
        !error && <p className="muted">Loading...</p>
      ) : !latest ? (
        <p className="muted">
          No knee scores yet. Record them in the Knee check on a leg day and the trend shows up
          here.
        </p>
      ) : (
        <>
          <div className="stat-row">
            <div className="stat-tile">
              <span className="stat-label">Latest score</span>
              <span className="stat-value">{latest.worstPain}/10</span>
              <span className="stat-note">{shortDate(latest.date)}</span>
            </div>
            <div className="stat-tile">
              <span className="stat-label">Over {trend.painLimit}/10</span>
              <span className="stat-value">
                {over.length} of {scored.length}
              </span>
              <span className="stat-note">
                {over.length ? `last on ${shortDate(over[over.length - 1].date)}` : "scored days"}
              </span>
            </div>
          </div>

          <div className="card">
            <p className="section-label">Pain and load</p>
            <KneeChart sessions={trend.sessions} painLimit={trend.painLimit} />
            <p className="muted chart-note">
              Weight lifted is weight × reps, added up. Bodyweight reps and holds aren't counted.
            </p>
          </div>

          {over.length > 0 && trend.exercises.length > 0 && (
            <>
              <p className="section-label">Which exercises show up on bad days</p>
              <div className="card">
                <ul className="knee-exercises">
                  {trend.exercises.map((e) => (
                    <li key={e.name}>
                      <span>{e.name}</span>
                      <span className={e.daysOver ? undefined : "muted"}>
                        <strong>{e.daysOver}</strong> of {e.scoredDays} days
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="muted chart-note">
                  Days over {trend.painLimit}/10, out of the scored days you did it. Exercises done
                  together share a score, so this is a hint, not proof.
                </p>
              </div>
            </>
          )}

          <p className="section-label">Every session</p>
          <div className="card">
            <ul className="history-log">
              {[...trend.sessions].reverse().map((s) => (
                <li key={s.sessionId}>
                  <Link to={`/sessions/${s.sessionId}`}>{shortDate(s.date)}</Link>
                  <div>
                    {s.worstPain == null ? (
                      <span className="muted">No pain score</span>
                    ) : (
                      <>
                        During {score(s.painDuring)} · After {score(s.painAfter)} · Next morning{" "}
                        {score(s.painNextMorning)}
                        {s.worstPain > trend.painLimit && (
                          <strong className="knee-over"> Over {trend.painLimit}</strong>
                        )}
                      </>
                    )}
                    <span className="history-log-record">
                      {Math.round(s.volume).toLocaleString("en-US")} lb
                      {s.exercises.length > 0 && ` · ${s.exercises.join(", ")}`}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
