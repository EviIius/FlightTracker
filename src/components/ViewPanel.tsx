import { X } from 'lucide-react';
import type { IconClass } from '../domain/aircraftClass.ts';
import { altitudeGradientCss } from '../domain/altitudeColor.ts';
import { formatAltitude } from '../domain/format.ts';
import type { ReferenceData } from '../data/reference.ts';
import { ALL_CLASSES, DEFAULT_FILTERS, useApp } from '../data/store.ts';
import { Panel, Toggle } from './Panel.tsx';

const CLASS_LABELS: [IconClass, string][] = [
  ['narrow', 'Narrow-body jets'],
  ['wide', 'Wide-body jets'],
  ['jumbo', 'Four-engine jets'],
  ['regional', 'Regional jets'],
  ['turboprop', 'Turboprops'],
  ['bizjet', 'Business jets'],
  ['light', 'Light aircraft'],
  ['heli', 'Helicopters'],
];

const STEP = 1000;

export function ViewPanel({ reference }: { reference: ReferenceData | null }) {
  const filters = useApp((s) => s.filters);
  const layers = useApp((s) => s.layers);
  const visible = useApp((s) => s.visibleCount);
  const summary = useApp((s) => s.summary);
  const mode = useApp((s) => s.mode);
  const { setFilters, toggleLayer } = useApp.getState();
  const airlineName = filters.airline ? (reference?.airlines.get(filters.airline)?.name ?? filters.airline) : null;
  const altitudeLabel =
    filters.altMinFt === 0 && filters.altMaxFt >= 50_000
      ? 'All altitudes'
      : `${filters.altMinFt === 0 ? 'Surface' : formatAltitude(filters.altMinFt)} to ${
          filters.altMaxFt >= 50_000 ? 'the top' : formatAltitude(filters.altMaxFt)
        }`;

  return (
    <Panel title="View" className="panel-view">
      <p className="panel-lede">
        Showing <strong>{visible.toLocaleString('en-US')}</strong> of {(summary?.total ?? 0).toLocaleString('en-US')} aircraft.
      </p>

      {airlineName && (
        <div className="chip-row">
          <span className="chip">
            {airlineName} only
            <button type="button" aria-label={`Show all airlines, not just ${airlineName}`} onClick={() => setFilters({ airline: null })}>
              <X size={13} />
            </button>
          </span>
        </div>
      )}

      <fieldset className="field">
        <legend>Altitude</legend>
        <div className="range-readout">{altitudeLabel}</div>
        <div className="dual-range" style={{ ['--ramp' as string]: altitudeGradientCss() }}>
          <input
            type="range"
            min={0}
            max={50_000}
            step={STEP}
            value={filters.altMinFt}
            aria-label="Minimum altitude"
            onChange={(e) => setFilters({ altMinFt: Math.min(Number(e.target.value), filters.altMaxFt - STEP) })}
          />
          <input
            type="range"
            min={0}
            max={50_000}
            step={STEP}
            value={filters.altMaxFt}
            aria-label="Maximum altitude"
            onChange={(e) => setFilters({ altMaxFt: Math.max(Number(e.target.value), filters.altMinFt + STEP) })}
          />
        </div>
      </fieldset>

      <fieldset className="field">
        <legend>Aircraft</legend>
        <div className="class-grid">
          {CLASS_LABELS.map(([cls, label]) => (
            <label key={cls} className={`class-chip ${filters.classes[cls] ? 'is-on' : ''}`}>
              <input
                type="checkbox"
                checked={filters.classes[cls]}
                onChange={(e) => setFilters({ classes: { ...filters.classes, [cls]: e.target.checked } })}
              />
              {label}
            </label>
          ))}
        </div>
        <Toggle label="Aircraft on the ground" checked={filters.showGround} onChange={(v) => setFilters({ showGround: v })} />
        <Toggle
          label="Emergencies only"
          hint={mode === 'simulation' ? 'The simulation never invents emergencies.' : 'Squawk 7500, 7600 or 7700.'}
          checked={filters.emergencyOnly}
          onChange={(v) => setFilters({ emergencyOnly: v })}
        />
      </fieldset>

      <fieldset className="field">
        <legend>Map</legend>
        <Toggle label="Selected flight’s track" checked={layers.trails} onChange={() => toggleLayer('trails')} />
        <Toggle label="Callsign labels" hint="Appear when zoomed in." checked={layers.labels} onChange={() => toggleLayer('labels')} />
        <Toggle label="Airports" checked={layers.airports} onChange={() => toggleLayer('airports')} />
        <Toggle
          label="Day and night"
          hint="Follows the clock, so it moves faster at 60× and 600×. The glowing dot is where the sun is overhead."
          checked={layers.night}
          onChange={() => toggleLayer('night')}
        />
      </fieldset>

      <button
        type="button"
        className="btn btn-quiet"
        onClick={() => setFilters({ ...DEFAULT_FILTERS, classes: { ...ALL_CLASSES } })}
      >
        Reset filters
      </button>
    </Panel>
  );
}
