import { altitudeColorCss } from '../domain/altitudeColor.ts';
import { formatAge, formatCount, formatPercent } from '../domain/format.ts';
import { setMode } from '../data/feed.ts';
import type { ReferenceData } from '../data/reference.ts';
import { useApp } from '../data/store.ts';
import { useNow } from '../hooks/useNow.ts';
import { Panel } from './Panel.tsx';

function Stage({ step, title, children, state }: { step: number; title: string; children: React.ReactNode; state?: 'ok' | 'warn' | 'idle' }) {
  return (
    <li className={`stage stage-${state ?? 'ok'}`}>
      <span className="stage-step" aria-hidden>
        {step}
      </span>
      <div className="stage-body">
        <h3>{title}</h3>
        {children}
      </div>
    </li>
  );
}

function Coverage({ label, value }: { label: string; value: number }) {
  return (
    <div className="coverage">
      <span className="coverage-label">{label}</span>
      <span className="coverage-bar" aria-hidden>
        <span style={{ width: `${Math.round(value * 100)}%` }} />
      </span>
      <span className="coverage-value">{formatPercent(value)}</span>
    </div>
  );
}

const formatEvery = (seconds: number) => (seconds < 120 ? `${Math.max(1, Math.round(seconds))} s` : `${Math.round(seconds / 60)} min`);

const CACHE_TEXT = { hit: 'served from cache', miss: 'fetched fresh', stale: 'stale copy while refreshing' };

