import { ChartNetwork, Info, Layers, Workflow } from 'lucide-react';
import { formatAge, formatCount, formatUtc } from '../domain/format.ts';
import type { ReferenceData } from '../data/reference.ts';
import { simTimeAt, useApp } from '../data/store.ts';
import { useNow } from '../hooks/useNow.ts';
import { Search } from './Search.tsx';

const PROVIDER_LABEL: Record<string, string> = {
  opensky: 'OpenSky Network',
  'airplanes.live': 'airplanes.live',
  'adsb.lol': 'adsb.lol',
  simulation: 'Simulation',
};

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden>
      <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.4" />
      <path d="M2.5 16h27M16 2.5c4 3.6 6 8.1 6 13.5S20 25.9 16 29.5M16 2.5c-4 3.6-6 8.1-6 13.5s2 9.9 6 13.5" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.1" />
      <path d="M16 6.5c.8 0 1.2 1.1 1.2 2.6v5.4l7.8 4.3v1.4l-7.8-2.2-.1 5.4 3 2.2v.9l-3.6-.7-.5 1.7-.5-1.7-3.6.7v-.9l3-2.2-.1-5.4-7.8 2.2v-1.4l7.8-4.3V9.1c0-1.5.4-2.6 1.2-2.6z" fill="var(--cyan)" />
    </svg>
  );
}

export function StatusPill() {
  const mode = useApp((s) => s.mode);
  const feed = useApp((s) => s.feed);
  const summary = useApp((s) => s.summary);
  const clock = useApp((s) => s.clock);
  const now = useNow(1000);

  let tone: 'live' | 'warn' | 'sim' | 'idle' = 'idle';
  let label = 'Connecting';
  if (mode === 'simulation') {
    tone = 'sim';
    label = 'Simulated';
  } else if (feed.state === 'ok') {
    tone = 'live';
    label = 'Live';
  } else if (feed.state === 'degraded') {
    tone = 'warn';
    label = 'Live, delayed';
  } else if (feed.state === 'error') {
    tone = 'warn';
    label = 'Offline';
  }

  const ageS = feed.dataTime ? now / 1000 - feed.dataTime : null;
  const detail =
    mode === 'simulation'
      ? clock.speed !== 1
        ? `${formatUtc(simTimeAt(clock, now))}, ${clock.speed}× speed`
        : feed.state === 'loading'
          ? 'Building today’s schedule'
          : 'Real routes, modelled positions'
      : feed.state === 'loading'
        ? 'Waiting for the first update'
        : `${PROVIDER_LABEL[feed.provider ?? ''] ?? 'Live feed'}, ${formatAge(ageS)}`;

  return (
    <button
      type="button"
      className={`status-pill tone-${tone}`}
      onClick={() => useApp.getState().togglePanel('pipeline')}
      aria-label={`Data: ${label}. ${detail}. Open the data pipeline panel.`}
    >
      <span className="status-dot" aria-hidden />
      <span className="status-label">{label}</span>
      <span className="status-count">{summary ? `${formatCount(summary.airborne)} airborne` : '—'}</span>
      <span className="status-detail">{detail}</span>
    </button>
  );
}

export function TopBar({ reference }: { reference: ReferenceData | null }) {
  const panel = useApp((s) => s.panel);
  const toggle = useApp((s) => s.togglePanel);
  const filtersActive = useApp((s) => {
    const f = s.filters;
    return f.altMinFt > 0 || f.altMaxFt < 50_000 || f.emergencyOnly || f.showGround || !!f.airline || Object.values(f.classes).some((v) => !v);
  });

  return (
    <header className="topbar">
      <div className="brand">
        <BrandMark />
        <span className="wordmark">FlightTracker</span>
      </div>
      <StatusPill />
      <Search reference={reference} />
      <nav className="tools" aria-label="Tools">
        <button
          type="button"
          className={`tool ${panel === 'filters' ? 'is-on' : ''}`}
          aria-pressed={panel === 'filters'}
          onClick={() => toggle('filters')}
          title="Filters and map layers"
        >
          <Layers size={17} aria-hidden />
          <span className="tool-label">View</span>
          {filtersActive && <span className="tool-badge" aria-label="Filters active" />}
        </button>
        <button
          type="button"
          className={`tool ${panel === 'pipeline' ? 'is-on' : ''}`}
          aria-pressed={panel === 'pipeline'}
          onClick={() => toggle('pipeline')}
          title="Where the data comes from"
        >
          <Workflow size={17} aria-hidden />
          <span className="tool-label">Data</span>
        </button>
        <button
          type="button"
          className={`tool ${panel === 'about' ? 'is-on' : ''}`}
          aria-pressed={panel === 'about'}
          onClick={() => toggle('about')}
          title="About this project"
        >
          <Info size={17} aria-hidden />
          <span className="tool-label">About</span>
        </button>
        <a className="tool" href={`${import.meta.env.BASE_URL}insights.html`} title="Insights: the route network analysed">
          <ChartNetwork size={17} aria-hidden />
          <span className="tool-label">Insights</span>
        </a>
      </nav>
    </header>
  );
}
