import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Keyboard Shortcuts', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('pressing / focuses search input', async ({ page }) => {
    await page.keyboard.press('Escape');
    
    await page.keyboard.press('/');
    await expect(page.locator('#search-input')).toBeFocused();
  });

  test('pressing / while search is focused keeps focus', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.click();
    
    await page.keyboard.press('/');
    await expect(input).toBeFocused();
  });

  test('pressing / when an input is already focused does nothing', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.click();
    await input.fill('existing text');
    
    await page.keyboard.press('/');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('existing text');
  });

  test('pressing Escape while search has content clears it', async ({ page }) => {
    const input = page.locator('#search-input');
    await input.fill('search term');
    
    await page.keyboard.press('Escape');
    await expect(input).toBeEmpty();
    await expect(page.locator('#search-clear')).toBeHidden();
  });

  test('pressing Escape while search is empty does nothing', async ({ page }) => {
    const input = page.locator('#search-input');
    await expect(input).toHaveValue('');
    
    await page.keyboard.press('Escape');
    await expect(input).toBeEmpty();
  });

  test('pressing Escape closes open confirmation modal', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');
    await unlockBtn.click();
    await expect(page.locator('#confirm-modal')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.locator('#confirm-modal')).toBeHidden();
  });

  test('pressing Escape closes open help modal', async ({ page }) => {
    await page.locator('#help-btn').click();
    await expect(page.locator('#help-modal')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.locator('#help-modal')).toBeHidden();
  });

  test('Ctrl+R triggers refresh', async ({ page }) => {
    await page.keyboard.down('Control');
    await page.keyboard.press('r');
    await page.keyboard.up('Control');

    await expect(page.locator('.toast').last()).toBeVisible({ timeout: 5000 });
  });

  test('refresh button click shows toast', async ({ page }) => {
    await page.locator('#refresh-btn').click();
    
    await expect(page.locator('.toast').last()).toBeVisible({ timeout: 5000 });
  });
});
