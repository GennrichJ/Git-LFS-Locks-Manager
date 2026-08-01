import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'url';
import path from 'path';

const FRONTEND_PATH = path.resolve(__dirname, '../../frontend');
const FILE_URL = pathToFileURL(path.join(FRONTEND_PATH, 'index.html')).href;

test.describe('Tauri API Compatibility', () => {
  test('loadTauri finds invoke at __TAURI__.core.invoke (Tauri 2)', async ({ page }) => {
    // Simulate Tauri 2 structure
    await page.addInitScript(`
      window.__TAURI__ = {
        core: {
          invoke: async function(cmd, args) {
            if (cmd === 'get_all_locks' || cmd === 'get_my_locks') {
              return [];
            }
            return {
              repo_path: '/test/repo',
              remote_url: 'https://github.com/test/repo.git',
              remote_platform: 'GitHub',
              git_user_name: 'Test User',
              git_user_email: 'test@test.com',
              lfs_initialized: true,
              lfs_server_reachable: true,
              can_force_unlock: true,
            };
          },
        },
      };
    `);

    await page.goto(FILE_URL);
    await page.waitForSelector('#status-bar');

    // App should load successfully with Tauri 2 structure
    await expect(page.locator('#status-bar')).toBeVisible();
    await expect(page.locator('#status-icon')).toContainText('✅');
    await expect(page.locator('#empty-state')).toBeVisible();
  });

  test('loadTauri finds invoke at __TAURI__.invoke (Tauri 1 fallback)', async ({ page }) => {
    // Simulate Tauri 1 structure (invoke at top level)
    await page.addInitScript(`
      window.__TAURI__ = {
        invoke: async function(cmd, args) {
          return {
            repo_path: '/test/repo',
            remote_url: null,
            remote_platform: null,
            git_user_name: null,
            git_user_email: null,
            lfs_initialized: false,
            lfs_server_reachable: null,
            can_force_unlock: false,
          };
        },
      };
    `);

    await page.goto(FILE_URL);
    await page.waitForSelector('#status-bar');

    // App should load successfully with Tauri 1 structure
    await expect(page.locator('#status-bar')).toBeVisible();
  });

  test('loadTauri shows error when no invoke is found', async ({ page }) => {
    // Simulate missing invoke
    await page.addInitScript(`
      window.__TAURI__ = {
        core: {},
      };
    `);

    await page.goto(FILE_URL);
    await page.waitForTimeout(1000);

    // App should show error state
    await expect(page.locator('#error-state')).toBeVisible();
  });
});
