const http = require("http");
const fs = require("fs/promises");
const path = require("path");
const { URL, URLSearchParams } = require("url");

const ROOT = __dirname;
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 3000);
const OPENSKY_API_BASE = (process.env.OPENSKY_API_BASE || "https://opensky-network.org/api").replace(/\/$/, "");
const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const CACHE_TTL_MS = clampNumber(Number(process.env.FLIGHT_CACHE_TTL_MS || 90000), 15000, 600000);
const REQUEST_TIMEOUT_MS = clampNumber(Number(process.env.FLIGHT_REQUEST_TIMEOUT_MS || 18000), 5000, 60000);
const DEFAULT_LIMIT = clampNumber(Number(process.env.FLIGHT_LIMIT || 2500), 100, 8000);

const REGIONS = {
  global: {
    label: "Worldwide",
    description: "OpenSky global state vectors",
    bounds: null
  },
  north_america: {
    label: "North America",
    description: "Mainland North America and nearby oceanic traffic",
    bounds: { lamin: 15, lomin: -170, lamax: 75, lomax: -50 }
  },
  europe: {
    label: "Europe",
    description: "Europe, UK, and Mediterranean coverage",
    bounds: { lamin: 34, lomin: -12, lamax: 72, lomax: 45 }
  },
  atlantic: {
    label: "North Atlantic",
    description: "Transatlantic corridor snapshot",
    bounds: { lamin: 30, lomin: -80, lamax: 68, lomax: -5 }
  },
  asia_pacific: {
    label: "Asia Pacific",
    description: "East Asia, Southeast Asia, and Oceania",
    bounds: { lamin: -45, lomin: 95, lamax: 60, lomax: 180 }
  }
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const AIRLINES = {
  AAL: "American Airlines",
  ACA: "Air Canada",
  AFR: "Air France",
  ASA: "Alaska Airlines",
  AUA: "Austrian Airlines",
  BAW: "British Airways",
  CPA: "Cathay Pacific",
  DAL: "Delta Air Lines",
  DLH: "Lufthansa",
  EIN: "Aer Lingus",
  ETD: "Etihad Airways",
  EZY: "easyJet",
  FFT: "Frontier Airlines",
  FIN: "Finnair",
  IBE: "Iberia",
  JAL: "Japan Airlines",
  JBU: "JetBlue",
  KAL: "Korean Air",
  KLM: "KLM",
  NKS: "Spirit Airlines",
  QFA: "Qantas",
  QTR: "Qatar Airways",
  RYR: "Ryanair",
  SAS: "Scandinavian Airlines",
  SIA: "Singapore Airlines",
  SWA: "Southwest Airlines",
  THY: "Turkish Airlines",
  UAE: "Emirates",
  UAL: "United Airlines",
  UPS: "UPS",
  VIR: "Virgin Atlantic",
  WJA: "WestJet"
};

const POSITION_SOURCES = {
  0: "ADS-B",
  1: "ASTERIX",
  2: "MLAT",
  3: "FLARM"
};

const CATEGORIES = {
  0: "No category",
  1: "No emitter category",
  2: "Light aircraft",
  3: "Small aircraft",
  4: "Large aircraft",
  5: "High vortex large",
  6: "Heavy aircraft",
  7: "High performance",
  8: "Rotorcraft",
  9: "Glider",
  10: "Lighter-than-air",
  11: "Skydiver",
  12: "Ultralight",
  14: "UAV",
  15: "Space vehicle",
  16: "Emergency surface vehicle",
  17: "Service surface vehicle"
};

const caches = new Map();
let tokenState = {
  accessToken: null,
  expiresAt: 0
};

function clampNumber(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function publicRegions() {
  return Object.entries(REGIONS).map(([id, region]) => ({
    id,
    label: region.label,
    description: region.description
  }));
}

function jsonResponse(res, status, payload, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers
  });
  res.end(JSON.stringify(payload));
}

