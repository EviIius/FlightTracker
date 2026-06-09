window.FLIGHT_TRACKER_CONFIG = {
  apiBaseUrl: "",
  defaultRegion: "global",
  refreshIntervalMs: 30000,
  staleAfterSeconds: 60,
  maxFlights: 2500,
  twoDMarkerLimit: 2200,
  map: {
    center: [25, 0],
    zoom: 2,
    tileUrl: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors"
  },
  globe: {
    textureUrl: "assets/earth-blue-marble.jpg",
    nightTextureUrl: "assets/earth-night.jpg"
  }
};
