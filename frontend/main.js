// ─── Tauri IPC Bridge ──────────────────────────────────────────────

let __TAURI__ = null;
let __TAURI_INVOKE__ = null;

// Lazy-load Tauri API
async function loadTauri() {
    if (window.__TAURI__) {
        __TAURI__ = window.__TAURI__;
        // Tauri 2: invoke is at __TAURI__.core.invoke
        // Tauri 1: invoke is at __TAURI__.invoke
        __TAURI_INVOKE__ = __TAURI__.core?.invoke || __TAURI__.invoke;
        console.log('[Tauri] Loaded, invoke available:', !!__TAURI_INVOKE__);
        return __TAURI__;
    }
    console.warn('[Tauri] window.__TAURI__ not available');
    return null;
}

function tauriInvoke(cmd, args = {}) {
    if (state.repoPath) {
        args.repoPath = state.repoPath;
    }
    console.log(`[Invoke] ${cmd}`, args);
    return __TAURI_INVOKE__(cmd, args);
}

// ─── State ─────────────────────────────────────────────────────────

const state = {
    allLocks: [],
    myLocks: [],
    activeTab: 'my-lock',
    searchQuery: '',
    sortBy: 'path-asc',
    loading: false,
    error: null, // { title, message } while the last load failed
    gitInfo: null,
    isDark: true,
    repoPath: null,
    operationInProgress: false,
};

// ─── DOM Elements ──────────────────────────────────────────────────

const dom = {
    searchInput: document.getElementById('search-input'),
    searchClear: document.getElementById('search-clear'),
    tabMyLock: document.getElementById('tab-my-lock'),
    tabAllLock: document.getElementById('tab-all-lock'),
    myLockCount: document.getElementById('my-lock-count'),
    allLockCount: document.getElementById('all-lock-count'),
    locksList: document.getElementById('locks-list'),
    lockCardTemplate: document.getElementById('lock-card-template'),
    emptyState: document.getElementById('empty-state'),
    loadingState: document.getElementById('loading-state'),
    errorState: document.getElementById('error-state'),
    emptyMessage: document.getElementById('empty-message'),
    errorTitle: document.getElementById('error-title'),
    errorMessage: document.getElementById('error-message'),
    errorRetry: document.getElementById('error-retry'),
    unlockAllContainer: document.getElementById('unlock-all-container'),
    unlockAllBtn: document.getElementById('unlock-all-btn'),
    unlockAllVisibleContainer: document.getElementById('unlock-all-visible-container'),
    unlockAllVisibleBtn: document.getElementById('unlock-all-visible-btn'),
    unlockAllVisibleLabel: document.getElementById('unlock-all-visible-label'),
    removeStaleContainer: document.getElementById('remove-stale-container'),
    removeStaleBtn: document.getElementById('remove-stale-btn'),
    statusBar: document.getElementById('status-bar'),
    statusIcon: document.getElementById('status-icon'),
    statusText: document.getElementById('status-text'),
    repoPath: document.getElementById('repo-path'),
    repoPathInput: document.getElementById('repo-path-input'),
    openFolderBtn: document.getElementById('open-folder-btn'),
    remotePlatform: document.getElementById('remote-platform'),
    remoteUrl: document.getElementById('remote-url'),
    refreshTime: document.getElementById('refresh-time'),
    sortSelect: document.getElementById('sort-select'),
    toastContainer: document.getElementById('toast-container'),
    confirmModal: document.getElementById('confirm-modal'),
    confirmTitle: document.getElementById('confirm-title'),
    confirmMessage: document.getElementById('confirm-message'),
    confirmLocks: document.getElementById('confirm-locks'),
    confirmOk: document.getElementById('confirm-ok'),
    confirmCancel: document.getElementById('confirm-cancel'),
    modalClose: document.getElementById('modal-close'),
    app: document.getElementById('app'),
    unlockProgressModal: document.getElementById('unlock-progress-modal'),
    unlockProgressTitle: document.getElementById('unlock-progress-title'),
    unlockProgressStatus: document.getElementById('unlock-progress-status'),
    unlockProgressBar: document.getElementById('unlock-progress-bar'),
    unlockProgressPath: document.getElementById('unlock-progress-path'),
    unlockProgressCompleted: document.getElementById('unlock-progress-completed'),
    unlockProgressSuccess: document.getElementById('unlock-progress-success'),
    unlockProgressFailed: document.getElementById('unlock-progress-failed'),
    resultsModal: document.getElementById('results-modal'),
    resultsSummary: document.getElementById('results-summary'),
    resultsList: document.getElementById('results-list'),
    resultsOk: document.getElementById('results-ok'),
    resultsClose: document.getElementById('results-close'),
    appVersion: document.getElementById('app-version'),
    helpModal: document.getElementById('help-modal'),
    helpClose: document.getElementById('help-close'),
    helpBtn: document.getElementById('help-btn'),
    refreshBtn: document.getElementById('refresh-btn'),
    themeToggle: document.getElementById('theme-toggle'),
};