function errorResponse(res, status, message, extra = {}) {
  jsonResponse(res, status, { error: message, ...extra });
}

function getRegion(regionId) {
  return REGIONS[regionId] ? regionId : "global";
}

async function getOpenSkyHeaders() {
  const clientId = process.env.OPENSKY_CLIENT_ID;
  const clientSecret = process.env.OPENSKY_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return {};
  }

  const now = Date.now();
  if (tokenState.accessToken && tokenState.expiresAt - 30000 > now) {
    return { Authorization: `Bearer ${tokenState.accessToken}` };
  }

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret
  });

  const tokenPayload = await fetchJson(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });

  tokenState = {
    accessToken: tokenPayload.access_token,
    expiresAt: now + Number(tokenPayload.expires_in || 1800) * 1000
  };

  return { Authorization: `Bearer ${tokenState.accessToken}` };
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const error = new Error(`${response.status} ${response.statusText}`);
      error.status = response.status;
      error.body = text.slice(0, 500);
      error.headers = response.headers;
      throw error;
    }

    const payload = await response.json();
    payload.__headers = response.headers;
    return payload;
  } finally {
    clearTimeout(timeout);
  }
}

function buildOpenSkyUrl(regionId) {
  const region = REGIONS[regionId];
  const url = new URL(`${OPENSKY_API_BASE}/states/all`);
  url.searchParams.set("extended", "1");

  if (region.bounds) {
    Object.entries(region.bounds).forEach(([key, value]) => {
      url.searchParams.set(key, String(value));
    });
  }

  return url;
}

async function fetchOpenSky(regionId) {
  const headers = await getOpenSkyHeaders();
  const url = buildOpenSkyUrl(regionId);
  let payload;

  try {
    payload = await fetchJson(url, { headers });
  } catch (error) {
    if (error.status === 401 && tokenState.accessToken) {
      tokenState = { accessToken: null, expiresAt: 0 };
      payload = await fetchJson(url, { headers: await getOpenSkyHeaders() });
    } else {
      throw error;
    }
  }

  const states = Array.isArray(payload.states) ? payload.states : [];
  const sourceTime = Number(payload.time || Math.floor(Date.now() / 1000));
  const flights = states
    .map((state) => normalizeStateVector(state, sourceTime))
    .filter(Boolean)
    .sort(sortFlights);

  const rateLimit = readRateLimit(payload.__headers);
  const assessment = assessFlights(flights, states.length, "opensky");

  return {
    flights,
    assessment,
    meta: {
      source: "opensky",
      sourceLabel: "OpenSky Network live state vectors",
      region: regionId,
      regionLabel: REGIONS[regionId].label,
      generatedAt: new Date().toISOString(),
      sourceTime: new Date(sourceTime * 1000).toISOString(),
      cacheTtlMs: CACHE_TTL_MS,
      rateLimit,
      authenticated: Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET),
      notes: [
        "Positions are ADS-B/Mode S state vectors, not airline schedule records.",
        "Routes, gates, delays, and airport pairs are not provided by OpenSky state vectors."
      ],
      docs: {
        opensky: "https://openskynetwork.github.io/opensky-api/",
        rest: "https://openskynetwork.github.io/opensky-api/rest.html"
      }
    }
  };
}

function readRateLimit(headers) {
  if (!headers) return null;
  const remaining = headers.get("x-rate-limit-remaining");
  const retryAfter = headers.get("x-rate-limit-retry-after-seconds");

  return {
    remaining: remaining === null ? null : Number(remaining),
    retryAfterSeconds: retryAfter === null ? null : Number(retryAfter)
  };
}

