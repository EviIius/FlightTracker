// Simplified Flight Tracker Application (no external dependencies)
class SimpleFlightTracker {
    constructor() {
        this.flights = [];
        this.selectedFlight = null;
        this.updateInterval = null;
        
        this.init();
    }

    async init() {
        this.initSimpleMap();
        this.bindEvents();
        await this.loadFlights();
        this.startAutoUpdate();
    }

    initSimpleMap() {
        const mapContainer = document.getElementById('map');
        mapContainer.innerHTML = `
            <div class="simple-map">
                <h3>Flight Positions</h3>
                <div id="flightPositions" class="flight-positions">
                    <p>Loading flight positions...</p>
                </div>
            </div>
        `;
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
            // Generate mock flight data for demonstration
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
        const airlines = [
            { code: 'AA', name: 'American Airlines' },
            { code: 'BA', name: 'British Airways' },
            { code: 'LH', name: 'Lufthansa' },
            { code: 'AF', name: 'Air France' },
            { code: 'KL', name: 'KLM' },
            { code: 'UA', name: 'United Airlines' },
            { code: 'DL', name: 'Delta Air Lines' },
            { code: 'EK', name: 'Emirates' },
            { code: 'QR', name: 'Qatar Airways' },
            { code: 'JL', name: 'Japan Airlines' }
        ];
        
        const airports = [
            { code: 'JFK', name: 'John F. Kennedy International', city: 'New York', country: 'USA', lat: 40.6413, lng: -73.7781 },
            { code: 'LHR', name: 'London Heathrow', city: 'London', country: 'UK', lat: 51.4700, lng: -0.4543 },
            { code: 'CDG', name: 'Charles de Gaulle', city: 'Paris', country: 'France', lat: 49.0097, lng: 2.5479 },
            { code: 'DXB', name: 'Dubai International', city: 'Dubai', country: 'UAE', lat: 25.2532, lng: 55.3657 },
            { code: 'NRT', name: 'Narita International', city: 'Tokyo', country: 'Japan', lat: 35.7720, lng: 140.3929 },
            { code: 'LAX', name: 'Los Angeles International', city: 'Los Angeles', country: 'USA', lat: 33.9425, lng: -118.4081 },
            { code: 'FRA', name: 'Frankfurt am Main', city: 'Frankfurt', country: 'Germany', lat: 50.0379, lng: 8.5622 },
            { code: 'SIN', name: 'Singapore Changi', city: 'Singapore', country: 'Singapore', lat: 1.3644, lng: 103.9915 },
            { code: 'SYD', name: 'Sydney Kingsford Smith', city: 'Sydney', country: 'Australia', lat: -33.9399, lng: 151.1753 },
            { code: 'AMS', name: 'Amsterdam Schiphol', city: 'Amsterdam', country: 'Netherlands', lat: 52.3105, lng: 4.7683 }
        ];

        const flights = [];
        
        for (let i = 0; i < 50; i++) {
            const airline = airlines[Math.floor(Math.random() * airlines.length)];
            const flightNumber = airline.code + (Math.floor(Math.random() * 9000) + 1000);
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
                progress: progress,
                estimatedTime: Math.floor(Math.random() * 8) + 1 // hours
            });
        }

        return flights;
    }

    displayFlights() {
        this.displayFlightPositions();
        this.updateFlightList();
    }

    displayFlightPositions() {
        const flightPositions = document.getElementById('flightPositions');
        
        if (this.flights.length === 0) {
            flightPositions.innerHTML = '<p>No flights found</p>';
            return;
        }

        const positionsHTML = this.flights.map(flight => `
            <div class="flight-position-item" onclick="simpleFlightTracker.selectFlight('${flight.flight_number}')">
                <div class="flight-header">
                    <span class="flight-number">${flight.flight_number}</span>
                    <span class="airline-name">${flight.airline.name}</span>
                    <span class="flight-status status-${flight.status}">${flight.status.toUpperCase()}</span>
                </div>
                <div class="flight-route">
                    <span class="route-info">
                        <strong>${flight.departure.code}</strong> (${flight.departure.city}) 
                        ✈️ 
                        <strong>${flight.arrival.code}</strong> (${flight.arrival.city})
                    </span>
                </div>
                <div class="flight-details-mini">
                    <span>Alt: ${flight.altitude.toLocaleString()}ft</span>
                    <span>Speed: ${flight.speed}mph</span>
                    <span>Progress: ${Math.round(flight.progress * 100)}%</span>
                </div>
                <div class="position-info">
                    <small>Position: ${flight.current_position.lat.toFixed(2)}°, ${flight.current_position.lng.toFixed(2)}°</small>
                </div>
            </div>
        `).join('');

        flightPositions.innerHTML = positionsHTML;
    }

    updateFlightList() {
        const flightList = document.getElementById('flightList');
        
        if (this.flights.length === 0) {
            flightList.innerHTML = '<p>No flights found</p>';
            return;
        }

        const flightItems = this.flights.map(flight => `
            <div class="flight-item ${this.selectedFlight && this.selectedFlight.flight_number === flight.flight_number ? 'selected' : ''}" 
                 onclick="simpleFlightTracker.selectFlight('${flight.flight_number}')">
                <div class="flight-number">${flight.flight_number}</div>
                <div class="flight-route">${flight.departure.code} → ${flight.arrival.code}</div>
                <div class="flight-progress">
                    <div class="progress-bar">
                        <div class="progress-fill" style="width: ${flight.progress * 100}%"></div>
                    </div>
                    <small>${Math.round(flight.progress * 100)}% complete</small>
                </div>
            </div>
        `).join('');

        flightList.innerHTML = flightItems;
    }

    selectFlight(flightNumber) {
        const flight = this.flights.find(f => f.flight_number === flightNumber);
        if (!flight) return;
        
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
                    <span>${flight.airline.name} (${flight.airline.code})</span>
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
                    <span style="color: ${flight.status === 'active' ? '#27ae60' : '#e74c3c'}">${flight.status.toUpperCase()}</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">Progress:</span>
                    <span>${Math.round(flight.progress * 100)}%</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">Position:</span>
                    <span>${flight.current_position.lat.toFixed(4)}°, ${flight.current_position.lng.toFixed(4)}°</span>
                </div>
                <div class="detail-row">
                    <span class="detail-label">Est. Flight Time:</span>
                    <span>${flight.estimatedTime} hours</span>
                </div>
            </div>
        `;

        // Update flight list display
        this.updateFlightList();
    }

    populateFilters() {
        const countries = [...new Set(this.flights.flatMap(f => [f.departure.country, f.arrival.country]))].sort();
        const airlines = [...new Set(this.flights.map(f => f.airline.name))].sort();

        const countryFilter = document.getElementById('countryFilter');
        const airlineFilter = document.getElementById('airlineFilter');

        // Clear existing options except the first one
        countryFilter.innerHTML = '<option value="">All Countries</option>';
        airlineFilter.innerHTML = '<option value="">All Airlines</option>';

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

        // Reset to all flights first
        this.loadFlights().then(() => {
            let filteredFlights = this.flights;

            if (countryFilter) {
                filteredFlights = filteredFlights.filter(f => 
                    f.departure.country === countryFilter || f.arrival.country === countryFilter
                );
            }

            if (airlineFilter) {
                filteredFlights = filteredFlights.filter(f => f.airline.name === airlineFilter);
            }

            // Update display with filtered flights
            this.flights = filteredFlights;
            this.displayFlights();
        });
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
            this.selectFlight(foundFlight.flight_number);
            document.getElementById('flightSearch').value = '';
            
            // Scroll to the selected flight in the positions view
            const flightElement = document.querySelector(`[onclick="simpleFlightTracker.selectFlight('${foundFlight.flight_number}')"]`);
            if (flightElement) {
                flightElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        } else {
            this.showError(`Flight ${searchTerm} not found`);
        }
    }

    showError(message) {
        const flightDetails = document.getElementById('flightDetails');
        flightDetails.innerHTML = `<div class="error">${message}</div>`;
        setTimeout(() => {
            if (this.selectedFlight) {
                this.selectFlight(this.selectedFlight.flight_number);
            } else {
                flightDetails.innerHTML = '<p>Select a flight to view details</p>';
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
                this.selectFlight(updatedFlight.flight_number);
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
let simpleFlightTracker;
document.addEventListener('DOMContentLoaded', () => {
    simpleFlightTracker = new SimpleFlightTracker();
});

// Clean up on page unload
window.addEventListener('beforeunload', () => {
    if (simpleFlightTracker) {
        simpleFlightTracker.destroy();
    }
});