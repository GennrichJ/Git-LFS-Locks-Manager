import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Responsive Layout', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('default viewport is desktop width', async ({ page }) => {
    const viewport = page.viewportSize();
    expect(viewport?.width).toBeGreaterThan(700);
  });

  test('locks container is scrollable at desktop width', async ({ page }) => {
    const container = page.locator('.locks-container');
    const overflow = await container.evaluate((el) => getComputedStyle(el).overflowY);
    expect(overflow).toBe('auto');
  });

  test('lock cards display horizontally on desktop', async ({ page }) => {
    const card = page.locator('.lock-card').first();
    const direction = await card.evaluate((el) => 
      getComputedStyle(el).flexDirection
    );
    expect(direction).toBe('row');
  });

  test('lock stack vertically on mobile width', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.waitForTimeout(100);

    const card = page.locator('.lock-card').first();
    const direction = await card.evaluate((el) => 
      getComputedStyle(el).flexDirection
    );
    expect(direction).toBe('column');
  });

  test('status bar stacks on mobile width', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.waitForTimeout(100);

    const statusBar = page.locator('.status-bar');
    const direction = await statusBar.evaluate((el) => 
      getComputedStyle(el).flexDirection
    );
    expect(direction).toBe('column');
  });

  test('search input is full width on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.waitForTimeout(100);

    const input = page.locator('.search-input');
    const width = await input.evaluate((el) => el.offsetWidth);
    const parentWidth = await input.evaluate((el) => el.parentElement!.offsetWidth);
    expect(width).toBeGreaterThanOrEqual(parentWidth - 40);
  });

  test('tab container wraps on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.waitForTimeout(100);

    const container = page.locator('.tab-container');
    const flexWrap = await container.evaluate((el) => 
      getComputedStyle(el).flexWrap
    );
    expect(flexWrap).toBe('wrap');
  });

  test('sort select goes full width on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.waitForTimeout(100);

    const select = page.locator('#sort-select');
    const width = await select.evaluate((el) => el.offsetWidth);
    const containerWidth = await select.evaluate((el) => el.parentElement!.offsetWidth);
    expect(width).toBeGreaterThanOrEqual(containerWidth - 4);
  });

  test('app remains usable at minimum width', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 });
    await page.waitForTimeout(100);

    await expect(page.locator('header h1')).toBeVisible();
    await expect(page.locator('#search-input')).toBeVisible();
    await expect(page.locator('.tab')).toHaveCount(2);
    await expect(page.locator('.lock-card')).toHaveCount(4);
  });
});
