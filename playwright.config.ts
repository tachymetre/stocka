import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const isCI = Boolean(process.env['CI']);

const launchOptions = {
  // For machines that already have a browser and should not download another one.
  executablePath: process.env['CHROMIUM_PATH'],
  // Two screens next to each other. The second one has twice as many pixels.
  args: ['--screen-info={0,0 3000x2200}{3000,0 3000x2200 devicePixelRatio=2}'],
};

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
    launchOptions,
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
      testIgnore: ['phone.spec.ts', 'text-size.spec.ts', 'performance.spec.ts'],
      use: devices['Desktop Chrome'],
    },
    { name: 'phone', testMatch: 'phone.spec.ts', use: devices['Pixel 7'] },
    {
      name: 'large text',
      testMatch: 'text-size.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        // Like someone who has doubled the font size in the settings.
        launchOptions: {
          ...launchOptions,
          args: [...launchOptions.args, '--blink-settings=defaultFontSize=32'],
        },
      },
    },
    {
      name: 'performance',
      testMatch: 'performance.spec.ts',
      use: devices['Desktop Chrome'],
      // Alone on the machine, or it would measure the other tests.
      dependencies: ['desktop', 'phone', 'large text'],
      workers: 1,
    },
  ],
});
