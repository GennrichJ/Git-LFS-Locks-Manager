/**
 * Mock Tauri IPC bridge and test data for Playwright tests.
 * This simulates the Tauri backend without needing the actual app running.
 */

export interface Owner {
  name: string;
  email: string;
}

export interface Lock {
  id: string;
  path: string;
  locked_at: string;
  owner: Owner;
  local_time?: number;
  age_text?: string;
  age_color?: string;
  age_days?: number;
}

export interface GitInfo {
  repo_path: string;
  remote_url: string | null;
  remote_platform: string | null;
  git_user_name: string | null;
  git_user_email: string | null;
  lfs_initialized: boolean;
  lfs_server_reachable: boolean | null;
  can_force_unlock: boolean;
}

export interface UnlockResult {
  success: boolean;
  message: string;
  lock_id: string;
  path: string;
}

/**
 * Current user info (simulates git config user.email)
 */
export const CURRENT_USER: Owner = {
  name: 'Alice Chen',
  email: 'alice@devteam.com',
};

/**
 * Mock Git info response for default repo
 */
export const MOCK_GIT_INFO: GitInfo = {
  repo_path: '/home/user/projects/my-ml-model',
  remote_url: 'https://github.com/devteam/my-ml-model.git',
  remote_platform: 'GitHub',
  git_user_name: 'Alice Chen',
  git_user_email: 'alice@devteam.com',
  lfs_initialized: true,
  lfs_server_reachable: true,
  can_force_unlock: true,
};

/**
 * Mock Git info response for a different repo
 */
export const MOCK_GIT_INFO_2: GitInfo = {
  repo_path: '/home/user/projects/other-repo',
  remote_url: 'https://github.com/devteam/other-repo.git',
  remote_platform: 'GitHub',
  git_user_name: 'Alice Chen',
  git_user_email: 'alice@devteam.com',
  lfs_initialized: true,
  lfs_server_reachable: true,
  can_force_unlock: true,
};

/**
 * Default repo path used by the mock
 */
export const DEFAULT_REPO_PATH = '/home/user/projects/my-ml-model';

/**
 * Lock factory with computed age fields (methods to match main.js usage)
 */
function makeLock(
  id: string,
  path: string,
  lockedAtMs: number,
  owner: Owner
): Lock {
  const lockedDate = new Date(lockedAtMs);
  const now = new Date();
  const ageDays = Math.floor((now.getTime() - lockedDate.getTime()) / (24 * 60 * 60 * 1000));

  let ageText = '';
  let ageColor = 'age-green';

  if (ageDays < 1) {
    ageText = 'just now';
  } else if (ageDays === 1) {
    ageText = '1 day';
    ageColor = 'age-green';
  } else if (ageDays <= 3) {
    ageText = `${ageDays} days`;
    ageColor = 'age-green';
  } else if (ageDays <= 7) {
    ageText = `${ageDays} days`;
    ageColor = 'age-yellow';
  } else if (ageDays <= 30) {
    const weeks = Math.floor(ageDays / 7);
    ageText = `${weeks} week${weeks > 1 ? 's' : ''}`;
    ageColor = 'age-yellow';
  } else {
    const months = Math.floor(ageDays / 30);
    ageText = `${months} month${months > 1 ? 's' : ''}`;
    ageColor = 'age-red';
  }

  return {
    id,
    path,
    locked_at: lockedDate.toISOString(),
    owner,
    local_time: lockedDate.getTime(),
    age_text: ageText,
    age_color: ageColor,
    age_days: ageDays,
  };
}

/**
 * All locks - simulates 8 locks from various owners
 * Locks owned by current user: model_v1.bin, training_data.csv, checkpoints.tar, bias.bin
 * Other owners: Bob Martinez, Carol Wu
 */
