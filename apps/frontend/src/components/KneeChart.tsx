import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { KneeTrendSession } from "@life-kit/shared";
import { axisTicks } from "../chartTicks.js";
import { shortDate } from "../format.js";

const LEFT = 42;
const RIGHT = 8;
const PAIN = { top: 24, height: 130 };
const LOAD = { top: 200, height: 90 };
const HEIGHT = 316;
const MIN_SLOT = 14; // px per session, so columns stay readable and tappable
const MAX_BAR = 24;

const number = (v: number) => Math.round(v).toLocaleString("en-US");

/** A column with a rounded top and a square base. */
function column(x: number, width: number, top: number, base: number): string {
  const r = Math.min(4, width / 2, base - top);
  return `M${x},${base}V${top + r}q0,${-r} ${r},${-r}h${width - 2 * r}q${r},0 ${r},${r}V${base}Z`;
}

/**
 * Worst pain above, weight lifted below, one column per session in both. Two
 * panels rather than two scales on one, so neither can be read off the wrong axis.
 */
export default function KneeChart({
  sessions: all,
  painLimit,
}: {
  sessions: KneeTrendSession[];
  painLimit: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width);
      setActive(null); // a new width can show different sessions
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const plotWidth = Math.max(0, width - LEFT - RIGHT);
  const sessions = all.slice(-Math.max(1, Math.floor(plotWidth / MIN_SLOT)));
  const last = sessions.length - 1;
  const slot = plotWidth / sessions.length;
  const bar = Math.min(MAX_BAR, slot - 2);
  const center = (i: number) => LEFT + slot * (i + 0.5);

  const painY = (v: number) => PAIN.top + PAIN.height * (1 - v / 10);
  const painBase = painY(0);
  const loadTicks = axisTicks(0, Math.max(...sessions.map((s) => s.volume), 1));
  const loadMax = loadTicks[loadTicks.length - 1];
  // One style per axis: 5K beside 10K, but 2,000 beside 4,000.
  const loadLabel = (v: number) => (loadMax >= 10000 && v > 0 ? `${v / 1000}K` : number(v));
  const loadY = (v: number) => LOAD.top + LOAD.height * (1 - v / loadMax);
  const loadBase = loadY(0);

  const shown = active == null ? null : sessions[active];

  function pick(e: PointerEvent<SVGSVGElement>) {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setActive(Math.min(last, Math.max(0, Math.floor((px - LEFT) / slot))));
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
          aria-label={`Worst knee pain and weight lifted for ${sessions.length} sessions, ${shortDate(sessions[0].date)} to ${shortDate(sessions[last].date)}. Arrow keys step through them; every session is also listed below.`}
          onPointerMove={pick}
          onPointerDown={pick}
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
          {active != null && (
            <rect
              className="chart-band"
              x={center(active) - slot / 2}
              width={slot}
              y={PAIN.top}
              height={loadBase - PAIN.top}
            />
          )}

          <text className="chart-panel-title" x={0} y={12}>
            Worst pain, out of 10
          </text>
          {[0, 5, 10].map((v) => (
            <g key={v}>
              <line className="chart-grid" x1={LEFT} x2={width - RIGHT} y1={painY(v)} y2={painY(v)} />
              <text className="chart-tick" x={LEFT - 8} y={painY(v)} dy="0.32em" textAnchor="end">
                {v}
              </text>
            </g>
          ))}
          <line
            className="chart-limit"
            x1={LEFT}
            x2={width - RIGHT}
            y1={painY(painLimit)}
            y2={painY(painLimit)}
          />
          <text
            className="chart-tick chart-limit-label"
            x={LEFT - 8}
            y={painY(painLimit)}
            dy="0.32em"
            textAnchor="end"
          >
            {painLimit}
          </text>
          {sessions.map((s, i) =>
            s.worstPain == null ? (
              <text
                key={s.sessionId}
                className="chart-tick"
                x={center(i)}
                y={painBase - 5}
                textAnchor="middle"
              >
                –
              </text>
            ) : (
              <path
                key={s.sessionId}
                className={s.worstPain > painLimit ? "chart-bar over" : "chart-bar"}
                // A zero still gets a sliver, so it doesn't look unrecorded.
                d={column(
                  center(i) - bar / 2,
                  bar,
                  Math.min(painY(s.worstPain), painBase - 3),
                  painBase
                )}
              />
            )
          )}

          <text className="chart-panel-title" x={0} y={LOAD.top - 12}>
            Weight lifted, lb
          </text>
          {loadTicks.map((v) => (
            <g key={v}>
              <line className="chart-grid" x1={LEFT} x2={width - RIGHT} y1={loadY(v)} y2={loadY(v)} />
              <text className="chart-tick" x={LEFT - 8} y={loadY(v)} dy="0.32em" textAnchor="end">
                {loadLabel(v)}
              </text>
            </g>
          ))}
          {sessions.map(
            (s, i) =>
              s.volume > 0 && (
                <path
                  key={s.sessionId}
                  className="chart-bar load"
                  d={column(center(i) - bar / 2, bar, loadY(s.volume), loadBase)}
                />
              )
          )}

          <text className="chart-tick" x={LEFT} y={HEIGHT - 6}>
            {shortDate(sessions[0].date)}
          </text>
          {last > 0 && (
            <text className="chart-tick" x={width - RIGHT} y={HEIGHT - 6} textAnchor="end">
              {shortDate(sessions[last].date)}
            </text>
          )}
        </svg>
      )}
      {shown && active != null && (
        <div
          className="chart-tooltip"
          role="status"
          style={
            center(active) < width / 2
              ? { left: Math.min(center(active) + slot / 2 + 6, width - 200) }
              : { right: Math.min(width - center(active) + slot / 2 + 6, width - 200) }
          }
        >
          <strong>{shown.worstPain == null ? "No pain score" : `${shown.worstPain}/10`}</strong>
          <span>
            {shortDate(shown.date)}
            {shown.worstPain != null &&
              shown.worstPain > painLimit &&
              ` · over ${painLimit}/10`}
          </span>
          <span>{number(shown.volume)} lb lifted</span>
        </div>
      )}
      <p className="chart-key">
        <i className="key-swatch over" /> Over {painLimit}/10
        <i className="key-swatch" /> {painLimit}/10 or less
        <span>– Not recorded</span>
      </p>
      {sessions.length < all.length && (
        <p className="muted chart-note">
          Showing the latest {sessions.length} of {all.length} sessions.
        </p>
      )}
    </div>
  );
}
