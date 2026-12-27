import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { Metric } from "../exerciseMetrics.js";
import { shortDate } from "../format.js";

export interface ChartPoint {
  id: number;
  date: string;
  value: number;
  /** Beat every earlier session. */
  record: boolean;
  detail: string;
}

const HEIGHT = 220;
const PAD = { top: 12, bottom: 26, left: 42 };
/** Past this many points, only records and the latest get a dot. */
const MAX_DOTS = 30;

const time = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

/** Round axis ticks covering the data; time values step in 5s, 15s, 30s, minutes. */
function ticks(min: number, max: number, isTime: boolean): number[] {
  const steps = isTime
    ? [1, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
    : [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  const span = Math.max(max - min, 1);
  const step = steps.find((s) => span / s <= 4) ?? steps[steps.length - 1];
  const out: number[] = [];
  const top = Math.ceil(max / step) * step;
  for (let v = Math.floor(min / step) * step; v <= top; v += step) out.push(v);
  if (out.length === 1) out.push(out[0] + step);
  return out;
}

/** One exercise measure over time: a line with a tooltip that snaps to the nearest session. */
export default function ProgressChart({
  points,
  metric,
}: {
  points: ChartPoint[];
  metric: Metric;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const values = points.map((p) => p.value);
  const yTicks = ticks(Math.min(...values), Math.max(...values), metric.key === "durationSeconds");
  const [yMin, yMax] = [yTicks[0], yTicks[yTicks.length - 1]];
  const t0 = time(points[0].date);
  const t1 = time(points[points.length - 1].date);
  const last = points.length - 1;
  const lastLabel = metric.format(points[last].value);
  // The latest value sits beside its point, in a margin the line never enters.
  const right = lastLabel.length * 8 + 14;
  const plotWidth = Math.max(0, width - PAD.left - right);
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  // Several sessions on one day would share an x; spread by order instead.
  const x = (i: number) =>
    PAD.left +
    plotWidth * (t1 > t0 ? (time(points[i].date) - t0) / (t1 - t0) : i / (points.length - 1));
  const y = (v: number) => PAD.top + plotHeight * (1 - (v - yMin) / (yMax - yMin));

  const shown = active == null ? null : points[active];
  const first = points[0];

  function nearest(e: PointerEvent<SVGSVGElement>) {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < points.length; i++) {
      if (Math.abs(x(i) - px) <= Math.abs(x(best) - px)) best = i;
    }
    setActive(best);
  }

  function onKeyDown(e: KeyboardEvent) {
    const from = active ?? last;
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[e.key];
    if (e.key === "Escape") setActive(null);
    if (to == null) return;
    e.preventDefault();
    setActive(Math.min(last, Math.max(0, to)));
  }

  return (
    <div className="chart" ref={wrapRef}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          tabIndex={0}
          role="img"
          aria-label={`${metric.label}: ${metric.format(first.value)} on ${shortDate(first.date)} to ${metric.format(points[last].value)} on ${shortDate(points[last].date)}, ${points.length} sessions. Arrow keys step through them; every session is also listed below.`}
          onPointerMove={nearest}
          onPointerDown={nearest}
          onPointerLeave={(e) => {
            // A tap also "leaves"; keep its tooltip up until the next one.
            if (e.pointerType === "mouse") setActive(null);
          }}
          onFocus={(e) => {
            if (e.currentTarget.matches(":focus-visible")) setActive((a) => a ?? last);
          }}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line className="chart-grid" x1={PAD.left} x2={width - right} y1={y(v)} y2={y(v)} />
              <text className="chart-tick" x={PAD.left - 8} y={y(v)} dy="0.32em" textAnchor="end">
                {metric.axis(v)}
              </text>
            </g>
          ))}
          <text className="chart-tick" x={PAD.left} y={HEIGHT - 6}>
            {shortDate(first.date)}
          </text>
          {t1 > t0 && (
            <text className="chart-tick" x={width - right} y={HEIGHT - 6} textAnchor="end">
              {shortDate(points[last].date)}
            </text>
          )}
          {active != null && (
            <line
              className="chart-crosshair"
              x1={x(active)}
              x2={x(active)}
              y1={PAD.top}
              y2={PAD.top + plotHeight}
            />
          )}
          <polyline
            className="chart-line"
            points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")}
          />
          {points.map((p, i) =>
            p.record || i === last || i === active || points.length <= MAX_DOTS ? (
              <circle
                key={p.id}
                className={`chart-dot${p.record ? " record" : ""}`}
                cx={x(i)}
                cy={y(p.value)}
                r={i === active ? 6.5 : 5}
              />
            ) : null
          )}
          <text className="chart-value" x={x(last) + 11} y={y(points[last].value)} dy="0.35em">
            {lastLabel}
          </text>
        </svg>
      )}
      {shown && active != null && (
        <div
          className="chart-tooltip"
          role="status"
          style={
            x(active) < width / 2
              ? { left: Math.min(x(active) + 10, width - 200) }
              : { right: Math.min(width - x(active) + 10, width - 200) }
          }
        >
          <strong>{metric.format(shown.value)}</strong>
          <span>
            {shortDate(shown.date)}
            {shown.record && " · new best"}
          </span>
          <span className="mono">{shown.detail}</span>
        </div>
      )}
      {points.some((p) => p.record) && (
        <p className="chart-key">
          <svg width="12" height="12" aria-hidden>
            <circle className="chart-dot record" cx="6" cy="6" r="4.5" />
          </svg>
          New best
        </p>
      )}
    </div>
  );
}
