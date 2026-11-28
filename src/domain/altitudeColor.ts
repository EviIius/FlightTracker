/**
 * Altitude color ramp: warm near the ground, cool at cruise. Interpolated in OKLab so
 * the ramp has even perceived steps (no muddy midpoints), then baked into a lookup table.
 */
export const ALTITUDE_STOPS: readonly [ft: number, hex: string][] = [
  [0, '#ff7a3d'],
  [3_000, '#ffb23d'],
  [8_000, '#e3e24a'],
  [15_000, '#7be36a'],
  [24_000, '#33dcb5'],
  [31_000, '#3fc0f0'],
  [36_000, '#5a8cff'],
  [40_000, '#9a7cff'],
  [45_000, '#d27cf2'],
];

export const GROUND_COLOR: [number, number, number, number] = [138, 151, 168, 220];
export const UNKNOWN_ALT_COLOR: [number, number, number, number] = [176, 188, 204, 230];

type RGB = [number, number, number];

const hexToRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const toLinear = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklab([r, g, b]: RGB): RGB {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, a, b]: RGB): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ].map((v) => Math.max(0, Math.min(255, Math.round(v)))) as RGB;
}

const STEP_FT = 250;
const MAX_FT = 50_000;
const LUT = new Uint8Array(((MAX_FT / STEP_FT) + 1) * 4);
{
  const labs = ALTITUDE_STOPS.map(([ft, hex]) => [ft, rgbToOklab(hexToRgb(hex))] as const);
  for (let i = 0; i <= MAX_FT / STEP_FT; i++) {
    const ft = i * STEP_FT;
    let k = 0;
    while (k < labs.length - 2 && ft > labs[k + 1][0]) k++;
    const [f0, c0] = labs[k];
    const [f1, c1] = labs[k + 1];
    const t = Math.max(0, Math.min(1, (ft - f0) / (f1 - f0)));
    const rgb = oklabToRgb([c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t]);
    LUT.set([...rgb, 255], i * 4);
  }
}

/** Writes the RGBA color for an altitude into `out` at `offset` (fast path for render loops). */
export function writeAltitudeColor(altFt: number, onGround: boolean, out: Uint8Array, offset: number) {
  if (onGround) {
    out.set(GROUND_COLOR, offset);
    return;
  }
  if (!(altFt === altFt)) {
    out.set(UNKNOWN_ALT_COLOR, offset);
    return;
  }
  const i = Math.max(0, Math.min(MAX_FT / STEP_FT, Math.round(altFt / STEP_FT))) * 4;
  out[offset] = LUT[i];
  out[offset + 1] = LUT[i + 1];
  out[offset + 2] = LUT[i + 2];
  out[offset + 3] = 255;
}

export function altitudeColor(altFt: number | null, onGround = false): [number, number, number, number] {
  const out = new Uint8Array(4);
  writeAltitudeColor(altFt ?? NaN, onGround, out, 0);
  return [out[0], out[1], out[2], out[3]];
}

export function altitudeColorCss(altFt: number | null, onGround = false): string {
  const [r, g, b] = altitudeColor(altFt, onGround);
  return `rgb(${r} ${g} ${b})`;
}

/** CSS gradient matching the ramp, for the legend. */
export function altitudeGradientCss(): string {
  const stops = ALTITUDE_STOPS.map(([ft, hex]) => `${hex} ${((ft / 45_000) * 100).toFixed(1)}%`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
