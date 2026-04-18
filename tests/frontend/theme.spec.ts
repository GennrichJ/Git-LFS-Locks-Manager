import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Theme Toggle', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('app starts with dark theme by default', async ({ page }) => {
    const html = page.locator('html');
    const themeAttr = await html.getAttribute('data-theme');
    expect(themeAttr).toBe('dark');
  });

  test('clicking theme toggle switches to light', async ({ page }) => {
    const toggle = page.locator('#theme-toggle');
    await toggle.click();

    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'light');
  });

  test('clicking theme toggle again switches back to dark', async ({ page }) => {
    const toggle = page.locator('#theme-toggle');
    
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('theme preference persists in localStorage', async ({ page }) => {
    const toggle = page.locator('#theme-toggle');
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    const savedTheme = await page.evaluate(() => localStorage.getItem('theme'));
    expect(savedTheme).toBe('light');
  });

  test('light theme applies correct CSS variables', async ({ page }) => {
    const toggle = page.locator('#theme-toggle');
    await toggle.click();

    const bgColor = await page.evaluate(() => 
      getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim()
    );
    expect(bgColor).toBe('#ffffff');
  });

  test('dark theme has correct CSS variables', async ({ page }) => {
    const bgColor = await page.evaluate(() => 
      getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim()
    );
    expect(bgColor).toBe('#0d1117');
  });

  test('theme toggle icon changes based on theme', async ({ page }) => {
    const sunIcon = page.locator('#theme-toggle svg circle.theme-icon-sun').first();
    const moonIcon = page.locator('#theme-toggle svg path.theme-icon-moon').first();

    const sunDisplay = await sunIcon.evaluate((el) => 
      window.getComputedStyle(el).display
    );
    expect(sunDisplay).toBe('none');

    const moonDisplay = await moonIcon.evaluate((el) => 
      window.getComputedStyle(el).display
    );
    expect(moonDisplay).not.toBe('none');
  });
});
