import { test, expect } from '@playwright/test';
import { MOCK_TAURI_SCRIPT } from './fixtures';

test.describe('Focus Debounce', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(MOCK_TAURI_SCRIPT);
    await page.goto('/');
    await page.waitForSelector('#locks-list');
  });

  test('rapid focus events trigger at most one refresh', async ({ page }) => {
    // Track how many times get_all_locks is called
    await page.evaluate(() => {
      (window as any)._invokeCount = 0;
      const origInvoke = window.__TAURI__.invoke;
      (window as any).__TAURI__ = {
        ...window.__TAURI__,
        invoke: async (cmd: string, args?: any) => {
          if (cmd === 'get_all_locks') {
            (window as any)._invokeCount = ((window as any)._invokeCount || 0) + 1;
          }
          return origInvoke(cmd, args);
        },
      };
    });

    // Simulate rapid focus events (more than 5 in a second)
    for (let i = 0; i < 10; i++) {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    }

    // Wait a bit for any async operations
    await page.waitForTimeout(100);

    // Only the first focus event should have triggered a refresh
    // (since all 10 happened within the 5-second cooldown)
    const count = await page.evaluate(() => (window as any)._invokeCount || 0);
    expect(count).toBeLessThanOrEqual(2); // 1 initial load + at most 1 from focus
  });

  test('window focus event does not show refresh toast', async ({ page }) => {
    // Count toasts before focus event
    const toastsBefore = await page.locator('.toast').count();

    // Simulate a focus event
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    // Wait for refresh to complete
    await page.waitForTimeout(500);

    // No new toast should have appeared (focus refresh is silent)
    const toastsAfter = await page.locator('.toast').count();
    expect(toastsAfter).toBe(toastsBefore);
  });

  test('initial page load does not show refresh toast', async ({ page }) => {
    // Navigate to a fresh page and wait for it to fully load
    await page.goto('/');
    await page.waitForSelector('#locks-list');
    await page.waitForTimeout(500);

    // There should be no "Locks refreshed" toast from initial load
    const toasts = await page.locator('.toast').all();
    const refreshToasts = toasts.filter(t => {
      return t.textContent().then(text => text.includes('Locks refreshed'));
    });

    // Initial load should not show the "Locks refreshed" toast
    // (the toast only shows on explicit user actions)
    for (const toast of toasts) {
      const text = await toast.textContent();
      expect(text).not.toContain('Locks refreshed');
    }
  });
});
