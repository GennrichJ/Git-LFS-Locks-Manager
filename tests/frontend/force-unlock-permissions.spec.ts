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
    await expect(page.locator('#unlock-all-visible-btn')).toBeHidden();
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
    await expect(page.locator('#unlock-all-visible-btn')).toBeHidden();
  });

  test('All Locks enables force unlock actions with permission', async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.locator('#tab-all-lock').click();

    const otherLock = page.locator('.lock-card.lock-other').first();
    await expect(otherLock.locator('[data-action="unlock"]')).toHaveText('Force Unlock');
    await expect(otherLock.locator('[data-action="unlock"]')).toHaveAttribute('data-force', 'true');
    await expect(page.locator('#unlock-all-visible-btn')).toBeVisible();
    await expect(page.locator('#unlock-all-visible-btn')).toContainText('(8)');
  });

  test('All Locks recognizes owned locks when the owner differs from the git identity', async ({ page }) => {
    // Servers report account usernames and no email, unlike git config
    const usernameScript = MOCK_TAURI_SCRIPT.replaceAll(
      '"owner":{"name":"Alice Chen","email":"alice@devteam.com"}',
      '"owner":{"name":"achen42","email":""}'
    );
    expect(usernameScript).not.toBe(MOCK_TAURI_SCRIPT);
    await page.addInitScript(usernameScript);
    await page.goto('/');
    await expect(page.locator('.lock-card')).toHaveCount(4); // My Locks
    await page.locator('#tab-all-lock').click();

    const ownedLock = page.locator('.lock-card').filter({
      has: page.locator('.lock-path:has-text("model_v1.bin")'),
    });
    await expect(ownedLock).toHaveClass(/lock-owned/);
    await expect(ownedLock.locator('[data-action="unlock"]')).toHaveText('Unlock');
    await expect(ownedLock.locator('[data-action="unlock"]')).toHaveAttribute('data-force', 'false');
  });

  test('bulk unlock only affects locks visible through the current filter', async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.locator('#tab-all-lock').click();
    await page.locator('#search-input').fill('Bob');

    await expect(page.locator('.lock-card')).toHaveCount(2);
    await expect(page.locator('#unlock-all-visible-btn')).toContainText('(2)');

    await page.locator('#unlock-all-visible-btn').click();
    await expect(page.locator('#confirm-message')).toContainText('2 visible locks');
    await page.locator('#confirm-ok').click();

    await expect(page.locator('#empty-state')).toBeVisible();
    const calls = await page.evaluate(() => (window as any)._unlockCalls);
    expect(calls).toHaveLength(2);
    expect(calls.every((call: any) => call.force === true)).toBe(true);
    expect(calls.map((call: any) => call.path).sort()).toEqual([
      'data/test.csv',
      'data/validation_set.csv',
    ]);

    await page.locator('#search-clear').click();
    await expect(page.locator('.lock-card')).toHaveCount(6);
  });

  test('bulk unlock blocks the UI, reports progress, and suppresses refreshes', async ({ page }) => {
    await page.addInitScript(`${MOCK_TAURI_SCRIPT}\nwindow._unlockDelayMs = 300;`);
    await page.goto('/');
    await page.locator('#tab-all-lock').click();
    await page.locator('#search-input').fill('Bob');

    const callsBefore = await page.evaluate(() => (window as any)._getAllLocksCalls);
    await page.locator('#unlock-all-visible-btn').click();
    await page.locator('#confirm-ok').click();

    await expect(page.locator('#unlock-progress-modal')).toBeVisible();
    // Unlocks run concurrently, so both filtered locks are started immediately.
    await expect(page.locator('#unlock-progress-status')).toContainText('Unlocking 2 of 2');
    await expect(page.locator('#unlock-progress-path')).not.toBeEmpty();
    await expect(page.locator('#refresh-btn')).toBeDisabled();
    expect(await page.locator('main').evaluate((element: any) => element.inert)).toBe(true);

    await page.evaluate(() => refreshLocks());
    expect(await page.evaluate(() => (window as any)._getAllLocksCalls)).toBe(callsBefore);

    await expect(page.locator('#unlock-progress-modal')).toBeHidden();
    await expect(page.locator('#refresh-btn')).toBeEnabled();
    expect(await page.locator('main').evaluate((element: any) => element.inert)).toBe(false);
  });
});
