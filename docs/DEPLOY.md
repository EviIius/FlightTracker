# Deploying FlightTracker

The production build is a single Node process that serves the site and the API. The site can also be hosted on its own as static files, in which case it runs the simulation only, or talks to an API hosted somewhere else.

| | Live data | What you run | Good for |
| --- | --- | --- | --- |
| **A. One service** | Yes | One small Node service or container | The full tracker at one URL |
| **B. Static site** | No, simulation only | Nothing: any static host | A free, zero-maintenance demo |
| **C. Static site + API elsewhere** | Yes | A static host and one small service | Putting the tracker on an existing website or domain |

## Before you start: OpenSky credentials

Without credentials the server makes anonymous OpenSky requests, which the daily allowance limits to one worldwide refresh about every 15 minutes. Aircraft keep moving between refreshes by dead reckoning, but a free account brings the refresh down to about every 90 seconds:

1. Create an account at [opensky-network.org](https://opensky-network.org).
2. Log in, open your **Account** page and create an **API client**.
3. Give the server its `client_id` and `client_secret` as `OPENSKY_CLIENT_ID` and `OPENSKY_CLIENT_SECRET` (environment variables or secrets on your host; a `.env` file locally).

If you feed ADS-B data to OpenSky, set `OPENSKY_DAILY_CREDITS=8000` as well to halve the interval again.

## Where to run the API

Any host that runs Node 22 or a container works. Two things to know:

- **OpenSky doesn't welcome every network.** It has been known to block or throttle requests from some large cloud providers' address ranges. After deploying, open `/api/health`: if the OpenSky entry shows repeated errors and no `lastSuccessAt`, try another region or host. The site still works in that case; visitors get the simulation and a notice explaining why.
- **The cache lives in memory.** That's deliberate (one process, no database), and it's what keeps upstream usage at one request per interval. If your host puts the service to sleep when idle, the first visitor after a pause waits a second or two for it to wake and for one fresh upstream request.

## A. One service

### Docker

```bash
docker build -t flighttracker .
docker run -p 8080:8080 \
  -e OPENSKY_CLIENT_ID=... -e OPENSKY_CLIENT_SECRET=... \
  flighttracker
```

The image builds and typechecks in one stage and runs from a second stage that contains only the built site and the server bundle (the server has no runtime dependencies). It runs as an unprivileged user and has a health check on `/api/health`.

### Fly.io

[`fly.toml`](../fly.toml) is ready to use:

```bash
fly launch --copy-config --no-deploy     # choose an app name and a region
fly secrets set OPENSKY_CLIENT_ID=... OPENSKY_CLIENT_SECRET=...
fly deploy
```

It lets the machine stop when nobody is watching (no visitors also means no upstream calls). Set `min_machines_running = 1` if you'd rather never wait for a cold start.

### Render, Railway, a VPS or a home server

| Setting | Value |
| --- | --- |
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Node version | 22 (see `.nvmrc`) |
| Health check | `/api/health` |
| Environment | `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET`; `PORT` if the host sets one |

On a VPS, run it under a process manager (systemd, pm2) behind a reverse proxy that terminates TLS.

## B. Static site (simulation only)

Build with live data switched off, and with the path the site will be served under:

```bash
npm ci
VITE_LIVE_API=off BASE_PATH=/FlightTracker/ SITE_URL=https://yourname.dev/FlightTracker npx vite build
```

Upload the contents of `dist/` to any static host. `BASE_PATH` defaults to `/`; set it when the site lives in a subfolder. `SITE_URL` is optional and adds a preview image when the link is shared.

### GitHub Pages

The [Pages workflow](../.github/workflows/pages.yml) does this for you:

1. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Open **Actions → Deploy to GitHub Pages → Run workflow**.

The site appears at `https://<user>.github.io/<repository>/`, with the base path and link-preview URL filled in automatically. To publish on every push to `main`, uncomment the `push` trigger in the workflow.

## C. Static site with the API elsewhere

1. Deploy the API as in option A, allowing your site's origin and, optionally, serving the API only:

   ```bash
   ALLOWED_ORIGINS=https://yourname.dev   # comma-separate several
   STATIC_DIR=                            # empty: API only
   ```

2. Build the site pointing at it:

   ```bash
   VITE_LIVE_API=https://flighttracker-api.fly.dev BASE_PATH=/flights/ npx vite build
   ```

3. Upload `dist/` to your site under `/flights/`.

With the GitHub Pages workflow, skip step 2: add a repository variable `LIVE_API_URL` (**Settings → Secrets and variables → Actions → Variables**) and run the workflow.

## Showing it on a portfolio page

A link to the tracker is the best experience: it's built to fill the window. To embed it in a page instead:

```html
<iframe
  src="https://yourname.dev/flights/?mode=sim"
  title="FlightTracker: live and simulated air traffic on a 3D globe"
  style="width: 100%; aspect-ratio: 16 / 10; border: 0; border-radius: 12px"
  allow="fullscreen"
  loading="lazy"
></iframe>
```

`?mode=sim` guarantees a busy sky regardless of upstream status; leave it off to start in live mode. Other URL parameters: `map=flat`, `flight=<callsign>`, `at=<lat>,<lon>,<zoom>`.

## After deploying

- `GET /api/health` lists each provider: whether it's configured and authenticated, the last success and error, any backoff, and OpenSky's refresh interval.
- On the site, the status pill should read **Live** with a data age within the refresh interval. Click it for the data panel: the refresh interval, data age, cache status, upstream response time, OpenSky credits left and how complete each field is.

## Configuration reference

Server settings are read from the environment (or a `.env` file in the working directory; real environment variables win). [`.env.example`](../.env.example) has them all with comments.

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` | none | OpenSky API client (OAuth2 client credentials) |
| `OPENSKY_DAILY_CREDITS` | 400, or 4000 with credentials | Daily allowance the refresh interval is derived from |
| `OPENSKY_MIN_INTERVAL_S` | derived | Force a worldwide refresh interval |
| `OPENSKY_ENABLED` | `true` | Turn the worldwide feed off |
| `ADSBX_API_KEY` | none | adsb.lol API key, if you have one |
| `ADSBX_DAILY_BUDGET` | 450, or 900 with a key | Daily cap on adsb.lol requests |
| `ADSBX_ENABLED` | `true` | Turn regional detail off |
| `PORT`, `HOST` | `8787`, `0.0.0.0` | Where the server listens |
| `STATIC_DIR` | `dist` | Built site to serve; empty for API only |
| `ALLOWED_ORIGINS` | `*` | Origins allowed to call the API from another site |
| `UPSTREAM_TIMEOUT_MS` | `15000` | Timeout for upstream requests |

Build-time settings (read by `vite build`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_LIVE_API` | empty (same origin) | API location: empty, a URL, or `off` for simulation only |
| `BASE_PATH` | `/` | Path the site is served under |
| `SITE_URL` | none | Public URL of the site; adds a link-preview image for LinkedIn, Slack and the like |
