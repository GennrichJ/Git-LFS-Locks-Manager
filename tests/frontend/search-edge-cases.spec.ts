import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Search Edge Cases', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('search by partial path matches files', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('bias');

    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('bias.bin');
  });

  test('search by owner name filters correctly', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('Bob');

    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(2);

    const owners = page.locator('.lock-owner');
    await expect(owners.first()).toContainText('Bob Martinez');
  });

  test('search by owner email filters correctly', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('carol@');

    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(2);
  });

  test('search by lock ID prefix restricts to ID field', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('sha256:f6a7');

    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('bias.bin');
  });

  test('multi-token search requires all tokens to match', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('data csv');

    const cards = page.locator('.lock-card');
    // Should match data/test.csv, data/training_data.csv, data/validation_set.csv
    await expect(cards).toHaveCount(3);
  });

  test('search with no results shows empty state', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('nonexistent_file_xyz');

    await expect(page.locator('#empty-state')).toBeVisible();
    await expect(page.locator('.lock-card')).toHaveCount(0);
  });

  test('clearing search restores all locks', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('model');
    await expect(page.locator('.lock-card')).toHaveCount(4); // models/bias.bin, models/checkpoints.tar, model_v1.bin, inference_model.bin

    await searchInput.clear();
    await expect(page.locator('.lock-card')).toHaveCount(8);
  });

  test('search in My Locks tab filters owned locks', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    const searchInput = page.locator('#search-input');
    await searchInput.fill('bias');

    const cards = page.locator('.lock-card');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('bias.bin');
  });

  test('search by file extension filters by extension', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('.bin');

    const cards = page.locator('.lock-card');
    // model_v1.bin, bias.bin, embedding.bin, inference_model.bin
    await expect(cards).toHaveCount(4);
  });

  test('search by directory name filters by directory', async ({ page }) => {
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
    const searchInput = page.locator('#search-input');
    await searchInput.fill('models/');

    const cards = page.locator('.lock-card');
    // checkpoints.tar, inference_model.bin, bias.bin
    await expect(cards).toHaveCount(3);
  });
});
