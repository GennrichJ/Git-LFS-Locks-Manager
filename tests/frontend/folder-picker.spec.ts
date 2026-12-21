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

  test('repo path input is visible by default', async ({ page }) => {
    const input = page.locator('#repo-path-input');
    await expect(input).toBeVisible();
  });

  test('clicking folder button opens dialog and uses selected path', async ({ page }) => {
    const input = page.locator('#repo-path-input');

    // Click the folder button - this triggers the dialog
    page.locator('#open-folder-btn').click();

    // Simulate the dialog resolving with a selected path
    await page.waitForFunction(() => (window as any)._dialogResolve !== undefined);
    await page.evaluate((path) => (window as any)._dialogResolve(path), '/home/user/projects/other-repo');

    // The status bar should show the repo path
    await expect(page.locator('#status-bar')).toBeVisible();
    await expect(page.locator('#repo-path')).toContainText('other-repo');
    await expect(input).toHaveValue('/home/user/projects/other-repo');
  });

  test('dialog cancel (null) does not change state', async ({ page }) => {
    const input = page.locator('#repo-path-input');
    await expect(input).toHaveValue('');

    page.locator('#open-folder-btn').click();

    // Simulate the dialog being cancelled (null return)
    await page.waitForFunction(() => (window as any)._dialogResolve !== undefined);
    await page.evaluate(() => (window as any)._dialogResolve(null));

    // Input and current repo should be unchanged, no error state
    await expect(input).toHaveValue('');
    await expect(page.locator('#repo-path')).toContainText('my-ml-model');
    await expect(page.locator('#error-state')).toBeHidden();
  });

  test('dialog error falls back to text input', async ({ page }) => {
    // Override invoke to throw for open_folder_dialog
    await page.addInitScript(() => {
      const origInvoke = (window as any).__TAURI__.invoke;
      const overriddenInvoke = async function(cmd: string, args?: any) {
        if (cmd === 'open_folder_dialog') {
          throw new Error('Dialog failed');
        }
        return origInvoke(cmd, args);
      };
      (window as any).__TAURI__.invoke = overriddenInvoke;
      (window as any).__TAURI__.core.invoke = overriddenInvoke;
    });
    await page.goto('/');
    await page.waitForSelector('#locks-list');

    const input = page.locator('#repo-path-input');
    await expect(input).not.toBeFocused();

    await page.locator('#open-folder-btn').click();

    // Should fall back to focusing the text input
    await expect(input).toBeFocused();
  });
});
