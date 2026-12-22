import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Force unlock safeguards', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.locator('#tab-all-lock').click();
    await expect(page.locator('.lock-card')).toHaveCount(8);
  });

  test('search does not match scattered letters', async ({ page }) => {
    // Letters appear in order in "data/test.csv", but not together
    await page.locator('#search-input').fill('dtcsv');
    await expect(page.locator('.lock-card')).toHaveCount(0);
    await expect(page.locator('#unlock-all-visible-btn')).toBeHidden();
  });

  test('highlighting several terms keeps the path intact', async ({ page }) => {
    await page.locator('#search-input').fill('validation a m');
    await expect(page.locator('.lock-card')).toHaveCount(1);
    await expect(page.locator('.lock-path')).toHaveText('data/validation_set.csv');
    await expect(page.locator('.lock-path mark').filter({ hasText: 'validation' })).toHaveCount(1);
  });

  test('bulk dialog lists every lock with its owner and counts other people', async ({ page }) => {
    await page.locator('#unlock-all-visible-btn').click();

    await expect(page.locator('#confirm-message')).toContainText('8 visible locks');
    await expect(page.locator('#confirm-message')).toContainText('4 belong to other people');
    const items = page.locator('#confirm-locks li');
    await expect(items).toHaveCount(8);
    await expect(items.filter({ hasText: 'data/test.csv' })).toContainText('Bob Martinez');
    await expect(items.filter({ hasText: 'models/bias.bin' })).toContainText('You');
  });

  test('single force unlock names the file and owner', async ({ page }) => {
    const card = page.locator('.lock-card').filter({ hasText: 'data/test.csv' });
    await card.locator('[data-action="unlock"]').click();
    await expect(page.locator('#confirm-message')).toContainText('data/test.csv');
    await expect(page.locator('#confirm-message')).toContainText('Bob Martinez');
    await expect(page.locator('#confirm-ok')).toHaveText('Force Unlock');
    await expect(page.locator('#confirm-locks')).toBeHidden();
  });

  test('pressing Enter on a force unlock dialog cancels it', async ({ page }) => {
    await page.locator('#unlock-all-visible-btn').click();
    await expect(page.locator('#confirm-cancel')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#confirm-modal')).toBeHidden();
    expect(await page.evaluate(() => (window as any)._unlockCalls)).toBeUndefined();
  });

  test('unlocking only your own locks keeps the normal dialog', async ({ page }) => {
    await page.locator('#search-input').fill('alice');
    await page.locator('#unlock-all-visible-btn').click();
    await expect(page.locator('#confirm-message')).not.toContainText('other people');
    await expect(page.locator('#confirm-ok')).toHaveText('Confirm');
    await expect(page.locator('#confirm-ok')).toBeFocused();
  });
});
