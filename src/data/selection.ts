import { useEffect } from 'react';
import { haversineKm } from '../../shared/geo.ts';
import { CATEGORY_LABELS, EMERGENCY_SQUAWKS } from '../../shared/units.ts';
import { iconClassFor, type IconClass } from '../domain/aircraftClass.ts';
import { legProfile, legTimes, PHASE_LABELS, sampleLeg, secondsIntoLeg, type Phase } from '../sim/engine.ts';
import type { Profile } from '../sim/profile.ts';
import { simulation } from './feed.ts';
import { airlineForCallsign, describeType, flightNumberFor, type Airline, type Airport, type ReferenceData } from './reference.ts';
import { matchRoute, type RouteMatch } from './routes.ts';
import { simNow, useApp } from './store.ts';
import { FLAG_GROUND, ICON_CLASSES, traffic } from './traffic.ts';

export interface ProfilePoint {
  /** Seconds relative to "now" (negative = past). */
  t: number;
  altFt: number;
  gsKt: number;
}

export interface SelectedDetails {
  id: string;
  simulated: boolean;
  callsign: string | null;
  flightNumber: string | null;
  airline: Airline | null;
  operator: string | null;
  reg: string | null;
  hex: string | null;
  typeCode: string | null;
  typeName: string | null;
  iconClass: IconClass;
  categoryLabel: string | null;
  country: string | null;
  lat: number;
  lon: number;
  altFt: number | null;
  gsKt: number | null;
  trackDeg: number | null;
  vrateFpm: number | null;
  onGround: boolean;
  squawk: string | null;
  emergency: string | null;
  phase: string;
  positionAgeS: number | null;
  sourceLabel: string;
  route: RouteMatch | null;
  origin: Airport | null;
  destination: Airport | null;
  progress: {
    flownKm: number;
    remainingKm: number;
    fraction: number;
    departedAt: number | null;
    arrivalAt: number | null;
    arrivalEstimated: boolean;
  } | null;
  profile: { points: ProfilePoint[]; kind: 'planned' | 'observed' } | null;
}

const SOURCE_LABELS: Record<string, string> = {
  adsb: 'ADS-B',
  mlat: 'Multilateration',
  'mode-s': 'Mode S',
  asterix: 'Radar (ASTERIX)',
  flarm: 'FLARM',
  'tis-b': 'TIS-B',
  sim: 'Simulation',
  other: 'Other',
};

const profileCache = new Map<number, { profile: Profile; samples: ReturnType<typeof sampleLeg> }>();

function simLegData(leg: number) {
  const table = simulation.table!;
  let cached = profileCache.get(leg);
  if (!cached) {
    const ref = referenceCache;
    if (!ref) return null;
    const profile = legProfile(table, leg);
    cached = { profile, samples: sampleLeg(table, ref.airportColumns, leg, profile, 120) };
    if (profileCache.size > 50) profileCache.clear();
    profileCache.set(leg, cached);
  }
  return cached;
}

let referenceCache: ReferenceData | null = null;

/** Airports of a simulated flight (all stops) as a RouteMatch, exact by construction. */
function simRoute(leg: number, ref: ReferenceData, callsign: string): RouteMatch | null {
  const table = simulation.table;
  if (!table) return null;
  const first = leg - table.legNo[leg];
  const airports: Airport[] = [ref.airports[table.from[first]]];
  for (let k = 0; k < table.legCount[leg]; k++) airports.push(ref.airports[table.to[first + k]]);
  return { callsign, airports, legIndex: table.legNo[leg], confidence: 'confirmed', offTrackKm: 0, source: 'simulation' };
}

