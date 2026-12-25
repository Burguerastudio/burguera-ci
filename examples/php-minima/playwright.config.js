import { defineConfig, devices } from '@playwright/test';

// Con PLAYWRIGHT_BASE_URL se prueba una web ya desplegada y no se arranca nada.
// Sin ella, en el ordenador, se levanta el servidor de PHP.
const remota = process.env.PLAYWRIGHT_BASE_URL;
const local = 'http://localhost:8099';

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: remota || local,
    // Con "origin", la clave del staging no viaja a ningún otro dominio.
    httpCredentials: remota && process.env.E2E_HTTP_USER
      ? { username: process.env.E2E_HTTP_USER, password: process.env.E2E_HTTP_PASSWORD, origin: new URL(remota).origin }
      : undefined,
  },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'movil', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: remota ? undefined : { command: 'php -S localhost:8099 -t public', url: local },
});
