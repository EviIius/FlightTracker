/**
 * Small SVG chart kit for the Insights page. Conventions (see docs/insights.md): thin
 * marks, hairline axes, one validated categorical pair (cyan, amber) plus a neutral
 * reference grey, values in text inks, a legend for two or more series, and a hover
 * layer on every plot.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

export const C = {
  series1: '#14a9dc',
  series2: '#d98a17',
  reference: '#6b7d96',
  context: '#3c4c63',
  surface: '#040a14',
  grid: 'rgb(126 164 214 / 0.12)',
  axis: 'rgb(126 164 214 / 0.32)',
} as const;

/** Width of an element, tracked with a ResizeObserver. */
export function useWidth<T extends HTMLElement>(fallback = 720) {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.floor(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

const TIP_W = 236;

function Tooltip({ tip, width }: { tip: TipState | null; width: number }) {
  if (!tip) return null;
  // Right of the pointer, or left of it near the right edge.
  const left = tip.x + 14 + TIP_W > width ? Math.max(tip.x - 14 - TIP_W, 0) : tip.x + 14;
  return (
    <div className="tip" style={{ left, top: Math.max(tip.y - 12, 0) }} role="status">
      {tip.content}
    </div>
  );
}

/** Legend for charts with two or more series: a short line or dot in each colour. */
export function Legend({ items, shape = 'line' }: { items: { name: string; color: string }[]; shape?: 'line' | 'dot' }) {
  return (
    <ul className="legend">
      {items.map((item) => (
        <li key={item.name}>
          <span className={`legend-key ${shape}`} style={{ background: item.color }} aria-hidden />
          {item.name}
        </li>
      ))}
    </ul>
  );
}

const scaleLinear = (d0: number, d1: number, r0: number, r1: number) => (v: number) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
const scaleLog = (d0: number, d1: number, r0: number, r1: number) => {
  const l0 = Math.log10(d0);
  const l1 = Math.log10(d1);
  return (v: number) => r0 + ((Math.log10(Math.max(v, d0)) - l0) / (l1 - l0)) * (r1 - r0);
};

/** Pointer position inside the chart's SVG. */
const pointer = (event: ReactPointerEvent<SVGElement>) => {
  const rect = (event.currentTarget.ownerSVGElement ?? (event.currentTarget as SVGSVGElement)).getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top] as const;
};

interface Margin {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface Axes {
  width: number;
  height: number;
  margin: Margin;
  xTicks: { at: number; label: string }[];
  yTicks: { at: number; label: string }[];
  xTitle: string;
  yTitle: string;
}

function AxisLayer({ width, height, margin, xTicks, yTicks, xTitle, yTitle }: Axes) {
  const bottom = height - margin.bottom;
  // On narrow charts, skip x labels that would collide with the previous one.
  const shown: Axes['xTicks'] = [];
  for (const t of xTicks) if (!shown.length || t.at - shown[shown.length - 1].at >= t.label.length * 7 + 12) shown.push(t);
  return (
    <g className="axes" aria-hidden>
      {yTicks.map((t) => (
        <g key={`y${t.at}`}>
          <line x1={margin.left} x2={width - margin.right} y1={t.at} y2={t.at} stroke={C.grid} />
          <text x={margin.left - 8} y={t.at + 4} textAnchor="end">
            {t.label}
          </text>
        </g>
      ))}
      <line x1={margin.left} x2={width - margin.right} y1={bottom} y2={bottom} stroke={C.axis} />
      {shown.map((t) => (
        <text key={`x${t.at}`} x={t.at} y={bottom + 18} textAnchor="middle">
          {t.label}
        </text>
      ))}
      <text className="axis-title" x={margin.left} y={height - 6}>
        {xTitle}
      </text>
      <text className="axis-title" x={margin.left} y={margin.top - 12}>
        {yTitle}
      </text>
    </g>
  );
}

// ─── Scatter ────────────────────────────────────────────────────────────────

export interface ScatterPoint {
  x: number;
  y: number;
  highlight: boolean;
  label?: string;
  /** Labels with a lower priority are placed first; the rest go by height. */
  priority?: number;
}

interface ScatterProps {
  points: ScatterPoint[];
  renderTip: (index: number) => ReactNode;
  xDomain: [number, number];
  yDomain: [number, number];
  xTicks: number[];
  yTicks: number[];
  xFormat: (v: number) => string;
  yFormat: (v: number) => string;
  xTitle: string;
  yTitle: string;
  ariaLabel: string;
  legend: [highlighted: string, others: string];
  height?: number;
}

const SCATTER_MARGIN: Margin = { top: 36, right: 24, bottom: 46, left: 52 };
const LABEL_CHAR_PX = 7.4;

/** Log-x scatter: context points in grey, highlighted ones in the series colour with labels. */
export function Scatter({ points, renderTip, xDomain, yDomain, xTicks, yTicks, xFormat, yFormat, xTitle, yTitle, ariaLabel, legend, height = 420 }: ScatterProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const margin = SCATTER_MARGIN;
  const [x0, x1] = xDomain;
  const [y0, y1] = yDomain;

  // Positions, the context dots as one path, and labels placed greedily without overlaps.
  const layout = useMemo(() => {
    const sx = scaleLog(x0, x1, SCATTER_MARGIN.left, width - SCATTER_MARGIN.right);
    const sy = scaleLinear(y0, y1, height - SCATTER_MARGIN.bottom, SCATTER_MARGIN.top);
    const xy = points.map((p) => [sx(p.x), sy(p.y)] as const);
    let context = '';
    points.forEach((p, i) => {
      if (!p.highlight) context += `M${xy[i][0].toFixed(1)},${xy[i][1].toFixed(1)}h0`;
    });
    const boxes: [number, number, number, number][] = xy.flatMap(([x, y], i) => (points[i].highlight ? [[x - 6, y - 6, x + 6, y + 6] as [number, number, number, number]] : []));
    const labels: { i: number; x: number; y: number; anchor: 'start' | 'end' }[] = [];
    const maxLabels = width < 560 ? 8 : Infinity;
    const queue = points
      .flatMap((p, i) => (p.highlight && p.label ? [i] : []))
      .sort((a, b) => (points[a].priority ?? 1) - (points[b].priority ?? 1) || points[b].y - points[a].y);
    for (const i of queue) {
      if (labels.length >= maxLabels) break;
      const [px, py] = xy[i];
      const w = points[i].label!.length * LABEL_CHAR_PX;
      // Right, left, then above and below on either side.
      const candidates: [dx: number, dy: number, anchor: 'start' | 'end'][] = [
        [8, 0, 'start'],
        [-8, 0, 'end'],
        [5, -13, 'start'],
        [5, 13, 'start'],
        [-5, -13, 'end'],
        [-5, 13, 'end'],
      ];
      for (const [dx, dy, anchor] of candidates) {
        const x = px + dx;
        const left = anchor === 'start' ? x : x - w;
        const box: [number, number, number, number] = [left, py + dy - 7, left + w, py + dy + 7];
        if (box[0] < SCATTER_MARGIN.left || box[2] > width - 2 || box[1] < 2) continue;
        // Every box clears its own dot, so any overlap is with another dot or label.
        if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        boxes.push(box);
        labels.push({ i, x, y: py + dy + 4, anchor });
        break;
      }
    }
    return { sx, sy, xy, context, labels };
  }, [points, width, height, x0, x1, y0, y1]);

  const onMove = (event: ReactPointerEvent<SVGRectElement>) => {
    const [px, py] = pointer(event);
    let best = -1;
    let bestD = 24 * 24;
    layout.xy.forEach(([x, y], i) => {
      // Prefer highlighted points when two are about equally close.
      const d = ((x - px) ** 2 + (y - py) ** 2) * (points[i].highlight ? 0.7 : 1);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setHover(best >= 0 ? best : null);
  };

  return (
    <div className="chart" ref={ref}>
      <Legend
        shape="dot"
        items={[
          { name: legend[0], color: C.series1 },
          { name: legend[1], color: C.context },
        ]}
      />
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
        <AxisLayer
          width={width}
          height={height}
          margin={margin}
          xTicks={xTicks.map((v) => ({ at: layout.sx(v), label: xFormat(v) }))}
          yTicks={yTicks.map((v) => ({ at: layout.sy(v), label: yFormat(v) }))}
          xTitle={xTitle}
          yTitle={yTitle}
        />
        <path d={layout.context} stroke={C.context} strokeWidth={5} strokeLinecap="round" fill="none" />
        {points.map((p, i) =>
          p.highlight ? <circle key={i} cx={layout.xy[i][0]} cy={layout.xy[i][1]} r={4.5} fill={C.series1} stroke={C.surface} strokeWidth={2} /> : null,
        )}
        <g className="labels" aria-hidden>
          {layout.labels.map(({ i, x, y, anchor }) => (
            <text key={i} x={x} y={y} textAnchor={anchor}>
              {points[i].label}
            </text>
          ))}
        </g>
        {hover !== null && (
          <circle cx={layout.xy[hover][0]} cy={layout.xy[hover][1]} r={7.5} fill="none" stroke="var(--text)" strokeWidth={1.5} pointerEvents="none" />
        )}
        <rect
          x={margin.left}
          y={margin.top}
          width={Math.max(0, width - margin.left - margin.right)}
          height={height - margin.top - margin.bottom}
          fill="transparent"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      <Tooltip tip={hover !== null ? { x: layout.xy[hover][0], y: layout.xy[hover][1], content: renderTip(hover) } : null} width={width} />
    </div>
  );
}

// ─── Lines ──────────────────────────────────────────────────────────────────

export interface LineSeries {
  name: string;
  values: number[];
  color: string;
}

interface LineChartProps {
  x: number[];
  series: LineSeries[];
  yDomain: [number, number];
  xTicks: number[];
  yTicks: number[];
  xFormat: (v: number) => string;
  yFormat: (v: number) => string;
  tipTitle: (x: number) => string;
  xTitle: string;
  yTitle: string;
  ariaLabel: string;
  height?: number;
  /** Wash under the first series (a single-series chart). */
  area?: boolean;
  endLabels?: boolean;
  marks?: { index: number; label: string }[];
}

/**
 * Labels for vertical reference marks: right of the line, or left of it near the right edge,
 * dropping a row whenever a label would overlap the one before.
 */
function placeMarks<M extends { label: string }>(marks: M[], at: (m: M) => number, right: number) {
  const placed: { label: string; mx: number; flip: boolean; row: number; left: number; end: number }[] = [];
  for (const m of [...marks].sort((a, b) => at(a) - at(b))) {
    const mx = at(m);
    const w = m.label.length * 7;
    const flip = mx + 6 + w > right;
    const left = flip ? mx - 6 - w : mx + 6;
    const prev = placed[placed.length - 1];
    const row = prev && left < prev.end + 8 ? prev.row + 1 : 0;
    placed.push({ label: m.label, mx, flip, row, left, end: left + w });
  }
  return placed;
}

export function LineChart(props: LineChartProps) {
  const { x, series, yDomain, xTicks, yTicks, xFormat, yFormat, tipTitle, xTitle, yTitle, ariaLabel, height = 340, area, endLabels, marks } = props;
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  // Narrow charts drop the end labels; the legend above still names every line.
  const showEnds = endLabels && width >= 560;
  const labelRoom = showEnds ? Math.min(200, Math.max(150, width * 0.22)) : 20;
  const margin = { top: 36, right: labelRoom, bottom: 46, left: 56 };
  const sx = scaleLinear(x[0], x[x.length - 1], margin.left, width - margin.right);
  const sy = scaleLinear(yDomain[0], yDomain[1], height - margin.bottom, margin.top);
  const line = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${sx(x[i]).toFixed(1)},${sy(v).toFixed(1)}`).join('');

  const onMove = (event: ReactPointerEvent<SVGRectElement>) => {
    const [px] = pointer(event);
    let best = 0;
    x.forEach((v, i) => {
      if (Math.abs(sx(v) - px) < Math.abs(sx(x[best]) - px)) best = i;
    });
    setHover(best);
  };

  // End labels: spread apart vertically only when they would collide, with leader lines.
  const ends = showEnds ? series.map((s) => ({ s, y: sy(s.values[s.values.length - 1]) + 4 })).sort((a, b) => a.y - b.y) : [];
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 16) ends[i].y = ends[i - 1].y + 16;

  return (
    <div className="chart" ref={ref}>
      {series.length > 1 && <Legend items={series} />}
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
        <AxisLayer
          width={width}
          height={height}
          margin={margin}
          xTicks={xTicks.map((v) => ({ at: sx(v), label: xFormat(v) }))}
          yTicks={yTicks.map((v) => ({ at: sy(v), label: yFormat(v) }))}
          xTitle={xTitle}
          yTitle={yTitle}
        />
        {area && series[0] && (
          <path
            d={`${line(series[0].values)}L${sx(x[x.length - 1])},${sy(yDomain[0])}L${sx(x[0])},${sy(yDomain[0])}Z`}
            fill={series[0].color}
            fillOpacity={0.1}
          />
        )}
        {placeMarks(marks ?? [], (m) => sx(x[m.index]), width - margin.right).map(({ label, mx, flip, row }) => (
          <g key={label} className="mark" aria-hidden>
            <line x1={mx} x2={mx} y1={margin.top} y2={height - margin.bottom} stroke={C.axis} strokeDasharray="2 3" />
            <text x={flip ? mx - 6 : mx + 6} y={margin.top + 12 + row * 16} textAnchor={flip ? 'end' : 'start'}>
              {label}
            </text>
          </g>
        ))}
        {series.map((s) => (
          <path key={s.name} d={line(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {ends.map(({ s, y }) => {
          const endY = sy(s.values[s.values.length - 1]);
          const endX = sx(x[x.length - 1]);
          return (
            <g key={s.name} className="end-label" aria-hidden>
              <circle cx={endX} cy={endY} r={4} fill={s.color} stroke={C.surface} strokeWidth={2} />
              {Math.abs(y - 4 - endY) > 1 && <line x1={endX + 5} x2={endX + 12} y1={endY} y2={y - 4} stroke={C.axis} />}
              <text x={endX + 14} y={y}>
                {s.name}
              </text>
            </g>
          );
        })}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={sx(x[hover])} x2={sx(x[hover])} y1={margin.top} y2={height - margin.bottom} stroke="var(--text-3)" />
            {series.map((s) => (
              <circle key={s.name} cx={sx(x[hover])} cy={sy(s.values[hover])} r={4} fill={s.color} stroke={C.surface} strokeWidth={2} />
            ))}
          </g>
        )}
        <rect
          x={margin.left}
          y={margin.top}
          width={Math.max(0, width - margin.left - margin.right)}
          height={height - margin.top - margin.bottom}
          fill="transparent"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      <Tooltip
        tip={
          hover !== null
            ? {
                x: sx(x[hover]),
                y: margin.top,
                content: (
                  <>
                    <div className="tip-title">{tipTitle(x[hover])}</div>
                    {series.map((s) => (
                      <div className="tip-row" key={s.name}>
                        <span className="tip-key" style={{ background: s.color }} />
                        <strong>{yFormat(s.values[hover])}</strong> {s.name}
                      </div>
                    ))}
                  </>
                ),
              }
            : null
        }
        width={width}
      />
    </div>
  );
}

// ─── Columns ────────────────────────────────────────────────────────────────

export interface Column {
  label: string;
  value: number;
  tip: ReactNode;
  /** Print the value on the cap. */
  showValue?: string;
}

interface ColumnsProps {
  columns: Column[];
  yMax: number;
  yTicks: number[];
  yFormat: (v: number) => string;
  /** Which x labels to print (dense histograms skip some). */
  xLabelEvery?: number;
  /** Histogram labels sit on the bin edges; category labels under the bar. */
  labelAt?: 'center' | 'edge';
  xTitle: string;
  yTitle: string;
  ariaLabel: string;
  height?: number;
  /** A reference line, in bands from the left edge. */
  marker?: { at: number; label: string };
}

export function Columns({ columns, yMax, yTicks, yFormat, xLabelEvery = 1, labelAt = 'center', xTitle, yTitle, ariaLabel, height = 300, marker }: ColumnsProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const margin = { top: 36, right: 16, bottom: 46, left: 56 };
  const band = (width - margin.left - margin.right) / columns.length;
  const barW = Math.max(1, Math.min(24, band - 2));
  const sy = scaleLinear(0, yMax, height - margin.bottom, margin.top);
  const base = sy(0);
  const cx = (i: number) => margin.left + band * i + band / 2;
  const capped = (i: number, v: number) => {
    const x0 = cx(i) - barW / 2;
    const y0 = sy(v);
    const r = Math.min(4, barW / 2, base - y0);
    return `M${x0},${base}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + barW - r}Q${x0 + barW},${y0} ${x0 + barW},${y0 + r}V${base}Z`;
  };
  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
        <AxisLayer
          width={width}
          height={height}
          margin={margin}
          xTicks={columns.flatMap((c, i) => (i % xLabelEvery === 0 ? [{ at: labelAt === 'edge' ? margin.left + band * i : cx(i), label: c.label }] : []))}
          yTicks={yTicks.map((v) => ({ at: sy(v), label: yFormat(v) }))}
          xTitle={xTitle}
          yTitle={yTitle}
        />
        {columns.map((c, i) =>
          c.value > 0 ? <path key={c.label} d={capped(i, c.value)} fill={C.series1} fillOpacity={hover === null || hover === i ? 1 : 0.55} /> : null,
        )}
        {marker && (
          <g className="mark" aria-hidden>
            <line x1={margin.left + band * marker.at} x2={margin.left + band * marker.at} y1={margin.top} y2={base} stroke="var(--text-2)" strokeDasharray="2 3" />
            <text x={margin.left + band * marker.at + 6} y={margin.top + 12}>
              {marker.label}
            </text>
          </g>
        )}
        {columns.map((c, i) =>
          c.showValue ? (
            <text key={`v${c.label}`} className="cap-value" x={cx(i)} y={sy(c.value) - 7} textAnchor="middle" aria-hidden>
              {c.showValue}
            </text>
          ) : null,
        )}
        {/* Hit targets the full height of each band, wider than the bar. */}
        {columns.map((c, i) => (
          <rect
            key={`h${c.label}`}
            x={margin.left + band * i}
            y={margin.top}
            width={band}
            height={base - margin.top}
            fill="transparent"
            onPointerEnter={() => setHover(i)}
            onPointerDown={() => setHover(i)}
            onPointerLeave={() => setHover(null)}
          />
        ))}
      </svg>
      <Tooltip tip={hover !== null ? { x: cx(hover), y: Math.min(sy(columns[hover].value), base - 40) - 10, content: columns[hover].tip } : null} width={width} />
    </div>
  );
}

// ─── Aligned sparklines ─────────────────────────────────────────────────────

export interface Sparkline {
  name: string;
  values: number[];
  peakIndex: number;
  peakLabel: string;
}

interface SparklinesProps {
  rows: Sparkline[];
  xTicks: number[];
  xFormat: (v: number) => string;
  /** x value of each index is index × step; the axis runs to xMax. */
  step: number;
  xMax: number;
  tipTitle: (x: number) => string;
  valueFormat: (v: number) => string;
  ariaLabel: string;
}

/**
 * One line per row on a shared x axis, each scaled from its own low to its own peak, so the
 * rows compare timing rather than size. No area fill: the baseline isn't zero.
 */
export function Sparklines({ rows, xTicks, xFormat, step, xMax, tipTitle, valueFormat, ariaLabel }: SparklinesProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const rowH = 54;
  const labelW = width < 560 ? 108 : 160;
  const margin = { top: 6, right: 12, bottom: 30, left: labelW };
  const height = margin.top + rows.length * rowH + margin.bottom;
  const sx = (v: number) => margin.left + (v / xMax) * (width - margin.left - margin.right);
  const n = rows[0]?.values.length ?? 0;

  const onMove = (event: ReactPointerEvent<SVGRectElement>) => {
    const [px] = pointer(event);
    const v = ((px - margin.left) / (width - margin.left - margin.right)) * xMax;
    setHover(Math.min(n - 1, Math.max(0, Math.round(v / step))));
  };

  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
        {rows.map((r, row) => {
          const lo = Math.min(...r.values);
          const hi = Math.max(...r.values);
          const top = margin.top + row * rowH + 10;
          const bottom = margin.top + (row + 1) * rowH - 10;
          const yOf = (v: number) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
          const d = r.values.map((v, i) => `${i ? 'L' : 'M'}${sx(i * step).toFixed(1)},${yOf(v).toFixed(1)}`).join('');
          const middle = margin.top + row * rowH + rowH / 2;
          return (
            <g key={r.name}>
              <line x1={0} x2={width - margin.right} y1={margin.top + (row + 1) * rowH} y2={margin.top + (row + 1) * rowH} stroke={C.grid} />
              <path d={d} fill="none" stroke={C.series1} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              <circle cx={sx(r.peakIndex * step)} cy={yOf(r.values[r.peakIndex])} r={4} fill={C.series1} stroke={C.surface} strokeWidth={2} />
              {hover !== null && <circle cx={sx(hover * step)} cy={yOf(r.values[hover])} r={3.5} fill="var(--text)" stroke={C.surface} strokeWidth={1.5} pointerEvents="none" />}
              <text className="ridge-name" x={0} y={middle - 3}>
                {r.name}
              </text>
              <text className="ridge-peak" x={0} y={middle + 13}>
                {r.peakLabel}
              </text>
            </g>
          );
        })}
        <g className="axes" aria-hidden>
          {xTicks.map((v) => (
            <text key={v} x={sx(v)} y={height - 10} textAnchor="middle">
              {xFormat(v)}
            </text>
          ))}
        </g>
        {hover !== null && <line x1={sx(hover * step)} x2={sx(hover * step)} y1={margin.top} y2={height - margin.bottom} stroke="var(--text-3)" pointerEvents="none" />}
        <rect
          x={margin.left}
          y={margin.top}
          width={Math.max(0, width - margin.left - margin.right)}
          height={height - margin.top - margin.bottom}
          fill="transparent"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      <Tooltip
        tip={
          hover !== null
            ? {
                x: sx(hover * step),
                y: margin.top,
                content: (
                  <>
                    <div className="tip-title">{tipTitle(hover * step)}</div>
                    {rows.map((r) => (
                      <div className="tip-row" key={r.name}>
                        <strong>{valueFormat(r.values[hover])}</strong> {r.name}
                      </div>
                    ))}
                  </>
                ),
              }
            : null
        }
        width={width}
      />
    </div>
  );
}

// ─── Table view ─────────────────────────────────────────────────────────────

export function DataTable({ caption, head, rows, numeric = [] }: { caption: string; head: string[]; rows: (string | number)[][]; numeric?: number[] }) {
  return (
    <details className="data-table">
      <summary>Show the numbers</summary>
      <div className="table-scroll">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} scope="col" className={numeric.includes(i) ? 'num' : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i} className={numeric.includes(i) ? 'num' : undefined}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
