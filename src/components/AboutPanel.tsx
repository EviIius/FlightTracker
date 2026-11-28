import { ExternalLink } from 'lucide-react';
import { Panel } from './Panel.tsx';

export const REPO_URL = 'https://github.com/EviIius/FlightTracker';
export const AUTHOR = 'Jake Brulato';

const SHORTCUTS: [string, string][] = [
  ['/', 'Search'],
  ['G', 'Switch between globe and flat map'],
  ['F', 'Follow the selected aircraft'],
  ['L', 'Show or hide callsign labels'],
  ['Esc', 'Close the panel or clear the selection'],
  ['?', 'Open this panel'],
];

export function AboutPanel() {
  return (
    <Panel title="About" className="panel-about">
      <p className="panel-lede">
        FlightTracker shows air traffic around the world on a 3D globe or a flat map. Pick any aircraft to see where it’s going, how
        high it is, and how far it has left.
      </p>
      <p>
        It runs in two modes. <strong>Live</strong> pulls real ADS-B positions through a small caching API, so one request upstream
        serves every visitor and the free quotas last all day. <strong>Simulation</strong> replays a full day of real airline routes
        with modelled flight physics, entirely in your browser.
      </p>
      <p>
        Built by {AUTHOR} with TypeScript, React, MapLibre GL and deck.gl.{' '}
        <a href={REPO_URL} target="_blank" rel="noopener">
          Read the source and design notes <ExternalLink size={13} aria-hidden />
        </a>
      </p>

      <h3 className="panel-subhead">Keyboard</h3>
      <dl className="shortcuts">
        {SHORTCUTS.map(([key, action]) => (
          <div key={key}>
            <dt>
              <kbd>{key}</kbd>
            </dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>

      <h3 className="panel-subhead">Data and credits</h3>
      <ul className="credits">
        <li>
          Live positions: <a href="https://opensky-network.org" target="_blank" rel="noopener">The OpenSky Network</a> (non-commercial use) and{' '}
          <a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a> (ODbL).
        </li>
        <li>
          Routes, airlines, aircraft types: <a href="https://github.com/vradarserver/standing-data" target="_blank" rel="noopener">Virtual Radar Server standing data</a> (CC0).
        </li>
        <li>
          Airports: <a href="https://ourairports.com/data/" target="_blank" rel="noopener">OurAirports</a> (public domain).
        </li>
        <li>
          Map: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, © OpenMapTiles, © OpenStreetMap contributors;{' '}
          <a href="https://www.naturalearthdata.com" target="_blank" rel="noopener">Natural Earth</a>.
        </li>
        <li>Typeface: B612, designed for Airbus cockpit displays.</li>
      </ul>
      <p className="panel-note">Not for navigation or operational use. Positions can be delayed, incomplete or wrong.</p>
    </Panel>
  );
}
