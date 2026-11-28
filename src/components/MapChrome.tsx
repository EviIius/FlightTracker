import { Compass, FastForward, Minus, Plus, RotateCcw } from 'lucide-react';
import { useEffect } from 'react';
import { altitudeGradientCss } from '../domain/altitudeColor.ts';
import { formatAltitude, formatClock, formatCount, formatUtc } from '../domain/format.ts';
import { setMode, simulation } from '../data/feed.ts';
import { simTimeAt, useApp } from '../data/store.ts';
import { traffic } from '../data/traffic.ts';
import { useNow } from '../hooks/useNow.ts';
import { mapControl } from '../map/mapControl.ts';

export function ProjectionToggle() {
  const projection = useApp((s) => s.projection);
  return (
    <div className="segmented segmented-dock" role="radiogroup" aria-label="Map projection">
      <button type="button" role="radio" aria-checked={projection === 'globe'} className={projection === 'globe' ? 'is-on' : ''} onClick={() => useApp.getState().set({ projection: 'globe' })}>
        Globe
      </button>
      <button type="button" role="radio" aria-checked={projection === 'mercator'} className={projection === 'mercator' ? 'is-on' : ''} onClick={() => useApp.getState().set({ projection: 'mercator' })}>
        Flat
      </button>
    </div>
  );
}

export function MapControls() {
  return (
    <div className="map-controls">
      <div className="control-stack">
        <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => mapControl.zoomBy(1)}>
          <Plus size={17} />
        </button>
        <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => mapControl.zoomBy(-1)}>
          <Minus size={17} />
        </button>
        <button type="button" className="icon-btn" aria-label="Reset bearing to north" onClick={() => mapControl.resetNorth()}>
          <Compass size={17} />
        </button>
      </div>
    </div>
  );
}

const SPEEDS = [1, 60, 600];

export function TimeControls() {
  const mode = useApp((s) => s.mode);
  const clock = useApp((s) => s.clock);
  const nowMs = useNow(clock.speed > 1 ? 250 : 1000);
  if (mode !== 'simulation') return null;
  const t = simTimeAt(clock, nowMs);
  const offsetMin = Math.round((t - nowMs / 1000) / 60);

  return (
    <div className="time-controls" role="group" aria-label="Simulation clock">
      <div className="time-readout">
        <span className="time-local">{formatClock(t)}</span>
        <span className="time-utc">{formatUtc(t)}</span>
      </div>
      <div className="segmented segmented-compact" role="radiogroup" aria-label="Playback speed">
        {SPEEDS.map((speed) => (
          <button
            key={speed}
            type="button"
            role="radio"
            aria-checked={clock.speed === speed}
            className={clock.speed === speed ? 'is-on' : ''}
            onClick={() => simulation.setClock(speed, null)}
            title={speed === 1 ? 'Real time' : `${speed}× faster than real time`}
          >
            {speed === 1 ? '1×' : (
              <>
                <FastForward size={12} aria-hidden /> {speed}×
              </>
            )}
          </button>
        ))}
      </div>
      {(Math.abs(offsetMin) >= 1 || clock.speed !== 1) && (
        <button type="button" className="icon-btn" title="Back to the current time" aria-label="Back to the current time" onClick={() => simulation.setClock(1, Date.now() / 1000)}>
          <RotateCcw size={15} />
        </button>
      )}
    </div>
  );
}

export function Legend() {
  return (
    <div className="legend" aria-label="Altitude colors">
      <span className="legend-title">Altitude</span>
      <span className="legend-ramp" style={{ background: altitudeGradientCss() }} aria-hidden />
      <span className="legend-ticks" aria-hidden>
        {[0, 10_000, 20_000, 30_000, 40_000].map((ft) => (
          <span key={ft} style={{ left: `${(ft / 45_000) * 100}%` }}>
            {ft === 0 ? '0' : `${ft / 1000}k`}
          </span>
        ))}
        <span className="legend-unit">ft</span>
      </span>
    </div>
  );
}

export function HoverCard() {
  const hoveredId = useApp((s) => s.hoveredId);
  const point = useApp((s) => s.hoverPoint);
  const selectedId = useApp((s) => s.selectedId);
  if (!hoveredId || !point || hoveredId === selectedId) return null;
  const i = traffic.get(hoveredId);
  if (i < 0) return null;
  const ground = (traffic.flags[i] & 1) !== 0;
  const alt = traffic.alt[i];
  return (
    <div className="hover-card" style={{ transform: `translate(${point[0] + 14}px, ${point[1] + 14}px)` }} role="tooltip">
      <strong>{traffic.callsign[i] ?? traffic.reg[i] ?? traffic.hex[i]?.toUpperCase() ?? 'Unknown'}</strong>
      <span>
        {[traffic.type[i], formatAltitude(alt === alt ? alt : null, ground)].filter(Boolean).join('  ')}
      </span>
    </div>
  );
}

export function FallbackBanner() {
  const mode = useApp((s) => s.mode);
  const reason = useApp((s) => s.fallbackReason);
  const dismissed = useApp((s) => s.bannerDismissed);
  if (mode !== 'simulation' || !reason || dismissed) return null;
  return (
    <div className="banner" role="status">
      <p>
        <strong>Showing simulated traffic.</strong> Live data didn’t load ({reason}).
      </p>
      <button type="button" className="btn" onClick={() => setMode('live')}>
        Try live again
      </button>
      <button type="button" className="btn btn-quiet" onClick={() => useApp.getState().set({ bannerDismissed: true })}>
        Dismiss
      </button>
    </div>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <ToastItem key={t.id} id={t.id} tone={t.tone} text={t.text} />
      ))}
    </div>
  );
}

function ToastItem({ id, tone, text }: { id: number; tone: string; text: string }) {
  useEffect(() => {
    const timer = window.setTimeout(() => useApp.getState().dismissToast(id), 5200);
    return () => window.clearTimeout(timer);
  }, [id]);
  return <div className={`toast toast-${tone}`}>{text}</div>;
}

export function EmptyState() {
  const total = useApp((s) => s.summary?.total ?? 0);
  const visible = useApp((s) => s.visibleCount);
  const feedState = useApp((s) => s.feed.state);
  if (feedState === 'loading' || total === 0 || visible > 0) return null;
  return (
    <div className="empty" role="status">
      <p>No aircraft match your filters ({formatCount(total)} hidden).</p>
      <button type="button" className="btn" onClick={() => useApp.getState().set({ panel: 'filters' })}>
        Adjust filters
      </button>
    </div>
  );
}
