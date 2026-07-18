import { defineConfig, devices } from '@playwright/test';
import path from 'path';

const REPO_ROOT = path.resolve(__dirname, '../..');

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  timeout: 15000,
  expect: {
    timeout: 5000,
  },
  reporter: process.env.CI ? 'github' : 'html',
  use: {
    baseURL: 'http://127.0.0.1:8787',
    actionTimeout: 3000,
    navigationTimeout: 10000,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `node "${path.join(__dirname, 'node_modules/serve/build/main.js')}" ${REPO_ROOT}/frontend -p 8787 -s`,
    port: 8787,
    reuseExistingServer: !process.env.CI,
    timeout: 10000,
    stdout: 'pipe',
  },
});
