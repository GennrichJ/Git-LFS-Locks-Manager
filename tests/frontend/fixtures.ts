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
}

export interface UnlockResult {
  success: boolean;
  message: string;
  lock_id: string;
}

/**
 * Current user info (simulates git config user.email)
 */
export const CURRENT_USER: Owner = {
  name: 'Alice Chen',
  email: 'alice@devteam.com',
};

/**
 * Mock Git info response
 */
export const MOCK_GIT_INFO: GitInfo = {
  repo_path: '/home/user/projects/my-ml-model',
  remote_url: 'https://github.com/devteam/my-ml-model.git',
  remote_platform: 'GitHub',
  git_user_name: 'Alice Chen',
  git_user_email: 'alice@devteam.com',
  lfs_initialized: true,
  lfs_server_reachable: true,
};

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
 * All locks - simulates 5 locks from various owners
 * Locks owned by current user: model_v1.bin, training_data.csv, checkpoints.tar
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
];

/**
 * My locks - subset of all locks owned by current user
 */
export const MOCK_MY_LOCKS: Lock[] = [
  MOCK_ALL_LOCKS[0],
  MOCK_ALL_LOCKS[1],
  MOCK_ALL_LOCKS[2],
];

/**
 * Mock unlock result factory
 */
export function mockUnlockResult(
  id: string,
  success: boolean = true,
  message: string = 'Successfully unlocked'
): UnlockResult {
  return {
    success,
    message,
    lock_id: id,
  };
}

/**
 * Generate the mock Tauri script as a string for injection.
 * Uses Function constructor to preserve async functions.
 */
function generateMockTauriScript(): string {
  const invokeFn = `async function invoke(cmd, args) {
    switch (cmd) {
      case 'get_git_info':
        return ${JSON.stringify(MOCK_GIT_INFO).replace(/<\/script>/gi, '<\\/script>')};
      case 'get_all_locks':
        return ${JSON.stringify(MOCK_ALL_LOCKS).replace(/<\/script>/gi, '<\\/script>')};
      case 'get_my_locks':
        return ${JSON.stringify(MOCK_MY_LOCKS).replace(/<\/script>/gi, '<\\/script>')};
      case 'unlock_file': {
        const id = (args && args.id) || '';
        if (id.startsWith('sha256:d4')) {
          return { success: false, message: 'Permission denied. You can only unlock files you own.', lock_id: id };
        }
        if (id.startsWith('sha256:e5')) {
          return { success: false, message: 'Permission denied. You can only unlock files you own.', lock_id: id };
        }
        return { success: true, message: 'Successfully unlocked', lock_id: id };
      }
      case 'unlock_all_my':
        return ${JSON.stringify(MOCK_MY_LOCKS).replace(/<\/script>/gi, '<\\/script>')}.map(function(lock) {
          return { success: true, message: 'Successfully unlocked', lock_id: lock.id };
        });
      case 'validate_lfs':
        return {
          lfs_initialized: true,
          lfs_server_reachable: true,
          error_message: null,
        };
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

  return `
(function() {
  ${invokeFn};
  ${getCurrentWindowFn};
  ${convertFileSrcFn};
  window.__TAURI__ = { invoke: invoke, getCurrentWindow: getCurrentWindow, convertFileSrc: convertFileSrc };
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
