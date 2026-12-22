import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Basic App Loading', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await expect(page.locator('#app')).toBeVisible();
    await page.waitForSelector('#locks-list');
  });

  test('header is visible with app title', async ({ page }) => {
    await expect(page.locator('header h1')).toBeVisible();
    await expect(page.locator('header h1')).toHaveText('Git LFS Lock Manager');
  });

  test('status bar shows LFS active with platform badge', async ({ page }) => {
    await expect(page.locator('#status-bar')).toBeVisible();
    await expect(page.locator('#status-icon')).toHaveAttribute('data-status', 'ok');
    await expect(page.locator('#status-text')).toContainText('LFS locks active');
    
    const platformBadge = page.locator('#remote-platform');
    await expect(platformBadge).toBeVisible();
    await expect(platformBadge).toContainText('GitHub');
  });

  test('lock count badges show correct numbers', async ({ page }) => {
    const myLockCount = page.locator('#tab-my-lock .tab-count');
    const allLockCount = page.locator('#tab-all-lock .tab-count');
    
    await expect(myLockCount).toContainText('4');
    await expect(allLockCount).toContainText('8');
  });

  test('unlock-all button is visible on My Locks tab', async ({ page }) => {
    const unlockAllBtn = page.locator('#unlock-all-btn');
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');
    
    await expect(unlockAllBtn).toBeVisible();
    await expect(unlockAllBtn).toContainText('Unlock All My Locks');
  });

  test('lock cards render with correct structure', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(8);

    const firstCard = cards.first();
    await expect(firstCard.locator('.lock-path')).toBeVisible();
    await expect(firstCard.locator('.lock-owner')).toBeVisible();
    await expect(firstCard.locator('.lock-age')).toBeVisible();
    await expect(firstCard.locator('.lock-id')).toBeVisible();
    await expect(firstCard.locator('[data-action="unlock"]')).toBeVisible();
    await expect(firstCard.locator('[data-action="copy-id"]')).toBeVisible();
  });

  test('lock cards show green border for owned locks', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const cards = page.locator('.lock-card');
    // First card is data/test.csv (Bob's), find an Alice-owned card
    const aliceCard = cards.filter({ has: page.locator('.lock-owner:has-text("Alice Chen")') });
    await expect(aliceCard.first()).toHaveClass(/lock-owned/);
  });

  test('lock IDs are displayed truncated for long IDs', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const cardIds = page.locator('.lock-id');
    await expect(cardIds).toHaveCount(8);
    // First card after path sort is data/test.csv with id starting sha256:a7b8
    await expect(cardIds.first()).toContainText('sha256:a7b8');
  });

  test('refresh button is visible', async ({ page }) => {
    await expect(page.locator('#refresh-btn')).toBeVisible();
  });

  test('help button is visible', async ({ page }) => {
    await expect(page.locator('#help-btn')).toBeVisible();
  });

  test('loading state transitions to locks', async ({ page }) => {
    await expect(page.locator('#loading-state')).toBeHidden();
    await expect(page.locator('#locks-list')).toBeVisible();
  });

  test('empty states are not visible when locks exist', async ({ page }) => {
    await expect(page.locator('#empty-state')).toBeHidden();
    await expect(page.locator('#error-state')).toBeHidden();
  });

  test('lock age shows relative time with correct color', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const ages = page.locator('.lock-age');
    await expect(ages).toHaveCount(8);
    // After path sort: data/test(10d,yellow), data/training(5d,yellow), data/validation(1d,green), models/bias(1h,green), models/checkpoint(14d,yellow), src/embedding(60d,red), src/model(2h,green), src/inference(30d,yellow)
    await expect(ages.nth(2)).toHaveClass(/age-green/);
    await expect(ages.nth(3)).toHaveClass(/age-green/);
  });
});
