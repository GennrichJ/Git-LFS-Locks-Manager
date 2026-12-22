import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import path from 'path';
import { MOCK_TAURI_SCRIPT } from './fixtures';

const EVIL_PATH = 'a" onmouseover="window._pwned=1" x="<img src=x onerror=window._pwned=1>.bin';
const EVIL_ID = '<b title="x">1</b>'; // under 20 characters, so shown in full
const EVIL_OWNER = '<i>mallory</i>';

test('lock data from the server is only ever shown as text', async ({ page }) => {
  await page.addInitScript(`${MOCK_TAURI_SCRIPT}
    const original = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = async (cmd, args) => cmd === 'get_all_locks'
      ? [{ id: ${JSON.stringify(EVIL_ID)}, path: ${JSON.stringify(EVIL_PATH)},
           locked_at: '2026-01-01T00:00:00Z', owner: { name: ${JSON.stringify(EVIL_OWNER)}, email: '' },
           age_text: '1 day', age_color: 'age-green', age_days: 1, owned: false }]
      : original(cmd, args);`);
  await page.goto('/');
  await page.locator('#tab-all-lock').click();

  for (const query of ['', 'img onmouseover']) {
    await page.locator('#search-input').fill(query);
    await expect(page.locator('.lock-path')).toHaveText(EVIL_PATH);
    await expect(page.locator('.lock-id')).toHaveText(EVIL_ID);
    await expect(page.locator('.lock-owner-name')).toHaveText(EVIL_OWNER);
    await expect(page.locator('.lock-card').locator('img, b, i, [onmouseover]')).toHaveCount(0);
  }

  // The exact values still reach the backend and the dialog
  await page.locator('[data-action="unlock"]').click();
  await expect(page.locator('#confirm-message')).toContainText(EVIL_PATH);
  await page.locator('#confirm-ok').click();
  await expect.poll(() => page.evaluate(() => (window as any)._unlockCalls))
    .toEqual([{ id: EVIL_ID, path: EVIL_PATH, force: true }]);
  expect(await page.evaluate(() => (window as any)._pwned)).toBeUndefined();
});

test('the page works under the content security policy the app ships with', async ({ page }) => {
  const config = JSON.parse(readFileSync(
    path.resolve(__dirname, '../../src-tauri/tauri.conf.json'), 'utf8'));
  const csp = config.app.security.csp;
  expect(csp).not.toMatch(/script-src[^;]*unsafe/);

  const violations: string[] = [];
  page.on('console', (msg) => {
    if (msg.text().includes('Content Security Policy')) violations.push(msg.text());
  });
  await page.route('**/*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
  });
  await page.addInitScript(MOCK_TAURI_SCRIPT);
  await page.goto('/');
  await expect(page.locator('.lock-card')).toHaveCount(4);
  await page.locator('[data-action="unlock"]').first().click();
  await page.locator('#confirm-ok').click();
  await expect(page.locator('.lock-card')).toHaveCount(3);
  expect(violations).toEqual([]);
});
