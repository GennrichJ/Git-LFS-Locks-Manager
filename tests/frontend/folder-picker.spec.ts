import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Folder Picker', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await expect(page.locator('#app')).toBeVisible();
    await page.waitForSelector('#locks-list');
  });

  test('folder button is visible in header', async ({ page }) => {
    const btn = page.locator('#open-folder-btn');
    await expect(btn).toBeVisible();
  });

  test('repo path input is hidden by default', async ({ page }) => {
    const input = page.locator('#repo-path-input');
    await expect(input).not.toBeVisible();
  });

  test('clicking folder button reveals the path input', async ({ page }) => {
    const input = page.locator('#repo-path-input');
    await expect(input).not.toBeVisible();

    await page.locator('#open-folder-btn').click();

    await expect(input).toBeVisible();
  });

  test('folder button click focuses the path input', async ({ page }) => {
    await page.locator('#open-folder-btn').click();

    const input = page.locator('#repo-path-input');
    await expect(input).toBeFocused();
  });

  test('entering a path and pressing Enter loads repo info', async ({ page }) => {
    await page.locator('#open-folder-btn').click();

    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/home/user/projects/my-ml-model');
    await input.press('Enter');

    // The status bar should show the repo path
    await expect(page.locator('#status-bar')).toBeVisible();
    await expect(page.locator('#repo-path')).toContainText('my-ml-model');
  });

  test('repo path input is hidden again after Enter with valid path', async ({ page }) => {
    await page.locator('#open-folder-btn').click();

    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/home/user/projects/my-ml-model');
    await input.press('Enter');

    await expect(input).not.toBeVisible();
  });

  test('repo path input stays visible when Enter pressed on empty input', async ({ page }) => {
    await page.locator('#open-folder-btn').click();

    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    // Clear any pre-existing value from init, then press Enter
    await input.fill('');
    // Press Enter without typing anything
    await input.press('Enter');

    await expect(input).toBeVisible();
  });
});
