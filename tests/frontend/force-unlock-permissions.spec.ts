import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Force Unlock Permissions', () => {
  test('All Locks hides unlock actions without force permission', async ({ page }) => {
    const noForceScript = MOCK_TAURI_SCRIPT.replaceAll(
      '"can_force_unlock":true',
      '"can_force_unlock":false'
    );
    await page.addInitScript(noForceScript);
    await page.goto('/');
    await page.locator('#tab-all-lock').click();

    await expect(page.locator('.lock-card')).toHaveCount(8);
    await expect(page.locator('[data-action="unlock"]')).toHaveCount(0);
    await expect(page.locator('[data-action="copy-id"]')).toHaveCount(8);
  });

  test('My Locks still allows owned unlocks without force permission', async ({ page }) => {
    const noForceScript = MOCK_TAURI_SCRIPT.replaceAll(
      '"can_force_unlock":true',
      '"can_force_unlock":false'
    );
    await page.addInitScript(noForceScript);
    await page.goto('/');

    await expect(page.locator('.lock-card')).toHaveCount(4);
    await expect(page.locator('[data-action="unlock"]')).toHaveCount(4);
  });

  test('All Locks enables force unlock actions with permission', async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.locator('#tab-all-lock').click();

    const otherLock = page.locator('.lock-card.lock-other').first();
    await expect(otherLock.locator('[data-action="unlock"]')).toHaveText('Force Unlock');
    await expect(otherLock.locator('[data-action="unlock"]')).toHaveAttribute('data-force', 'true');
  });

  test('All Locks recognizes owned locks when the server omits owner email', async ({ page }) => {
    const missingEmailScript = MOCK_TAURI_SCRIPT.replace(
      '"email":"alice@devteam.com"',
      '"email":""'
    );
    await page.addInitScript(missingEmailScript);
    await page.goto('/');
    await page.locator('#tab-all-lock').click();

    const ownedLock = page.locator('.lock-card').filter({
      has: page.locator('.lock-path:has-text("model_v1.bin")'),
    });
    await expect(ownedLock).toHaveClass(/lock-owned/);
    await expect(ownedLock.locator('[data-action="unlock"]')).toHaveText('Unlock');
    await expect(ownedLock.locator('[data-action="unlock"]')).toHaveAttribute('data-force', 'false');
  });
});
