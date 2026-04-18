import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Tab Switching', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('All Locks tab is active by default', async ({ page }) => {
    await expect(page.locator('#tab-all-lock')).toHaveClass(/active/);
    await expect(page.locator('#tab-my-lock')).not.toHaveClass(/active/);
  });

  test('clicking All Locks tab switches view', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await expect(page.locator('#tab-all-lock')).toHaveClass(/active/);
    await expect(page.locator('#tab-my-lock')).not.toHaveClass(/active/);
  });

  test('My Locks tab shows only user-owned locks', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');
    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(3);

    const ownedCards = page.locator('.lock-card.lock-owned');
    await expect(ownedCards).toHaveCount(3);
  });

  test('All Locks tab shows all locks including others', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(5);
  });

  test('All Locks tab shows mixed ownership indicators', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const ownedCards = page.locator('.lock-card.lock-owned');
    const otherCards = page.locator('.lock-card.lock-other');
    
    await expect(ownedCards).toHaveCount(3);
    await expect(otherCards).toHaveCount(2);
  });

  test('unlock-all button only visible on My Locks tab', async ({ page }) => {
    const unlockAllBtn = page.locator('#unlock-all-btn');
    // Default is All Locks, so unlock-all should be hidden
    await expect(unlockAllBtn).toBeHidden();
    
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');
    
    await expect(unlockAllBtn).toBeVisible();
  });

  test('tab counts show correct numbers', async ({ page }) => {
    const myLockCount = page.locator('#tab-my-lock .tab-count');
    const allLockCount = page.locator('#tab-all-lock .tab-count');

    await expect(myLockCount).toContainText('3');
    await expect(allLockCount).toContainText('5');
  });

  test('switching tabs preserves search filter', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.fill('model_');

    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(2);
  });

  test('lock card shows correct owner on My Locks tab', async ({ page }) => {
    await expect(page.locator('.lock-card').first()).toContainText('Alice Chen');
  });

  test('lock card shows correct owner on All Locks tab', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const bobCard = page.locator('.lock-card:has-text("Bob Martinez")');
    await expect(bobCard).toBeVisible();
  });
});