/** Keeps `selectedRoute` in the store in step with the selected aircraft. */
export function useSelectedRoute(ref: ReferenceData | null) {
  const selectedId = useApp((s) => s.selectedId);
  const simReady = useApp((s) => s.simReady);
  useEffect(() => {
    referenceCache = ref;
    if (!selectedId || !ref) return;
    const i = traffic.get(selectedId);
    if (i < 0) return;
    const callsign = traffic.callsign[i];
    const leg = traffic.leg[i];
    if (leg >= 0) {
      if (simReady) useApp.getState().set({ selectedRoute: callsign ? simRoute(leg, ref, callsign) : null });
      return;
    }
    let cancelled = false;
    void matchRoute(ref, callsign, traffic.lat[i], traffic.lon[i]).then((route) => {
      if (!cancelled && useApp.getState().selectedId === selectedId) useApp.getState().set({ selectedRoute: route });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId, ref, simReady]);
}

const isAirport = (a: RouteMatch['airports'][number] | undefined): a is Airport => !!a && !('unresolved' in a);

export function describeSelected(id: string, ref: ReferenceData | null): SelectedDetails | null {
  const i = traffic.get(id);
  if (i < 0) return null;
  const leg = traffic.leg[i];
  const simulated = leg >= 0;
  const callsign = traffic.callsign[i];
  const typeCode = traffic.type[i];
  const onGround = (traffic.flags[i] & FLAG_GROUND) !== 0;
  const num = (v: number) => (v === v ? v : null);
  const route = useApp.getState().selectedRoute;
  const stops = route?.airports ?? [];
  const origin = route && isAirport(stops[route.legIndex]) ? (stops[route.legIndex] as Airport) : null;
  const destination = route && isAirport(stops[route.legIndex + 1]) ? (stops[route.legIndex + 1] as Airport) : null;
  const typeInfo = typeCode && ref ? ref.types.get(typeCode) : undefined;
  const squawk = traffic.squawk[i];
  const lat = traffic.dispLat[i] || traffic.lat[i];
  const lon = traffic.dispLon[i] || traffic.lon[i];

  const details: SelectedDetails = {
    id,
    simulated,
    callsign,
    flightNumber: ref ? flightNumberFor(ref, callsign) : null,
    airline: ref ? airlineForCallsign(ref, callsign) : null,
    operator: traffic.operator[i],
    reg: traffic.reg[i],
    hex: traffic.hex[i],
    typeCode,
    typeName: ref ? describeType(ref, typeCode) : typeCode,
    iconClass: ICON_CLASSES[traffic.icon[i]] ?? iconClassFor(typeCode, traffic.category[i], typeInfo),
    categoryLabel: traffic.category[i] ? (CATEGORY_LABELS[traffic.category[i]!] ?? null) : null,
    country: traffic.country[i],
    lat,
    lon,
    altFt: num(traffic.alt[i]),
    gsKt: num(traffic.gs[i]),
    trackDeg: num(traffic.trk[i]),
    vrateFpm: num(traffic.vr[i]),
    onGround,
    squawk,
    emergency: squawk ? (EMERGENCY_SQUAWKS[squawk] ?? null) : null,
    phase: PHASE_LABELS[traffic.phase[i] as Phase] ?? 'Unknown',
    positionAgeS: simulated ? null : Math.max(0, Date.now() / 1000 - traffic.time[i]),
    sourceLabel: SOURCE_LABELS[traffic.source[i] ?? 'other'] ?? 'Unknown',
    route,
    origin,
    destination,
    progress: null,
    profile: null,
  };

  if (simulated && simulation.table && ref) {
    const data = simLegData(leg);
    if (data) {
      const now = simNow();
      const total = simulation.table.distanceKm[leg];
      const tau = secondsIntoLeg(simulation.table, leg, now);
      const times = legTimes(simulation.table, leg, now, data.profile);
      const airborne = tau - simulation.table.taxiOutSec[leg];
      const fraction = Math.max(0, Math.min(1, airborne / data.profile.airborneSec));
      const flownKm = onGround && airborne > 0 ? total : Math.max(0, total * fractionAlong(data.samples, airborne));
      details.progress = {
        flownKm,
        remainingKm: Math.max(0, total - flownKm),
        fraction: onGround && airborne > 0 ? 1 : fraction,
        departedAt: times.takeoff,
        arrivalAt: times.landing,
        arrivalEstimated: false,
      };
      details.profile = {
        kind: 'planned',
        points: data.samples.map((p) => ({ t: p.t - Math.max(0, airborne), altFt: p.altFt, gsKt: p.gsKt })),
      };
    }
  } else {
    if (origin && destination && route?.confidence !== 'unlikely') {
      const flownKm = haversineKm(origin.lat, origin.lon, lat, lon);
      const remainingKm = haversineKm(lat, lon, destination.lat, destination.lon);
      const gs = details.gsKt;
      details.progress = {
        flownKm,
        remainingKm,
        fraction: flownKm / Math.max(1, flownKm + remainingKm),
        departedAt: null,
        arrivalAt: gs && gs > 60 && !onGround ? Date.now() / 1000 + (remainingKm / (gs * 1.852)) * 3600 : null,
        arrivalEstimated: true,
      };
    }
    const trail = traffic.trails.get(id);
    if (trail && trail.length >= 8) {
      const now = Date.now() / 1000;
      const points: ProfilePoint[] = [];
      for (let k = 0; k + 3 < trail.length; k += 4) {
        if (trail[k + 2] === trail[k + 2]) points.push({ t: trail[k + 3] - now, altFt: trail[k + 2], gsKt: NaN });
      }
      if (points.length >= 2) details.profile = { kind: 'observed', points };
    }
  }
  return details;
}

function fractionAlong(samples: ReturnType<typeof sampleLeg>, airborneS: number): number {
  if (airborneS <= 0) return 0;
  const last = samples[samples.length - 1];
  if (airborneS >= last.t) return 1;
  // Distance along the leg isn't stored per sample; approximate with arc length of the sampled path.
  let total = 0;
  let flown = 0;
  for (let k = 1; k < samples.length; k++) {
    const d = haversineKm(samples[k - 1].lat, samples[k - 1].lon, samples[k].lat, samples[k].lon);
    total += d;
    if (samples[k].t <= airborneS) flown += d;
    else if (samples[k - 1].t < airborneS) flown += d * ((airborneS - samples[k - 1].t) / (samples[k].t - samples[k - 1].t));
  }
  return total > 0 ? flown / total : 0;
}

/** Locates an aircraft by callsign (used for shared links and search). */
export function findByCallsign(callsign: string): string | null {
  const target = callsign.trim().toUpperCase();
  for (let i = 0; i < traffic.count; i++) if (traffic.callsign[i] === target) return traffic.ids[i];
  return null;
}

export const isSimulatedId = (id: string) => id.startsWith('sim-');