function normalizeStateVector(state, sourceTime) {
  if (!Array.isArray(state)) return null;

  const icao24 = String(state[0] || "").trim().toLowerCase();
  const callsign = String(state[1] || "").trim();
  const longitude = toNumberOrNull(state[5]);
  const latitude = toNumberOrNull(state[6]);

  if (!icao24 || latitude === null || longitude === null) {
    return null;
  }

  const baroAltitudeM = toNumberOrNull(state[7]);
  const geoAltitudeM = toNumberOrNull(state[13]);
  const altitudeM = geoAltitudeM ?? baroAltitudeM;
  const velocityMps = toNumberOrNull(state[9]);
  const trackDeg = toNumberOrNull(state[10]);
  const verticalRateMps = toNumberOrNull(state[11]);
  const timePosition = toNumberOrNull(state[3]);
  const lastContact = toNumberOrNull(state[4]);
  const lastPositionTime = timePosition ?? lastContact ?? sourceTime;
  const ageSeconds = Math.max(0, Math.round(Date.now() / 1000 - lastPositionTime));
  const sourceCode = toNumberOrNull(state[16]);
  const categoryCode = toNumberOrNull(state[17]);
  const airline = inferAirline(callsign);
  const onGround = Boolean(state[8]);
  const id = icao24;

  return {
    id,
    icao24,
    callsign: callsign || icao24.toUpperCase(),
    displayName: callsign || icao24.toUpperCase(),
    airline,
    originCountry: String(state[2] || "Unknown"),
    latitude,
    longitude,
    altitudeMeters: altitudeM,
    altitudeFeet: altitudeM === null ? null : Math.round(altitudeM * 3.28084),
    barometricAltitudeMeters: baroAltitudeM,
    geometricAltitudeMeters: geoAltitudeM,
    velocityMps,
    speedKnots: velocityMps === null ? null : Math.round(velocityMps * 1.94384),
    speedMph: velocityMps === null ? null : Math.round(velocityMps * 2.23694),
    heading: trackDeg,
    verticalRateMps,
    verticalRateFpm: verticalRateMps === null ? null : Math.round(verticalRateMps * 196.850394),
    onGround,
    squawk: state[14] || null,
    spi: Boolean(state[15]),
    source: sourceCode,
    sourceLabel: POSITION_SOURCES[sourceCode] || "Unknown",
    category: categoryCode,
    categoryLabel: CATEGORIES[categoryCode] || "Unknown",
    timePosition,
    lastContact,
    ageSeconds,
    freshness: getFreshness(ageSeconds),
    hasRoute: false,
    route: null,
    quality: getQuality({ ageSeconds, altitudeM, velocityMps, trackDeg, onGround })
  };
}

function inferAirline(callsign) {
  if (!callsign) return null;
  const prefix = callsign.match(/^[A-Z]{3}/)?.[0] || callsign.match(/^[A-Z]{2}/)?.[0];
  if (!prefix) return null;

  return {
    code: prefix,
    name: AIRLINES[prefix] || prefix
  };
}

function getFreshness(ageSeconds) {
  if (ageSeconds <= 20) return "fresh";
  if (ageSeconds <= 60) return "warm";
  return "stale";
}

function getQuality({ ageSeconds, altitudeM, velocityMps, trackDeg, onGround }) {
  const missing = [];
  if (altitudeM === null) missing.push("altitude");
  if (velocityMps === null) missing.push("speed");
  if (trackDeg === null) missing.push("heading");

  if (ageSeconds <= 20 && missing.length === 0 && !onGround) {
    return "high";
  }

  if (ageSeconds <= 60 && missing.length <= 1) {
    return "medium";
  }

  return "limited";
}

function toNumberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function sortFlights(a, b) {
  if (a.onGround !== b.onGround) return a.onGround ? 1 : -1;
  if (a.freshness !== b.freshness) {
    const rank = { fresh: 0, warm: 1, stale: 2 };
    return rank[a.freshness] - rank[b.freshness];
  }
  return (b.speedKnots || 0) - (a.speedKnots || 0);
}

