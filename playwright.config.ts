import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end smoke tests against the production build (`npm run build` first).
 * Three servers on dedicated ports (so a running dev session never gets reused by mistake):
 * an offline mock of the live providers, the app pointed at it, and the app pointed at a
 * dead upstream (to prove the fallback to simulation).
 */
const MOCK = 4319;
export const PORTS = { live: 4317, broken: 4318 } as const;
const chromeArgs = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    launchOptions: { args: chromeArgs, executablePath: process.env.CHROME_PATH || undefined },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npx tsx scripts/mock-upstream.ts',
      url: `http://localhost:${MOCK}/opensky/states/all`,
      env: { MOCK_PORT: String(MOCK) },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'node dist-server/node.js',
      url: `http://localhost:${PORTS.live}/api/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        PORT: String(PORTS.live),
        OPENSKY_BASE_URL: `http://localhost:${MOCK}/opensky`,
        ADSBX_BASE_URL: `http://localhost:${MOCK}/adsbx`,
        OPENSKY_MIN_INTERVAL_S: '20',
      },
    },
    {
      command: 'node dist-server/node.js',
      url: `http://localhost:${PORTS.broken}/api/health`,
      reuseExistingServer: !process.env.CI,
      env: { PORT: String(PORTS.broken), OPENSKY_BASE_URL: 'http://127.0.0.1:9', ADSBX_ENABLED: 'false', UPSTREAM_TIMEOUT_MS: '2000' },
    },
  ],
});
