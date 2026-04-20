import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Remove Stale Locks', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('remove stale button not visible on All Locks tab', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const staleBtn = page.locator('#remove-stale-btn');
    await expect(staleBtn).toBeHidden();
  });

  test('remove stale button visible on My Locks tab when stale locks exist', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    const staleBtn = page.locator('#remove-stale-btn');
    await expect(staleBtn).toBeVisible();
  });

  test('remove stale button visible on My Locks tab', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    const staleBtn = page.locator('#remove-stale-btn');
    await expect(staleBtn).toBeVisible();
  });

  test('remove stale button shows confirmation with lock paths', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    await page.locator('#remove-stale-btn').click();

    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(page.locator('#confirm-title')).toContainText('Remove Stale Locks');
    await expect(page.locator('#confirm-message')).toContainText('checkpoints.tar');
  });

  test('confirming removes stale locks and refreshes list', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    // Verify stale lock exists before
    const staleCardBefore = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("checkpoints.tar")') });
    await expect(staleCardBefore).toBeVisible();

    // Click remove stale and confirm
    await page.locator('#remove-stale-btn').click();
    await page.locator('#confirm-ok').click();

    // Wait for the unlock_file mock call and refresh
    await page.waitForTimeout(600);

    // Stale lock should be gone
    await expect(staleCardBefore).toBeHidden();

    // Total myLock count should be reduced (4 -> 3 after removing 1 stale)
    const myLockCount = page.locator('#tab-my-lock .tab-count');
    await expect(myLockCount).toContainText('3');
  });

  test('canceling remove stale keeps all locks', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    const allCards = page.locator('.lock-card');
    const allCardsBefore = await allCards.count();

    await page.locator('#remove-stale-btn').click();
    await page.locator('#confirm-cancel').click();

    await expect(page.locator('#confirm-modal')).toBeHidden();

    const allCardsAfter = await allCards.count();
    await expect(allCardsAfter).toBe(allCardsBefore);
  });

  test('unlock all my locks button still visible with stale button', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    const unlockAllBtn = page.locator('#unlock-all-btn');
    const staleBtn = page.locator('#remove-stale-btn');

    await expect(unlockAllBtn).toBeVisible();
    await expect(staleBtn).toBeVisible();
  });

  test('remove stale button visible when My Locks tab has stale locks', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    const staleBtn = page.locator('#remove-stale-btn');
    await expect(staleBtn).toBeVisible();
  });
});