export function DataPanel({ reference }: { reference: ReferenceData | null }) {
  const mode = useApp((s) => s.mode);
  const liveAvailable = useApp((s) => s.liveAvailable);
  const fallbackReason = useApp((s) => s.fallbackReason);
  const feed = useApp((s) => s.feed);
  const summary = useApp((s) => s.summary);
  const now = useNow(1000) / 1000;
  const sim = reference?.meta.report.simulation;
  const publish = reference?.meta.report.publish;
  const routes = reference?.meta.report.routes;
  const g = feed.global;
  const maxBand = Math.max(1, ...(summary?.altitudeBands ?? [1]));

  return (
    <Panel title="Data pipeline" className="panel-data">
      <div className="segmented" role="radiogroup" aria-label="Data source">
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'live'}
          className={mode === 'live' ? 'is-on' : ''}
          disabled={!liveAvailable}
          onClick={() => setMode('live')}
        >
          Live
        </button>
        <button type="button" role="radio" aria-checked={mode === 'simulation'} className={mode === 'simulation' ? 'is-on' : ''} onClick={() => setMode('simulation')}>
          Simulation
        </button>
      </div>
      <p className="panel-lede">
        {mode === 'live'
          ? 'Real aircraft positions from ADS-B receivers, refreshed on a schedule that fits the free data quotas.'
          : 'A model of a full day of real airline flights. It needs no server and every visitor sees the same sky.'}
        {!liveAvailable && ' Live data isn’t enabled on this deployment.'}
      </p>
      {fallbackReason && mode === 'simulation' && (
        <div className="notice notice-warn">
          <p>Live data didn’t load: {fallbackReason}.</p>
          <button type="button" className="btn" onClick={() => setMode('live')}>
            Try live again
          </button>
        </div>
      )}

      <ol className="pipeline">
        {mode === 'live' ? (
          <>
            <Stage step={1} title="Sources" state={feed.state === 'error' ? 'warn' : 'ok'}>
              <p>
                OpenSky Network for the whole world{g ? `, refreshed about every ${formatEvery(g.intervalS ?? (g.refreshInS ?? 0) + (now - g.fetchedAt))}` : ''}.
                {feed.regionActive
                  ? ` Zoomed in, so ${feed.region?.provider ?? 'a regional feed'} also updates this area every 15 s with registrations and types.`
                  : ' Zoom in past country level to add a faster regional feed with registrations and types.'}
              </p>
            </Stage>
            <Stage step={2} title="API server" state={g?.upstreamError ? 'warn' : 'ok'}>
              {g ? (
                <p>
                  Last answer was {CACHE_TEXT[g.cache]}. Upstream data is {formatAge(now - g.dataTime)}
                  {g.upstreamMs !== null ? `; OpenSky replied in ${formatCount(g.upstreamMs)} ms` : ''}
                  {g.quotaRemaining !== null ? `; ${formatCount(g.quotaRemaining)} credits left today` : ''}. One upstream call serves every visitor.
                  {g.upstreamError ? ` The latest refresh failed (${g.upstreamError}), so this is the last good copy.` : ''}
                </p>
              ) : (
                <p>Waiting for the first response.</p>
              )}
            </Stage>
            <Stage step={3} title="Normalize and validate">
              <p>
                {g
                  ? `${formatCount(g.rejected)} records dropped for missing or out-of-date positions. Units converted to feet, knots and ft/min.`
                  : 'Raw state vectors become one schema, whatever the provider.'}
              </p>
            </Stage>
            <Stage step={4} title="Enrich">
              <p>
                Routes come from a {routes ? formatCount(Number(routes.kept)) : '630k'}-entry callsign database and are checked against the
                aircraft’s position before they’re shown.
              </p>
            </Stage>
            <Stage step={5} title="Render">
              <p>
                {formatCount(summary?.total ?? 0)} aircraft drawn on the GPU and moved along their last known track between updates.
              </p>
            </Stage>
          </>
        ) : (
          <>
            <Stage step={1} title="Reference data">
              <p>
                {sim ? formatCount(Number(sim.dailyFlights)) : '—'} daily flights from {sim ? formatCount(Number(sim.operators)) : '—'} operators,{' '}
                {publish ? formatCount(Number(publish.airports)) : '—'} airports. Built from public-domain datasets by a reproducible script.
              </p>
            </Stage>
            <Stage step={2} title="Schedule" state={feed.sim ? 'ok' : 'idle'}>
              <p>
                {feed.sim
                  ? `Built in a background thread in ${formatCount(feed.sim.loadMs)} ms: ${formatCount(feed.sim.legs)} flight legs with departures banked by local time.`
                  : 'Building in a background thread…'}
              </p>
            </Stage>
            <Stage step={3} title="Flight physics">
              <p>Climb, cruise and descent profiles per aircraft type, along great-circle routes, with cruise levels set by distance and direction.</p>
            </Stage>
            <Stage step={4} title="Tick" state={feed.sim ? 'ok' : 'idle'}>
              <p>
                {feed.sim ? `${formatCount(summary?.total ?? 0)} active aircraft computed in ${feed.sim.computeMs} ms, every second.` : 'Starting…'}
              </p>
            </Stage>
            <Stage step={5} title="Render">
              <p>Drawn on the GPU and moved smoothly between ticks.</p>
            </Stage>
          </>
        )}
      </ol>

      {summary && summary.total > 0 && (
        <>
          <h3 className="panel-subhead">Field completeness</h3>
          <div className="coverage-list">
            <Coverage label="Callsign" value={summary.fieldCoverage.callsign} />
            <Coverage label="Altitude" value={summary.fieldCoverage.altitude} />
            <Coverage label="Speed" value={summary.fieldCoverage.speed} />
            <Coverage label="Track" value={summary.fieldCoverage.track} />
            <Coverage label="Aircraft type" value={summary.fieldCoverage.type} />
          </div>
          {summary.medianAgeS !== null && <p className="panel-note">Median position age: {formatAge(summary.medianAgeS).replace(' ago', '')}.</p>}

          <h3 className="panel-subhead">Altitude distribution</h3>
          <div className="histogram" role="img" aria-label="Number of airborne aircraft per 5,000 ft band">
            {summary.altitudeBands.map((count, band) => (
              <div key={band} className="histogram-col" title={`${band * 5}k–${band * 5 + 5}k ft: ${formatCount(count)}`}>
                <span style={{ height: `${(count / maxBand) * 100}%`, background: altitudeColorCss(band * 5000 + 2500) }} />
              </div>
            ))}
          </div>
          <div className="histogram-axis" aria-hidden>
            <span>0</span>
            <span>20k</span>
            <span>45k+ ft</span>
          </div>
        </>
      )}
    </Panel>
  );
}
