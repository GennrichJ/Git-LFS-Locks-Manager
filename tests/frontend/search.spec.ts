import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Search Functionality', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('empty search shows all locks', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(8);
  });

  test('search filters by file path', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.fill('training_data');
    await page.waitForSelector('.lock-card:has-text("training_data")');

    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(1);
    await expect(visibleCards.first()).toContainText('training_data.csv');
  });

  test('search filters by owner name', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const input = page.locator('#search-input');
    await input.fill('Bob');
    await page.waitForSelector('.lock-card');

    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(2);
    await expect(visibleCards.first()).toContainText('Bob Martinez');
  });

  test('search filters by owner email', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const input = page.locator('#search-input');
    await input.fill('carol@devteam');
    await page.waitForSelector('.lock-card');

    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(2);
    await expect(visibleCards.first()).toContainText('Carol Wu');
  });

  test('search filters by lock ID prefix', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const input = page.locator('#search-input');
    await input.fill('sha256:d4');
    await page.waitForSelector('.lock-card');

    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(1);
    await expect(visibleCards.first()).toContainText('validation_set');
  });

  test('search is case-insensitive', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.fill('TRAINING_DATA');
    await page.waitForSelector('.lock-card');

    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(1);
    await expect(visibleCards.first()).toContainText('training_data.csv');
  });

  test('search highlights matching text in path', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.fill('models');
    await page.waitForSelector('.lock-card');

    const matches = page.locator('.lock-path mark');
    const count = await matches.count();
    expect(count).toBeGreaterThan(0);
  });

  test('search matches partial words', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const input = page.locator('#search-input');
    await input.fill('model_');
    await page.waitForSelector('.lock-card');

    // Not inference_model.bin, which doesn't contain "model_"
    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(1);
    await expect(visibleCards).toContainText('model_v1.bin');
  });

  test('search with no results shows empty state', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.fill('zzzznotafilename');

    await expect(page.locator('#empty-state')).toBeVisible();
    await expect(page.locator('#empty-message')).toContainText('No locks matching');
  });

  test('clear button appears when typing', async ({ page }) => {
    const input = page.locator('#search-input');
    const clearBtn = page.locator('#search-clear');

    await expect(clearBtn).toBeHidden();
    await input.fill('test');
    await expect(clearBtn).toBeVisible();
  });

  test('clear button resets search', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const input = page.locator('#search-input');
    const clearBtn = page.locator('#search-clear');

    await input.fill('model');
    await page.waitForSelector('.lock-card');

    await clearBtn.click();
    await expect(input).toBeEmpty();
    await expect(clearBtn).toBeHidden();

    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(8);
  });

  test('search across multiple tokens', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.fill('training devteam');

    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(1);
  });

  test('search updates lock counts when switching tabs', async ({ page }) => {
    const input = page.locator('#search-input');
    const tabMyLock = page.locator('#tab-my-lock');
    const tabAllLock = page.locator('#tab-all-lock');

    await tabAllLock.click();
    await page.waitForSelector('#locks-list');

    await input.fill('alice');
    const visibleCards = page.locator('.lock-card:visible');
    await expect(visibleCards).toHaveCount(4);

    await tabMyLock.click();
    await page.waitForSelector('#locks-list');

    const myLockVisibleCards = page.locator('.lock-card:visible');
    await expect(myLockVisibleCards).toHaveCount(4);
  });
});
