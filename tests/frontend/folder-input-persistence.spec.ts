import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Folder Picker - Input Persistence', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await expect(page.locator('#app')).toBeVisible();
    await page.waitForSelector('#locks-list');
  });

  test('folder input shows the entered path after switching repos', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    const newPath = '/home/user/projects/other-repo';
    await input.fill(newPath);
    await input.press('Enter');

    await expect(input).toHaveValue(newPath);
    await expect(page.locator('#repo-path')).toContainText('other-repo');

    // Click folder button again - input should still show the path we entered
    await page.locator('#open-folder-btn').click();
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(newPath);
  });

  test('folder input preserves custom path when re-opened after error', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    const badPath = '/nonexistent/path/that/does/not/exist';
    await input.fill(badPath);
    await input.press('Enter');

    await expect(page.locator('#error-state')).toBeVisible();

    // Click folder button again while in error state
    await page.locator('#open-folder-btn').click();
    await expect(input).toBeVisible();
    await expect(input).toHaveValue(badPath);
  });
});
