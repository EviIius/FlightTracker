/**
 * Regenerates the README screenshots in docs/screenshots from a running server, in
 * simulation mode so the sky is always full.
 *
 *   npm run build && npm start                    # in one terminal
 *   npm run screenshots                           # in another
 *   npm run screenshots -- --url https://yourname.dev/flights
 *
 * Uses Playwright's Chromium (`npx playwright install chromium`), or your own Chrome with
 * BROWSER_CHANNEL=chrome. On machines without a GPU, set SOFTWARE_GL=1.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { sunPosition } from '../src/domain/sun.ts';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
const base = (args.get('url') ?? 'http://localhost:8787').replace(/\/$/, '');
const outDir = resolve(args.get('out') ?? 'docs/screenshots');
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  channel: process.env.CHROME_PATH ? undefined : process.env.BROWSER_CHANNEL || undefined,
  args: [
    '--ignore-gpu-blocklist',
    ...(process.env.SOFTWARE_GL ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
  ],
});

async function open(path: string, viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'dark' });
  await page.goto(`${base}${path}`);
  await page.waitForFunction(
    () => ((window as unknown as { __flighttracker?: { traffic: { count: number } } }).__flighttracker?.traffic.count ?? 0) > 5000,
    null,
    { timeout: 60_000 },
  );
  // Let tiles, labels and the first position updates settle.
  await page.waitForTimeout(4_000);
  return page;
}

/** A long-haul flight in cruise, so the panel shows a full route and profile. */
function pickFlight(page: Page) {
  return page.evaluate(() => {
    const t = (window as unknown as { __flighttracker: { traffic: { count: number; callsign: (string | null)[]; alt: Float32Array; gs: Float32Array } } })
      .__flighttracker.traffic;
    const flagCarriers = /^(BAW|UAL|DAL|AAL|DLH|AFR|KLM|UAE|QTR|SIA|ANA|JAL|QFA|ACA|CPA)\d{1,3}$/;
    let fallback: string | null = null;
    for (let i = 0; i < t.count; i++) {
      const callsign = t.callsign[i];
      if (!callsign || t.alt[i] < 33_000 || t.gs[i] < 430) continue;
      if (flagCarriers.test(callsign)) return callsign;
      fallback ??= callsign;
    }
    return fallback;
  });
}

async function selectFlight(page: Page, callsign: string) {
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: /Search/ }).fill(callsign);
  await page.getByRole('option', { name: new RegExp(`^${callsign}`) }).first().click();
  await page.getByRole('complementary', { name: `Flight ${callsign}` }).waitFor();
  await page.waitForTimeout(4_500); // camera flight + route lookup
}

const shots: string[] = [];

// The globe, turned so the evening terminator crosses it: day on the left, night on the right.
{
  const lon = ((sunPosition(Date.now()).lon + 75 + 540) % 360) - 180;
  const page = await open(`/?mode=sim&debug&at=30,${lon.toFixed(1)},1.75`);
  await page.screenshot({ path: `${outDir}/globe.png` });
  shots.push('globe.png');
  await page.close();
}

// A selected flight on the flat map.
{
  const page = await open('/?mode=sim&map=flat&debug');
  const callsign = await pickFlight(page);
  if (callsign) {
    await selectFlight(page, callsign);
    await page.screenshot({ path: `${outDir}/flight.png` });
    shots.push(`flight.png (${callsign})`);
  }
  await page.close();
}

// Phone layout with a flight open.
{
  const page = await open('/?mode=sim&debug', { width: 390, height: 844 });
  const callsign = await pickFlight(page);
  if (callsign) {
    await selectFlight(page, callsign);
    await page.screenshot({ path: `${outDir}/mobile.png` });
    shots.push(`mobile.png (${callsign})`);
  }
  await page.close();
}

// The Insights page's route map.
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.goto(`${base}/insights.html`);
  const map = page.locator('.hero-map .map-wrap');
  await map.waitFor();
  await page.waitForTimeout(1_000);
  await map.screenshot({ path: `${outDir}/insights.png` });
  shots.push('insights.png');
  await page.close();
}

await browser.close();
console.log(`Saved to ${outDir}: ${shots.join(', ')}`);
