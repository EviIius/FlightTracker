// Configuration file for Flight Tracker API settings
const CONFIG = {
    // AviationStack API configuration
    // Get your free API key at: https://aviationstack.com/
    AVIATION_STACK: {
        API_KEY: 'YOUR_API_KEY_HERE', // Replace with your actual API key
        BASE_URL: 'http://api.aviationstack.com/v1',
        ENDPOINTS: {
            flights: '/flights',
            airlines: '/airlines',
            airports: '/airports'
        }
    },
    
    // Map configuration
    MAP: {
        DEFAULT_CENTER: [20, 0],
        DEFAULT_ZOOM: 2,
        TILE_URL: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        ATTRIBUTION: '© OpenStreetMap contributors'
    },
    
    // Application settings
    APP: {
        UPDATE_INTERVAL: 30000, // 30 seconds
        MAX_FLIGHTS_DISPLAY: 100,
        DEMO_MODE: true // Set to false when using real API
    }
};

// Export for use in other files
if (typeof module !== 'undefined' && module.exports) {
    module.exports = CONFIG;
}