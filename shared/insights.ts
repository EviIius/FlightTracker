/**
 * `public/data/insights.json`: the analytics layer behind the Insights page, written by
 * scripts/build-insights.ts. Airport and airline records are columnar (parallel arrays)
 * to keep the file small; indices into `airports` link the other sections to them.
 */

export type Region = 'NA' | 'SA' | 'EU' | 'AF' | 'AS' | 'OC';

export interface Insights {
  version: 1;
  /** When the reference data these figures come from was built. */
  dataGeneratedAt: string;

  /** The route network: every recorded callsign route (Virtual Radar Server standing data). */
  network: {
    callsignRoutes: number;
    operators: number;
    /** Airport-to-airport legs across all routes (a multi-stop route has several). */
    legs: number;
    /** Airports with at least one route. */
    airports: number;
    /** Distinct airport pairs with a direct flight. */
    connections: number;
    /** Airports in the largest connected component (reachable from each other). */
    connectedAirports: number;
  };

  /** Airports in the connected network, columnar. */
  airports: {
    code: string[];
    name: string[];
    city: string[];
    country: string[];
    region: Region[];
    lon: number[];
    lat: number[];
    /** Distinct airports with a direct flight. */
    destinations: number[];
    /** Share of all airport pairs whose shortest connection runs through this airport (betweenness). */
    centrality: number[];
    /** Index into `communities`, or -1 for the small blocs. */
    community: number[];
  };

  /** The busiest direct connections, by number of callsign routes flying them. */
  connections: [a: number, b: number, routes: number][];

  communities: {
    /** Louvain modularity of the whole partition (0 = random, higher = more clustered). */
    modularity: number;
    /** Communities found in the connected network, including the small ones. */
    count: number;
    /** The large blocs (at least 100 airports), largest first. */
    blocs: { size: number; hubs: number[]; regions: Partial<Record<Region, number>> }[];
    /** Airports in the smaller blocs. */
    otherAirports: number;
  };

  paths: {
    /** pairs[d] = airport pairs whose shortest connection takes d flights. */
    pairs: number[];
    /** share[d] = the same as a share of all pairs. */
    share: number[];
    mean: number;
    diameter: number;
    /** One shortest itinerary across the diameter, as airport indices. */
    farthest: number[];
  };

  /** Closing airports one at a time, in three orders. */
  robustness: {
    /** Airports closed. */
    steps: number[];
    /** Airports cut off: open, but no longer in the largest connected group. Random is a mean. */
    random: number[];
    byDestinations: number[];
    byCentrality: number[];
    randomRuns: number;
  };

  airlines: {
    code: string[];
    name: string[];
    legs: number[];
    destinations: number[];
    /** Busiest airport (index into `airports`) and the share of the airline's legs touching it. */
    hub: number[];
    hubShare: number[];
    minLegs: number;
  };

  /** The simulated day (model: real routes, modelled timings and frequencies). */
  day: {
    bucketMinutes: number;
    /** Aircraft airborne at the start of each bucket, all regions. */
    total: number[];
    /** By region of departure. */
    regions: { id: Region; counts: number[] }[];
    flights: number;
    legs: number;
  };

  distances: {
    binKm: number;
    /** Simulated legs per distance bin. */
    counts: number[];
    medianKm: number;
    shortShare: number;
    longShare: number;
    shortKm: number;
    longKm: number;
  };

  /** Longest recorded routes between large airports, flown under at least two callsigns. */
  longest: LongRoute[];
  /** Longer pairs recorded under a single callsign only, set aside as unconfirmed. */
  unconfirmedLongest: { count: number; example: LongRoute | null };

  pipeline: {
    standingDataCommit: string;
    ourAirportsSha256: string;
    routeRows: number;
    routesKept: number;
    malformedRoutes: number;
    airportRows: number;
    airportsAdded: number;
    airportsDropped: number;
    implausibleRoutes: number;
    publishedAirports: number;
    simulatedFlights: number;
  };
}

export interface LongRoute {
  from: string;
  to: string;
  fromCity: string;
  toCity: string;
  km: number;
  callsigns: string[];
}

export const REGION_NAMES: Record<Region, string> = {
  NA: 'North America',
  SA: 'South America',
  EU: 'Europe',
  AF: 'Africa',
  AS: 'Asia',
  OC: 'Oceania',
};