// ─── Theme ─────────────────────────────────────────────────────────

function initTheme() {
    const saved = localStorage.getItem('theme');
    if (saved === 'light') {
        state.isDark = false;
        document.documentElement.setAttribute('data-theme', 'light');
    } else {
        state.isDark = true;
        document.documentElement.setAttribute('data-theme', 'dark');
    }
}

function toggleTheme() {
    state.isDark = !state.isDark;
    document.documentElement.setAttribute('data-theme', state.isDark ? 'dark' : 'light');
    localStorage.setItem('theme', state.isDark ? 'dark' : 'light');
}

// ─── Toast ─────────────────────────────────────────────────────────

function showToast(message, type = 'info', duration = 3500) {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toast.style.opacity = '0';
    dom.toastContainer.appendChild(toast);

    requestAnimationFrame(() => {
        toast.style.opacity = '1';
    });

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px)';
        toast.style.transition = 'opacity 0.2s, transform 0.2s';
        setTimeout(() => toast.remove(), 200);
    }, duration);
}

// ─── Confirmation Modal ────────────────────────────────────────────

let confirmCallback = null;

// Pass `force` when other people's locks are affected: it relabels the confirm
// button and focuses Cancel, so a stray Enter is harmless. `locks` are listed
// with their owners below the message.
function showConfirm(title, message, { force = false, locks = [] } = {}) {
    return new Promise((resolve) => {
        dom.confirmTitle.textContent = title;
        dom.confirmMessage.textContent = message;
        dom.confirmOk.textContent = force ? 'Force Unlock' : 'Confirm';
        dom.confirmLocks.classList.toggle('hidden', locks.length === 0);
        dom.confirmLocks.replaceChildren(...locks.map((lock) => {
            const item = document.createElement('li');
            const path = document.createElement('span');
            path.className = 'confirm-lock-path';
            path.textContent = lock.path;
            const owner = document.createElement('span');
            owner.className = 'confirm-lock-owner';
            owner.textContent = isLockOwned(lock) ? 'You' : lock.owner.name;
            item.append(path, owner);
            return item;
        }));
        dom.confirmModal.classList.remove('hidden');
        dom.confirmLocks.scrollTop = 0;
        confirmCallback = resolve;
        (force ? dom.confirmCancel : dom.confirmOk).focus();
    });
}

function hideConfirm() {
    dom.confirmModal.classList.add('hidden');
    confirmCallback = null;
}

function dismissConfirm(result) {
    const callback = confirmCallback;
    if (callback) {
        confirmCallback = null;
        callback(result);
    }
    hideConfirm();
}

dom.confirmOk.addEventListener('click', () => dismissConfirm(true));

dom.confirmCancel.addEventListener('click', () => dismissConfirm(false));

dom.modalClose.addEventListener('click', () => dismissConfirm(false));

// ─── Help Modal ────────────────────────────────────────────────────

async function showVersion() {
    try {
        dom.appVersion.textContent = `Version ${await __TAURI__.app.getVersion()}`;
    } catch (err) {
        console.error('[Version] Could not read the app version', err);
    }
}

function showHelp() {
    dom.helpModal.classList.remove('hidden');
}

function hideHelp() {
    dom.helpModal.classList.add('hidden');
}

dom.helpClose.addEventListener('click', hideHelp);
dom.helpBtn.addEventListener('click', showHelp);

// Close modals on overlay click
dom.confirmModal.addEventListener('click', (e) => {
    if (e.target === dom.confirmModal) dismissConfirm(false);
});
dom.helpModal.addEventListener('click', (e) => {
    if (e.target === dom.helpModal) hideHelp();
});

// Close modals on Escape
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (!dom.helpModal.classList.contains('hidden')) hideHelp();
        else if (!dom.confirmModal.classList.contains('hidden')) dismissConfirm(false);
        else hideResults();
    }
});

// ─── Status Bar ────────────────────────────────────────────────────

function setStatusIcon(status) {
    dom.statusIcon.dataset.status = status;
    dom.statusIcon.querySelector('use').setAttribute('href', `#icon-${status}`);
}

function showLockStatus(available) {
    setStatusIcon(available ? 'ok' : 'warning');
    dom.statusText.textContent = available ? 'LFS locks active' : 'Could not load locks';
}

