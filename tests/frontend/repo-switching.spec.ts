import { test, expect, Page } from '@playwright/test';
import { MOCK_TAURI_SCRIPT, DEFAULT_REPO_PATH } from './fixtures';

const OTHER_REPO = '/home/user/projects/other-repo';

/**
 * Wraps the mock so tests can hold back or fail commands for a given repo:
 *   window._hold['<cmd>:<repo>'] = true   -> pending until window._release(key)
 *   window._fail['<cmd>:<repo>'] = 'msg'  -> rejects
 */
const CONTROLLED_MOCK = `${MOCK_TAURI_SCRIPT}
(function() {
  const original = window.__TAURI__.core.invoke;
  const waiting = {};
  window._hold = {};
  window._fail = {};
  window._calls = [];
  window._release = (key) => { delete window._hold[key]; (waiting[key] || []).forEach((go) => go()); };
  window.__TAURI__.core.invoke = async (cmd, args) => {
    const repo = (args && args.repoPath) || null;
    const key = cmd + ':' + repo;
    window._calls.push({ cmd, repo });
    if (window._hold[key]) {
      await new Promise((resolve) => { (waiting[key] = waiting[key] || []).push(resolve); });
    }
    if (window._fail[key]) throw window._fail[key];
    return original(cmd, args);
  };
})();`;

const set = (page: Page, kind: '_hold' | '_fail', key: string, value: unknown) =>
  page.evaluate(([k, name, v]) => { (window as any)[k as string][name as string] = v; }, [kind, key, value]);

const openRepo = async (page: Page, path: string) => {
  await page.locator('#repo-path-input').fill(path);
  await page.locator('#repo-path-input').press('Enter');
};

test.describe('Repository switching', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(CONTROLLED_MOCK);
    await page.goto('/');
    await expect(page.locator('.lock-card')).toHaveCount(4);
  });

  test('old locks and actions disappear while the new repo loads', async ({ page }) => {
    await set(page, '_hold', `get_git_info:${OTHER_REPO}`, true);
    await openRepo(page, OTHER_REPO);

    await expect(page.locator('#loading-state')).toBeVisible();
    await expect(page.locator('.lock-card')).toHaveCount(0);
    await expect(page.locator('#unlock-all-btn')).toBeHidden();
    await expect(page.locator('#remove-stale-btn')).toBeHidden();
    await expect(page.locator('#all-lock-count')).toHaveText('0');

    await page.evaluate((key) => (window as any)._release(key), `get_git_info:${OTHER_REPO}`);
    await expect(page.locator('.lock-path')).toHaveText(['data/dataset_v2.tar']);
  });

  test('a failed switch shows only the error, on every tab', async ({ page }) => {
    await set(page, '_fail', `get_all_locks:${OTHER_REPO}`, 'server exploded');
    await openRepo(page, OTHER_REPO);

    for (const tab of ['#tab-my-lock', '#tab-all-lock']) {
      await page.locator(tab).click();
      await expect(page.locator('#error-message')).toHaveText('server exploded');
      await expect(page.locator('#error-state')).toBeVisible();
      await expect(page.locator('#empty-state')).toBeHidden();
      await expect(page.locator('.lock-card')).toHaveCount(0);
      await expect(page.locator('#unlock-all-visible-btn')).toBeHidden();
    }
  });

  test('a failed refresh of the same repo hides the outdated locks', async ({ page }) => {
    const key = `get_all_locks:${DEFAULT_REPO_PATH}`;
    await set(page, '_fail', key, 'server exploded');
    await page.locator('#refresh-btn').click();
    await expect(page.locator('#error-state')).toBeVisible();
    await expect(page.locator('.lock-card')).toHaveCount(0);
    await expect(page.locator('#unlock-all-btn')).toBeHidden();
    await expect(page.locator('#status-text')).toHaveText('Could not load locks');

    await set(page, '_fail', key, null);
    await page.locator('#refresh-btn').click();
    await expect(page.locator('#status-text')).toHaveText('LFS locks active');
    await expect(page.locator('.lock-card')).toHaveCount(4);
    await expect(page.locator('#error-state')).toBeHidden();
  });

  test('a folder that is not a repository is explained', async ({ page }) => {
    const message = "This folder isn't a Git repository: /tmp/plain";
    await set(page, '_fail', 'get_git_info:/tmp/plain', message);
    await set(page, '_fail', 'get_all_locks:/tmp/plain', message);
    await openRepo(page, '/tmp/plain');

    await expect(page.locator('#error-title')).toHaveText("Can't Open Repository");
    await expect(page.locator('#error-message')).toHaveText(message);
    await expect(page.locator('#status-text')).toHaveText(message);
  });

  test('Try Again retries the chosen repo', async ({ page }) => {
    const key = `get_all_locks:${OTHER_REPO}`;
    await set(page, '_fail', key, 'server exploded');
    await openRepo(page, OTHER_REPO);
    await expect(page.locator('#error-state')).toBeVisible();

    await set(page, '_fail', key, null);
    await page.evaluate(() => { (window as any)._calls = []; });
    await page.locator('#error-retry').click();

    await expect(page.locator('.lock-path')).toHaveText(['data/dataset_v2.tar']);
    const repos = await page.evaluate(() => (window as any)._calls.map((c: any) => c.repo));
    expect(repos).toEqual([OTHER_REPO, OTHER_REPO]);
  });

  for (const cmd of ['get_git_info', 'get_all_locks']) {
    test(`a late ${cmd} response from the previous repo is ignored`, async ({ page }) => {
      const key = `${cmd}:${OTHER_REPO}`;
      await set(page, '_hold', key, true);
      await openRepo(page, OTHER_REPO);
      await expect.poll(() => page.evaluate(
        ([c, r]) => (window as any)._calls.some((x: any) => x.cmd === c && x.repo === r),
        [cmd, OTHER_REPO]
      )).toBe(true);
      await openRepo(page, DEFAULT_REPO_PATH);
      await expect(page.locator('.lock-card')).toHaveCount(4);

      await page.evaluate(async (k) => {
        (window as any)._release(k);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }, key);
      await expect(page.locator('.lock-card')).toHaveCount(4);
      await expect(page.locator('#repo-path')).toHaveText('my-ml-model');
      await expect(page.locator('#repo-path-input')).toHaveValue(DEFAULT_REPO_PATH);
    });
  }
});

