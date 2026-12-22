import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Confirmation Modal', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('confirmation modal is hidden by default', async ({ page }) => {
    await expect(page.locator('#confirm-modal')).toBeHidden();
  });

  test('unlock button shows confirmation modal', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');
    await unlockBtn.click();

    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(page.locator('#confirm-title')).toContainText('Unlock File');
  });

  test('confirmation modal shows lock filename', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');
    await unlockBtn.click();

    await expect(page.locator('#confirm-message')).toContainText('Are you sure');
  });

  test('cancel button dismisses modal', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');
    await unlockBtn.click();

    await page.locator('#confirm-cancel').click();
    await expect(page.locator('#confirm-modal')).toBeHidden();
  });

  test('close button dismisses modal', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');
    await unlockBtn.click();

    await page.locator('#modal-close').click();
    await expect(page.locator('#confirm-modal')).toBeHidden();
  });

  test('clicking overlay dismisses modal', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');
    await unlockBtn.click();

    await page.locator('#confirm-modal').click({ position: { x: 0, y: 0 } });
    await expect(page.locator('#confirm-modal')).toBeHidden();
  });

  test('Escape resolves promise with false', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const promise = showConfirm('Test', 'Test message');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return await promise;
    });
    expect(result).toBe(false);
  });

  test('OK button resolves promise with true', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const promise = showConfirm('Test', 'Test message');
      document.getElementById('confirm-ok').click();
      return await promise;
    });
    expect(result).toBe(true);
  });

  test('Cancel button resolves promise with false', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const promise = showConfirm('Test', 'Test message');
      document.getElementById('confirm-cancel').click();
      return await promise;
    });
    expect(result).toBe(false);
  });

  test('overlay click resolves promise with false', async ({ page }) => {
    const promise = page.evaluate(() => showConfirm('Test', 'Test message'));
    await page.locator('#confirm-modal').click({ position: { x: 0, y: 0 } });
    const result = await promise;
    expect(result).toBe(false);
  });

  test('close button resolves promise with false', async ({ page }) => {
    const promise = page.evaluate(() => showConfirm('Test', 'Test message'));
    await page.locator('#modal-close').click();
    const result = await promise;
    expect(result).toBe(false);
  });

  test('unlock all shows confirmation with lock count', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');
    await page.locator('#unlock-all-btn').click();

    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(page.locator('#confirm-message')).toContainText('4 files');
  });
});

test.describe('Help Modal', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('help modal is hidden by default', async ({ page }) => {
    await expect(page.locator('#help-modal')).toBeHidden();
  });

  test('help button opens help modal', async ({ page }) => {
    await page.locator('#help-btn').click();

    await expect(page.locator('#help-modal')).toBeVisible();
    await expect(page.locator('#help-modal h3')).toContainText('Help & Information');
  });

  test('help modal shows the app version', async ({ page }) => {
    await page.locator('#help-btn').click();

    await expect(page.locator('#app-version')).toBeInViewport();
    await expect(page.locator('#app-version')).toHaveText('Version 1.2.3');
  });

  test('help modal contains key sections', async ({ page }) => {
    await page.locator('#help-btn').click();

    const h4s = page.locator('#help-modal h4');
    await expect(h4s).toHaveCount(4);
    // Tips section comes first, then key sections
    await expect(h4s.nth(1)).toContainText('What are locked files?');
  });

  test('help modal lists keyboard shortcuts', async ({ page }) => {
    await page.locator('#help-btn').click();

    // Tips section has Ctrl+R mentioned
    const tips = page.locator('#help-modal li');
    await expect(tips).toHaveCount(11); // 4 tips + 2 tab descriptions + 5 unlock descriptions
    // Check that keyboard shortcuts are mentioned in tips
    await expect(tips.nth(1)).toContainText('Ctrl+R');
  });

  test('help close button dismisses modal', async ({ page }) => {
    await page.locator('#help-btn').click();
    await page.locator('#help-close').click();

    await expect(page.locator('#help-modal')).toBeHidden();
  });

  test('clicking overlay dismisses help modal', async ({ page }) => {
    await page.locator('#help-btn').click();
    await page.locator('#help-modal').click({ position: { x: 0, y: 0 } });

    await expect(page.locator('#help-modal')).toBeHidden();
  });
});
