import type { Airport, ReferenceData } from '../data/reference.ts';
import type { Traffic } from '../data/traffic.ts';

interface ResultBase {
  /** Short identifier shown in the code column (callsign, IATA code, airline ICAO). */
  code: string;
  name: string;
  meta: string;
  score: number;
}

export type SearchResult =
  | (ResultBase & { kind: 'flight'; id: string })
  | (ResultBase & { kind: 'airport'; airport: Airport })
  | (ResultBase & { kind: 'airline'; icao: string });

const normalize = (q: string) => q.trim().toUpperCase().replace(/\s+/g, '');

/**
 * Expands a marketing flight number into the ICAO callsigns it may fly under:
 * "UA1" → ["UAL1"], "BA 117" → ["BAW117"].
 */
export function callsignCandidates(query: string, ref: ReferenceData): string[] {
  const q = normalize(query);
  const out = new Set<string>([q]);
  const m = q.match(/^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/);
  if (m) for (const icao of ref.airlinesByIata.get(m[1]) ?? []) out.add(icao + m[2]);
  return [...out];
}

function scoreText(haystack: string | null, needle: string): number {
  if (!haystack) return 0;
  const h = haystack.toUpperCase();
  if (h === needle) return 100;
  if (h.startsWith(needle)) return 70 - Math.min(20, h.length - needle.length);
  if (needle.length >= 3 && h.includes(needle)) return 30;
  return 0;
}

/** Searches aircraft in the current picture, airports and airlines. Returns at most `limit` results. */
export function search(query: string, ref: ReferenceData | null, traffic: Traffic, limit = 12): SearchResult[] {
  const q = normalize(query);
  if (q.length < 2) return [];
  const results: SearchResult[] = [];

  // Aircraft: callsign (incl. flight-number aliases), registration, hex, type.
  const candidates = ref ? callsignCandidates(q, ref) : [q];
  const flights: SearchResult[] = [];
  for (let i = 0; i < traffic.count; i++) {
    const cs = traffic.callsign[i];
    let score = 0;
    for (const candidate of candidates) score = Math.max(score, scoreText(cs, candidate));
    score = Math.max(score, scoreText(traffic.reg[i]?.replace('-', '') ?? null, q.replace('-', '')) * 0.95);
    score = Math.max(score, scoreText(traffic.hex[i], q) * 0.9);
    if (score === 0) continue;
    const airline = ref && cs && /^[A-Z]{3}\d/.test(cs) ? ref.airlines.get(cs.slice(0, 3))?.name : undefined;
    flights.push({
      kind: 'flight',
      id: traffic.ids[i],
      code: cs ?? traffic.reg[i] ?? traffic.hex[i]?.toUpperCase() ?? traffic.ids[i],
      name: airline ?? (traffic.reg[i] ? `Registration ${traffic.reg[i]}` : 'Aircraft'),
      meta: [traffic.type[i], traffic.reg[i] && airline ? traffic.reg[i] : null].filter(Boolean).join(' '),
      score: score + 5,
    });
  }
  flights.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  results.push(...flights.slice(0, 8));

  if (ref) {
    const airports: SearchResult[] = [];
    for (const a of ref.airports) {
      const score = Math.max(
        scoreText(a.iata, q) * 1.1,
        scoreText(a.icao, q),
        scoreText(a.city.replace(/\s+/g, ''), q) * 0.8,
        scoreText(a.name.replace(/\s+/g, ''), q) * 0.7,
      );
      if (score > 0) {
        airports.push({
          kind: 'airport',
          airport: a,
          code: a.iata || a.code,
          name: a.name,
          meta: [a.city, a.country].filter(Boolean).join(', '),
          // Busier airports (lower index) first among equals.
          score: score - a.index / 2000,
        });
      }
    }
    airports.sort((a, b) => b.score - a.score);
    results.push(...airports.slice(0, 5));

    const airlines: SearchResult[] = [];
    if (q.length >= 3) {
      for (const airline of ref.airlines.values()) {
        const score = Math.max(scoreText(airline.name.replace(/\s+/g, ''), q) * 0.9, scoreText(airline.icao, q));
        if (score > 0) {
          airlines.push({
            kind: 'airline',
            icao: airline.icao,
            code: airline.icao,
            name: airline.name,
            meta: airline.iata ? `IATA ${airline.iata}` : '',
            score,
          });
        }
      }
      airlines.sort((a, b) => b.score - a.score);
      results.push(...airlines.slice(0, 3));
    }
  }

  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}
