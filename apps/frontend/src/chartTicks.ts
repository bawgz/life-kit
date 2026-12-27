/** Round axis ticks covering the data; time values step in 5s, 15s, 30s, minutes. */
export function axisTicks(min: number, max: number, isTime = false): number[] {
  const steps = isTime
    ? [1, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
    : [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000];
  const span = Math.max(max - min, 1);
  const step = steps.find((s) => span / s <= 4) ?? steps[steps.length - 1];
  const out: number[] = [];
  const top = Math.ceil(max / step) * step;
  for (let v = Math.floor(min / step) * step; v <= top; v += step) out.push(v);
  if (out.length === 1) out.push(out[0] + step);
  return out;
}
