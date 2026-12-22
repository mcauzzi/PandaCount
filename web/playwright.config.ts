import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// Test end-to-end contro l'API in ambiente Production che serve la build del frontend (vedi docs/frontend.md).
// E2E_BASE_URL: indirizzo dell'API; E2E_ADMIN_TOKEN: il suo Admin__Token.
// Chromium preinstallato (ambienti senza `playwright install`): si usa se c'è.
const localChromium = '/opt/pw-browsers/chromium';
const launchOptions = existsSync(localChromium) ? { executablePath: localChromium } : {};

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  // Un solo worker: i test condividono l'API e i suoi rate limit.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  timeout: 60_000,
  reporter: process.env['CI'] ? [['list'], ['github']] : 'list',
  use: {
    baseURL: process.env['E2E_BASE_URL'] ?? 'http://127.0.0.1:8080',
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    trace: 'off',
    acceptDownloads: true,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions,
      },
    },
    {
      // Schermo di un telefono (Chromium, tocco): solo il percorso principale, form, elenco e flussi, per non allungare la CI.
      name: 'mobile',
      testMatch: ['**/main.e2e.ts', '**/form-list.e2e.ts', '**/flows.e2e.ts'],
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, launchOptions },
    },
  ],
});
