import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Folder Picker - Functionality', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await expect(page.locator('#app')).toBeVisible();
    await page.waitForSelector('#locks-list');
  });

  test('status bar shows current repo path on load', async ({ page }) => {
    await expect(page.locator('#repo-path')).toBeVisible();
    await expect(page.locator('#repo-path')).toContainText('my-ml-model');
  });

  test('switching to a different valid repo loads that repo data', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/home/user/projects/other-repo');
    await input.press('Enter');

    await expect(input).toBeVisible();
    await expect(page.locator('#repo-path')).toContainText('other-repo');

    // Switch to All Locks tab to see all locks from the new repo
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    const lockCards = page.locator('.lock-card');
    await expect(lockCards).toHaveCount(2);
  });

  test('switching repo updates lock count badges', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/home/user/projects/other-repo');
    await input.press('Enter');

    const myLockCount = page.locator('#tab-my-lock .tab-count');
    const allLockCount = page.locator('#tab-all-lock .tab-count');

    await expect(myLockCount).toContainText('1');
    await expect(allLockCount).toContainText('2');
  });

  test('entering a non-existent path shows error state', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/nonexistent/path/that/does/not/exist');
    await input.press('Enter');

    await expect(page.locator('#error-state')).toBeVisible();
    await expect(page.locator('#error-title')).toBeVisible();
  });

  test('error state for non-existent path shows error message', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/nonexistent/path/that/does/not/exist');
    await input.press('Enter');

    const errorMsg = page.locator('#error-message');
    await expect(errorMsg).toBeVisible();
  });

  test('error state has retry button', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/nonexistent/path/that/does/not/exist');
    await input.press('Enter');

    const retryBtn = page.locator('#error-retry');
    await expect(retryBtn).toBeVisible();
    await expect(retryBtn).toContainText('Try Again');
  });

  test('retry button does not switch away from the chosen path', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/nonexistent/path/that/does/not/exist');
    await input.press('Enter');

    await expect(page.locator('#error-state')).toBeVisible();

    const callsBefore = await page.evaluate(() => (window as any)._getAllLocksCalls);
    await page.locator('#error-retry').click();
    await expect.poll(() => page.evaluate(() => (window as any)._getAllLocksCalls))
      .toBe(callsBefore + 1);

    // The path is still invalid, so the error stays rather than another repo loading
    await expect(page.locator('#error-state')).toBeVisible();
    await expect(page.locator('.lock-card')).toHaveCount(0);
    await expect(input).toHaveValue('/nonexistent/path/that/does/not/exist');
  });

  test('status bar shows error info for non-LFS repo', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/nonexistent/path/that/does/not/exist');
    await input.press('Enter');

    await expect(page.locator('#status-bar')).toBeVisible();
    await expect(page.locator('#status-icon')).toHaveAttribute('data-status', 'warning');
  });
});
