import type { Mode, Projection } from '../data/store.ts';

export interface UrlState {
  mode: Mode | null;
  flight: string | null;
  hex: string | null;
  projection: Projection | null;
  view: { lat: number; lon: number; zoom: number } | null;
  debug: boolean;
}

/** Reads shareable state: ?flight=UAL1&mode=sim&map=flat&at=34.1,-42.0,5.5 */
export function readUrlState(search = location.search): UrlState {
  const params = new URLSearchParams(search);
  const mode = params.get('mode');
  const map = params.get('map');
  const at = params.get('at')?.split(',').map(Number);
  return {
    mode: mode === 'sim' || mode === 'simulation' ? 'simulation' : mode === 'live' ? 'live' : null,
    flight: params.get('flight')?.trim().toUpperCase() || null,
    hex: params.get('hex')?.trim().toLowerCase() || null,
    projection: map === 'flat' ? 'mercator' : map === 'globe' ? 'globe' : null,
    view:
      at && at.length === 3 && at.every(Number.isFinite) && Math.abs(at[0]) <= 90 && Math.abs(at[1]) <= 180
        ? { lat: at[0], lon: at[1], zoom: Math.min(15, Math.max(1, at[2])) }
        : null,
    debug: params.has('debug'),
  };
}

/** Keeps the address bar in step with the selection without adding history entries. */
export function writeUrlState(state: { flight: string | null; hex: string | null; mode: Mode; projection: Projection }) {
  const params = new URLSearchParams(location.search);
  const set = (key: string, value: string | null) => (value ? params.set(key, value) : params.delete(key));
  set('flight', state.flight);
  set('hex', state.flight ? null : state.hex);
  set('mode', state.mode === 'simulation' ? 'sim' : null);
  set('map', state.projection === 'mercator' ? 'flat' : null);
  params.delete('at');
  const query = params.toString();
  const next = `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
  if (next === `${location.pathname}${location.search}${location.hash}`) return;
  try {
    history.replaceState(null, '', next);
  } catch {
    // Sandboxed frames (embeds, previews) may refuse URL changes; the app works without them.
  }
}