export const MOCK_ALL_LOCKS: Lock[] = [
  makeLock(
    'sha256:a1b2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2',
    'src/assets/model_v1.bin',
    Date.now() - 2 * 60 * 60 * 1000, // 2 hours ago
    CURRENT_USER
  ),
  makeLock(
    'sha256:b2c3f4a5e6d7b8c9a0f1e2d3c4b5a6f7e8d9c0b1a2f3e4d5c6b7a8f9e0d1c2b3',
    'data/training_data.csv',
    Date.now() - 5 * 24 * 60 * 60 * 1000, // 5 days ago
    CURRENT_USER
  ),
  makeLock(
    'sha256:c3d4a5b6e7f8c9d0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4',
    'models/checkpoints.tar',
    Date.now() - 14 * 24 * 60 * 60 * 1000, // 14 days ago
    CURRENT_USER
  ),
  makeLock(
    'sha256:d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5',
    'data/validation_set.csv',
    Date.now() - 1 * 24 * 60 * 60 * 1000, // 1 day ago
    { name: 'Bob Martinez', email: 'bob@devteam.com' }
  ),
  makeLock(
    'sha256:e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6',
    'src/models/inference_model.bin',
    Date.now() - 30 * 24 * 60 * 60 * 1000, // 30 days ago
    { name: 'Carol Wu', email: 'carol@devteam.com' }
  ),
  makeLock(
    'sha256:f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7',
    'models/bias.bin',
    Date.now() - 1 * 60 * 60 * 1000, // 1 hour ago
    CURRENT_USER
  ),
  makeLock(
    'sha256:a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8',
    'data/test.csv',
    Date.now() - 10 * 24 * 60 * 60 * 1000, // 10 days ago
    { name: 'Bob Martinez', email: 'bob@devteam.com' }
  ),
  makeLock(
    'sha256:b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9',
    'src/assets/embedding.bin',
    Date.now() - 60 * 24 * 60 * 60 * 1000, // 60 days ago
    { name: 'Carol Wu', email: 'carol@devteam.com' }
  ),
];

/**
 * Locks for the second mock repo
 */
export const MOCK_ALL_LOCKS_2: Lock[] = [
  makeLock(
    'sha256:f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2',
    'assets/heavy_model.bin',
    Date.now() - 3 * 60 * 60 * 1000, // 3 hours ago
    { name: 'Dave Kim', email: 'dave@devteam.com' }
  ),
  makeLock(
    'sha256:a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3',
    'data/dataset_v2.tar',
    Date.now() - 1 * 24 * 60 * 60 * 1000, // 1 day ago
    CURRENT_USER
  ),
];

/**
 * My locks for second repo
 */
export const MOCK_MY_LOCKS_2: Lock[] = [
  MOCK_ALL_LOCKS_2[1],
];

/**
 * My locks - subset of all locks owned by current user
 */
export const MOCK_MY_LOCKS: Lock[] = [
  MOCK_ALL_LOCKS[0],
  MOCK_ALL_LOCKS[1],
  MOCK_ALL_LOCKS[2],
  MOCK_ALL_LOCKS[5],
];

/**
 * Mock unlock result factory
 */
export function mockUnlockResult(
  id: string,
  success: boolean = true,
  message: string = 'Successfully unlocked',
  path: string = ''
): UnlockResult {
  return {
    success,
    message,
    lock_id: id,
    path,
  };
}

/**
 * Generate the mock Tauri script as a string for injection.
 * Uses Function constructor to preserve async functions.
 */