function assessFlights(flights, rawCount, source) {
  const airborne = flights.filter((flight) => !flight.onGround).length;
  const fresh = flights.filter((flight) => flight.freshness === "fresh").length;
  const withAltitude = flights.filter((flight) => flight.altitudeFeet !== null).length;
  const withSpeed = flights.filter((flight) => flight.speedKnots !== null).length;
  const withHeading = flights.filter((flight) => flight.heading !== null).length;
  const adsb = flights.filter((flight) => flight.sourceLabel === "ADS-B").length;
  const averageAgeSeconds = flights.length
    ? Math.round(flights.reduce((total, flight) => total + flight.ageSeconds, 0) / flights.length)
    : null;

  const livePositionReadiness = source === "opensky" && flights.length > 0 && fresh / Math.max(flights.length, 1) > 0.5
    ? "usable"
    : "limited";

  return {
    source,
    rawStates: rawCount,
    withPosition: flights.length,
    airborne,
    fresh,
    withAltitude,
    withSpeed,
    withHeading,
    adsb,
    averageAgeSeconds,
    routeCoverage: 0,
    livePositionReadiness,
    routeReadiness: "not_available",
    scheduleReadiness: "not_available",
    verdict: source === "opensky"
      ? "Good for a live situational map of aircraft positions; not sufficient by itself for exact airline-style real-time tracking with routes, gates, delays, or arrival estimates."
      : "Demo data is useful for testing the interface only; it is not a real tracking source.",
    gaps: [
      "No origin or destination airport in live state vectors.",
      "No gate, terminal, delay, cancellation, or scheduled time fields.",
      "Coverage depends on receiver density and aircraft transponder visibility.",
      "Anonymous OpenSky access is rate-limited, so production refresh needs credentials or a commercial feed."
    ],
    recommendedUpgrade: "For dispatch-grade tracking, combine ADS-B positions with a paid flight status or route API such as FlightAware AeroAPI, Cirium, OAG, RadarBox, or ADS-B Exchange, then reconcile records by ICAO24/callsign."
  };
}

async function getFlightPayload(regionId, forceRefresh = false) {
  const region = getRegion(regionId);
  const cache = caches.get(region);
  const now = Date.now();

  if (!forceRefresh && cache && now - cache.cachedAt < CACHE_TTL_MS) {
    return {
      ...cache.payload,
      meta: {
        ...cache.payload.meta,
        cache: {
          hit: true,
          ageMs: now - cache.cachedAt
        }
      }
    };
  }

  try {
    const payload = await fetchOpenSky(region);
    caches.set(region, { cachedAt: now, payload });
    return {
      ...payload,
      meta: {
        ...payload.meta,
        cache: {
          hit: false,
          ageMs: 0
        }
      }
    };
  } catch (error) {
    if (cache) {
      return {
        ...cache.payload,
        meta: {
          ...cache.payload.meta,
          source: "opensky-cache",
          sourceLabel: "OpenSky cached state vectors",
          generatedAt: new Date().toISOString(),
          cache: {
            hit: true,
            stale: true,
            ageMs: now - cache.cachedAt
          },
          warning: `Live refresh failed, serving cached data: ${error.message}`
        }
      };
    }

    return buildDemoPayload(region, error);
  }
}

function buildDemoPayload(regionId, error) {
  const flights = generateDemoFlights().sort(sortFlights);

  return {
    flights,
    assessment: assessFlights(flights, flights.length, "demo"),
    meta: {
      source: "demo",
      sourceLabel: "Generated demo traffic",
      region: regionId,
      regionLabel: REGIONS[regionId].label,
      generatedAt: new Date().toISOString(),
      sourceTime: new Date().toISOString(),
      cacheTtlMs: CACHE_TTL_MS,
      warning: error ? `OpenSky unavailable: ${error.message}` : null,
      notes: [
        "Demo records are generated locally and are not live aircraft.",
        "Set OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET for authenticated OpenSky access."
      ]
    }
  };
}