function updateStatusBar(info) {
    state.gitInfo = info;
    dom.statusBar.classList.remove('hidden');

    if (!info.lfs_initialized) {
        setStatusIcon('warning');
        dom.statusText.textContent = info.error_message || 'LFS not initialized';
        dom.repoPath.textContent = info.repo_path;
        dom.remotePlatform.classList.add('hidden');
        dom.remoteUrl.textContent = '';
        return;
    }

    showLockStatus(true);

    dom.repoPath.textContent = info.repo_path.split('/').pop() || info.repo_path;

    if (info.remote_platform) {
        dom.remotePlatform.textContent = info.remote_platform;
        dom.remotePlatform.classList.remove('hidden');
    } else {
        dom.remotePlatform.classList.add('hidden');
    }

    if (info.remote_url) {
        // Show a shortened version of the URL
        const url = info.remote_url;
        const short = url.replace(/^(https?:\/\/)/, '').replace(/\.git$/, '').split('/').slice(-2).join('/');
        dom.remoteUrl.textContent = short;
    } else {
        dom.remoteUrl.textContent = '';
    }
}

// ─── Lock Filtering & Sorting ──────────────────────────────────────

function getFilteredLocks() {
    let locks;

    if (state.activeTab === 'my-lock') {
        locks = [...state.myLocks];
    } else {
        locks = [...state.allLocks];
    }

    // Filter by search query
    const terms = searchTerms(state.searchQuery);
    if (terms.length > 0) {
        locks = locks.filter((lock) => matchesSearch(lock, terms));
    }

    // Sort
    locks.sort((a, b) => {
        const [field, direction] = state.sortBy.split('-');
        let cmp = 0;

        if (field === 'path') {
            cmp = a.path.localeCompare(b.path);
        } else if (field === 'owner') {
            cmp = a.owner.name.localeCompare(b.owner.name);
        } else if (field === 'newest') {
            cmp = b.locked_at.localeCompare(a.locked_at);
        } else if (field === 'oldest') {
            cmp = a.locked_at.localeCompare(b.locked_at);
        }

        return direction === 'desc' ? -cmp : cmp;
    });

    return locks;
}

function searchTerms(query) {
    return query.toLowerCase().split(/\s+/).filter(Boolean);
}

// Every term must appear literally in some field. Deliberately not fuzzy:
// bulk force unlock acts on whatever matches, so matches must be predictable.
function matchesSearch(lock, terms) {
    const fields = [lock.path, lock.owner.name, lock.owner.email, lock.id]
        .map((field) => field.toLowerCase());
    return terms.every((term) => fields.some((field) => field.includes(term)));
}

// ─── Render ────────────────────────────────────────────────────────

function render() {
    const locks = getFilteredLocks();
    const total = state.activeTab === 'my-lock' ? state.myLocks.length : state.allLocks.length;

    // Update counts
    dom.myLockCount.textContent = state.myLocks.length;
    dom.allLockCount.textContent = state.allLocks.length;

    // Show/hide unlock all button
    if (state.activeTab === 'my-lock' && state.myLocks.length > 0) {
        dom.unlockAllContainer.classList.remove('hidden');
    } else {
        dom.unlockAllContainer.classList.add('hidden');
    }

    if (state.activeTab === 'all-lock' && state.gitInfo?.can_force_unlock === true && locks.length > 0) {
        dom.unlockAllVisibleContainer.classList.remove('hidden');
        dom.unlockAllVisibleLabel.textContent =
            `Unlock All Visible Locks (${locks.length})`;
    } else {
        dom.unlockAllVisibleContainer.classList.add('hidden');
    }

    // Show/hide remove stale button
    if (state.activeTab === 'my-lock') {
        const staleLocks = state.myLocks.filter(l => {
            const days = typeof l.age_days === 'function' ? l.age_days() : l.age_days;
            return days > 7;
        });
        if (staleLocks.length > 0) {
            dom.removeStaleContainer.classList.remove('hidden');
        } else {
            dom.removeStaleContainer.classList.add('hidden');
        }
    } else {
        dom.removeStaleContainer.classList.add('hidden');
    }

    // Show/hide states
    if (state.loading) {
        showState('loading');
        return;
    }

    if (state.error) {
        dom.errorTitle.textContent = state.error.title;
        dom.errorMessage.textContent = state.error.message;
        showState('error');
        return;
    }

    if (state.gitInfo && !state.gitInfo.lfs_initialized) {
        showState('not-lfs');
        return;
    }

    if (locks.length === 0 && state.searchQuery) {
        showState('no-results');
        return;
    }

    if (total === 0) {
        showState('empty');
        return;
    }

    showState('locks');
    renderLockList(locks);
}

