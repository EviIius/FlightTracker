import type { AircraftState, SnapshotMeta, WireColumns, WireSnapshot } from './types.ts';

const round = (value: number | null, digits: number) => {
  if (value === null || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

/** Packs normalized aircraft into the column-oriented wire format (≈45% smaller than row JSON). */
export function encodeSnapshot(meta: SnapshotMeta, aircraft: readonly AircraftState[]): WireSnapshot {
  const cols: WireColumns = {
    id: [], hex: [], cs: [], lat: [], lon: [], alt: [], gs: [], trk: [], vr: [],
    gnd: [], sqk: [], cat: [], t: [], reg: [], type: [], op: [], cty: [], src: [],
  };
  for (const a of aircraft) {
    cols.id.push(a.id);
    cols.hex.push(a.hex);
    cols.cs.push(a.callsign);
    cols.lat.push(round(a.lat, 5) ?? 0);
    cols.lon.push(round(a.lon, 5) ?? 0);
    cols.alt.push(round(a.altFt, 0));
    cols.gs.push(round(a.gsKt, 0));
    cols.trk.push(round(a.trackDeg, 1));
    cols.vr.push(round(a.vrateFpm, 0));
    cols.gnd.push(a.onGround ? 1 : 0);
    cols.sqk.push(a.squawk);
    cols.cat.push(a.category);
    cols.t.push(Math.round(a.posTime));
    cols.reg.push(a.reg);
    cols.type.push(a.type);
    cols.op.push(a.operator);
    cols.cty.push(a.country);
    cols.src.push(a.positionSource);
  }
  return { v: 1, meta, count: aircraft.length, cols };
}

/** Inverse of {@link encodeSnapshot}. Validates column lengths so a truncated payload fails loudly. */
export function decodeSnapshot(wire: WireSnapshot): AircraftState[] {
  if (wire.v !== 1) throw new Error(`Unsupported snapshot version ${String(wire.v)}`);
  const { cols, count } = wire;
  for (const [name, column] of Object.entries(cols)) {
    if (column.length !== count) throw new Error(`Column ${name} has ${column.length} rows, expected ${count}`);
  }
  const out: AircraftState[] = new Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = {
      id: cols.id[i],
      hex: cols.hex[i],
      callsign: cols.cs[i],
      lat: cols.lat[i],
      lon: cols.lon[i],
      altFt: cols.alt[i],
      gsKt: cols.gs[i],
      trackDeg: cols.trk[i],
      vrateFpm: cols.vr[i],
      onGround: cols.gnd[i] === 1,
      squawk: cols.sqk[i],
      category: cols.cat[i],
      posTime: cols.t[i],
      reg: cols.reg[i],
      type: cols.type[i],
      operator: cols.op[i],
      country: cols.cty[i],
      positionSource: cols.src[i],
    };
  }
  return out;
}
