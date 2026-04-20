import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Tab Switching', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('My Locks tab is active by default', async ({ page }) => {
    await expect(page.locator('#tab-my-lock')).toHaveClass(/active/);
    await expect(page.locator('#tab-all-lock')).not.toHaveClass(/active/);
  });

  test('clicking My Locks tab keeps it active', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await expect(page.locator('#tab-my-lock')).toHaveClass(/active/);
    await expect(page.locator('#tab-all-lock')).not.toHaveClass(/active/);
  });

  test('My Locks tab shows only owned locks', async ({ page }) => {
    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(4);

    const ownedCards = page.locator('.lock-card.lock-owned');
    await expect(ownedCards).toHaveCount(4);
  });

  test('All Locks tab shows all locks', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(8);
  });

  test('All Locks tab shows mixed ownership indicators', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const ownedCards = page.locator('.lock-card.lock-owned');
    const otherCards = page.locator('.lock-card.lock-other');
    
    await expect(ownedCards).toHaveCount(4);
    await expect(otherCards).toHaveCount(4);
  });

  test('unlock-all button visible on My Locks tab', async ({ page }) => {
    const unlockAllBtn = page.locator('#unlock-all-btn');
    // My Locks is active by default
    await expect(unlockAllBtn).toBeVisible();
    
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    
    await expect(unlockAllBtn).toBeHidden();
  });

  test('tab counts show correct numbers', async ({ page }) => {
    const myLockCount = page.locator('#tab-my-lock .tab-count');
    const allLockCount = page.locator('#tab-all-lock .tab-count');

    await expect(myLockCount).toContainText('4');
    await expect(allLockCount).toContainText('8');
  });

  test('switching tabs preserves search query', async ({ page }) => {
    const searchInput = page.locator('#search-input');
    await searchInput.fill('data');

    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    await expect(searchInput).toHaveValue('data');
  });

  test('lock cards show correct ownership class in All Locks tab', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const ownedCards = page.locator('.lock-card.lock-owned');
    const otherCards = page.locator('.lock-card.lock-other');

    // 4 owned (Alice), 4 others (Bob x2, Carol x2)
    await expect(ownedCards).toHaveCount(4);
    await expect(otherCards).toHaveCount(4);
  });

  test('lock cards show correct ownership class in My Locks tab', async ({ page }) => {
    const ownedCards = page.locator('.lock-card.lock-owned');
    await expect(ownedCards).toHaveCount(4);
  });
});