function showState(type) {
    dom.locksList.innerHTML = '';
    dom.emptyState.classList.add('hidden');
    dom.loadingState.classList.add('hidden');
    dom.errorState.classList.add('hidden');
    dom.locksList.classList.add('hidden');

    switch (type) {
        case 'loading':
            dom.loadingState.classList.remove('hidden');
            break;
        case 'error':
            dom.errorState.classList.remove('hidden');
            break;
        case 'empty':
            dom.emptyState.classList.remove('hidden');
            dom.emptyMessage.textContent = 'There are no LFS file locks to display.';
            break;
        case 'no-results':
            dom.emptyState.classList.remove('hidden');
            dom.emptyMessage.textContent = `No locks matching "${state.searchQuery}"`;
            break;
        case 'not-lfs':
            dom.emptyState.classList.remove('hidden');
            dom.emptyMessage.textContent = state.gitInfo?.error_message ||
                'Git LFS is not set up for this repository.';
            break;
        case 'locks':
            dom.locksList.classList.remove('hidden');
            break;
    }
}

function renderLockList(locks) {
    dom.locksList.innerHTML = '';
    const showUnlockActions =
        state.activeTab === 'my-lock' || state.gitInfo?.can_force_unlock === true;

    locks.forEach((lock) => {
        const card = dom.lockCardTemplate.content.firstElementChild.cloneNode(true);
        const isOwned = isLockOwned(lock);
        const find = (selector) => card.querySelector(selector);

        // Lock data comes from the server and other users: only ever insert it
        // as text or attribute values, never as HTML.
        card.classList.add(isOwned ? 'lock-owned' : 'lock-other');
        find('.lock-path').append(...highlightSearchMatch(lock.path, searchTerms(state.searchQuery)));
        find('.lock-owner-name').textContent = lock.owner.email
            ? `${lock.owner.name} <${lock.owner.email}>`
            : lock.owner.name;
        find('.lock-age').classList.add(lock.age_color);
        find('.lock-age-text').textContent = lock.age_text;
        if (!(lock.age_days > 7)) find('.lock-age-warning').remove();
        find('.lock-id').textContent = lock.id.length > 20
            ? lock.id.substring(0, 16) + '...'
            : lock.id;
        find('[data-action="copy-id"]').dataset.id = lock.id;

        const unlockBtn = find('[data-action="unlock"]');
        if (showUnlockActions) {
            unlockBtn.classList.add(isOwned ? 'btn-primary' : 'btn-danger');
            unlockBtn.dataset.id = lock.id;
            unlockBtn.dataset.path = lock.path;
            unlockBtn.dataset.force = String(!isOwned && state.activeTab === 'all-lock');
            unlockBtn.title = isOwned ? 'Unlock this file' : 'Force unlock this file';
            unlockBtn.textContent = isOwned ? 'Unlock' : 'Force Unlock';
        } else {
            unlockBtn.remove();
        }

        dom.locksList.appendChild(card);
    });

    // Bind click handlers
    dom.locksList.querySelectorAll('[data-action="unlock"]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            const btnEl = e.target.closest('[data-action="unlock"]');
            const id = btnEl.dataset.id;
            const path = btnEl.dataset.path || '';
            const force = btnEl.dataset.force === 'true';
            handleUnlock(id, path, force);
        });
    });

    dom.locksList.querySelectorAll('[data-action="copy-id"]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            const id = e.target.closest('[data-action="copy-id"]').dataset.id;
            copyToClipboard(id);
        });
    });
}

// Ownership is decided by the backend (server-verified where supported)
function isLockOwned(lock) {
    return lock.owned === true;
}

// Splits text into nodes, wrapping the parts that match a term in <mark>
function highlightSearchMatch(text, terms) {
    if (terms.length === 0) return [text];
    const regex = new RegExp(`(${terms.map(escapeRegex).join('|')})`, 'gi');
    // Splitting on a capture group puts the matches at the odd indexes
    return text.split(regex).map((part, i) => {
        if (i % 2 === 0) return part;
        const mark = document.createElement('mark');
        mark.textContent = part;
        return mark;
    });
}

