import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const isCI = Boolean(process.env['CI']);

/** End-to-end tests: the production build and the real server, with a simulated Yahoo behind them. */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  timeout: 15_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // For machines that already have a browser and should not download another one.
    launchOptions: { executablePath: process.env['CHROMIUM_PATH'] },
  },
  webServer: {
    command: 'npm run build && node testing/offline-server.ts',
    env: { PORT: String(PORT) },
    url: `http://localhost:${PORT}`,
    timeout: 120_000,
    reuseExistingServer: !isCI,
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: ['phone.spec.ts', 'performance.spec.ts'],
      use: devices['Desktop Chrome'],
    },
    { name: 'phone', testMatch: 'phone.spec.ts', use: devices['Pixel 7'] },
    {
      name: 'performance',
      testMatch: 'performance.spec.ts',
      use: devices['Desktop Chrome'],
      // Alone on the machine, or it would measure the other tests.
      dependencies: ['desktop', 'phone'],
      workers: 1,
    },
  ],
});
