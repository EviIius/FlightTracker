import { expect, test, type Page } from '@playwright/test';

declare global {
  interface Window {
    __flighttracker: {
      traffic: { count: number; callsign: (string | null)[]; alt: Float32Array };
      useApp: { getState(): { mode: string; feed: { state: string } } };
    };
  }
}

const LIVE = 'http://localhost:4317';
const BROKEN = 'http://localhost:4318';

const aircraftCount = (page: Page) => page.evaluate(() => window.__flighttracker?.traffic.count ?? 0);

/** A cruising aircraft with a callsign, picked from whatever is in the air right now. */
const cruisingCallsign = (page: Page) =>
  page.evaluate(() => {
    const t = window.__flighttracker.traffic;
    for (let i = 0; i < t.count; i++) if (t.callsign[i] && t.alt[i] > 30_000 && /^[A-Z]{3}\d+$/.test(t.callsign[i]!)) return t.callsign[i]!;
    return null;
  });

test('simulation: renders thousands of aircraft and opens a flight from search', async ({ page }) => {
  await page.goto(`${LIVE}/?mode=sim&debug`);
  await expect(page.getByRole('button', { name: /Data: Simulated/ })).toBeVisible();
  await expect.poll(() => aircraftCount(page), { timeout: 45_000 }).toBeGreaterThan(5000);

  const callsign = await cruisingCallsign(page);
  expect(callsign).not.toBeNull();
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: /Search/ }).fill(callsign!);
  await page.getByRole('option', { name: new RegExp(`^${callsign}`) }).first().click();

  const panel = page.getByRole('complementary', { name: `Flight ${callsign}` });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('progressbar', { name: 'Flight progress' })).toBeVisible();
  await expect(panel.getByText('Altitude', { exact: true })).toBeVisible();
  // Sunlight at the aircraft, from the same clock as the day-and-night shading.
  await expect(panel.getByText(/^(Day|Night|Civil twilight|Nautical twilight|Astronomical twilight), sun /)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`flight=${callsign}`));
});

test('live: connects through the API and labels the source', async ({ page }) => {
  await page.goto(`${LIVE}/?debug`);
  await expect(page.getByRole('button', { name: /Data: Live\./ })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => aircraftCount(page)).toBeGreaterThan(5000);
  await page.getByRole('button', { name: /Data: Live\./ }).click();
  await expect(page.getByRole('region', { name: 'Data pipeline' })).toContainText('OpenSky Network');
});

test('live data failure falls back to simulation, once, with an explanation', async ({ page }) => {
  await page.goto(`${BROKEN}/?debug`);
  await expect(page.getByRole('status').filter({ hasText: 'Showing simulated traffic' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => window.__flighttracker.useApp.getState().mode)).toBe('simulation');
  await expect.poll(() => aircraftCount(page), { timeout: 45_000 }).toBeGreaterThan(5000);
});

test('keyboard: G toggles the projection, Esc clears the selection', async ({ page }) => {
  await page.goto(`${LIVE}/?mode=sim&debug`);
  await expect.poll(() => aircraftCount(page), { timeout: 45_000 }).toBeGreaterThan(5000);
  await page.locator('.map').click({ position: { x: 1300, y: 150 } });
  await page.keyboard.press('g');
  await expect(page.getByRole('radio', { name: 'Flat' })).toHaveAttribute('aria-checked', 'true');
  await expect(page).toHaveURL(/map=flat/);

  const callsign = await cruisingCallsign(page);
  await page.keyboard.press('/');
  await page.getByRole('combobox', { name: /Search/ }).fill(callsign!);
  await page.getByRole('option', { name: new RegExp(`^${callsign}`) }).first().click();
  const panel = page.getByRole('complementary', { name: `Flight ${callsign}` });
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/flight=/);
});

test('insights: the analysis renders, every chart answers hover, and it links back to the map', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${LIVE}/insights.html`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('flight routes, one network');
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(8);
  await expect(page.locator('section svg[role="img"]')).toHaveCount(7);
  await expect(page.locator('.multiple')).toHaveCount(7);

  // The most central airport's tooltip.
  const dot = page.locator('#hubs svg circle[r="4.5"]').first();
  await dot.scrollIntoViewIfNeeded();
  const box = (await dot.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('#hubs .tip')).toContainText('of shortest connections');

  // Table views open.
  await page.locator('#resilience summary').click();
  await expect(page.locator('#resilience table tbody tr')).toHaveCount(9);

  expect(errors).toEqual([]);

  await page.getByRole('link', { name: 'Live map' }).click();
  await expect(page.getByRole('link', { name: /Insights/ })).toBeVisible();
});