function escapeRegex(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ─── Button State Helpers ──────────────────────────────────────────

function disableAllUnlockButtons() {
    document.querySelectorAll('[data-action="unlock"]').forEach(btn => {
        btn.disabled = true;
    });
    const unlockAllBtn = document.getElementById('unlock-all-btn');
    if (unlockAllBtn) unlockAllBtn.disabled = true;
    const unlockAllVisibleBtn = document.getElementById('unlock-all-visible-btn');
    if (unlockAllVisibleBtn) unlockAllVisibleBtn.disabled = true;
    const removeStaleBtn = document.getElementById('remove-stale-btn');
    if (removeStaleBtn) removeStaleBtn.disabled = true;
}

function enableAllUnlockButtons() {
    document.querySelectorAll('[data-action="unlock"]').forEach(btn => {
        btn.disabled = false;
    });
    const unlockAllBtn = document.getElementById('unlock-all-btn');
    if (unlockAllBtn) unlockAllBtn.disabled = false;
    const unlockAllVisibleBtn = document.getElementById('unlock-all-visible-btn');
    if (unlockAllVisibleBtn) unlockAllVisibleBtn.disabled = false;
    const removeStaleBtn = document.getElementById('remove-stale-btn');
    if (removeStaleBtn) removeStaleBtn.disabled = false;
}

function setAppInteractionDisabled(disabled) {
    for (const child of dom.app.children) {
        if (child !== dom.unlockProgressModal) {
            child.inert = disabled;
        }
    }
    dom.app.setAttribute('aria-busy', disabled ? 'true' : 'false');
    dom.refreshBtn.disabled = disabled;
    document.body.classList.toggle('operation-in-progress', disabled);
}

function beginUnlockProgress(title, total) {
    state.operationInProgress = true;
    setAppInteractionDisabled(true);
    dom.unlockProgressTitle.textContent = title;
    dom.unlockProgressBar.max = Math.max(total, 1);
    dom.unlockProgressBar.value = 0;
    dom.unlockProgressStatus.textContent = 'Preparing unlock operation...';
    dom.unlockProgressPath.textContent = '';
    dom.unlockProgressCompleted.textContent = `0 of ${total} completed`;
    dom.unlockProgressSuccess.textContent = '0 succeeded';
    dom.unlockProgressFailed.textContent = '0 failed';
    dom.unlockProgressModal.classList.remove('hidden');
}

function updateUnlockProgress({
    completed,
    total,
    current,
    path,
    succeeded,
    failed,
    refreshing = false,
}) {
    dom.unlockProgressBar.value = completed;
    dom.unlockProgressStatus.textContent = refreshing
        ? 'Refreshing lock list...'
        : `Unlocking ${current} of ${total}`;
    dom.unlockProgressPath.textContent = refreshing ? '' : path;
    dom.unlockProgressCompleted.textContent = `${completed} of ${total} completed`;
    dom.unlockProgressSuccess.textContent = `${succeeded} succeeded`;
    dom.unlockProgressFailed.textContent = `${failed} failed`;
}

function endUnlockProgress() {
    dom.unlockProgressModal.classList.add('hidden');
    setAppInteractionDisabled(false);
    state.operationInProgress = false;
}

// The LFS API has no bulk-unlock endpoint (each unlock is its own HTTP
// request), so bulk speed comes from running unlocks concurrently. 6 is in
// line with git-lfs's own default of 8 concurrent transfers while staying
// polite to the server.
const BULK_UNLOCK_CONCURRENCY = 6;

async function unlockLocksWithProgress(locks, title, forceForLock = () => false) {
    const results = new Array(locks.length);
    let succeeded = 0;
    let failed = 0;
    let nextIndex = 0;
    let started = 0;
    beginUnlockProgress(title, locks.length);

    try {
        const workerCount = Math.min(BULK_UNLOCK_CONCURRENCY, locks.length);
        const workers = Array.from({ length: workerCount }, () => (async () => {
            while (nextIndex < locks.length) {
                const index = nextIndex++;
                const lock = locks[index];
                started++;
                updateUnlockProgress({
                    completed: succeeded + failed,
                    total: locks.length,
                    current: started,
                    path: lock.path,
                    succeeded,
                    failed,
                });

                let result;
                try {
                    result = await tauriInvoke('unlock_file', {
                        id: lock.id,
                        path: lock.path,
                        force: forceForLock(lock),
                    });
                } catch (err) {
                    result = {
                        success: false,
                        message: err.message || String(err),
                        lock_id: lock.id,
                        path: lock.path,
                    };
                }

                results[index] = result;
                if (result.success) {
                    succeeded++;
                } else {
                    failed++;
                }
                updateUnlockProgress({
                    completed: succeeded + failed,
                    total: locks.length,
                    current: started,
                    path: lock.path,
                    succeeded,
                    failed,
                });
            }
        })());

        await Promise.all(workers);

        updateUnlockProgress({
            completed: locks.length,
            total: locks.length,
            current: locks.length,
            path: '',
            succeeded,
            failed,
            refreshing: true,
        });
        await refreshLocks(false, true);
        return results;
    } finally {
        endUnlockProgress();
    }
}

// Successes get a passing toast; failures stay in a dialog until dismissed
function showUnlockResults(results) {
    const failed = results.filter((result) => !result.success);
    const succeeded = results.filter((result) => result.success);

    if (failed.length === 0) {
        const files = succeeded.map((result) => `✓ ${result.path || result.message}`);
        // A long list would cover the window
        showToast(files.length > 10 ? `✓ Unlocked ${files.length} files` : files.join('\n'), 'success');
        return;
    }

    dom.resultsSummary.textContent =
        `${succeeded.length} of ${results.length} unlocked. These could not be unlocked:`;
    dom.resultsList.replaceChildren(...failed.map((result) => {
        const item = document.createElement('li');
        const path = document.createElement('span');
        path.className = 'confirm-lock-path';
        path.textContent = result.path;
        const reason = document.createElement('span');
        reason.textContent = result.message;
        item.append(path, reason);
        return item;
    }));
    dom.resultsModal.classList.remove('hidden');
    dom.resultsList.scrollTop = 0;
    dom.resultsOk.focus();
}

function hideResults() {
    dom.resultsModal.classList.add('hidden');
}

dom.resultsOk.addEventListener('click', hideResults);
dom.resultsClose.addEventListener('click', hideResults);
dom.resultsModal.addEventListener('click', (e) => {
    if (e.target === dom.resultsModal) hideResults();
});

// ─── Actions ───────────────────────────────────────────────────────

async function handleUnlock(id, path = '', force = false) {
    disableAllUnlockButtons();
    try {
        const title = force ? 'Force Unlock File' : 'Unlock File';
        const owner = state.allLocks.find((lock) => lock.id === id)?.owner.name || 'someone else';
        const message = force
            ? `Are you sure you want to force unlock "${path}"? It is locked by ${owner}, who may have work in progress.`
            : 'Are you sure you want to unlock this file? Once unlocked, others will be able to edit it too.';
        if (!await showConfirm(title, message, { force })) {
            return;
        }

        try {
            const [result] = await unlockLocksWithProgress(
                [{ id, path }],
                force ? 'Force Unlocking File' : 'Unlocking File',
                () => force
            );
            if (result.success) {
                showToast(result.message, 'success');
            } else {
                showToast(result.message, 'error');
            }
        } catch (err) {
            showToast(`Failed to unlock: ${err.message || err}`, 'error');
        }
    } finally {
        enableAllUnlockButtons();
    }
}

async function handleUnlockAll() {
    disableAllUnlockButtons();
    try {
        if (!await showConfirm('Unlock All Locks', `You are about to unlock all ${state.myLocks.length} files you own. Once unlocked, others will be able to edit them too.`)) {
            return;
        }

        try {
            const locks = [...state.myLocks];
            const results = await unlockLocksWithProgress(
                locks,
                'Unlocking My Locks'
            );
            showUnlockResults(results);
        } catch (err) {
            showToast(`Failed to unlock: ${err.message || err}`, 'error');
        }
    } finally {
        enableAllUnlockButtons();
    }
}

async function handleUnlockAllVisible() {
    const visibleLocks = getFilteredLocks();
    if (state.activeTab !== 'all-lock' ||
        state.gitInfo?.can_force_unlock !== true ||
        visibleLocks.length === 0) {
        return;
    }

    disableAllUnlockButtons();
    try {
        const count = visibleLocks.length;
        const others = visibleLocks.filter((lock) => !isLockOwned(lock)).length;
        const warning = others > 0
            ? ` ${others} belong${others === 1 ? 's' : ''} to other people, who may have work in progress, and will be force unlocked.`
            : '';
        if (!await showConfirm(
            'Unlock All Visible Locks',
            `You are about to unlock ${count} visible lock${count === 1 ? '' : 's'}.${warning}`,
            { force: others > 0, locks: visibleLocks }
        )) {
            return;
        }

        try {
            const results = await unlockLocksWithProgress(
                visibleLocks,
                'Unlocking Visible Locks',
                lock => !isLockOwned(lock)
            );
            showUnlockResults(results);
        } catch (err) {
            showToast(`Failed to unlock visible locks: ${err.message || err}`, 'error');
        }
    } finally {
        enableAllUnlockButtons();
    }
}

async function handleRemoveStale() {
    disableAllUnlockButtons();
    try {
        const staleLocks = state.myLocks.filter(l => {
            const days = typeof l.age_days === 'function' ? l.age_days() : l.age_days;
            return days > 7;
        });
        const stalePaths = staleLocks.map(l => l.path).join('\n');

        if (!await showConfirm('Remove Stale Locks', `You are about to remove ${staleLocks.length} lock${staleLocks.length > 1 ? 's' : ''} older than 7 days:\n\n${stalePaths}`)) {
            return;
        }

        try {
            const results = await unlockLocksWithProgress(
                staleLocks,
                'Removing Stale Locks'
            );
            showUnlockResults(results);
        } catch (err) {
            showToast(`Failed to remove stale locks: ${err.message || err}`, 'error');
        }
    } finally {
        enableAllUnlockButtons();
    }
}

function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            showToast('Lock ID copied to clipboard', 'success', 2000);
        }).catch(() => {
            fallbackCopy(text);
        });
    } else {
        fallbackCopy(text);
    }
}

