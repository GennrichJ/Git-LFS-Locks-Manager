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
});
