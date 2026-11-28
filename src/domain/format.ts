const nf = new Intl.NumberFormat('en-US');

export const formatCount = (n: number) => nf.format(Math.round(n));

/** Altitude the way pilots say it: flight levels above 18,000 ft, feet below. */
export function formatAltitude(ft: number | null | undefined, onGround = false): string {
  if (onGround) return 'On ground';
  if (ft === null || ft === undefined || !Number.isFinite(ft)) return '—';
  if (ft >= 18_000) return `FL${String(Math.round(ft / 100)).padStart(3, '0')}`;
  return `${nf.format(Math.round(ft / 25) * 25)} ft`;
}

export function formatFeet(ft: number | null | undefined): string {
  if (ft === null || ft === undefined || !Number.isFinite(ft)) return '—';
  return `${nf.format(Math.round(ft / 10) * 10)} ft`;
}

export function formatSpeed(kt: number | null | undefined): string {
  if (kt === null || kt === undefined || !Number.isFinite(kt)) return '—';
  return `${nf.format(Math.round(kt))} kt`;
}

export function formatKmh(kt: number | null | undefined): string {
  if (kt === null || kt === undefined || !Number.isFinite(kt)) return '';
  return `${nf.format(Math.round(kt * 1.852))} km/h`;
}

export function formatVrate(fpm: number | null | undefined): string {
  if (fpm === null || fpm === undefined || !Number.isFinite(fpm)) return '—';
  if (Math.abs(fpm) < 150) return 'Level';
  const rounded = Math.round(fpm / 50) * 50;
  return `${rounded > 0 ? '+' : '−'}${nf.format(Math.abs(rounded))} ft/min`;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function compassPoint(deg: number): string {
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export function formatTrack(deg: number | null | undefined): string {
  if (deg === null || deg === undefined || !Number.isFinite(deg)) return '—';
  const d = Math.round(((deg % 360) + 360) % 360);
  return `${String(d === 0 ? 360 : d).padStart(3, '0')}° ${compassPoint(d)}`;
}

export function formatDistanceKm(km: number | null | undefined): string {
  if (km === null || km === undefined || !Number.isFinite(km)) return '—';
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${nf.format(Math.round(km))} km`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—';
  const totalMinutes = Math.round(seconds / 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
}

export function formatAge(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  if (seconds < 5) return 'just now';
  if (seconds < 90) return `${Math.round(seconds)} s ago`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;
  return `${Math.round(seconds / 3600)} h ago`;
}

/** Clock time in the viewer's time zone, e.g. "14:05". */
export function formatClock(epochS: number, timeZone?: string): string {
  return new Date(epochS * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false, timeZone });
}

export function formatUtc(epochS: number): string {
  return `${formatClock(epochS, 'UTC')} UTC`;
}

export function formatPercent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}
