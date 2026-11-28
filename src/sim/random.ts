/** FNV-1a 32-bit hash. Deterministic across browsers, so every visitor simulates the same sky. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic uniform value in [0, 1) for a (seed, salt) pair — a stateless PRNG. */
export function rand(seed: number, salt: number): number {
  let x = (seed ^ Math.imul(salt + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** Weighted choice driven by a uniform value `u` in [0, 1). */
export function pickWeighted<T>(items: readonly (readonly [T, number])[], u: number): T {
  let total = 0;
  for (const [, w] of items) total += w;
  let target = u * total;
  for (const [item, w] of items) {
    target -= w;
    if (target < 0) return item;
  }
  return items[items.length - 1][0];
}
