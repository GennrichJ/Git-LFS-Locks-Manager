import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Folder Path Propagation', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await expect(page.locator('#app')).toBeVisible();
    await page.waitForSelector('#locks-list');
  });

  test('switching repo uses the entered path for all backend calls', async ({ page }) => {
    // Get initial lock count for default repo
    const initialLockCount = page.locator('.lock-card').count();

    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    const newPath = '/home/user/projects/other-repo';
    await input.fill(newPath);
    await input.press('Enter');

    // Wait for locks to load and switch to All Locks tab
    await page.waitForSelector('#locks-list:not(.hidden)');
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');

    // The second repo has exactly 2 locks, different from default repo's 8 locks
    const lockCards = page.locator('.lock-card');
    await expect(lockCards).toHaveCount(2);

    // Status bar should show the new repo name
    await expect(page.locator('#repo-path')).toContainText('other-repo');
  });

  test('status bar shows correct repo path after switching', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/home/user/projects/other-repo');
    await input.press('Enter');

    // The status bar should show "other-repo" not "my-ml-model"
    await expect(page.locator('#repo-path')).toContainText('other-repo');
    await expect(page.locator('#repo-path')).not.toContainText('my-ml-model');
  });

  test('my locks count is correct after switching repos', async ({ page }) => {
    await page.locator('#open-folder-btn').click();
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();

    await input.fill('/home/user/projects/other-repo');
    await input.press('Enter');

    // Second repo: 1 lock owned by current user (Alice)
    const myLockCount = page.locator('#tab-my-lock .tab-count');
    await expect(myLockCount).toContainText('1');

    // All locks: 2 total
    const allLockCount = page.locator('#tab-all-lock .tab-count');
    await expect(allLockCount).toContainText('2');
  });
});
