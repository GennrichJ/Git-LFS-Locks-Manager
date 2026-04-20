import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Old Lock Warnings', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
    await page.locator('#tab-all-lock').click();
    await page.waitForSelector('#locks-list');
  });

  test('locks older than 7 days show warning icon', async ({ page }) => {
    // checkpoints.tar (14d), test.csv (10d), inference_model.bin (30d), embedding.bin (60d)
    const warningIcons = page.locator('.lock-age-warning');
    await expect(warningIcons).toHaveCount(4);
  });

  test('warning icon has tooltip about 7 days', async ({ page }) => {
    const warningIcons = page.locator('.lock-age-warning');
    await expect(warningIcons.first()).toHaveAttribute('title', 'Locked for over 7 days. Consider asking the owner to unlock it.');
  });

  test('recent locks do not show warning icon', async ({ page }) => {
    // model_v1.bin is 2 hours old, bias.bin is 1 hour old
    const modelCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("model_v1.bin")') });
    await expect(modelCard.locator('.lock-age-warning')).toBeHidden();

    const biasCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("bias.bin")') });
    await expect(biasCard.locator('.lock-age-warning')).toBeHidden();
  });

  test('locks older than 30 days show red age color', async ({ page }) => {
    // embedding.bin is 60 days old
    const embeddingCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("embedding.bin")') });
    const ageEl = embeddingCard.locator('.lock-age');
    await expect(ageEl).toHaveClass(/age-red/);
  });

  test('locks between 7-30 days show yellow age color', async ({ page }) => {
    // checkpoints.tar is 14 days old
    const checkpointCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("checkpoints.tar")') });
    const ageEl = checkpointCard.locator('.lock-age');
    await expect(ageEl).toHaveClass(/age-yellow/);
  });

  test('locks between 3-7 days show yellow age color', async ({ page }) => {
    // training_data.csv is 5 days old
    const trainingCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("training_data.csv")') });
    const ageEl = trainingCard.locator('.lock-age');
    await expect(ageEl).toHaveClass(/age-yellow/);
  });

  test('locks within 3 days show green age color', async ({ page }) => {
    // model_v1.bin is 2 hours old
    const modelCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("model_v1.bin")') });
    const ageEl = modelCard.locator('.lock-age');
    await expect(ageEl).toHaveClass(/age-green/);
  });

  test('very recent locks show green age color', async ({ page }) => {
    // bias.bin is 1 hour old
    const biasCard = page.locator('.lock-card').filter({ has: page.locator('.lock-path:has-text("bias.bin")') });
    const ageEl = biasCard.locator('.lock-age');
    await expect(ageEl).toHaveClass(/age-green/);
  });
});
