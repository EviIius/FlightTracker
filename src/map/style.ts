import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import { dataUrl } from '../data/reference.ts';

/**
 * Basemap modelled on a cockpit navigation display at night: ink-blue water, slate land,
 * hairline borders, and runways that come up as you zoom into an airport. Vector tiles
 * come from OpenFreeMap (no key, no quota); a bundled Natural Earth ocean layer keeps
 * the globe readable even if the tile host is down.
 */
export const BASEMAP = {
  space: '#040a14',
  water: '#081627',
  land: '#0f1e33',
  landHigh: '#11233a',
  coast: '#1a3352',
  border: '#2d4a6e',
  state: '#1e3350',
  road: '#1a2e48',
  roadMinor: '#152740',
  runway: '#35557d',
  taxiway: '#25405f',
  apron: '#13253d',
  ice: '#13253c',
  urban: '#122339',
  label: '#6f88a9',
  labelCity: '#8197b6',
  labelHalo: '#081627',
  graticule: '#15294a',
  airport: '#4d6f99',
  airportLabel: '#9bb3d1',
} as const;

const zoom = (...stops: (number | string)[]): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'], ...stops] as ExpressionSpecification;
const FONT = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];
const EMPTY = { type: 'FeatureCollection' as const, features: [] };

export function buildStyle(projection: 'globe' | 'mercator'): StyleSpecification {
  return {
    version: 8,
    name: 'FlightTracker Night',
    projection: { type: projection },
    sky: {
      'sky-color': '#0a1a33',
      'horizon-color': '#173a66',
      'fog-color': '#0a1a33',
      'sky-horizon-blend': 0.7,
      'horizon-fog-blend': 0.8,
      'fog-ground-blend': 0.95,
      'atmosphere-blend': zoom(0, 0.45, 5, 0.35, 7, 0),
    },
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution:
          '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      },
      ocean: { type: 'geojson', data: dataUrl('basemap/ocean.json'), attribution: 'Natural Earth' },
      graticule: { type: 'geojson', data: EMPTY },
      airports: { type: 'geojson', data: EMPTY },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': zoom(0, BASEMAP.land, 10, BASEMAP.landHigh) } },
      {
        id: 'ocean-fallback',
        type: 'fill',
        source: 'ocean',
        maxzoom: 6,
        paint: { 'fill-color': BASEMAP.water, 'fill-opacity': zoom(3, 1, 5.5, 0), 'fill-antialias': false },
      },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': BASEMAP.water } },
      {
        id: 'coastline',
        type: 'line',
        source: 'omt',
        'source-layer': 'water',
        filter: ['==', ['get', 'class'], 'ocean'],
        paint: { 'line-color': BASEMAP.coast, 'line-width': zoom(0, 0.4, 6, 0.8, 12, 1.2), 'line-opacity': 0.8 },
      },
      {
        id: 'ice',
        type: 'fill',
        source: 'omt',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'ice'],
        paint: { 'fill-color': BASEMAP.ice, 'fill-opacity': 0.7 },
      },
      {
        id: 'urban',
        type: 'fill',
        source: 'omt',
        'source-layer': 'landuse',
        minzoom: 8,
        filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'industrial', 'retail']]],
        paint: { 'fill-color': BASEMAP.urban, 'fill-opacity': zoom(8, 0, 10, 0.8) },
      },
      {
        id: 'graticule',
        type: 'line',
        source: 'graticule',
        maxzoom: 7,
        paint: { 'line-color': BASEMAP.graticule, 'line-width': 0.6, 'line-opacity': zoom(0, 0.9, 6, 0.4, 7, 0) },
      },
      {
        id: 'state-borders',
        type: 'line',
        source: 'omt',
        'source-layer': 'boundary',
        minzoom: 3,
        filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': BASEMAP.state, 'line-width': zoom(3, 0.4, 10, 1), 'line-dasharray': [2, 2] },
      },
      {
        id: 'country-borders',
        type: 'line',
        source: 'omt',
        'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': BASEMAP.border, 'line-width': zoom(0, 0.5, 6, 1, 12, 1.6) },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        minzoom: 6,
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk']]],
        paint: { 'line-color': BASEMAP.road, 'line-width': zoom(6, 0.4, 10, 1.2, 14, 3), 'line-opacity': zoom(6, 0, 7, 1) },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        minzoom: 10,
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary']]],
        paint: { 'line-color': BASEMAP.roadMinor, 'line-width': zoom(10, 0.4, 14, 2) },
      },
      {
        id: 'aprons',
        type: 'fill',
        source: 'omt',
        'source-layer': 'aeroway',
        minzoom: 10,
        filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['in', ['get', 'class'], ['literal', ['apron', 'aerodrome']]]],
        paint: { 'fill-color': BASEMAP.apron, 'fill-opacity': 0.9 },
      },
      {
        id: 'taxiways',
        type: 'line',
        source: 'omt',
        'source-layer': 'aeroway',
        minzoom: 11,
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'taxiway']],
        paint: { 'line-color': BASEMAP.taxiway, 'line-width': zoom(11, 0.6, 15, 6) },
      },
      {
        id: 'runways',
        type: 'line',
        source: 'omt',
        'source-layer': 'aeroway',
        minzoom: 9,
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'runway']],
        paint: { 'line-color': BASEMAP.runway, 'line-width': zoom(9, 1, 12, 5, 15, 28) },
      },
      {
        id: 'country-labels',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        minzoom: 1.8,
        maxzoom: 7,
        filter: ['==', ['get', 'class'], 'country'],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': FONT,
          'text-size': zoom(2, 10, 6, 14),
          'text-letter-spacing': 0.08,
          'text-max-width': 7,
        },
        paint: { 'text-color': BASEMAP.label, 'text-halo-color': BASEMAP.labelHalo, 'text-halo-width': 1.2, 'text-opacity': 0.85 },
      },
      {
        id: 'city-labels',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        minzoom: 4.5,
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': FONT,
          'text-size': zoom(5, 10, 10, 13),
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'text-color': BASEMAP.labelCity, 'text-halo-color': BASEMAP.labelHalo, 'text-halo-width': 1.2, 'text-opacity': 0.8 },
      },
      {
        id: 'airport-dots',
        type: 'circle',
        source: 'airports',
        filter: ['<', ['get', 'rank'], ['interpolate', ['linear'], ['zoom'], 2, 40, 4, 250, 6, 1200, 8, 99999]],
        paint: {
          'circle-radius': zoom(2, 1.6, 6, 2.6, 10, 4),
          'circle-color': BASEMAP.water,
          'circle-stroke-color': BASEMAP.airport,
          'circle-stroke-width': zoom(2, 1, 8, 1.6),
          'circle-pitch-alignment': 'map',
        },
      },
      {
        id: 'airport-codes',
        type: 'symbol',
        source: 'airports',
        minzoom: 3.5,
        filter: ['<', ['get', 'rank'], ['interpolate', ['linear'], ['zoom'], 3.5, 60, 5, 300, 7, 1500, 9, 99999]],
        layout: {
          'text-field': ['get', 'label'],
          'text-font': FONT_BOLD,
          'text-size': zoom(4, 10, 10, 12),
          'text-offset': [0, 0.95],
          'text-anchor': 'top',
          'symbol-sort-key': ['get', 'rank'],
          'text-letter-spacing': 0.06,
        },
        paint: { 'text-color': BASEMAP.airportLabel, 'text-halo-color': BASEMAP.labelHalo, 'text-halo-width': 1.4 },
      },
    ],
  };
}