function generateDemoFlights() {
  const now = Date.now() / 1000;
  const routes = [
    ["AAL", "AA101", "JFK", 40.6413, -73.7781, "LAX", 33.9425, -118.4081],
    ["BAW", "BA178", "JFK", 40.6413, -73.7781, "LHR", 51.47, -0.4543],
    ["DLH", "LH401", "JFK", 40.6413, -73.7781, "FRA", 50.0379, 8.5622],
    ["UAE", "EK204", "JFK", 40.6413, -73.7781, "DXB", 25.2532, 55.3657],
    ["QTR", "QR704", "JFK", 40.6413, -73.7781, "DOH", 25.2731, 51.6081],
    ["UAL", "UA900", "SFO", 37.6213, -122.379, "LHR", 51.47, -0.4543],
    ["DAL", "DL34", "ATL", 33.6407, -84.4277, "CDG", 49.0097, 2.5479],
    ["AFR", "AF11", "JFK", 40.6413, -73.7781, "CDG", 49.0097, 2.5479],
    ["KLM", "KL642", "JFK", 40.6413, -73.7781, "AMS", 52.3105, 4.7683],
    ["JAL", "JL6", "HND", 35.5494, 139.7798, "JFK", 40.6413, -73.7781],
    ["SIA", "SQ24", "SIN", 1.3644, 103.9915, "JFK", 40.6413, -73.7781],
    ["QFA", "QF11", "SYD", -33.9399, 151.1753, "LAX", 33.9425, -118.4081]
  ];

  return routes.flatMap((route, index) => {
    const copies = index < 4 ? 8 : 5;
    return Array.from({ length: copies }, (_, copy) => demoFlight(route, index, copy, now));
  });
}

function demoFlight(route, index, copy, now) {
  const [airlineCode, baseCallsign, origin, originLat, originLon, destination, destinationLat, destinationLon] = route;
  const seed = index * 17 + copy * 31;
  const progress = (now / (4200 + seed * 11) + copy * 0.137 + index * 0.071) % 1;
  const point = interpolateLatLon(originLat, originLon, destinationLat, destinationLon, progress);
  const heading = bearing(point.latitude, point.longitude, destinationLat, destinationLon);
  const altitudeFeet = Math.round(28000 + ((seed * 913) % 12000));
  const speedKnots = Math.round(410 + ((seed * 37) % 90));
  const callsign = `${airlineCode}${baseCallsign.replace(/\D/g, "")}${copy}`;

  return {
    id: `demo-${index}-${copy}`,
    icao24: `demo${index}${copy}`,
    callsign,
    displayName: callsign,
    airline: { code: airlineCode, name: AIRLINES[airlineCode] || airlineCode },
    originCountry: "Demo",
    latitude: point.latitude,
    longitude: point.longitude,
    altitudeMeters: Math.round(altitudeFeet / 3.28084),
    altitudeFeet,
    barometricAltitudeMeters: Math.round(altitudeFeet / 3.28084),
    geometricAltitudeMeters: Math.round(altitudeFeet / 3.28084),
    velocityMps: speedKnots / 1.94384,
    speedKnots,
    speedMph: Math.round(speedKnots * 1.15078),
    heading,
    verticalRateMps: 0,
    verticalRateFpm: 0,
    onGround: false,
    squawk: null,
    spi: false,
    source: 0,
    sourceLabel: "Demo",
    category: 6,
    categoryLabel: "Heavy aircraft",
    timePosition: Math.floor(now),
    lastContact: Math.floor(now),
    ageSeconds: Math.round((seed % 12) + 2),
    freshness: "fresh",
    hasRoute: true,
    route: {
      origin,
      destination,
      originPosition: { lat: originLat, lon: originLon },
      destinationPosition: { lat: destinationLat, lon: destinationLon }
    },
    quality: "high"
  };
}

