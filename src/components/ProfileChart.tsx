import { useId } from 'react';
import { ALTITUDE_STOPS } from '../domain/altitudeColor.ts';
import { formatDuration } from '../domain/format.ts';
import type { ProfilePoint } from '../data/selection.ts';

const W = 340;
const H = 118;
const PAD = { top: 10, right: 8, bottom: 20, left: 40 };
const CEILING_FT = 45_000;

/**
 * Altitude over time. Planned profiles (simulation) show the whole leg with the past
 * solid and the future dashed; observed profiles (live) show only what was received.
 */
export function ProfileChart({ points, kind }: { points: ProfilePoint[]; kind: 'planned' | 'observed' }) {
  const gradientId = useId();
  if (points.length < 2) return null;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const span = Math.max(1, t1 - t0);
  const maxAlt = Math.min(CEILING_FT, Math.max(10_000, ...points.map((p) => p.altFt)) * 1.08);
  const x = (t: number) => PAD.left + ((t - t0) / span) * (W - PAD.left - PAD.right);
  const y = (alt: number) => PAD.top + (1 - Math.max(0, alt) / maxAlt) * (H - PAD.top - PAD.bottom);

  const toPath = (subset: ProfilePoint[]) => subset.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.altFt).toFixed(1)}`).join('');
  const past = points.filter((p) => p.t <= 0);
  const future = points.filter((p) => p.t >= 0);
  const nowPoint = kind === 'planned' ? interpolateAt(points, 0) : points[points.length - 1];
  const area = `${toPath(points)}L${x(t1).toFixed(1)} ${y(0)}L${x(t0).toFixed(1)} ${y(0)}Z`;
  const gridLevels = [10_000, 20_000, 30_000, 40_000].filter((ft) => ft < maxAlt);

  return (
    <figure className="profile">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Altitude profile, ${kind === 'planned' ? 'planned for the whole flight' : 'as observed so far'}`}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1={y(0)} x2="0" y2={y(CEILING_FT)} gradientUnits="userSpaceOnUse">
            {ALTITUDE_STOPS.map(([ft, color]) => (
              <stop key={ft} offset={ft / CEILING_FT} stopColor={color} />
            ))}
          </linearGradient>
        </defs>
        {gridLevels.map((ft) => (
          <g key={ft}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(ft)} y2={y(ft)} className="profile-grid" />
            <text x={PAD.left - 6} y={y(ft) + 3.5} className="profile-axis" textAnchor="end">
              {ft >= 18_000 ? `FL${ft / 100}` : `${ft / 1000}k ft`}
            </text>
          </g>
        ))}
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} className="profile-baseline" />
        <path d={area} className="profile-area" />
        {kind === 'planned' ? (
          <>
            <path d={toPath(past)} stroke={`url(#${gradientId})`} className="profile-line" />
            <path d={toPath(future)} stroke={`url(#${gradientId})`} className="profile-line is-future" />
          </>
        ) : (
          <path d={toPath(points)} stroke={`url(#${gradientId})`} className="profile-line" />
        )}
        {nowPoint && (
          <g>
            <line x1={x(nowPoint.t)} x2={x(nowPoint.t)} y1={PAD.top} y2={y(0)} className="profile-now" />
            <circle cx={x(nowPoint.t)} cy={y(nowPoint.altFt)} r={3.5} className="profile-dot" />
          </g>
        )}
        <text x={PAD.left} y={H - 5} className="profile-axis">
          {kind === 'planned' ? 'Takeoff' : `${formatDuration(-t0)} ago`}
        </text>
        <text x={W - PAD.right} y={H - 5} className="profile-axis" textAnchor="end">
          {kind === 'planned' ? 'Landing' : 'Now'}
        </text>
      </svg>
      <figcaption className="profile-caption">
        {kind === 'planned' ? 'Altitude, whole flight (dashed: still to fly)' : 'Altitude observed since you opened the page'}
      </figcaption>
    </figure>
  );
}

function interpolateAt(points: ProfilePoint[], t: number): ProfilePoint | null {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.t <= t && b.t >= t) {
      const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return { t, altFt: a.altFt + (b.altFt - a.altFt) * f, gsKt: a.gsKt };
    }
  }
  return null;
}