test('"Last refresh" only changes when the locks are refreshed', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-01T10:00:00') });
  await page.addInitScript(MOCK_TAURI_SCRIPT);
  await page.goto('/');
  const time = page.locator('#refresh-time');
  await expect(time).toHaveText(/10:00/);

  await page.clock.runFor(5 * 60 * 1000);
  await expect(time).toHaveText(/10:00/);
  await page.locator('#refresh-btn').click();
  await expect(time).toHaveText(/10:05/);
});

test.describe('Remembering the last repository', () => {
  const restart = async (page: Page, failures: Record<string, string>) => {
    await page.addInitScript((f) => Object.assign((window as any)._fail, f), failures);
    await page.reload();
  };

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(CONTROLLED_MOCK);
    await page.goto('/');
    await expect(page.locator('.lock-card')).toHaveCount(4);
    await openRepo(page, OTHER_REPO);
    await expect(page.locator('.lock-path')).toHaveText(['data/dataset_v2.tar']);
  });

  test('it is reopened when none is detected at launch', async ({ page }) => {
    await restart(page, { 'get_git_info:null': 'none here' });
    await expect(page.locator('.lock-path')).toHaveText(['data/dataset_v2.tar']);
    await expect(page.locator('#repo-path')).toHaveText('other-repo');
  });

  test('a repository detected at launch wins', async ({ page }) => {
    await restart(page, {});
    await expect(page.locator('.lock-card')).toHaveCount(4);
    await expect(page.locator('#repo-path')).toHaveText('my-ml-model');
  });

  test('a repository that is gone is reported, and kept for next time', async ({ page }) => {
    const gone = "This folder doesn't exist";
    await restart(page, {
      'get_git_info:null': 'none here',
      [`get_git_info:${OTHER_REPO}`]: gone,
      [`get_all_locks:${OTHER_REPO}`]: gone,
    });
    await expect(page.locator('#error-message')).toHaveText(gone);
    expect(await page.evaluate(() => localStorage.getItem('lastRepo'))).toBe(OTHER_REPO);
  });
});