function interpolateLatLon(lat1, lon1, lat2, lon2, t) {
  const from = latLonToVector(lat1, lon1);
  const to = latLonToVector(lat2, lon2);
  const omega = Math.acos(Math.max(-1, Math.min(1, dot(from, to))));
  const sinOmega = Math.sin(omega);

  if (sinOmega < 0.0001) {
    return {
      latitude: lat1 + (lat2 - lat1) * t,
      longitude: lon1 + (lon2 - lon1) * t
    };
  }

  const a = Math.sin((1 - t) * omega) / sinOmega;
  const b = Math.sin(t * omega) / sinOmega;
  const x = a * from.x + b * to.x;
  const y = a * from.y + b * to.y;
  const z = a * from.z + b * to.z;
  const hyp = Math.sqrt(x * x + y * y);

  return {
    latitude: radiansToDegrees(Math.atan2(z, hyp)),
    longitude: radiansToDegrees(Math.atan2(y, x))
  };
}

function latLonToVector(lat, lon) {
  const latRad = degreesToRadians(lat);
  const lonRad = degreesToRadians(lon);
  return {
    x: Math.cos(latRad) * Math.cos(lonRad),
    y: Math.cos(latRad) * Math.sin(lonRad),
    z: Math.sin(latRad)
  };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function bearing(lat1, lon1, lat2, lon2) {
  const y = Math.sin(degreesToRadians(lon2 - lon1)) * Math.cos(degreesToRadians(lat2));
  const x = Math.cos(degreesToRadians(lat1)) * Math.sin(degreesToRadians(lat2))
    - Math.sin(degreesToRadians(lat1)) * Math.cos(degreesToRadians(lat2)) * Math.cos(degreesToRadians(lon2 - lon1));
  return (radiansToDegrees(Math.atan2(y, x)) + 360) % 360;
}

function degreesToRadians(value) {
  return value * Math.PI / 180;
}

function radiansToDegrees(value) {
  return value * 180 / Math.PI;
}

async function handleApi(req, res, url) {
  if (url.pathname === "/api/regions") {
    jsonResponse(res, 200, { regions: publicRegions() });
    return;
  }

  if (url.pathname === "/api/health") {
    jsonResponse(res, 200, {
      ok: true,
      cacheTtlMs: CACHE_TTL_MS,
      openskyConfigured: Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET),
      regions: publicRegions()
    });
    return;
  }

  if (url.pathname === "/api/flights") {
    const region = getRegion(url.searchParams.get("region") || "global");
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const limit = clampNumber(Number(url.searchParams.get("limit") || DEFAULT_LIMIT), 1, 8000);
    const payload = await getFlightPayload(region, forceRefresh);
    const flights = payload.flights.slice(0, limit);

    jsonResponse(res, 200, {
      ...payload,
      flights,
      regions: publicRegions(),
      meta: {
        ...payload.meta,
        totalAvailable: payload.flights.length,
        returned: flights.length,
        limit
      }
    });
    return;
  }

  errorResponse(res, 404, "API route not found");
}

async function serveStatic(req, res, url) {
  const requestedPath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const normalizedPath = path.normalize(requestedPath).replace(/^([/\\])+/, "");
  const filePath = path.join(ROOT, normalizedPath);
  const relative = path.relative(ROOT, filePath);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  try {
    const data = await fs.readFile(filePath);
    const extension = path.extname(filePath).toLowerCase();
    const cacheControl = [".html", ".css", ".js"].includes(extension)
      ? "no-store"
      : "public, max-age=3600";

    res.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
      "Cache-Control": cacheControl
    });
    res.end(data);
  } catch (error) {
    if (error.code === "ENOENT") {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    throw error;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    await serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    errorResponse(res, 500, "Internal server error", {
      detail: process.env.NODE_ENV === "production" ? undefined : error.message
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`FlightTracker running at http://${HOST}:${PORT}`);
});
