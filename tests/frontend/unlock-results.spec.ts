import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

// Unlocking training_data.csv fails; everything else succeeds
const FAILING_MOCK = `${MOCK_TAURI_SCRIPT}
const original = window.__TAURI__.core.invoke;
window.__TAURI__.core.invoke = async (cmd, args) =>
  cmd === 'unlock_file' && args.path === 'data/training_data.csv'
    ? { success: false, message: 'Cannot unlock file with uncommitted changes', lock_id: args.id, path: args.path }
    : original(cmd, args);`;

test('failed bulk unlocks stay on screen until dismissed', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(FAILING_MOCK);
  await page.goto('/');
  await page.locator('#unlock-all-btn').click();
  await page.locator('#confirm-ok').click();

  const modal = page.locator('#results-modal');
  await expect(modal).toBeVisible();
  await page.clock.runFor(60 * 1000);
  await expect(modal).toBeVisible();
  await expect(page.locator('#results-summary')).toContainText('3 of 4 unlocked');
  await expect(page.locator('#results-list li')).toHaveCount(1);
  await expect(page.locator('#results-list li')).toContainText('data/training_data.csv');
  await expect(page.locator('#results-list li')).toContainText('uncommitted changes');

  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(page.locator('.lock-card')).toHaveCount(1);
});
