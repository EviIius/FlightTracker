// Flight Tracker Application
class FlightTracker {
    constructor() {
        this.map = null;
        this.flights = [];
        this.flightMarkers = [];
        this.selectedFlight = null;
        this.updateInterval = null;
        
        // API configuration - Using AviationStack API (requires API key)
        this.apiKey = 'YOUR_API_KEY_HERE'; // Replace with actual API key
        this.apiBaseUrl = 'http://api.aviationstack.com/v1';
        
        this.init();
    }

    async init() {
        this.initMap();
        this.bindEvents();
        await this.loadFlights();
        this.startAutoUpdate();
    }

    initMap() {
        // Initialize Leaflet map centered on world view
        this.map = L.map('map').setView([20, 0], 2);
        
        // Add OpenStreetMap tiles
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenStreetMap contributors'
        }).addTo(this.map);

        // Add custom styling for flight paths
        this.flightPathStyle = {
            color: '#3498db',
            weight: 3,
            opacity: 0.7,
            dashArray: '10, 5'
        };

        // Custom airplane icon
        this.airplaneIcon = L.divIcon({
            className: 'airplane-icon',
            html: '<div style="font-size: 20px; color: #e74c3c;">✈️</div>',
            iconSize: [30, 30],
            iconAnchor: [15, 15]
        });
    }

    bindEvents() {
        const searchBtn = document.getElementById('searchBtn');
        const flightSearch = document.getElementById('flightSearch');
        const countryFilter = document.getElementById('countryFilter');
        const airlineFilter = document.getElementById('airlineFilter');

        searchBtn.addEventListener('click', () => this.searchFlight());
        flightSearch.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.searchFlight();
        });
        
        countryFilter.addEventListener('change', () => this.filterFlights());
        airlineFilter.addEventListener('change', () => this.filterFlights());
    }

    showLoading(show = true) {
        const loading = document.getElementById('loading');
        loading.classList.toggle('show', show);
    }

    async loadFlights() {
        this.showLoading(true);
        
        try {
            // For demo purposes, we'll use mock data since API keys are sensitive
            // In production, you would make actual API calls here
            const mockFlights = this.generateMockFlights();
            this.flights = mockFlights;
            
            this.displayFlights();
            this.populateFilters();
            
        } catch (error) {
            console.error('Error loading flights:', error);
            this.showError('Failed to load flight data. Please try again.');
        } finally {
            this.showLoading(false);
        }
    }

    // Generate mock flight data for demonstration
    generateMockFlights() {
        const airlines = ['AA', 'BA', 'LH', 'AF', 'KL', 'UA', 'DL', 'EK', 'QR', 'JL'];
        const airports = [
            { code: 'JFK', name: 'John F. Kennedy International', lat: 40.6413, lng: -73.7781, country: 'USA' },
            { code: 'LHR', name: 'London Heathrow', lat: 51.4700, lng: -0.4543, country: 'UK' },
            { code: 'CDG', name: 'Charles de Gaulle', lat: 49.0097, lng: 2.5479, country: 'France' },
            { code: 'DXB', name: 'Dubai International', lat: 25.2532, lng: 55.3657, country: 'UAE' },
            { code: 'NRT', name: 'Narita International', lat: 35.7720, lng: 140.3929, country: 'Japan' },
            { code: 'LAX', name: 'Los Angeles International', lat: 33.9425, lng: -118.4081, country: 'USA' },
            { code: 'FRA', name: 'Frankfurt am Main', lat: 50.0379, lng: 8.5622, country: 'Germany' },
            { code: 'SIN', name: 'Singapore Changi', lat: 1.3644, lng: 103.9915, country: 'Singapore' },
            { code: 'SYD', name: 'Sydney Kingsford Smith', lat: -33.9399, lng: 151.1753, country: 'Australia' },
            { code: 'AMS', name: 'Amsterdam Schiphol', lat: 52.3105, lng: 4.7683, country: 'Netherlands' }
        ];

        const flights = [];
        
        for (let i = 0; i < 50; i++) {
            const airline = airlines[Math.floor(Math.random() * airlines.length)];
            const flightNumber = airline + (Math.floor(Math.random() * 9000) + 1000);
            const departure = airports[Math.floor(Math.random() * airports.length)];
            const arrival = airports[Math.floor(Math.random() * airports.length)];
            
            if (departure.code === arrival.code) continue;

            // Calculate current position along the route (0-1)
            const progress = Math.random();
            const currentLat = departure.lat + (arrival.lat - departure.lat) * progress;
            const currentLng = departure.lng + (arrival.lng - departure.lng) * progress;

            flights.push({
                flight_number: flightNumber,
                airline: airline,
                departure: departure,
                arrival: arrival,
                current_position: {
                    lat: currentLat,
                    lng: currentLng
                },
                altitude: Math.floor(Math.random() * 40000) + 5000,
                speed: Math.floor(Math.random() * 200) + 400,
                status: Math.random() > 0.8 ? 'delayed' : 'active',
                progress: progress
            });
        }

        return flights;
    }

    displayFlights() {
        // Clear existing markers
        this.flightMarkers.forEach(marker => this.map.removeLayer(marker));
        this.flightMarkers = [];

        // Add flight markers to map
        this.flights.forEach(flight => {
            const marker = L.marker([flight.current_position.lat, flight.current_position.lng], {
                icon: this.airplaneIcon
            }).addTo(this.map);

            // Add popup with flight information
            const popupContent = this.createPopupContent(flight);
            marker.bindPopup(popupContent);

            // Add click event to select flight
            marker.on('click', () => this.selectFlight(flight));

            // Draw flight path
            this.drawFlightPath(flight);

            this.flightMarkers.push(marker);
        });

        // Update flight list in sidebar
        this.updateFlightList();
    }

    createPopupContent(flight) {
        return `
            <div class="custom-popup">
                <div class="popup-title">${flight.flight_number}</div>
                <div class="popup-content">
                    <strong>From:</strong> ${flight.departure.name} (${flight.departure.code})<br>
                    <strong>To:</strong> ${flight.arrival.name} (${flight.arrival.code})<br>
                    <strong>Altitude:</strong> ${flight.altitude.toLocaleString()} ft<br>
                    <strong>Speed:</strong> ${flight.speed} mph<br>
                    <strong>Status:</strong> ${flight.status}
                </div>
            </div>
        `;
    }

    drawFlightPath(flight) {
        const pathCoords = [
            [flight.departure.lat, flight.departure.lng],
            [flight.current_position.lat, flight.current_position.lng],
            [flight.arrival.lat, flight.arrival.lng]
        ];

        // Draw completed path (solid line)
        const completedPath = [
            [flight.departure.lat, flight.departure.lng],
            [flight.current_position.lat, flight.current_position.lng]
        ];

        L.polyline(completedPath, {
            ...this.flightPathStyle,
            dashArray: null,
            weight: 2,
            opacity: 0.8
        }).addTo(this.map);

        // Draw remaining path (dashed line)
        const remainingPath = [
            [flight.current_position.lat, flight.current_position.lng],
            [flight.arrival.lat, flight.arrival.lng]
        ];

        L.polyline(remainingPath, {
            ...this.flightPathStyle,
            weight: 2,
            opacity: 0.4
        }).addTo(this.map);

        // Add airport markers
        L.circleMarker([flight.departure.lat, flight.departure.lng], {
            radius: 5,
            fillColor: '#27ae60',
            color: '#27ae60',
            weight: 2,
            opacity: 1,
            fillOpacity: 0.8
        }).addTo(this.map).bindPopup(`Departure: ${flight.departure.name}`);

        L.circleMarker([flight.arrival.lat, flight.arrival.lng], {
            radius: 5,
            fillColor: '#e74c3c',
            color: '#e74c3c',
            weight: 2,
            opacity: 1,
            fillOpacity: 0.8
        }).addTo(this.map).bindPopup(`Arrival: ${flight.arrival.name}`);
    }

    updateFlightList() {
        const flightList = document.getElementById('flightList');
        
        if (this.flights.length === 0) {
            flightList.innerHTML = '<p>No flights found</p>';
            return;
        }

        const flightItems = this.flights.map(flight => `
            <div class="flight-item" onclick="flightTracker.selectFlight(${JSON.stringify(flight).replace(/"/g, '&quot;')})">
                <div class="flight-number">${flight.flight_number}</div>
                <div class="flight-route">${flight.departure.code} → ${flight.arrival.code}</div>
            </div>
        `).join('');

        flightList.innerHTML = flightItems;
    }

    selectFlight(flight) {
        if (typeof flight === 'string') {
            flight = JSON.parse(flight);
        }
        
        this.selectedFlight = flight;
        
        // Update flight details in sidebar
        const flightDetails = document.getElementById('flightDetails');
        flightDetails.innerHTML = `
            <div class="flight-details-content">
                <div class="detail-row">
                    <span class="detail-label">Flight:</span>
                    <span>${flight.flight_number}</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">Airline:</span>
                    <span>${flight.airline}</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">From:</span>
                    <span>${flight.departure.name} (${flight.departure.code})</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">To:</span>
                    <span>${flight.arrival.name} (${flight.arrival.code})</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">Altitude:</span>
                    <span>${flight.altitude.toLocaleString()} ft</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">Speed:</span>
                    <span>${flight.speed} mph</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">Status:</span>
                    <span style="color: ${flight.status === 'active' ? '#27ae60' : '#e74c3c'}">${flight.status}</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">Progress:</span>
                    <span>${Math.round(flight.progress * 100)}%</span>
                </div>
            </div>
        `;

        // Center map on selected flight
        this.map.setView([flight.current_position.lat, flight.current_position.lng], 6);

        // Highlight selected flight in the list
        document.querySelectorAll('.flight-item').forEach(item => {
            item.classList.remove('selected');
            if (item.textContent.includes(flight.flight_number)) {
                item.classList.add('selected');
            }
        });
    }

    populateFilters() {
        const countries = [...new Set(this.flights.map(f => f.departure.country))].sort();
        const airlines = [...new Set(this.flights.map(f => f.airline))].sort();

        const countryFilter = document.getElementById('countryFilter');
        const airlineFilter = document.getElementById('airlineFilter');

        // Populate country filter
        countries.forEach(country => {
            const option = document.createElement('option');
            option.value = country;
            option.textContent = country;
            countryFilter.appendChild(option);
        });

        // Populate airline filter
        airlines.forEach(airline => {
            const option = document.createElement('option');
            option.value = airline;
            option.textContent = airline;
            airlineFilter.appendChild(option);
        });
    }

    filterFlights() {
        const countryFilter = document.getElementById('countryFilter').value;
        const airlineFilter = document.getElementById('airlineFilter').value;

        let filteredFlights = this.flights;

        if (countryFilter) {
            filteredFlights = filteredFlights.filter(f => 
                f.departure.country === countryFilter || f.arrival.country === countryFilter
            );
        }

        if (airlineFilter) {
            filteredFlights = filteredFlights.filter(f => f.airline === airlineFilter);
        }

        // Update display with filtered flights
        this.flights = filteredFlights;
        this.displayFlights();
    }

    searchFlight() {
        const searchTerm = document.getElementById('flightSearch').value.trim().toUpperCase();
        
        if (!searchTerm) {
            this.showError('Please enter a flight number to search');
            return;
        }

        const foundFlight = this.flights.find(f => 
            f.flight_number.toUpperCase().includes(searchTerm)
        );

        if (foundFlight) {
            this.selectFlight(foundFlight);
            document.getElementById('flightSearch').value = '';
        } else {
            this.showError(`Flight ${searchTerm} not found`);
        }
    }

    showError(message) {
        const flightDetails = document.getElementById('flightDetails');
        flightDetails.innerHTML = `<div class="error">${message}</div>`;
        setTimeout(() => {
            if (this.selectedFlight) {
                this.selectFlight(this.selectedFlight);
            } else {
                flightDetails.innerHTML = '<p>Select a flight on the map to view details</p>';
            }
        }, 3000);
    }

    startAutoUpdate() {
        // Update flight positions every 30 seconds
        this.updateInterval = setInterval(() => {
            this.updateFlightPositions();
        }, 30000);
    }

    updateFlightPositions() {
        // Simulate flight movement by updating positions
        this.flights.forEach(flight => {
            if (flight.status === 'active' && flight.progress < 1) {
                // Move flight along its route
                flight.progress = Math.min(flight.progress + 0.01, 1);
                
                flight.current_position.lat = flight.departure.lat + 
                    (flight.arrival.lat - flight.departure.lat) * flight.progress;
                flight.current_position.lng = flight.departure.lng + 
                    (flight.arrival.lng - flight.departure.lng) * flight.progress;

                // Update altitude and speed with some variation
                flight.altitude += (Math.random() - 0.5) * 1000;
                flight.speed += (Math.random() - 0.5) * 20;
                
                // Ensure realistic bounds
                flight.altitude = Math.max(5000, Math.min(45000, flight.altitude));
                flight.speed = Math.max(300, Math.min(700, flight.speed));
            }
        });

        // Refresh display
        this.displayFlights();
        
        // Update selected flight details if one is selected
        if (this.selectedFlight) {
            const updatedFlight = this.flights.find(f => 
                f.flight_number === this.selectedFlight.flight_number
            );
            if (updatedFlight) {
                this.selectFlight(updatedFlight);
            }
        }
    }

    destroy() {
        if (this.updateInterval) {
            clearInterval(this.updateInterval);
        }
    }
}

// Initialize the flight tracker when the page loads
let flightTracker;
document.addEventListener('DOMContentLoaded', () => {
    flightTracker = new FlightTracker();
});

// Clean up on page unload
window.addEventListener('beforeunload', () => {
    if (flightTracker) {
        flightTracker.destroy();
    }
});