import { Check, Crosshair, Link2, X } from 'lucide-react';
import { useState } from 'react';
import {
  formatAge,
  formatAltitude,
  formatClock,
  formatDistanceKm,
  formatDuration,
  formatKmh,
  formatSpeed,
  formatTrack,
  formatVrate,
} from '../domain/format.ts';
import { altitudeColorCss } from '../domain/altitudeColor.ts';
import { describeSun, sunElevation, sunPosition } from '../domain/sun.ts';
import type { ReferenceData } from '../data/reference.ts';
import { describeSelected, type SelectedDetails } from '../data/selection.ts';
import { simTimeAt, useApp } from '../data/store.ts';
import { useNow } from '../hooks/useNow.ts';
import { FlapText } from './FlapText.tsx';
import { ProfileChart } from './ProfileChart.tsx';

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd className="stat-value" style={tone ? { color: tone } : undefined}>
        {value}
      </dd>
      {sub && <dd className="stat-sub">{sub}</dd>}
    </div>
  );
}

function RouteBoard({ d, nowMs }: { d: SelectedDetails; nowMs: number }) {
  const mode = useApp((s) => s.mode);
  const clock = useApp((s) => s.clock);
  const clockNow = mode === 'simulation' ? simTimeAt(clock, nowMs) : nowMs / 1000;
  const { origin, destination, progress, route } = d;

  if (!route || !origin || !destination) {
    return (
      <section className="route route-unknown" aria-label="Route">
        <p>
          {d.callsign
            ? `No route on file for ${d.callsign}. Airlines publish schedules, not transponder callsigns, so not every flight can be matched.`
            : 'This aircraft isn’t broadcasting a callsign, so its route can’t be looked up.'}
        </p>
      </section>
    );
  }

  const confidenceNote =
    route.source === 'simulation'
      ? null
      : route.confidence === 'plausible'
        ? `Route from the callsign database. The aircraft is ${route.offTrackKm ?? 0} km from the direct path, which fits.`
        : `Route on file for ${d.callsign}, but the aircraft is ${route.offTrackKm ?? '?'} km off that path. The callsign may be flying a different route today.`;

  const fraction = progress?.fraction ?? 0;
  const stops = route.airports.length > 2 ? route.airports.map((a) => ('unresolved' in a ? a.code : a.iata || a.code)) : null;

  return (
    <section className="route" aria-label="Route">
      <div className="route-ends">
        <div className="route-end">
          <FlapText className="route-code" text={origin.iata || origin.code} />
          <span className="route-city">{origin.city || origin.name}</span>
        </div>
        <div className="route-end is-dest">
          <FlapText className="route-code" text={destination.iata || destination.code} />
          <span className="route-city">{destination.city || destination.name}</span>
        </div>
      </div>
      <div
        className={`route-track ${route.confidence === 'unlikely' ? 'is-doubtful' : ''}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
        aria-label="Flight progress"
      >
        <div className="route-flown" style={{ width: `${fraction * 100}%` }} />
        <svg className="route-plane" style={{ left: `${fraction * 100}%` }} viewBox="0 0 64 64" aria-hidden>
          <path d="M32 3C34.2 3 35.2 6 35.2 10L35.2 24 60 37 60 40.5 35.2 34.5 35 50 44 56.5 44 59 33.4 57 32 61 30.6 57 20 59 20 56.5 29 50 28.8 34.5 4 40.5 4 37 28.8 24 28.8 10C28.8 6 29.8 3 32 3Z" />
        </svg>
      </div>
      {progress && (
        <dl className="route-facts">
          <div>
            <dt>{progress.departedAt ? (progress.departedAt <= clockNow ? 'Departed' : 'Departs') : 'Flown'}</dt>
            <dd>{progress.departedAt ? formatClock(progress.departedAt) : formatDistanceKm(progress.flownKm)}</dd>
          </div>
          <div className="is-center">
            <dt>Remaining</dt>
            <dd>{formatDistanceKm(progress.remainingKm)}</dd>
          </div>
          <div className="is-right">
            <dt>{progress.arrivalEstimated ? 'Arrival, est.' : progress.arrivalAt && progress.arrivalAt < clockNow ? 'Landed' : 'Arrives'}</dt>
            <dd>
              {progress.arrivalAt ? formatClock(progress.arrivalAt) : '—'}
              {progress.arrivalAt && progress.arrivalAt > clockNow && (
                <span className="route-in"> in {formatDuration(progress.arrivalAt - clockNow)}</span>
              )}
            </dd>
          </div>
        </dl>
      )}
      {stops && <p className="route-stops">Multi-stop flight: {stops.join(', ')}</p>}
      {confidenceNote && <p className={`route-note ${route.confidence === 'unlikely' ? 'is-warn' : ''}`}>{confidenceNote}</p>}
    </section>
  );
}

export function FlightPanel({ reference }: { reference: ReferenceData | null }) {
  const selectedId = useApp((s) => s.selectedId);
  const follow = useApp((s) => s.follow);
  const selectedRoute = useApp((s) => s.selectedRoute);
  const mode = useApp((s) => s.mode);
  const clock = useApp((s) => s.clock);
  const now = useNow(500);
  const [copiedFor, setCopiedFor] = useState<string | null>(null);
  const copied = copiedFor !== null && copiedFor === selectedId;

  if (!selectedId) return null;
  void selectedRoute;
  const d = describeSelected(selectedId, reference);

  if (!d) {
    return (
      <aside className="flight-panel" aria-label="Selected aircraft">
        <div className="fp-head">
          <p className="fp-lost">This aircraft is no longer in the feed. It may have landed or flown out of coverage.</p>
          <button className="icon-btn" type="button" onClick={() => useApp.getState().select(null)} aria-label="Close">
            <X size={18} />
          </button>
        </div>
      </aside>
    );
  }

  const share = async () => {
    const url = new URL(location.href);
    url.search = '';
    if (d.callsign) url.searchParams.set('flight', d.callsign);
    else if (d.hex) url.searchParams.set('hex', d.hex);
    if (d.simulated) url.searchParams.set('mode', 'sim');
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedFor(selectedId);
      window.setTimeout(() => setCopiedFor(null), 1800);
    } catch {
      useApp.getState().toast(`Copy this link: ${url.toString()}`);
    }
  };

  const title = d.callsign ?? d.reg ?? d.hex?.toUpperCase() ?? 'Unknown';
  const airlineLine = d.airline?.name ?? d.operator ?? (d.country ? `Registered in ${d.country}` : d.simulated ? 'Simulated flight' : 'Operator unknown');

  return (
    <aside className="flight-panel" aria-label={`Flight ${title}`}>
      <div className="fp-head">
        <div className="fp-ident">
          <h2 className="fp-callsign">
            <FlapText text={title} />
          </h2>
          <p className="fp-airline">
            {airlineLine}
            {d.flightNumber && <span className="fp-flightno">{d.flightNumber}</span>}
          </p>
        </div>
        <div className="fp-actions">
          <button
            type="button"
            className={`icon-btn ${follow ? 'is-on' : ''}`}
            aria-pressed={follow}
            onClick={() => useApp.getState().set({ follow: !follow })}
            title={follow ? 'Stop following (F)' : 'Follow this aircraft (F)'}
            aria-label={follow ? 'Stop following' : 'Follow this aircraft'}
          >
            <Crosshair size={17} />
          </button>
          <button type="button" className="icon-btn" onClick={share} title="Copy a link to this flight" aria-label="Copy a link to this flight">
            {copied ? <Check size={17} /> : <Link2 size={17} />}
          </button>
          <button type="button" className="icon-btn" onClick={() => useApp.getState().select(null)} title="Close (Esc)" aria-label="Close">
            <X size={18} />
          </button>
        </div>
      </div>

      {d.emergency && (
        <p className="fp-emergency" role="alert">
          Squawking {d.squawk}: {d.emergency.toLowerCase()}
        </p>
      )}

      <div className="fp-body">
        <RouteBoard d={d} nowMs={now} />

        <dl className="stats">
          <Stat label="Altitude" value={formatAltitude(d.altFt, d.onGround)} sub={d.onGround ? undefined : d.phase} tone={altitudeColorCss(d.altFt, d.onGround)} />
          <Stat label="Ground speed" value={formatSpeed(d.gsKt)} sub={formatKmh(d.gsKt)} />
          <Stat label="Vertical rate" value={formatVrate(d.vrateFpm)} />
          <Stat label="Track" value={formatTrack(d.trackDeg)} />
        </dl>

        {d.profile && <ProfileChart points={d.profile.points} kind={d.profile.kind} />}

        <section className="fp-aircraft" aria-label="Aircraft">
          <h3>Aircraft</h3>
          <dl className="facts">
            <div>
              <dt>Type</dt>
              <dd>{d.typeName ?? (d.categoryLabel ? `${d.categoryLabel} (type not reported)` : 'Not reported')}</dd>
            </div>
            {d.typeCode && (
              <div>
                <dt>ICAO type</dt>
                <dd>{d.typeCode}</dd>
              </div>
            )}
            <div>
              <dt>Registration</dt>
              <dd>{d.reg ?? (d.simulated ? 'Not modelled' : 'Not reported')}</dd>
            </div>
            <div>
              <dt>Transponder</dt>
              <dd>{d.hex ? d.hex.toUpperCase() : d.simulated ? 'Not modelled' : '—'}</dd>
            </div>
            {d.squawk && !d.emergency && (
              <div>
                <dt>Squawk</dt>
                <dd>{d.squawk}</dd>
              </div>
            )}
            {d.country && (
              <div>
                <dt>Registered in</dt>
                <dd>{d.country}</dd>
              </div>
            )}
            <div>
              <dt>Position</dt>
              <dd>
                {d.lat.toFixed(3)}, {d.lon.toFixed(3)}
              </dd>
            </div>
            <div>
              <dt>Sunlight</dt>
              <dd>{describeSun(sunElevation(d.lat, d.lon, sunPosition((mode === 'simulation' ? simTimeAt(clock, now) : now / 1000) * 1000)))}</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>
                {d.sourceLabel}
                {d.positionAgeS !== null && `, ${formatAge(d.positionAgeS)}`}
              </dd>
            </div>
          </dl>
        </section>

        <p className="fp-provenance">
          {d.simulated
            ? 'Simulated: the callsign, route and aircraft type come from real airline data; the position is modelled from a deterministic schedule.'
            : 'Live: positions are broadcast by the aircraft (ADS-B) and relayed by volunteer receivers. Between reports the map extrapolates along the last known track.'}
        </p>
      </div>
    </aside>
  );
}