function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand('copy');
        showToast('Lock ID copied to clipboard', 'success', 2000);
    } catch {
        showToast('Failed to copy to clipboard', 'error');
    }
    document.body.removeChild(ta);
}

// ─── Data Loading ──────────────────────────────────────────────────

// Bumped on every repo switch and every lock refresh respectively, so that
// responses arriving after a newer request can be recognized and dropped.
let repoGeneration = 0;
let refreshGeneration = 0;

// Switch to a repository (null = auto-detect). Everything belonging to the
// previous one is dropped first, so its locks can't be acted on meanwhile.
async function openRepo(path, { overwriteInput = true } = {}) {
    if (state.operationInProgress) {
        showToast('Wait for the current unlock to finish before switching repositories', 'error');
        return;
    }

    const generation = ++repoGeneration;
    refreshGeneration++;
    dismissConfirm(false);
    state.repoPath = path;
    state.gitInfo = null;
    state.allLocks = [];
    state.myLocks = [];
    state.error = null;
    state.loading = true;
    dom.statusBar.classList.add('hidden');
    dom.refreshTime.textContent = '--';
    render();

    await loadGitInfo(overwriteInput);
    if (generation === repoGeneration) {
        await refreshLocks();
    }
}

// Without a chosen repo, the backend looks for one in the folder the app was
// started from. If there is none, fall back to the last one used.
async function fetchGitInfo(generation) {
    try {
        return await tauriInvoke('get_git_info');
    } catch (err) {
        const lastRepo = localStorage.getItem('lastRepo');
        if (generation !== repoGeneration || state.repoPath || !lastRepo) throw err;
        state.repoPath = lastRepo;
        return tauriInvoke('get_git_info');
    }
}

