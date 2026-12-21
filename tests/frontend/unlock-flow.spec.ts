import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Unlock Flow', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
  });

  test('unlock button on owned file shows confirmation modal', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');
    await unlockBtn.click();

    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(page.locator('#confirm-title')).toContainText('Unlock File');
  });

  test('unlock button on others file force unlocks it', async ({ page }) => {
    // Carol Wu owns inference_model.bin - find it by path
    const card = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("inference_model.bin")') });
    const unlockBtn = card.locator('[data-action="unlock"]');

    await unlockBtn.click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(page.locator('#confirm-title')).toContainText('Unlock File');
    
    // Confirm and check that the force-unlock request removes the card.
    await page.locator('#confirm-ok').click();
    await expect(card).toBeHidden();
    expect(await page.evaluate(() => (window as any)._lastUnlockForce)).toBe(true);
  });

  test('unlock all my locks shows confirmation with count', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    await page.locator('#unlock-all-btn').click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(page.locator('#confirm-title')).toContainText('Unlock All');
  });

  test('cancel unlock does not remove the lock', async ({ page }) => {
    const allCards = page.locator('.lock-card');
    await expect(allCards).toHaveCount(8);

    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');
    await unlockBtn.click();

    await page.locator('#confirm-cancel').click();
    await expect(page.locator('#confirm-modal')).toBeHidden();

    // Cards should still be the same count
    await expect(page.locator('.lock-card')).toHaveCount(8);
  });

  test('copy lock ID shows success toast', async ({ page }) => {
    const copyBtn = page.locator('.lock-card').first().locator('[data-action="copy-id"]');
    await copyBtn.click();

    // Wait for toast to appear
    const toasts = page.locator('.toast-success');
    await expect(toasts.first()).toBeVisible();
  });

  test('owned lock card has green border class', async ({ page }) => {
    // bias.bin is owned by Alice and is the 4th card after path sort
    const biasCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("bias.bin")') });
    await expect(biasCard).toHaveClass(/lock-owned/);
  });

  test('other lock card has gray border class', async ({ page }) => {
    // validation_set.csv is owned by Bob
    const bobCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("validation_set.csv")') });
    await expect(bobCard).toHaveClass(/lock-other/);
  });

  test('unlock all my locks shows per-file results in toast', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    await page.locator('#unlock-all-btn').click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await page.locator('#confirm-ok').click();

    // Wait for toast with per-file results (the one containing file paths)
    const toast = page.locator('.toast').filter({ hasText: 'model_v1.bin' });
    await expect(toast).toBeVisible();

    // Toast should contain file paths (per-lock results)
    const toastText = await toast.textContent();
    expect(toastText).toContain('model_v1.bin');
    expect(toastText).toContain('training_data.csv');
  });

  test('bulk unlock runs unlocks concurrently, not one at a time', async ({ page }) => {
    // Track how many unlock_file invokes are in flight at once. With a 200ms
    // simulated delay per unlock, sequential execution would never overlap
    // (max active = 1); the concurrent pool should have several in flight.
    // Note: init scripts only run on navigation, and beforeEach already
    // loaded the page, so reload for the wrapper to take effect.
    await page.addInitScript(() => {
      window._unlockDelayMs = 200;
      const origInvoke = window.__TAURI__.core.invoke;
      const trackedInvoke = async function (cmd, args) {
        if (cmd === 'unlock_file') {
          window._activeUnlocks = (window._activeUnlocks || 0) + 1;
          window._maxActiveUnlocks = Math.max(window._maxActiveUnlocks || 0, window._activeUnlocks);
          try {
            return await origInvoke(cmd, args);
          } finally {
            window._activeUnlocks--;
          }
        }
        return origInvoke(cmd, args);
      };
      window.__TAURI__.invoke = trackedInvoke;
      window.__TAURI__.core.invoke = trackedInvoke;
    });
    await page.goto('/');

    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    await page.locator('#unlock-all-btn').click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await page.locator('#confirm-ok').click();

    // All 4 owned locks should still be unlocked successfully
    const toast = page.locator('.toast').filter({ hasText: 'model_v1.bin' });
    await expect(toast).toBeVisible();

    // And multiple unlocks must have been in flight simultaneously
    const maxActive = await page.evaluate(() => (window as any)._maxActiveUnlocks || 0);
    expect(maxActive).toBeGreaterThan(1);
  });

  test('unlock file button passes path to backend', async ({ page }) => {
    const biasCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("bias.bin")') });
    const unlockBtn = biasCard.locator('[data-action="unlock"]');

    // Verify the unlock button has data-path attribute
    await expect(unlockBtn).toHaveAttribute('data-path', 'models/bias.bin');
  });

  test('unlock buttons are disabled while confirmation modal is shown', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');

    await unlockBtn.click();
    await expect(page.locator('#confirm-modal')).toBeVisible();

    // The clicked button should be disabled
    await expect(unlockBtn).toBeDisabled();

    // All other unlock buttons should also be disabled
    const allUnlockBtns = page.locator('[data-action="unlock"]');
    await expect(allUnlockBtns.first()).toBeDisabled();
  });

  test('unlock buttons are re-enabled after unlock operation completes', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');

    await unlockBtn.click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(unlockBtn).toBeDisabled();

    // Confirm the unlock
    await page.locator('#confirm-ok').click();

    // Modal should be hidden
    await expect(page.locator('#confirm-modal')).toBeHidden();

    // Buttons should be re-enabled after refresh
    await expect(unlockBtn).toBeEnabled();
  });

  test('unlock buttons are re-enabled after user cancels', async ({ page }) => {
    const unlockBtn = page.locator('.lock-card').first().locator('[data-action="unlock"]');

    await unlockBtn.click();
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(unlockBtn).toBeDisabled();

    // Cancel the unlock
    await page.locator('#confirm-cancel').click();
    await expect(page.locator('#confirm-modal')).toBeHidden();

    // Buttons should be re-enabled
    await expect(unlockBtn).toBeEnabled();
  });

  test('unlock all buttons are disabled during confirmation and operation', async ({ page }) => {
    await page.locator('#tab-my-lock').click();
    await page.waitForSelector('#locks-list');

    const unlockAllBtn = page.locator('#unlock-all-btn');

    await unlockAllBtn.click();
    await expect(page.locator('#confirm-modal')).toBeVisible();

    // Unlock all button should be disabled
    await expect(unlockAllBtn).toBeDisabled();

    // Individual unlock buttons should also be disabled
    const allUnlockBtns = page.locator('[data-action="unlock"]');
    await expect(allUnlockBtns.first()).toBeDisabled();
  });
});
