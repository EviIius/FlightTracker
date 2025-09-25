# FlightTracker

A real-time flight tracking web application that displays worldwide flights and their exact routes using interactive maps.

## Features

- **Real-time Flight Tracking**: View active flights worldwide with live position updates
- **Interactive Map**: Zoom and pan across the globe to see flight locations and routes
- **Flight Details**: Click on any flight to see detailed information including:
  - Flight number and airline
  - Departure and arrival airports
  - Current altitude and speed
  - Flight progress and status
- **Search Functionality**: Search for specific flights by flight number
- **Filtering Options**: Filter flights by country or airline
- **Route Visualization**: See the complete flight path with departure/arrival airports
- **Responsive Design**: Works on desktop and mobile devices

## Technologies Used

- **Frontend**: HTML5, CSS3, Vanilla JavaScript
- **Mapping**: Leaflet.js for interactive maps
- **API**: AviationStack API for real-time flight data
- **Styling**: Custom CSS with responsive design

## Setup Instructions

### 1. Clone the Repository
```bash
git clone https://github.com/EviIius/FlightTracker.git
cd FlightTracker
```

### 2. Get API Key (Optional for Demo)
The application works with mock data by default. For real flight data:

1. Sign up at [AviationStack](https://aviationstack.com/)
2. Get your free API key
3. Replace `YOUR_API_KEY_HERE` in `config.js` with your actual API key
4. Set `DEMO_MODE: false` in `config.js`

### 3. Run the Application
Simply open `index.html` in your web browser, or serve it using a local web server:

```bash
# Using Python 3
python -m http.server 8000

# Using Node.js (if you have http-server installed)
npx http-server

# Using PHP
php -S localhost:8000
```

Then open your browser and navigate to `http://localhost:8000`

## Usage

### Viewing Flights
- The map displays active flights as airplane icons (✈️)
- Flight paths are shown with:
  - **Solid lines**: Completed portion of the route
  - **Dashed lines**: Remaining portion of the route
  - **Green dots**: Departure airports
  - **Red dots**: Arrival airports

### Interacting with Flights
- **Click on any airplane icon** to view detailed flight information
- **Use the search bar** to find specific flights by number (e.g., "AA100")
- **Use dropdown filters** to filter by country or airline
- **Check the sidebar** for a list of all active flights

### Flight Information Display
When you select a flight, you'll see:
- Flight number and airline
- Departure and arrival airports
- Current altitude and ground speed
- Flight status (active/delayed)
- Progress percentage

## API Integration

### Demo Mode (Default)
The application includes mock flight data for demonstration purposes. This allows you to test all features without needing an API key.

### Live Data Mode
To use real flight data:

1. Get an API key from [AviationStack](https://aviationstack.com/)
2. Update `config.js`:
   ```javascript
   AVIATION_STACK: {
       API_KEY: 'your_actual_api_key_here'
   },
   APP: {
       DEMO_MODE: false
   }
   ```

### API Endpoints Used
- `/flights` - Get real-time flight information
- `/airlines` - Get airline information
- `/airports` - Get airport information

## File Structure

```
FlightTracker/
├── index.html          # Main HTML file
├── styles.css          # CSS styles and responsive design
├── script.js           # Main JavaScript application logic
├── config.js           # Configuration and API settings
└── README.md           # This documentation file
```

## Features in Detail

### Interactive Map
- World map view with zoom and pan capabilities
- Custom airplane icons for flight positions
- Flight path visualization with route progression
- Airport markers with popup information

### Flight Search and Filtering
- Real-time search by flight number
- Filter by departure/arrival country
- Filter by airline
- Dynamic flight list updates

### Real-time Updates
- Flight positions update every 30 seconds
- Smooth animation of flight movement
- Live altitude and speed variations
- Status updates for delays

### Responsive Design
- Mobile-friendly interface
- Collapsible sidebar on small screens
- Touch-friendly controls
- Optimized map interaction on mobile

## Browser Compatibility

- Chrome 60+
- Firefox 60+
- Safari 12+
- Edge 79+

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

This project is open source and available under the [MIT License](LICENSE).

## Acknowledgments

- [Leaflet.js](https://leafletjs.com/) for the interactive mapping functionality
- [OpenStreetMap](https://www.openstreetmap.org/) for map tiles
- [AviationStack](https://aviationstack.com/) for flight data API
- Airplane emoji for flight icons