async function loadGitInfo(overwriteInput = false) {
    const generation = repoGeneration;
    try {
        const info = await fetchGitInfo(generation);
        if (generation !== repoGeneration) return;
        localStorage.setItem('lastRepo', info.repo_path);
        if (!state.repoPath) {
            state.repoPath = info.repo_path;
        }
        if (overwriteInput) {
            dom.repoPathInput.value = info.repo_path;
        }
        updateStatusBar(info);
    } catch (err) {
        if (generation !== repoGeneration) return;
        dom.statusBar.classList.remove('hidden');
        setStatusIcon('error');
        const errMsg = err.message || err.toString() || 'Not a Git repository';
        dom.statusText.textContent = errMsg;
        dom.repoPath.textContent = '';
        dom.remotePlatform.classList.add('hidden');
        dom.remoteUrl.textContent = '';
        dom.repoPathInput.focus();
    }
}

async function refreshLocks(showToastMsg = true, allowDuringOperation = false) {
    if (state.operationInProgress && !allowDuringOperation) {
        return;
    }

    const generation = ++refreshGeneration;
    state.loading = true;
    state.error = null;
    render();

    try {
        const locks = await tauriInvoke('get_all_locks');
        if (generation !== refreshGeneration) return;
        state.allLocks = locks || [];
        state.myLocks = state.allLocks.filter(isLockOwned);
        state.loading = false;
        render();
        updateRefreshTime();
        if (state.gitInfo?.lfs_initialized) showLockStatus(true);
        if (showToastMsg) {
            showToast('Locks refreshed', 'success', 2000);
        }
    } catch (err) {
        if (generation !== refreshGeneration) return;
        state.loading = false;
        // The old list may be out of date, so don't leave it actionable
        state.allLocks = [];
        state.myLocks = [];

        if (!state.gitInfo) {
            // The backend explains why the folder can't be used
            showError("Can't Open Repository", err.message || err.toString());
            return;
        }

        if (!state.gitInfo.lfs_initialized) {
            const msg = err.message || err.toString();
            if (msg.includes('not found') || msg.includes('no such')) {
                showError('Repository Not Found',
                    'The specified path does not exist or is not a valid Git repository.');
            } else {
                showError('LFS Not Initialized',
                    'Git LFS is not initialized in this repository.');
            }
            return;
        }

        showLockStatus(false);
        const msg = err.message || err.toString();
        if (msg.includes('not found') || msg.includes('no such')) {
            showError('Server Unreachable',
                'The LFS lock server could not be reached. Check your internet connection and try again.');
        } else if (msg.includes('permission') || msg.includes('403')) {
            showError('Permission Denied',
                "You don't have permission to list locks on this repository.");
        } else {
            showError('Error Loading Locks', msg);
        }
    }
}