function generateMockTauriScript(): string {
  const invokeFn = `async function invoke(cmd, args) {
    var repoPath = (args && (args.repoPath || args.repo_path)) || null;
    var isDefaultRepo = (repoPath === null || repoPath === '${DEFAULT_REPO_PATH}');
    var unlockedIds = window._unlockedIds || (window._unlockedIds = []);
    function filterUnlocked(locks) {
      return locks.filter(function(lock) { return unlockedIds.indexOf(lock.id) === -1; });
    }
    switch (cmd) {
      case 'get_git_info':
        if (repoPath === '/nonexistent/path/that/does/not/exist') {
          return {
            repo_path: '/nonexistent/path/that/does/not/exist',
            remote_url: null,
            remote_platform: null,
            git_user_name: null,
            git_user_email: null,
            lfs_initialized: false,
            lfs_server_reachable: false,
            error_message: 'not a git repository',
          };
        }
        if (repoPath === '/home/user/projects/other-repo') {
          return ${JSON.stringify(MOCK_GIT_INFO_2).replace(/<\/script>/gi, '<\\/script>')};
        }
        return ${JSON.stringify(MOCK_GIT_INFO).replace(/<\/script>/gi, '<\\/script>')};
      case 'get_all_locks':
        window._getAllLocksCalls = (window._getAllLocksCalls || 0) + 1;
        if (repoPath === '/nonexistent/path/that/does/not/exist') {
          throw new Error('not found: /nonexistent/path/that/does/not/exist');
        }
        if (repoPath === '/home/user/projects/other-repo') {
          return filterUnlocked(${JSON.stringify(MOCK_ALL_LOCKS_2).replace(/<\/script>/gi, '<\\/script>')});
        }
        return filterUnlocked(${JSON.stringify(MOCK_ALL_LOCKS).replace(/<\/script>/gi, '<\\/script>')});
      case 'get_my_locks':
        if (repoPath === '/nonexistent/path/that/does/not/exist') {
          throw new Error('not found: /nonexistent/path/that/does/not/exist');
        }
        if (repoPath === '/home/user/projects/other-repo') {
          return filterUnlocked(${JSON.stringify(MOCK_MY_LOCKS_2).replace(/<\/script>/gi, '<\\/script>')});
        }
        return filterUnlocked(${JSON.stringify(MOCK_MY_LOCKS).replace(/<\/script>/gi, '<\\/script>')});
      case 'unlock_file': {
        const id = (args && args.id) || '';
        const path = (args && args.path) || '';
        const force = Boolean(args && args.force);
        window._lastUnlockForce = force;
        var unlockCalls = window._unlockCalls || (window._unlockCalls = []);
        unlockCalls.push({ id, path, force });
        if (window._unlockDelayMs) {
          await new Promise(function(resolve) { setTimeout(resolve, window._unlockDelayMs); });
        }
        if (id.startsWith('sha256:d4')) {
          if (!force) {
            return { success: false, message: 'Permission denied. You can only unlock files you own.', lock_id: id, path };
          }
        }
        if (id.startsWith('sha256:e5')) {
          if (!force) {
            return { success: false, message: 'Permission denied. You can only unlock files you own.', lock_id: id, path };
          }
        }
        unlockedIds.push(id);
        return { success: true, message: 'Successfully unlocked', lock_id: id, path };
      }
      case 'unlock_all_my':
        return ${JSON.stringify(MOCK_MY_LOCKS).replace(/<\/script>/gi, '<\\/script>')}.map(function(lock) {
          return { success: true, message: 'Successfully unlocked', lock_id: lock.id, path: lock.path };
        });
      case 'validate_lfs':
        return {
          lfs_initialized: true,
          lfs_server_reachable: true,
          error_message: null,
        };
      case 'open_folder_dialog':
        return new Promise(function(resolve) {
          window._dialogResolve = resolve;
        });
      case 'dialog:open':
        return new Promise(function(resolve) {
          window._dialogResolve = resolve;
        });
      default:
        throw new Error('Unknown command: ' + cmd);
    }
  }`;

  const getCurrentWindowFn = `function getCurrentWindow() {
    return {
      maximize: function() {},
      minimize: function() {},
      close: function() {},
      isMaximized: function() { return false; },
      isMinimized: function() { return false; },
      isVisible: function() { return true; },
    };
  }`;

  const convertFileSrcFn = `function convertFileSrc(url) { return url; }`;

  const dialogOpenFn = `async function dialogOpen(options) {
    return new Promise(function(resolve) {
      window._dialogResolve = resolve;
    });
  }`;

  return `
(function() {
  ${invokeFn};
  ${getCurrentWindowFn};
  ${convertFileSrcFn};
  ${dialogOpenFn};
  window.__TAURI__ = {
    invoke: invoke,
    getCurrentWindow: getCurrentWindow,
    convertFileSrc: convertFileSrc,
    core: { invoke: invoke, getCurrentWindow: getCurrentWindow },
    dialog: { open: dialogOpen },
  };
})();
`;
}

/**
 * Inject mock Tauri bridge into page
 */
export const MOCK_TAURI_SCRIPT = generateMockTauriScript();

/**
 * Lock data for display rendering (with computed fields)
 */
export interface LockWithAge extends Lock {
  age_text: string;
  age_color: string;
  age_days: number;
}

/**
 * Convert mock locks to display format (mimics backend response)
 */
export function toDisplayLocks(locks: Lock[]): LockWithAge[] {
  return locks.map((lock) => {
    const lockedDate = new Date(lock.locked_at);
    const now = new Date();
    const ageDays = Math.floor((now.getTime() - lockedDate.getTime()) / (24 * 60 * 60 * 1000));
    let ageText = '';
    let ageColor = 'age-green';

    if (ageDays < 1) {
      ageText = 'just now';
    } else if (ageDays === 1) {
      ageText = '1 day';
      ageColor = 'age-green';
    } else if (ageDays <= 3) {
      ageText = `${ageDays} days`;
      ageColor = 'age-green';
    } else if (ageDays <= 7) {
      ageText = `${ageDays} days`;
      ageColor = 'age-yellow';
    } else if (ageDays <= 30) {
      const weeks = Math.floor(ageDays / 7);
      ageText = `${weeks} week${weeks > 1 ? 's' : ''}`;
      ageColor = 'age-yellow';
    } else {
      const months = Math.floor(ageDays / 30);
      ageText = `${months} month${months > 1 ? 's' : ''}`;
      ageColor = 'age-red';
    }

    return {
      ...lock,
      age_text: ageText,
      age_color: ageColor,
      age_days: ageDays,
    };
  });
}
