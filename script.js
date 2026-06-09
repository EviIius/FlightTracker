(function () {
  const CONFIG = window.FLIGHT_TRACKER_CONFIG || {};
  const GLOBE_RADIUS = 2;
  const MAX_LIST_ITEMS = 500;
  const PROJECTION_MINUTES = 20;

  class FlightDashboard {
    constructor() {
      this.allFlights = [];
      this.filteredFlights = [];
      this.selectedFlightId = null;
      this.selectedSnapshot = null;
      this.meta = null;
      this.assessment = null;
      this.trackHistory = new Map();
      this.selectedTrack = null;
      this.refreshTimer = null;
      this.isLoading = false;
      this.currentView = "globe";
      this.filters = {
        region: CONFIG.defaultRegion || "global",
        status: "airborne",
        altitude: 0,
        search: ""
      };

      this.elements = {
        sourceSubtitle: document.getElementById("sourceSubtitle"),
        sourceBadge: document.getElementById("sourceBadge"),
        updatedAt: document.getElementById("updatedAt"),
        refreshBtn: document.getElementById("refreshBtn"),
        search: document.getElementById("flightSearch"),
        region: document.getElementById("regionSelect"),
        status: document.getElementById("statusFilter"),
        altitude: document.getElementById("altitudeFilter"),
        altitudeOutput: document.getElementById("altitudeOutput"),
        globeModeBtn: document.getElementById("globeModeBtn"),
        mapModeBtn: document.getElementById("mapModeBtn"),
        clearSelectionBtn: document.getElementById("clearSelectionBtn"),
        globeView: document.getElementById("globeView"),
        mapView: document.getElementById("mapView"),
        globeHint: document.getElementById("globeHint"),
        focusBadge: document.getElementById("focusBadge"),
        focusCallsign: document.getElementById("focusCallsign"),
        loading: document.getElementById("loadingOverlay"),
        empty: document.getElementById("emptyState"),
        metricReturned: document.getElementById("metricReturned"),
        metricAirborne: document.getElementById("metricAirborne"),
        metricFresh: document.getElementById("metricFresh"),
        metricAge: document.getElementById("metricAge"),
        flightDetails: document.getElementById("flightDetails"),
        selectedQuality: document.getElementById("selectedQuality"),
        assessmentVerdict: document.getElementById("assessmentVerdict"),
        readinessPill: document.getElementById("readinessPill"),
        positionReadiness: document.getElementById("positionReadiness"),
        routeReadiness: document.getElementById("routeReadiness"),
        rateLimit: document.getElementById("rateLimit"),
        flightList: document.getElementById("flightList"),
        listCount: document.getElementById("listCount")
      };

      this.globe = new GlobeRenderer(document.getElementById("globeCanvas"), (id) => this.selectFlight(id));
      this.map = new MapRenderer(document.getElementById("map"), (id) => this.selectFlight(id));
      this.restoreSelection();
    }

    async init() {
      if (window.lucide) {
        window.lucide.createIcons();
      }

      this.globe.init();
      this.map.init();
      this.syncControls();
      this.bindEvents();
      await this.loadFlights(true);
      this.startAutoRefresh();
    }

    bindEvents() {
      this.elements.refreshBtn.addEventListener("click", () => this.loadFlights(true));
      this.elements.clearSelectionBtn.addEventListener("click", () => this.clearSelection());

      this.elements.search.addEventListener("input", (event) => {
        this.filters.search = event.target.value.trim().toUpperCase();
        this.applyFilters();
      });

      this.elements.region.addEventListener("change", async (event) => {
        this.filters.region = event.target.value;
        this.selectedFlightId = null;
        await this.loadFlights(true);
      });

      this.elements.status.addEventListener("change", (event) => {
        this.filters.status = event.target.value;
        this.applyFilters();
      });

      this.elements.altitude.addEventListener("input", (event) => {
        this.filters.altitude = Number(event.target.value);
        this.elements.altitudeOutput.textContent = formatAltitude(this.filters.altitude);
        this.applyFilters();
      });

      this.elements.globeModeBtn.addEventListener("click", () => this.setView("globe"));
      this.elements.mapModeBtn.addEventListener("click", () => this.setView("map"));
    }

    restoreSelection() {
      try {
        const saved = JSON.parse(window.localStorage.getItem("flightTracker.selectedAircraft") || "null");
        if (!saved?.id) return;
        this.selectedFlightId = saved.id;
        this.selectedSnapshot = saved.flight || null;
      } catch (error) {
        window.localStorage.removeItem("flightTracker.selectedAircraft");
      }
    }

    persistSelection(flight) {
      if (!flight) {
        window.localStorage.removeItem("flightTracker.selectedAircraft");
        return;
      }

      const snapshot = {
        ...flight,
        retainedAt: new Date().toISOString()
      };

      this.selectedSnapshot = snapshot;
      window.localStorage.setItem("flightTracker.selectedAircraft", JSON.stringify({
        id: flight.id,
        callsign: flight.callsign,
        icao24: flight.icao24,
        savedAt: new Date().toISOString(),
        flight: snapshot
      }));
    }

    syncControls() {
      this.elements.search.value = this.filters.search;
      this.elements.status.value = this.filters.status;
      this.elements.altitude.value = String(this.filters.altitude);
      this.elements.altitudeOutput.textContent = formatAltitude(this.filters.altitude);
      if (this.elements.region.options.length > 0) {
        this.elements.region.value = this.filters.region;
      }
    }

    startAutoRefresh() {
      const interval = Number(CONFIG.refreshIntervalMs || 30000);
      window.clearInterval(this.refreshTimer);
      this.refreshTimer = window.setInterval(() => {
        if (!this.isLoading) {
          this.loadFlights(false);
        }
      }, interval);
    }

    async loadFlights(forceRefresh) {
      this.setLoading(true);
      this.isLoading = true;

      try {
        const params = new URLSearchParams({
          region: this.filters.region,
          limit: String(CONFIG.maxFlights || 2500)
        });

        if (forceRefresh) {
          params.set("refresh", "1");
        }

        const response = await fetch(`${CONFIG.apiBaseUrl || ""}/api/flights?${params.toString()}`);
        if (!response.ok) {
          throw new Error(`Flight API returned ${response.status}`);
        }

        const payload = await response.json();
        this.allFlights = Array.isArray(payload.flights) ? payload.flights : [];
        this.recordFlightTrails(this.allFlights);
        this.meta = payload.meta || null;
        this.assessment = payload.assessment || null;
        this.populateRegions(payload.regions || []);
        this.applyFilters();
        this.renderSource();
        this.renderAssessment();
      } catch (error) {
        this.renderError(error);
      } finally {
        this.setLoading(false);
        this.isLoading = false;
      }
    }

    populateRegions(regions) {
      if (!regions.length || this.elements.region.options.length > 0) return;

      regions.forEach((region) => {
        const option = document.createElement("option");
        option.value = region.id;
        option.textContent = region.label;
        option.selected = region.id === this.filters.region;
        this.elements.region.appendChild(option);
      });
      this.elements.region.value = this.filters.region;
    }

    recordFlightTrails(flights) {
      const now = Date.now();
      const activeIds = new Set();

      flights.forEach((flight) => {
        if (!isValidCoordinate(flight.latitude, flight.longitude)) return;

        activeIds.add(flight.id);
        const existing = this.trackHistory.get(flight.id) || [];
        const last = existing[existing.length - 1];
        const time = Number(flight.lastContact || flight.timePosition)
          ? Number(flight.lastContact || flight.timePosition) * 1000
          : now;

        if (!last || Math.abs(last.lat - flight.latitude) > 0.002 || Math.abs(last.lon - flight.longitude) > 0.002) {
          existing.push({
            lat: flight.latitude,
            lon: flight.longitude,
            time
          });
        }

        const recent = existing
          .filter((point) => now - point.time < 45 * 60 * 1000)
          .slice(-24);
        this.trackHistory.set(flight.id, recent);
      });

      this.trackHistory.forEach((points, id) => {
        const newest = points[points.length - 1];
        if (!activeIds.has(id) && (!newest || now - newest.time > 45 * 60 * 1000)) {
          this.trackHistory.delete(id);
        }
      });
    }

    getSelectedTrack(flight) {
      if (!flight) return null;

      const trail = this.trackHistory.get(flight.id) || [];
      const route = getRoutePath(flight);
      const projection = getProjectedPath(flight, PROJECTION_MINUTES);
      const evidence = route
        ? "Route"
        : trail.length > 1
          ? "Session trail"
          : projection
            ? "Projected"
            : "Position only";

      return {
        flightId: flight.id,
        route,
        trail,
        projection,
        evidence,
        projectionMinutes: projection ? PROJECTION_MINUTES : 0
      };
    }

    applyFilters() {
      const search = this.filters.search;
      const minAltitude = this.filters.altitude;

      this.filteredFlights = this.allFlights.filter((flight) => {
        if (this.filters.status === "airborne" && flight.onGround) return false;
        if (this.filters.status === "ground" && !flight.onGround) return false;
        if (this.filters.status === "fresh" && flight.freshness !== "fresh") return false;
        if (minAltitude > 0 && (flight.altitudeFeet === null || flight.altitudeFeet < minAltitude)) return false;
        if (!search) return true;

        return [
          flight.callsign,
          flight.icao24,
          flight.originCountry,
          flight.airline?.name,
          flight.airline?.code,
          flight.sourceLabel
        ]
          .filter(Boolean)
          .some((value) => String(value).toUpperCase().includes(search));
      });

      this.renderVisuals();
      this.renderMetrics();
      this.renderList();
      this.renderSelectedFlight();
      this.elements.empty.classList.toggle("hidden", this.filteredFlights.length > 0);
    }

    renderVisuals() {
      const selected = this.getSelectedFlight();
      this.selectedTrack = this.getSelectedTrack(selected);
      const globeFlights = selected ? [selected] : this.filteredFlights;

      this.globe.updateFlights(globeFlights);
      this.map.updateFlights(this.filteredFlights);
      this.globe.setSelected(selected, this.selectedTrack, false);
      this.map.setSelected(selected, false, this.selectedTrack);
      this.renderFocusBadge(selected);
    }

    renderMetrics() {
      const airborne = this.filteredFlights.filter((flight) => !flight.onGround).length;
      const fresh = this.filteredFlights.filter((flight) => flight.freshness === "fresh").length;
      const avgAge = average(this.filteredFlights.map((flight) => flight.ageSeconds).filter(Number.isFinite));

      this.elements.metricReturned.textContent = formatCount(this.filteredFlights.length);
      this.elements.metricAirborne.textContent = formatCount(airborne);
      this.elements.metricFresh.textContent = formatCount(fresh);
      this.elements.metricAge.textContent = avgAge === null ? "--" : `${Math.round(avgAge)}s`;
      this.elements.listCount.textContent = formatCount(this.filteredFlights.length);
    }

    renderSource() {
      if (!this.meta) return;

      const source = this.meta.source || "unknown";
      const label = source === "opensky"
        ? "OpenSky Live"
        : source === "opensky-cache"
          ? "Cached"
          : source === "demo"
            ? "Demo"
            : "Unknown";

      this.elements.sourceBadge.textContent = label;
      this.elements.sourceBadge.className = `source-badge ${sourceClass(source)}`;
      this.elements.updatedAt.textContent = this.meta.sourceTime
        ? `Source ${formatDateTime(this.meta.sourceTime)}`
        : "Source time unavailable";
      this.elements.sourceSubtitle.textContent = `${this.meta.regionLabel || "Worldwide"} aircraft positions`;
    }

    renderAssessment() {
      if (!this.assessment) return;

      const readiness = this.assessment.livePositionReadiness || "limited";
      this.elements.assessmentVerdict.textContent = this.assessment.verdict || "No assessment available.";
      this.elements.readinessPill.textContent = titleCase(readiness);
      this.elements.readinessPill.className = `quality-pill quality-${readiness}`;
      this.elements.positionReadiness.textContent = titleCase(readiness);
      this.elements.routeReadiness.textContent = this.assessment.routeReadiness === "not_available" ? "Missing" : titleCase(this.assessment.routeReadiness);

      const remaining = this.meta?.rateLimit?.remaining;
      const retry = this.meta?.rateLimit?.retryAfterSeconds;
      this.elements.rateLimit.textContent = Number.isFinite(remaining)
        ? `${remaining} left`
        : Number.isFinite(retry)
          ? `Retry ${retry}s`
          : "Unknown";
    }

    renderList() {
      const fragment = document.createDocumentFragment();
      const shownFlights = this.filteredFlights.slice(0, MAX_LIST_ITEMS);

      shownFlights.forEach((flight) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `flight-row ${flight.id === this.selectedFlightId ? "selected" : ""}`;
        button.addEventListener("click", () => this.selectFlight(flight.id));

        const identity = document.createElement("div");
        const callsign = document.createElement("strong");
        callsign.textContent = flight.callsign || flight.icao24.toUpperCase();
        const subline = document.createElement("span");
        subline.textContent = flight.airline?.name || flight.originCountry || "Unknown operator";
        identity.append(callsign, subline);

        const freshness = document.createElement("span");
        freshness.className = `freshness-dot freshness-${flight.freshness}`;
        freshness.title = `${flight.freshness} data`;

        const meta = document.createElement("div");
        meta.className = "flight-meta";
        meta.append(
          textSpan(formatAltitude(flight.altitudeFeet)),
          textSpan(formatSpeed(flight.speedKnots)),
          textSpan(formatHeading(flight.heading)),
          textSpan(`${flight.ageSeconds}s old`)
        );

        button.append(identity, freshness, meta);
        fragment.appendChild(button);
      });

      if (this.filteredFlights.length > MAX_LIST_ITEMS) {
        const more = document.createElement("div");
        more.className = "details-empty";
        more.textContent = `Showing ${MAX_LIST_ITEMS.toLocaleString()} of ${this.filteredFlights.length.toLocaleString()} aircraft.`;
        fragment.appendChild(more);
      }

      this.elements.flightList.replaceChildren(fragment);
    }

    selectFlight(id) {
      this.selectedFlightId = id;
      const selected = this.getSelectedFlight();
      this.selectedTrack = this.getSelectedTrack(selected);
      this.persistSelection(selected);
      this.renderSelectedFlight();
      this.renderList();
      this.globe.updateFlights(selected ? [selected] : this.filteredFlights);
      this.globe.setSelected(selected, this.selectedTrack, true);
      this.map.setSelected(selected, this.currentView === "map", this.selectedTrack);
      this.renderFocusBadge(selected);
    }

    clearSelection() {
      this.selectedFlightId = null;
      this.selectedTrack = null;
      this.selectedSnapshot = null;
      this.persistSelection(null);
      this.renderSelectedFlight();
      this.renderList();
      this.renderVisuals();
    }

    getSelectedFlight() {
      if (!this.selectedFlightId) return null;
      const exact = this.allFlights.find((flight) => flight.id === this.selectedFlightId);
      if (exact) {
        this.persistSelection(exact);
        return exact;
      }

      const saved = this.selectedSnapshot;
      const fallback = saved
        ? this.allFlights.find((flight) => {
          const sameIcao = saved.icao24 && flight.icao24 === saved.icao24;
          const sameCallsign = saved.callsign && flight.callsign === saved.callsign;
          return sameIcao || sameCallsign;
        })
        : null;

      if (fallback) {
        this.selectedFlightId = fallback.id;
        this.persistSelection(fallback);
        return fallback;
      }

      return saved || null;
    }

    isLiveSelected(flight) {
      if (!flight) return false;
      return this.allFlights.some((candidate) => candidate.id === flight.id);
    }

    renderSelectedFlight() {
      const flight = this.getSelectedFlight();
      this.elements.selectedQuality.className = "quality-pill";

      if (!flight) {
        this.elements.selectedQuality.textContent = "None";
        this.elements.flightDetails.className = "details-empty";
        this.elements.flightDetails.textContent = "Select an aircraft on the globe, map, or list.";
        return;
      }

      const isLive = this.isLiveSelected(flight);
      this.elements.selectedQuality.textContent = isLive ? titleCase(flight.quality) : "Retained";
      this.elements.selectedQuality.className = `quality-pill ${isLive ? `quality-${flight.quality}` : "quality-medium"}`;
      this.elements.flightDetails.className = "";

      const wrapper = document.createElement("div");
      const title = document.createElement("div");
      title.className = "aircraft-title";

      const identity = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = flight.callsign || flight.icao24.toUpperCase();
      const operator = document.createElement("span");
      operator.textContent = flight.airline?.name || `${flight.originCountry} transponder`;
      identity.append(name, operator);

      const dot = document.createElement("span");
      dot.className = `freshness-dot freshness-${flight.freshness}`;
      dot.title = `${flight.freshness} data`;
      title.append(identity, dot);

      const grid = document.createElement("dl");
      grid.className = "detail-grid";
      const track = this.selectedTrack || this.getSelectedTrack(flight);
      [
        ["ICAO24", flight.icao24.toUpperCase()],
        ["Position", `${flight.latitude.toFixed(3)}, ${flight.longitude.toFixed(3)}`],
        ["Altitude", formatAltitude(flight.altitudeFeet)],
        ["Speed", formatSpeed(flight.speedKnots)],
        ["Heading", formatHeading(flight.heading)],
        ["Vertical", formatVerticalRate(flight.verticalRateFpm)],
        ["Signal", `${flight.sourceLabel} / ${flight.ageSeconds}s`],
        ["State", isLive ? "Live refresh" : "Last known"],
        ["Route", flight.route ? `${flight.route.origin} to ${flight.route.destination}` : "Unavailable"]
      ].forEach(([label, value]) => {
        grid.appendChild(detailItem(label, value));
      });

      const trackSummary = document.createElement("div");
      trackSummary.className = "track-summary";
      trackSummary.append(
        summaryItem("Globe", "Selected focus"),
        summaryItem("Track", describeTrack(track))
      );

      wrapper.append(title, grid, trackSummary);
      this.elements.flightDetails.replaceChildren(wrapper);
    }

    setView(view) {
      this.currentView = view;
      const isGlobe = view === "globe";
      this.elements.globeModeBtn.classList.toggle("active", isGlobe);
      this.elements.mapModeBtn.classList.toggle("active", !isGlobe);
      this.elements.globeModeBtn.setAttribute("aria-selected", String(isGlobe));
      this.elements.mapModeBtn.setAttribute("aria-selected", String(!isGlobe));
      this.elements.globeView.classList.toggle("active", isGlobe);
      this.elements.mapView.classList.toggle("active", !isGlobe);

      if (isGlobe) {
        this.globe.resize();
        const selected = this.getSelectedFlight();
        this.globe.setSelected(selected, this.getSelectedTrack(selected), Boolean(selected));
      } else {
        this.map.invalidateSize();
        const selected = this.getSelectedFlight();
        this.map.setSelected(selected, true, this.getSelectedTrack(selected));
      }
    }

    renderFocusBadge(flight) {
      if (!flight) {
        this.elements.focusBadge.classList.add("hidden");
        this.elements.clearSelectionBtn.classList.add("hidden");
        this.elements.globeHint.textContent = "Drag to rotate. Scroll to zoom.";
        return;
      }

      this.elements.focusCallsign.textContent = flight.callsign || flight.icao24.toUpperCase();
      this.elements.focusBadge.classList.remove("hidden");
      this.elements.clearSelectionBtn.classList.remove("hidden");
      this.elements.globeHint.textContent = "Selected aircraft only";
    }

    setLoading(isLoading) {
      this.elements.loading.classList.toggle("hidden", !isLoading);
      this.elements.refreshBtn.disabled = isLoading;
    }

    renderError(error) {
      this.elements.sourceBadge.textContent = "Error";
      this.elements.sourceBadge.className = "source-badge source-demo";
      this.elements.updatedAt.textContent = error.message;
      this.elements.assessmentVerdict.textContent = "The local flight API could not be reached.";
    }
  }

  class GlobeRenderer {
    constructor(canvas, onSelect) {
      this.canvas = canvas;
      this.onSelect = onSelect;
      this.scene = null;
      this.camera = null;
      this.renderer = null;
      this.group = null;
      this.flightMesh = null;
      this.selectedMesh = null;
      this.pathGroup = null;
      this.raycaster = null;
      this.pointer = null;
      this.flights = [];
      this.capacity = 0;
      this.rotation = { x: -0.28, y: 0.35 };
      this.zoom = 5.2;
      this.dragging = false;
      this.dragStart = null;
      this.dragDistance = 0;
      this.dummy = null;
      this.autoRotate = true;
    }

    init() {
      if (!window.THREE) {
        console.error("Three.js failed to load.");
        return;
      }

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: true
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;

      this.group = new THREE.Group();
      this.group.rotation.x = this.rotation.x;
      this.group.rotation.y = this.rotation.y;
      this.scene.add(this.group);

      const ambient = new THREE.AmbientLight(0xffffff, 1.35);
      const key = new THREE.DirectionalLight(0xffffff, 2.2);
      key.position.set(4, 2, 5);
      this.scene.add(ambient, key);

      this.addStars();
      this.addGlobe();
      this.pathGroup = new THREE.Group();
      this.group.add(this.pathGroup);
      this.addSelectedMarker();

      this.raycaster = new THREE.Raycaster();
      this.pointer = new THREE.Vector2();
      this.dummy = new THREE.Object3D();

      this.bindControls();
      this.resize();
      window.addEventListener("resize", () => this.resize());
      requestAnimationFrame(() => this.animate());
    }

    addStars() {
      const geometry = new THREE.BufferGeometry();
      const positions = [];

      for (let index = 0; index < 900; index += 1) {
        const radius = 28 + Math.random() * 18;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        positions.push(
          radius * Math.sin(phi) * Math.cos(theta),
          radius * Math.sin(phi) * Math.sin(theta),
          radius * Math.cos(phi)
        );
      }

      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const material = new THREE.PointsMaterial({
        color: 0xf4f1e8,
        size: 0.035,
        transparent: true,
        opacity: 0.5,
        depthWrite: false
      });
      this.scene.add(new THREE.Points(geometry, material));
    }

    addGlobe() {
      const loader = new THREE.TextureLoader();
      const texture = loader.load(CONFIG.globe?.textureUrl || "assets/earth-blue-marble.jpg");
      texture.colorSpace = THREE.SRGBColorSpace;

      const globe = new THREE.Mesh(
        new THREE.SphereGeometry(GLOBE_RADIUS, 96, 96),
        new THREE.MeshPhongMaterial({
          map: texture,
          shininess: 8,
          specular: new THREE.Color(0x1b2c2d)
        })
      );
      this.group.add(globe);

      const atmosphere = new THREE.Mesh(
        new THREE.SphereGeometry(GLOBE_RADIUS * 1.018, 96, 96),
        new THREE.MeshBasicMaterial({
          color: 0x45d6c6,
          transparent: true,
          opacity: 0.09,
          side: THREE.BackSide
        })
      );
      this.group.add(atmosphere);
    }

    addSelectedMarker() {
      this.selectedMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 18, 18),
        new THREE.MeshBasicMaterial({ color: 0xf0b44f })
      );
      this.selectedMesh.visible = false;
      this.group.add(this.selectedMesh);
    }

    bindControls() {
      this.canvas.addEventListener("pointerdown", (event) => {
        this.dragging = true;
        this.autoRotate = false;
        this.dragDistance = 0;
        this.dragStart = {
          x: event.clientX,
          y: event.clientY,
          rotationX: this.rotation.x,
          rotationY: this.rotation.y
        };
        this.canvas.setPointerCapture(event.pointerId);
      });

      this.canvas.addEventListener("pointermove", (event) => {
        if (!this.dragging || !this.dragStart) return;
        const dx = event.clientX - this.dragStart.x;
        const dy = event.clientY - this.dragStart.y;
        this.dragDistance = Math.max(this.dragDistance, Math.abs(dx) + Math.abs(dy));
        this.rotation.y = this.dragStart.rotationY + dx * 0.006;
        this.rotation.x = clamp(this.dragStart.rotationX + dy * 0.004, -1.25, 1.25);
      });

      this.canvas.addEventListener("pointerup", (event) => {
        if (this.dragDistance < 8) {
          this.pickFlight(event);
        }
        this.dragging = false;
        this.dragStart = null;
        this.canvas.releasePointerCapture(event.pointerId);
      });

      this.canvas.addEventListener("wheel", (event) => {
        event.preventDefault();
        this.zoom = clamp(this.zoom + event.deltaY * 0.004, 3.25, 8.5);
        this.autoRotate = false;
      }, { passive: false });
    }

    updateFlights(flights) {
      this.flights = flights;
      if (!this.scene) return;

      if (!this.flightMesh || flights.length > this.capacity) {
        this.rebuildFlightMesh(Math.max(flights.length, 1));
      }

      flights.forEach((flight, index) => {
        const altitudeBoost = clamp((flight.altitudeFeet || 0) / 45000, 0, 1) * 0.085;
        const point = latLonToGlobePoint(flight.latitude, flight.longitude, GLOBE_RADIUS + 0.035 + altitudeBoost);
        const scale = flight.onGround ? 0.68 : 1;
        this.dummy.position.set(point.x, point.y, point.z);
        this.dummy.scale.setScalar(scale);
        this.dummy.updateMatrix();
        this.flightMesh.setMatrixAt(index, this.dummy.matrix);
        this.flightMesh.setColorAt(index, colorForFlight(flight));
      });

      this.flightMesh.count = flights.length;
      this.flightMesh.instanceMatrix.needsUpdate = true;
      if (this.flightMesh.instanceColor) {
        this.flightMesh.instanceColor.needsUpdate = true;
      }
      this.flightMesh.material.needsUpdate = true;
    }

    rebuildFlightMesh(capacity) {
      if (this.flightMesh) {
        this.group.remove(this.flightMesh);
        this.flightMesh.geometry.dispose();
        this.flightMesh.material.dispose();
      }

      this.capacity = capacity;
      const geometry = new THREE.SphereGeometry(0.028, 12, 12);
      const material = new THREE.MeshBasicMaterial({
        color: 0x45d6c6,
        transparent: false
      });
      this.flightMesh = new THREE.InstancedMesh(geometry, material, capacity);
      this.flightMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.flightMesh.count = 0;
      this.group.add(this.flightMesh);
    }

    setSelected(flight, track, shouldFocus) {
      if (!this.selectedMesh) return;
      if (!flight) {
        this.selectedMesh.visible = false;
        this.clearTrack();
        return;
      }

      if (shouldFocus) {
        this.focusOnFlight(flight);
      }

      const point = latLonToGlobePoint(flight.latitude, flight.longitude, GLOBE_RADIUS + 0.13);
      this.selectedMesh.position.set(point.x, point.y, point.z);
      this.selectedMesh.visible = true;
      this.drawTrack(track);
    }

    focusOnFlight(flight) {
      if (!isValidCoordinate(flight.latitude, flight.longitude)) return;
      this.rotation.x = clamp(degreesToRadians(flight.latitude), -1.25, 1.25);
      this.rotation.y = degreesToRadians(-90 - flight.longitude);
      this.autoRotate = false;
      this.zoom = Math.min(this.zoom, 4.6);
    }

    clearTrack() {
      if (!this.pathGroup) return;
      this.pathGroup.children.forEach((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) child.material.dispose();
      });
      this.pathGroup.clear();
    }

    drawTrack(track) {
      if (!this.pathGroup) return;
      this.clearTrack();
      if (!track) return;

      if (track.route?.length > 1) {
        this.pathGroup.add(createGlobeLine(samplePath(track.route, 42), 0x45d6c6, 0.52, 0.105));
      }

      if (track.trail?.length > 1) {
        this.pathGroup.add(createGlobeLine(track.trail, 0xf0b44f, 0.9, 0.13));
      }

      if (track.projection?.length > 1) {
        this.pathGroup.add(createGlobeLine(track.projection, 0xff7468, 0.8, 0.15));
      }
    }

    pickFlight(event) {
      if (!this.flightMesh || !this.flights.length) return;
      const rect = this.canvas.getBoundingClientRect();
      this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = this.raycaster.intersectObject(this.flightMesh, false)[0];

      if (hit && Number.isInteger(hit.instanceId)) {
        const flight = this.flights[hit.instanceId];
        if (flight) {
          this.onSelect(flight.id);
        }
      }
    }

    resize() {
      if (!this.renderer || !this.camera) return;
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }

    animate() {
      if (!this.renderer) return;
      if (this.autoRotate) {
        this.rotation.y += 0.0013;
      }

      this.group.rotation.x = this.rotation.x;
      this.group.rotation.y = this.rotation.y;
      this.camera.position.set(0, 0, this.zoom);
      this.camera.lookAt(0, 0, 0);
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(() => this.animate());
    }
  }

  class MapRenderer {
    constructor(container, onSelect) {
      this.container = container;
      this.onSelect = onSelect;
      this.map = null;
      this.layer = null;
      this.renderer = null;
      this.markers = new Map();
      this.pathLayer = null;
      this.selectedId = null;
    }

    init() {
      if (!window.L) {
        console.error("Leaflet failed to load.");
        return;
      }

      this.renderer = L.canvas({ padding: 0.5 });
      this.map = L.map(this.container, {
        center: CONFIG.map?.center || [25, 0],
        zoom: CONFIG.map?.zoom || 2,
        preferCanvas: true,
        worldCopyJump: true
      });

      L.tileLayer(CONFIG.map?.tileUrl, {
        attribution: CONFIG.map?.attribution,
        maxZoom: 10
      }).addTo(this.map);

      this.layer = L.layerGroup().addTo(this.map);
      this.pathLayer = L.layerGroup().addTo(this.map);
    }

    updateFlights(flights) {
      if (!this.map || !this.layer) return;

      this.layer.clearLayers();
      this.markers.clear();
      const limit = Number(CONFIG.twoDMarkerLimit || 2200);
      flights.slice(0, limit).forEach((flight) => {
        const marker = L.circleMarker([flight.latitude, flight.longitude], {
          renderer: this.renderer,
          radius: flight.id === this.selectedId ? 7 : flight.onGround ? 3 : 4,
          color: leafletColorForFlight(flight),
          fillColor: leafletColorForFlight(flight),
          fillOpacity: flight.onGround ? 0.55 : 0.86,
          weight: flight.id === this.selectedId ? 2 : 1
        });

        marker.bindPopup(mapPopup(flight));
        marker.on("click", () => this.onSelect(flight.id));
        marker.addTo(this.layer);
        this.markers.set(flight.id, marker);
      });
    }

    setSelected(flight, panToFlight, track) {
      if (!this.map) return;
      this.selectedId = flight?.id || null;
      this.drawTrack(flight, track);

      this.markers.forEach((marker, id) => {
        const selected = id === this.selectedId;
        marker.setStyle({
          radius: selected ? 7 : 4,
          color: selected ? "#f0b44f" : marker.options.fillColor,
          weight: selected ? 2 : 1
        });
      });

      if (flight && panToFlight) {
        this.map.setView([flight.latitude, flight.longitude], Math.max(this.map.getZoom(), 5), { animate: true });
        const marker = this.markers.get(flight.id);
        if (marker) {
          marker.openPopup();
        }
      }
    }

    drawTrack(flight, track) {
      if (!this.pathLayer) return;
      this.pathLayer.clearLayers();
      if (!flight || !track) return;

      if (track.route?.length > 1) {
        L.polyline(toLatLngs(samplePath(track.route, 72)), {
          color: "#45d6c6",
          opacity: 0.54,
          weight: 2
        }).addTo(this.pathLayer);
      }

      if (track.trail?.length > 1) {
        L.polyline(toLatLngs(track.trail), {
          color: "#f0b44f",
          opacity: 0.92,
          weight: 4
        }).addTo(this.pathLayer);
      }

      if (track.projection?.length > 1) {
        L.polyline(toLatLngs(track.projection), {
          color: "#ff7468",
          dashArray: "7 7",
          opacity: 0.92,
          weight: 3
        }).addTo(this.pathLayer);
      }

      L.circleMarker([flight.latitude, flight.longitude], {
        radius: 8,
        color: "#f0b44f",
        fillColor: "#f0b44f",
        fillOpacity: 0.92,
        weight: 2
      }).bindPopup(mapPopup(flight)).addTo(this.pathLayer);
    }

    invalidateSize() {
      if (this.map) {
        window.setTimeout(() => this.map.invalidateSize(), 0);
      }
    }
  }

  function detailItem(label, value) {
    const item = document.createElement("div");
    item.className = "detail-item";
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    item.append(dt, dd);
    return item;
  }

  function textSpan(value) {
    const span = document.createElement("span");
    span.textContent = value;
    return span;
  }

  function summaryItem(label, value) {
    const item = document.createElement("div");
    const labelNode = document.createElement("span");
    const valueNode = document.createElement("strong");
    labelNode.textContent = label;
    valueNode.textContent = value;
    item.append(labelNode, valueNode);
    return item;
  }

  function describeTrack(track) {
    if (!track) return "Position only";
    if (track.route?.length > 1) return "Full route available";
    if (track.trail?.length > 1 && track.projection?.length > 1) {
      return `${track.trail.length}-point trail + ${track.projectionMinutes} min projection`;
    }
    if (track.trail?.length > 1) return `${track.trail.length}-point session trail`;
    if (track.projection?.length > 1) return `${track.projectionMinutes} min projection`;
    return "Position only";
  }

  function getRoutePath(flight) {
    const route = flight?.route;
    if (!route) return null;

    if (Array.isArray(route.path)) {
      const path = route.path.map(normalizePoint).filter(Boolean);
      return path.length > 1 ? path : null;
    }

    const origin = normalizePoint(route.originPosition || route.departurePosition || route.from);
    const destination = normalizePoint(route.destinationPosition || route.arrivalPosition || route.to);
    return origin && destination ? [origin, destination] : null;
  }

  function getProjectedPath(flight, minutes) {
    if (!flight || flight.onGround) return null;
    if (!Number.isFinite(flight.heading) || !Number.isFinite(flight.speedKnots)) return null;
    if (!isValidCoordinate(flight.latitude, flight.longitude)) return null;

    const distanceKm = flight.speedKnots * 1.852 * (minutes / 60);
    if (!Number.isFinite(distanceKm) || distanceKm <= 0) return null;

    return [
      { lat: flight.latitude, lon: flight.longitude },
      projectPoint(flight.latitude, flight.longitude, flight.heading, distanceKm)
    ];
  }

  function projectPoint(lat, lon, bearingDeg, distanceKm) {
    const earthRadiusKm = 6371;
    const angularDistance = distanceKm / earthRadiusKm;
    const bearing = degreesToRadians(bearingDeg);
    const lat1 = degreesToRadians(lat);
    const lon1 = degreesToRadians(lon);
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angularDistance)
      + Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearing)
    );
    const lon2 = lon1 + Math.atan2(
      Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(lat1),
      Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2)
    );

    return {
      lat: radiansToDegrees(lat2),
      lon: normalizeLongitude(radiansToDegrees(lon2))
    };
  }

  function normalizePoint(point) {
    if (!point) return null;
    const lat = Number(point.lat ?? point.latitude);
    const lon = Number(point.lon ?? point.lng ?? point.longitude);
    return isValidCoordinate(lat, lon) ? { lat, lon } : null;
  }

  function toLatLngs(points) {
    return points
      .map(normalizePoint)
      .filter(Boolean)
      .map((point) => [point.lat, point.lon]);
  }

  function samplePath(points, segmentsPerLeg) {
    const normalized = points.map(normalizePoint).filter(Boolean);
    if (normalized.length < 2) return normalized;

    const sampled = [];
    for (let index = 0; index < normalized.length - 1; index += 1) {
      const start = normalized[index];
      const end = normalized[index + 1];
      const segments = Math.max(2, segmentsPerLeg);

      for (let step = 0; step <= segments; step += 1) {
        if (index > 0 && step === 0) continue;
        sampled.push(interpolateGeoPoint(start, end, step / segments));
      }
    }

    return sampled;
  }

  function interpolateGeoPoint(start, end, t) {
    const from = geoToVector(start.lat, start.lon);
    const to = geoToVector(end.lat, end.lon);
    const omega = Math.acos(clamp(dot(from, to), -1, 1));
    const sinOmega = Math.sin(omega);

    if (sinOmega < 0.0001) {
      return {
        lat: start.lat + (end.lat - start.lat) * t,
        lon: start.lon + (end.lon - start.lon) * t
      };
    }

    const a = Math.sin((1 - t) * omega) / sinOmega;
    const b = Math.sin(t * omega) / sinOmega;
    return vectorToGeo({
      x: a * from.x + b * to.x,
      y: a * from.y + b * to.y,
      z: a * from.z + b * to.z
    });
  }

  function createGlobeLine(points, color, opacity, altitudeOffset) {
    const positions = points
      .map(normalizePoint)
      .filter(Boolean)
      .flatMap((point) => {
        const globePoint = latLonToGlobePoint(point.lat, point.lon, GLOBE_RADIUS + altitudeOffset);
        return [globePoint.x, globePoint.y, globePoint.z];
      });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const material = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthTest: true
    });
    return new THREE.Line(geometry, material);
  }

  function latLonToGlobePoint(lat, lon, radius) {
    const phi = degreesToRadians(90 - lat);
    const theta = degreesToRadians(lon + 180);
    return {
      x: -radius * Math.sin(phi) * Math.cos(theta),
      y: radius * Math.cos(phi),
      z: radius * Math.sin(phi) * Math.sin(theta)
    };
  }

  function geoToVector(lat, lon) {
    const latRad = degreesToRadians(lat);
    const lonRad = degreesToRadians(lon);
    return {
      x: Math.cos(latRad) * Math.cos(lonRad),
      y: Math.cos(latRad) * Math.sin(lonRad),
      z: Math.sin(latRad)
    };
  }

  function vectorToGeo(vector) {
    const hyp = Math.sqrt(vector.x * vector.x + vector.y * vector.y);
    return {
      lat: radiansToDegrees(Math.atan2(vector.z, hyp)),
      lon: normalizeLongitude(radiansToDegrees(Math.atan2(vector.y, vector.x)))
    };
  }

  function dot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function colorForFlight(flight) {
    if (!window.THREE) return null;
    if (flight.onGround) return new THREE.Color(0xaab0ad);
    if (flight.freshness === "fresh") return new THREE.Color(0x45d6c6);
    if (flight.freshness === "warm") return new THREE.Color(0xf0b44f);
    return new THREE.Color(0xff7468);
  }

  function leafletColorForFlight(flight) {
    if (flight.onGround) return "#7e8887";
    if (flight.freshness === "fresh") return "#6edc86";
    if (flight.freshness === "warm") return "#f1c45d";
    return "#ff7468";
  }

  function mapPopup(flight) {
    return `
      <div class="map-popup">
        <strong>${escapeHtml(flight.callsign || flight.icao24.toUpperCase())}</strong>
        <span>${escapeHtml(flight.airline?.name || flight.originCountry || "Unknown")}</span>
        <span>${escapeHtml(formatAltitude(flight.altitudeFeet))} / ${escapeHtml(formatSpeed(flight.speedKnots))}</span>
        <span>${escapeHtml(flight.sourceLabel)} / ${flight.ageSeconds}s old</span>
      </div>
    `;
  }

  function sourceClass(source) {
    if (source === "opensky") return "source-live";
    if (source === "opensky-cache") return "source-cache";
    if (source === "demo") return "source-demo";
    return "source-loading";
  }

  function formatAltitude(value) {
    if (!Number.isFinite(value)) return "Unknown";
    return `${Math.round(value).toLocaleString()} ft`;
  }

  function formatSpeed(value) {
    if (!Number.isFinite(value)) return "Unknown speed";
    return `${Math.round(value).toLocaleString()} kt`;
  }

  function formatHeading(value) {
    if (!Number.isFinite(value)) return "Unknown heading";
    return `${Math.round(value)} deg`;
  }

  function formatVerticalRate(value) {
    if (!Number.isFinite(value)) return "Unknown";
    const rounded = Math.round(value);
    if (rounded === 0) return "Level";
    return `${rounded.toLocaleString()} fpm`;
  }

  function formatCount(value) {
    return Number(value || 0).toLocaleString();
  }

  function formatDateTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "unknown";
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function average(values) {
    if (!values.length) return null;
    return values.reduce((total, value) => total + value, 0) / values.length;
  }

  function titleCase(value) {
    return String(value || "--")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function degreesToRadians(value) {
    return value * Math.PI / 180;
  }

  function radiansToDegrees(value) {
    return value * 180 / Math.PI;
  }

  function normalizeLongitude(value) {
    return ((((value + 180) % 360) + 360) % 360) - 180;
  }

  function isValidCoordinate(lat, lon) {
    return Number.isFinite(lat)
      && Number.isFinite(lon)
      && lat >= -90
      && lat <= 90
      && lon >= -180
      && lon <= 180;
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  document.addEventListener("DOMContentLoaded", () => {
    const dashboard = new FlightDashboard();
    dashboard.init();
    window.flightDashboard = dashboard;
  });
}());