function showError(title, message) {
    state.error = { title, message };
    render();
}

function updateRefreshTime() {
    const now = new Date();
    dom.refreshTime.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// ─── Tab Switching ─────────────────────────────────────────────────

function switchTab(tab) {
    state.activeTab = tab;
    dom.tabMyLock.classList.toggle('active', tab === 'my-lock');
    dom.tabAllLock.classList.toggle('active', tab === 'all-lock');
    render();
}

// ─── Event Listeners ───────────────────────────────────────────────

// Tabs
dom.tabMyLock.addEventListener('click', () => switchTab('my-lock'));
dom.tabAllLock.addEventListener('click', () => switchTab('all-lock'));

// Search
dom.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    dom.searchClear.classList.toggle('hidden', !state.searchQuery);
    render();
});

dom.searchClear.addEventListener('click', () => {
    dom.searchInput.value = '';
    state.searchQuery = '';
    dom.searchClear.classList.add('hidden');
    render();
    dom.searchInput.focus();
});

// Sort
dom.sortSelect.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    render();
});

// Unlock all
dom.unlockAllBtn.addEventListener('click', handleUnlockAll);
dom.unlockAllVisibleBtn.addEventListener('click', handleUnlockAllVisible);
dom.removeStaleBtn.addEventListener('click', handleRemoveStale);

// Refresh
dom.refreshBtn.addEventListener('click', () => refreshLocks());

// Error retry
dom.errorRetry.addEventListener('click', () => openRepo(state.repoPath, { overwriteInput: false }));

// Theme toggle
dom.themeToggle.addEventListener('click', toggleTheme);

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
    // Ctrl+R or Cmd+R to refresh
    if ((e.ctrlKey || e.metaKey) && e.key === 'r') {
        e.preventDefault();
        refreshLocks();
    }
    // Ctrl+Shift+I to open DevTools
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'I') {
        e.preventDefault();
    }
    // / to focus search (only when not in an input)
    if (e.key === '/' && !isInputFocused()) {
        e.preventDefault();
        dom.searchInput.focus();
    }
    // Escape to clear search when focused
    if (e.key === 'Escape' && document.activeElement === dom.searchInput && state.searchQuery) {
        dom.searchInput.value = '';
        state.searchQuery = '';
        dom.searchClear.classList.add('hidden');
        render();
        dom.searchInput.blur();
    }
});

function isInputFocused() {
    const el = document.activeElement;
    return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

// Auto-refresh on focus (debounced: max once per 5 seconds)
const FOCUS_REFRESH_COOLDOWN_MS = 5000;
let lastFocusRefresh = 0;

window.addEventListener('focus', () => {
    if (state.operationInProgress) {
        return;
    }
    const now = Date.now();
    if (now - lastFocusRefresh >= FOCUS_REFRESH_COOLDOWN_MS) {
        lastFocusRefresh = now;
        refreshLocks(false);
    }
});

// Open folder button - open native folder picker
if (dom.openFolderBtn) {
    dom.openFolderBtn.addEventListener('click', async () => {
        try {
            const tauri = await loadTauri();
            if (!tauri) return;

            console.log('[FolderPicker] Opening folder dialog');

            let selected;

            // Use our custom open_folder_dialog command
            selected = await __TAURI_INVOKE__('open_folder_dialog');

            console.log('[FolderPicker] Selected:', selected);

            if (selected && !selected.startsWith('null')) {
                dom.repoPathInput.value = selected;
                await openRepo(selected);
            }
        } catch (err) {
            console.error('[FolderPicker] Error:', err);
            dom.repoPathInput.focus();
        }
    });
}

// Repo path input - load when user enters a path
if (dom.repoPathInput) {
    dom.repoPathInput.addEventListener('keydown', async (e) => {
        if (e.key === 'Enter') {
            const path = dom.repoPathInput.value.trim();
            if (path) {
                await openRepo(path);
            }
        }
    });
}

// ─── Initialization ────────────────────────────────────────────────

async function init() {
    console.log('[Init] starting');
    initTheme();
    switchTab(state.activeTab);

    const tauri = await loadTauri();
    if (!tauri) {
        console.error('[Init] Tauri not available, showing error page');
        document.body.innerHTML = '<div style="padding:40px;text-align:center;"><h2>Failed to initialize</h2><p>This app requires the Tauri runtime.</p></div>';
        return;
    }

    showVersion();

    console.log('[Init] Tauri loaded, fetching git info');
    await loadGitInfo();
    await refreshLocks(false);

    console.log('[Init] complete');
}

init();
