use log::{info, warn};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Command;
use thiserror::Error;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[derive(Error, Debug)]
pub enum GitLfsError {
    #[error("Git command failed: {0}")]
    GitCommand(String),
    #[error("LFS not initialized in this repository")]
    LfsNotInitialized,
    #[error("Failed to parse LFS output: {0}")]
    ParseError(String),
    #[error("Permission denied: {0}")]
    PermissionDenied(String),
    #[error("Network error: {0}")]
    NetworkError(String),
    #[error("General error: {0}")]
    Other(String),
}



#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Owner {
    pub name: String,
    pub email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Lock {
    pub id: String,
    pub path: String,
    pub locked_at: String,
    pub owner: Owner,
    pub age_text: String,
    pub age_color: String,
    pub age_days: i64,
    /// Whether the current user holds this lock (see `list_locks`).
    pub owned: bool,
    #[serde(skip)]
    pub local_time: DateTime<Utc>,
}

impl Lock {
    pub fn age_text(&self) -> String {
        let now = Utc::now();
        let duration = now.signed_duration_since(self.local_time);
        let days = duration.num_days();
        if days < 1 {
            let hours = duration.num_hours();
            if hours < 1 {
                let mins = duration.num_minutes();
                if mins < 1 {
                    "just now".to_string()
                } else {
                    format!("{} minute{}", mins, if mins == 1 { "" } else { "s" })
                }
            } else {
                format!("{} hour{}", hours, if hours == 1 { "" } else { "s" })
            }
        } else if days < 7 {
            format!("{} day{}", days, if days == 1 { "" } else { "s" })
        } else if days < 30 {
            let weeks = days / 7;
            format!("{} week{}", weeks, if weeks == 1 { "" } else { "s" })
        } else {
            let months = days / 30;
            format!("{} month{}", months, if months == 1 { "" } else { "s" })
        }
    }

    pub fn age_days(&self) -> i64 {
        let now = Utc::now();
        now.signed_duration_since(self.local_time).num_days()
    }

    pub fn age_color(&self) -> &str {
        let days = self.age_days();
        if days <= 3 {
            "age-green"
        } else if days <= 7 {
            "age-yellow"
        } else {
            "age-red"
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitInfo {
    pub repo_path: String,
    pub remote_url: Option<String>,
    pub remote_platform: Option<String>,
    pub git_user_name: Option<String>,
    pub git_user_email: Option<String>,
    pub lfs_initialized: bool,
    pub lfs_server_reachable: Option<bool>,
    pub can_force_unlock: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnlockResult {
    pub success: bool,
    pub message: String,
    pub lock_id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ValidationResult {
    pub lfs_initialized: bool,
    pub lfs_server_reachable: bool,
    pub error_message: Option<String>,
}

// ─── Global state ──────────────────────────────────────────────────

static SELECTED_REPO_PATH: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);

fn get_repo_path() -> Option<std::path::PathBuf> {
    let guard = SELECTED_REPO_PATH.lock().unwrap();
    guard.clone()
}

// ─── Git subprocess helpers ────────────────────────────────────────

fn run_git(args: &[&str], cwd: Option<&PathBuf>) -> Result<String, GitLfsError> {
    let mut cmd = Command::new("git");
    cmd.args(args);
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    let output = cmd.output().map_err(|e| {
        GitLfsError::GitCommand(format!("Failed to execute git: {}", e))
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        if stderr.contains("permission") || stderr.contains("Permission denied") {
            return Err(GitLfsError::PermissionDenied(stderr.trim().to_string()));
        }
        if stderr.is_empty() {
            let stdout = String::from_utf8_lossy(&output.stdout).to_string();
            return Err(GitLfsError::GitCommand(stdout.trim().to_string()));
        }
        return Err(GitLfsError::GitCommand(stderr.trim().to_string()));
    }

    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn check_force_unlock_permission(repo_path: &PathBuf) -> bool {
    if run_git(&["rev-parse", "--verify", "HEAD"], Some(repo_path)).is_err() {
        return false;
    }

    let permission_ref = format!(
        "HEAD:refs/heads/__git_lfs_lock_manager_permission_check_{}",
        std::process::id()
    );
    let mut cmd = Command::new("git");
    cmd.args([
        "push",
        "--dry-run",
        "--porcelain",
        "--no-verify",
        "origin",
        permission_ref.as_str(),
    ])
    .current_dir(repo_path)
    .env("GIT_TERMINAL_PROMPT", "0")
    .env("GCM_INTERACTIVE", "Never")
    .stdin(std::process::Stdio::null())
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(_) => return false,
    };
    let started_at = std::time::Instant::now();

    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if started_at.elapsed() < std::time::Duration::from_secs(8) => {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Ok(None) | Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

fn find_git_root(cwd: Option<&PathBuf>) -> Result<PathBuf, GitLfsError> {
    let dir = match cwd {
        Some(d) => d.clone(),
        None => get_repo_path()
            .or_else(|| std::env::current_dir().ok())
            .ok_or(GitLfsError::Other("Failed to determine directory".to_string()))?,
    };

    let output = run_git(
        &["rev-parse", "--show-toplevel"],
        Some(&dir),
    )?;
    let path = output.trim().to_string();
    Ok(PathBuf::from(path))
}

fn lock_from_json(v: &serde_json::Value, owned: bool) -> Lock {
    let id = v["id"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let path = v["path"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let locked_at = v["locked_at"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let owner_name = v["owner"]["name"]
        .as_str()
        .unwrap_or("Unknown")
        .to_string();
    let owner_email = v["owner"]["email"]
        .as_str()
        .unwrap_or("")
        .to_string();

    let local_time = DateTime::parse_from_rfc3339(&locked_at)
        .map(|dt| dt.with_timezone(&Utc))
        .unwrap_or_else(|_| Utc::now());

    let now = Utc::now();
    let duration = now.signed_duration_since(local_time);
    let age_days = duration.num_days();

    let age_text = if age_days < 1 {
        let hours = duration.num_hours();
        if hours < 1 {
            let mins = duration.num_minutes();
            if mins < 1 {
                "just now".to_string()
            } else {
                format!("{} minute{}", mins, if mins == 1 { "" } else { "s" })
            }
        } else {
            format!("{} hour{}", hours, if hours == 1 { "" } else { "s" })
        }
    } else if age_days < 7 {
        format!("{} day{}", age_days, if age_days == 1 { "" } else { "s" })
    } else if age_days < 30 {
        let weeks = age_days / 7;
        format!("{} week{}", weeks, if weeks == 1 { "" } else { "s" })
    } else {
        let months = age_days / 30;
        format!("{} month{}", months, if months == 1 { "" } else { "s" })
    };

    let age_color = if age_days <= 3 {
        "age-green"
    } else if age_days <= 7 {
        "age-yellow"
    } else {
        "age-red"
    };

    Lock {
        id,
        path,
        locked_at,
        owner: Owner {
            name: owner_name,
            email: owner_email,
        },
        age_text,
        age_color: age_color.to_string(),
        age_days,
        owned,
        local_time,
    }
}

/// Parses the flat array printed by `git lfs locks --json`. It carries no
/// ownership information, so every lock starts out as not owned.
fn parse_lfs_json(json_str: &str) -> Result<Vec<Lock>, GitLfsError> {
    let locks: Vec<serde_json::Value> =
        serde_json::from_str(json_str).map_err(|e| GitLfsError::ParseError(e.to_string()))?;

    Ok(locks.iter().map(|v| lock_from_json(v, false)).collect())
}

/// Parses `{"ours": [...], "theirs": [...]}` from `git lfs locks --verify --json`.
fn parse_verified_locks(json_str: &str) -> Result<Vec<Lock>, GitLfsError> {
    let value: serde_json::Value =
        serde_json::from_str(json_str).map_err(|e| GitLfsError::ParseError(e.to_string()))?;

    let mut locks = Vec::new();
    for (key, owned) in [("ours", true), ("theirs", false)] {
        if let Some(entries) = value[key].as_array() {
            locks.extend(entries.iter().map(|v| lock_from_json(v, owned)));
        }
    }
    Ok(locks)
}

/// Best-effort ownership check for servers that can't verify locks: compares
/// the lock owner with the local git identity.
fn owner_matches(owner: &Owner, user_name: Option<&str>, user_email: Option<&str>) -> bool {
    let matches = |value: &str, expected: Option<&str>| {
        expected.is_some_and(|e| !e.is_empty() && value.to_lowercase() == e.to_lowercase())
    };
    matches(&owner.name, user_name) || matches(&owner.email, user_email)
}

/// Lists every lock in the repository, marking the ones the current user holds.
///
/// `--verify` makes the server decide ownership, which matters because lock
/// owners are usually account usernames rather than `git config user.name`.
///
/// With `--json`, git-lfs exits 0 and prints empty lists even when the request
/// failed (server down, or verification unsupported or forbidden). So an empty
/// result is double-checked in text mode, which does report errors.
fn list_locks(repo_path: &PathBuf) -> Result<Vec<Lock>, GitLfsError> {
    if let Ok(output) = run_git(&["lfs", "locks", "--verify", "--json"], Some(repo_path)) {
        if let Ok(locks) = parse_verified_locks(&output) {
            if !locks.is_empty() {
                return Ok(locks);
            }
        }
    }

    let text = run_git(&["lfs", "locks", "--limit=1"], Some(repo_path))?;
    if text.trim().is_empty() {
        return Ok(vec![]);
    }

    // Locks exist, but the server wouldn't tell us whose they are.
    warn!("Lock verification unavailable; matching owners by git identity");
    let output = run_git(&["lfs", "locks", "--json"], Some(repo_path))?;
    let mut locks = parse_lfs_json(&output)?;
    let git_config = |key: &str| {
        run_git(&["config", key], Some(repo_path))
            .ok()
            .map(|s| s.trim().to_string())
    };
    let user_name = git_config("user.name");
    let user_email = git_config("user.email");
    for lock in &mut locks {
        lock.owned = owner_matches(&lock.owner, user_name.as_deref(), user_email.as_deref());
    }
    Ok(locks)
}

fn detect_remote_platform(url: &str) -> Option<String> {
    let lower = url.to_lowercase();
    if lower.contains("github.com") {
        Some("GitHub".to_string())
      } else if lower.contains("gitlab") {
        Some("GitLab".to_string())
    } else if lower.contains("bitbucket.org") {
        Some("Bitbucket".to_string())
    } else if lower.contains("azure.com") || lower.contains("visualstudio.com") {
        Some("Azure DevOps".to_string())
    } else if lower.contains("gitea") || lower.contains("codeberg") {
        Some("Gitea/Codeberg".to_string())
    } else if lower.ends_with(".git") || lower.contains("git@") {
        Some("Other".to_string())
    } else {
        Some("Other".to_string())
    }
}

/// Extracts the LFS endpoint URL from `git lfs env` output.
/// Output format: `Endpoint=https://github.com/user/repo.git/info/lfs (auth=basic)`
fn parse_lfs_endpoint(repo_path: &PathBuf) -> Option<String> {
    let output = run_git(&["lfs", "env"], Some(repo_path)).ok()?;

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("Endpoint=") {
            let url_part = trimmed["Endpoint=".len()..].trim();
            // Remove the (auth=...) suffix if present
            let url = if let Some(idx) = url_part.find(" (auth=") {
                url_part[..idx].trim()
            } else {
                url_part
            };
            if !url.is_empty() {
                return Some(url.to_string());
            }
        }
    }
    None
}

async fn check_lfs_server_reachable(repo_path: &PathBuf) -> Option<bool> {
    // Get the actual LFS endpoint URL from `git lfs env`
    let endpoint_url = match parse_lfs_endpoint(repo_path) {
        Some(url) => url,
        None => return Some(false),
    };

    let http_url = ssh_to_https(&endpoint_url);

    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
    {
        Ok(c) => c,
        Err(_) => return None,
    };

    // LFS endpoints may return 401/403 for unauthenticated requests,
    // but any non-timeout, non-DNS-failure response means the server is reachable.
    let result = client.head(&http_url).send().await;

    match result {
        Ok(_resp) => {
            // 2xx = reachable, 4xx = reachable (auth required), 5xx = reachable (server error)
            // Only non-2xx we treat as unreachable is if the request itself succeeded
            Some(true)
        }
        Err(_) => {
            // Fall back to GET — some servers don't handle HEAD
            let result = client.get(&http_url).send().await;
            match result {
                Ok(_) => Some(true),
                Err(e) => {
                    // Distinguish: connection refused / DNS failure = unreachable
                    // vs timeout = might be slow but reachable
                    if e.is_timeout() {
                        Some(true)
                    } else {
                        Some(false)
                    }
                }
            }
        }
    }
}

fn ssh_to_https(url: &str) -> String {
    // git@host:path → https://host/path
    if url.starts_with("git@") {
        let parts: Vec<&str> = url.splitn(2, ':').collect();
        if parts.len() == 2 {
            let host = parts[0].trim_start_matches("git@");
            let path = parts[1].trim_end_matches(".git");
            let path = if path.is_empty() {
                "/".to_string()
            } else {
                format!("/{}", path)
            };
            return format!("https://{}{}", host, path);
        }
    }

    // ssh://git@host/path → https://host/path
    if let Some(remainder) = url.strip_prefix("ssh://") {
        if let Some(at_pos) = remainder.find('@') {
            let after_at = &remainder[at_pos + 1..];
            return format!("https://{}", after_at);
        }
    }

    // http:// → https://
    if let Some(remainder) = url.strip_prefix("http://") {
        return format!("https://{}", remainder);
    }

    url.to_string()
}

// ─── Tauri commands ────────────────────────────────────────────────

#[tauri::command]
async fn get_git_info(repo_path: Option<String>) -> Result<GitInfo, String> {
    let repo_path = if let Some(path) = repo_path {
        PathBuf::from(path)
    } else {
        find_git_root(None).map_err(|e| e.to_string())?
    };

    let remote_url = match run_git(
        &["remote", "get-url", "origin"],
        Some(&repo_path),
    ) {
        Ok(url) => {
            let url = url.trim().to_string();
            Some(url)
        }
        Err(_) => None,
    };

    let platform = remote_url.as_ref().and_then(|url| detect_remote_platform(url));

    let git_user_name = run_git(
        &["config", "user.name"],
        Some(&repo_path),
    )
    .ok()
    .map(|s| s.trim().to_string());

    let git_user_email = run_git(
        &["config", "user.email"],
        Some(&repo_path),
    )
    .ok()
    .map(|s| s.trim().to_string());

    let lfs_initialized = run_git(
        &["lfs", "env"],
        Some(&repo_path),
    )
    .is_ok();

    let lfs_server_reachable = if lfs_initialized {
        check_lfs_server_reachable(&repo_path).await
    } else {
        None
    };
    let can_force_unlock = if lfs_initialized && remote_url.is_some() {
        let permission_repo_path = repo_path.clone();
        tauri::async_runtime::spawn_blocking(move || {
            check_force_unlock_permission(&permission_repo_path)
        })
        .await
        .unwrap_or(false)
    } else {
        false
    };

    Ok(GitInfo {
        repo_path: repo_path.to_string_lossy().to_string(),
        remote_url,
        remote_platform: platform,
        git_user_name,
        git_user_email,
        lfs_initialized,
        lfs_server_reachable,
        can_force_unlock,
    })
}

#[tauri::command]
async fn get_all_locks(repo_path: Option<String>) -> Result<Vec<Lock>, String> {
    let repo_path = if let Some(path) = repo_path {
        PathBuf::from(path)
    } else {
        find_git_root(None).map_err(|e| e.to_string())?
    };

    tauri::async_runtime::spawn_blocking(move || list_locks(&repo_path))
        .await
        .map_err(|e| format!("Listing locks failed: {}", e))?
        .map_err(|e| {
            let msg = e.to_string();
            if msg.contains("not a git command") || msg.contains("not initialized") {
                "Git LFS is not initialized in this repository.".to_string()
            } else {
                msg
            }
        })
}

/// Maximum unlocks to run in parallel during bulk operations. The LFS API has
/// no bulk-unlock endpoint (one HTTP request per lock), so concurrency is the
/// speed lever. Mirrors `BULK_UNLOCK_CONCURRENCY` in the frontend.
const BULK_UNLOCK_CONCURRENCY: usize = 6;

/// Builds the argument list for `git lfs unlock --id <id> [--force]`.
fn build_unlock_args(id: &str, force: bool) -> Vec<&str> {
    let mut args = vec!["lfs", "unlock", "--id", id];
    if force {
        args.push("--force");
    }
    args
}

/// Checks whether the server still has a lock. Uses text mode because git-lfs
/// hides request failures in JSON mode (see `list_locks`).
fn lock_exists(repo_path: &PathBuf, id: &str) -> Result<bool, GitLfsError> {
    let id_arg = format!("--id={}", id);
    let output = run_git(&["lfs", "locks", &id_arg], Some(repo_path))?;
    // Each line is "<path>\t<owner>\tID:<id>"
    Ok(output
        .lines()
        .filter_map(|line| line.rsplit_once("ID:"))
        .any(|(_, found)| found.trim() == id))
}

/// Unlocks a file, returning whether the lock is gone and a message for the user.
fn unlock_lock(repo_path: &PathBuf, id: &str, force: bool) -> (bool, String) {
    let cmd_args = build_unlock_args(id, force);
    info!("Unlocking lock {} with: {:?}", id, cmd_args);
    let err_str = match run_git(&cmd_args, Some(repo_path)) {
        Ok(stdout) => {
            info!("Lock {} unlocked successfully: {}", id, stdout.trim());
            let short_id = id.chars().take(12).collect::<String>();
            return (true, format!("Successfully unlocked: {}", short_id));
        }
        Err(e) => e.to_string(),
    };
    warn!("Lock {} unlock failed: {}", id, err_str);

    // Someone else may have released the lock first, but the same wording also
    // covers real failures such as "Repository not found", so ask the server.
    let maybe_released = err_str.contains("already") || err_str.contains("not found");
    if maybe_released && matches!(lock_exists(repo_path, id), Ok(false)) {
        return (true, "Lock was already released.".to_string());
    }

    let message = if err_str.contains("permission") || err_str.contains("403") {
        if force {
            "Permission denied. You do not have permission to force unlock this file.".to_string()
        } else {
            "Permission denied. You can only unlock files you own.".to_string()
        }
    } else if err_str.contains("network") || err_str.contains("connection") {
        "Network error. Check your internet connection and try again.".to_string()
    } else {
        format!("Failed to unlock: {}", err_str)
    };
    (false, message)
}

#[tauri::command]
async fn unlock_file(
    id: String,
    repo_path: Option<String>,
    path: Option<String>,
    force: Option<bool>,
) -> Result<UnlockResult, String> {
    let repo_path = if let Some(p) = repo_path {
        PathBuf::from(p)
    } else {
        find_git_root(None).map_err(|e| e.to_string())?
    };

    let force = force.unwrap_or(false);
    let lock_id = id.clone();
    // Run the git subprocess on the blocking pool so concurrent bulk unlocks
    // don't occupy (and starve) Tauri's async runtime threads.
    let (success, message) =
        tauri::async_runtime::spawn_blocking(move || unlock_lock(&repo_path, &id, force))
            .await
            .map_err(|e| format!("Unlock task failed: {}", e))?;

    Ok(UnlockResult {
        success,
        message,
        lock_id,
        path: path.unwrap_or_default(),
    })
}

#[tauri::command]
async fn unlock_all_my(repo_path: Option<String>) -> Result<Vec<UnlockResult>, String> {
    let my_locks: Vec<Lock> = get_all_locks(repo_path.clone())
        .await?
        .into_iter()
        .filter(|lock| lock.owned)
        .collect();

    if my_locks.is_empty() {
        return Ok(vec![UnlockResult {
            success: true,
            message: "No locks to unlock.".to_string(),
            lock_id: String::new(),
            path: String::new(),
        }]);
    }

    let mut results = Vec::with_capacity(my_locks.len());
    // Unlock in bounded parallel chunks (the LFS API is one request per lock,
    // so concurrency is what makes bulk unlocks fast). Chunks are awaited in
    // order, so results keep the original lock ordering.
    for chunk in my_locks.chunks(BULK_UNLOCK_CONCURRENCY) {
        let mut handles = Vec::with_capacity(chunk.len());
        for lock in chunk {
            let path = lock.path.clone();
            let handle = tauri::async_runtime::spawn(unlock_file(
                lock.id.clone(),
                repo_path.clone(),
                Some(path.clone()),
                None,
            ));
            handles.push((path, handle));
        }

        for (path, handle) in handles {
            let result = match handle.await {
                Ok(Ok(result)) => result,
                Ok(Err(e)) => UnlockResult {
                    success: false,
                    message: e,
                    lock_id: String::new(),
                    path,
                },
                Err(e) => UnlockResult {
                    success: false,
                    message: format!("Unlock task failed: {}", e),
                    lock_id: String::new(),
                    path,
                },
            };
            results.push(result);
        }
    }

    Ok(results)
}

#[tauri::command]
async fn validate_lfs(repo_path: Option<String>) -> Result<ValidationResult, String> {
    let repo_path = if let Some(path) = repo_path {
        PathBuf::from(path)
    } else {
        match find_git_root(None) {
            Ok(p) => p,
            Err(_) => {
                return Ok(ValidationResult {
                    lfs_initialized: false,
                    lfs_server_reachable: false,
                    error_message: Some(
                        "This folder is not a Git repository. \
                         Open a folder that was cloned with Git and the app will auto-detect it."
                            .to_string(),
                    ),
                });
            }
        }
    };

    let lfs_initialized = is_lfs_initialized(&repo_path).map_err(|e| e.to_string())?;

    let (lfs_server_reachable, error_message) = if lfs_initialized {
        let reachable = check_lfs_server_reachable(&repo_path).await;
        (reachable.unwrap_or(false), None)
    } else {
        (
            false,
            Some(
                "Git LFS is not set up for this repository. \
                 You may need to ask your team to initialize LFS first."
                    .to_string(),
            ),
        )
    };

    Ok(ValidationResult {
        lfs_initialized,
        lfs_server_reachable,
        error_message,
    })
}

fn is_lfs_initialized(repo_path: &PathBuf) -> Result<bool, GitLfsError> {
    run_git(&["lfs", "env"], Some(repo_path)).map(|_| true)
}

#[tauri::command]
fn open_folder_dialog(window: tauri::Window) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    window
        .dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|fp| fp.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
}

// ─── Entry point ───────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::default().build())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_git_info,
            get_all_locks,
            unlock_file,
            unlock_all_my,
            validate_lfs,
            open_folder_dialog,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}

// ─── Unit Tests ────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn test_lock(id: &str, path: &str, local_time: DateTime<Utc>) -> Lock {
        Lock {
            id: id.to_string(),
            path: path.to_string(),
            locked_at: local_time.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            age_text: String::new(),
            age_color: String::new(),
            age_days: 0,
            owned: false,
            local_time,
        }
    }

    fn test_lock_with_owner(id: &str, path: &str, name: &str, email: &str, local_time: DateTime<Utc>) -> Lock {
        Lock {
            id: id.to_string(),
            path: path.to_string(),
            locked_at: local_time.to_rfc3339(),
            owner: Owner {
                name: name.to_string(),
                email: email.to_string(),
            },
            age_text: String::new(),
            age_color: String::new(),
            age_days: 0,
            owned: false,
            local_time,
        }
    }

    // ── Lock parsing tests ──────────────────────────────────────

    #[test]
    fn test_parse_lfs_json_single_lock() {
        let json = json!([
            {
                "id": "sha256:abc123def456",
                "path": "src/assets/model.bin",
                "locked_at": "2024-01-15T10:30:00Z",
                "owner": {
                    "name": "Jane Doe",
                    "email": "jane@example.com"
                }
            }
        ]);

        let result = parse_lfs_json(&json.to_string());
        assert!(result.is_ok());
        let locks = result.unwrap();
        assert_eq!(locks.len(), 1);
        assert_eq!(locks[0].id, "sha256:abc123def456");
        assert_eq!(locks[0].path, "src/assets/model.bin");
        assert_eq!(locks[0].owner.name, "Jane Doe");
        assert_eq!(locks[0].owner.email, "jane@example.com");
    }

    #[test]
    fn test_parse_lfs_json_multiple_locks() {
        let json = json!([
            {
                "id": "sha256:aaa",
                "path": "file1.bin",
                "locked_at": "2024-01-15T10:30:00Z",
                "owner": { "name": "User A", "email": "a@test.com" }
            },
            {
                "id": "sha256:bbb",
                "path": "file2.bin",
                "locked_at": "2024-02-01T14:00:00Z",
                "owner": { "name": "User B", "email": "b@test.com" }
            }
        ]);

        let result = parse_lfs_json(&json.to_string());
        assert!(result.is_ok());
        let locks = result.unwrap();
        assert_eq!(locks.len(), 2);
    }

    #[test]
    fn test_parse_lfs_json_empty() {
        let result = parse_lfs_json("[]");
        assert!(result.is_ok());
        let locks = result.unwrap();
        assert_eq!(locks.len(), 0);
    }

    #[test]
    fn test_parse_lfs_json_invalid_json() {
        let result = parse_lfs_json("not json at all");
        assert!(result.is_err());
    }

    #[test]
    fn test_parse_lfs_json_missing_fields() {
        let json = json!([
            {
                "id": "sha256:test",
                "path": "file.bin"
            }
        ]);

        let result = parse_lfs_json(&json.to_string());
        assert!(result.is_ok());
        let locks = result.unwrap();
        assert_eq!(locks[0].owner.name, "Unknown");
        assert_eq!(locks[0].owner.email, "");
    }

    #[test]
    fn test_parse_lfs_json_age_fields_populated() {
        // Use a known locked_at time ~3 days ago so age values are deterministic
        let locked_at = (Utc::now() - chrono::Duration::days(3)).to_rfc3339();
        let json = json!([
            {
                "id": "sha256:abc123",
                "path": "assets/model.bin",
                "locked_at": locked_at,
                "owner": { "name": "Alice", "email": "alice@example.com" }
            }
        ]);

        let locks = parse_lfs_json(&json.to_string()).unwrap();
        let lock = &locks[0];

        // age_text must not be empty (was "undefined" before the fix)
        assert!(!lock.age_text.is_empty(), "age_text should not be empty");
        assert_eq!(lock.age_text, "3 days");

        // age_color must be one of the expected CSS class names
        assert!(
            lock.age_color == "age-green" || lock.age_color == "age-yellow" || lock.age_color == "age-red",
            "age_color should be a valid CSS class, got: {}",
            lock.age_color
        );

        // age_days should be ~3
        assert_eq!(lock.age_days, 3, "age_days should be 3");
    }

    #[test]
    fn test_lock_age_fields_serialize_to_json() {
        // Verify the age fields survive JSON serialization (what the frontend receives)
        // Use parse_lfs_json so age fields are computed (test_lock uses placeholders)
        let locked_at = (Utc::now() - chrono::Duration::days(5)).to_rfc3339();
        let json = json!([
            {
                "id": "sha256:test",
                "path": "file.bin",
                "locked_at": locked_at,
                "owner": { "name": "Test", "email": "test@test.com" }
            }
        ]);
        let locks = parse_lfs_json(&json.to_string()).unwrap();
        let lock = &locks[0];

        let json_str = serde_json::to_string(&lock).unwrap();
        let value: serde_json::Value = serde_json::from_str(&json_str).unwrap();

        // age_text, age_color, age_days must all be present in serialized JSON
        assert!(value.get("age_text").is_some(), "age_text missing from JSON");
        assert!(value.get("age_color").is_some(), "age_color missing from JSON");
        assert!(value.get("age_days").is_some(), "age_days missing from JSON");

        // age_text and age_color must not be empty strings
        assert!(!value["age_text"].as_str().unwrap().is_empty(), "age_text is empty string in JSON");
        assert!(!value["age_color"].as_str().unwrap().is_empty(), "age_color is empty string in JSON");

        // age_days must be a number
        assert!(value["age_days"].is_number(), "age_days is not a number in JSON");
    }

    // ── Remote platform detection tests ─────────────────────────

    #[test]
    fn test_detect_remote_platform_github() {
        assert_eq!(
            detect_remote_platform("https://github.com/org/repo.git"),
            Some("GitHub".to_string())
        );
        assert_eq!(
            detect_remote_platform("git@github.com:org/repo.git"),
            Some("GitHub".to_string())
        );
    }

    #[test]
    fn test_detect_remote_platform_gitlab() {
        assert_eq!(
            detect_remote_platform("https://gitlab.com/org/repo"),
            Some("GitLab".to_string())
        );
        assert_eq!(
            detect_remote_platform("https://gitlab.example.com/org/repo"),
            Some("GitLab".to_string())
        );
    }

    #[test]
    fn test_detect_remote_platform_bitbucket() {
        assert_eq!(
            detect_remote_platform("https://bitbucket.org/org/repo"),
            Some("Bitbucket".to_string())
        );
    }

    #[test]
    fn test_detect_remote_platform_azure() {
        assert_eq!(
            detect_remote_platform("https://dev.azure.com/org/project/_git/repo"),
            Some("Azure DevOps".to_string())
        );
        assert_eq!(
            detect_remote_platform("https://org.visualstudio.com/project/_git/repo"),
            Some("Azure DevOps".to_string())
        );
    }

    #[test]
    fn test_detect_remote_platform_other() {
        assert_eq!(
            detect_remote_platform("https://custom-git.example.com/org/repo.git"),
            Some("Other".to_string())
        );
    }

    #[test]
    fn test_detect_remote_platform_case_insensitive() {
        assert_eq!(
            detect_remote_platform("HTTPS://GITHUB.COM/Org/Repo"),
            Some("GitHub".to_string())
        );
    }

    // ── Lock age calculation tests ──────────────────────────────

    #[test]
    fn test_age_text_just_now() {
        let lock = test_lock("test", "file.bin", Utc::now());
        assert!(lock.age_text().contains("minute") || lock.age_text().contains("just now"));
    }

    #[test]
    fn test_age_text_hours() {
        let dt = Utc::now() - chrono::Duration::hours(5);
        let lock = test_lock("test", "file.bin", dt);
        assert_eq!(lock.age_text(), "5 hours");
        assert_eq!(lock.age_color(), "age-green");
    }

    #[test]
    fn test_age_text_single_day() {
        let dt = Utc::now() - chrono::Duration::days(1);
        let lock = test_lock("test", "file.bin", dt);
        assert_eq!(lock.age_text(), "1 day");
        assert_eq!(lock.age_color(), "age-green");
    }

    #[test]
    fn test_age_text_multiple_days() {
        let dt = Utc::now() - chrono::Duration::days(5);
        let lock = test_lock("test", "file.bin", dt);
        assert_eq!(lock.age_text(), "5 days");
        assert_eq!(lock.age_color(), "age-yellow");
    }

    #[test]
    fn test_age_text_weeks() {
        let dt = Utc::now() - chrono::Duration::days(14);
        let lock = test_lock("test", "file.bin", dt);
        assert_eq!(lock.age_text(), "2 weeks");
        assert_eq!(lock.age_color(), "age-red");
    }

    #[test]
    fn test_age_text_seven_days() {
        let dt = Utc::now() - chrono::Duration::days(7);
        let lock = test_lock("test", "file.bin", dt);
        assert_eq!(lock.age_color(), "age-yellow");
    }

    #[test]
    fn test_age_text_eight_days() {
        let dt = Utc::now() - chrono::Duration::days(8);
        let lock = test_lock("test", "file.bin", dt);
        assert_eq!(lock.age_color(), "age-red");
    }

    #[test]
    fn test_age_text_months() {
        let dt = Utc::now() - chrono::Duration::days(60);
        let lock = test_lock("test", "file.bin", dt);
        assert_eq!(lock.age_text(), "2 months");
        assert_eq!(lock.age_color(), "age-red");
    }

    #[test]
    fn test_age_text_pluralization() {
        let dt = Utc::now() - chrono::Duration::days(1);
        let lock = test_lock("test", "file.bin", dt);
        assert_eq!(lock.age_text(), "1 day"); // singular

        let dt2 = Utc::now() - chrono::Duration::days(2);
        let lock2 = test_lock("test", "file.bin", dt2);
        assert_eq!(lock2.age_text(), "2 days"); // plural
    }

    // ── Fuzzy search relevance scoring ──────────────────────────

    #[test]
    fn test_fuzzy_score_exact_match_higher() {
        let locked = test_lock_with_owner("sha256:abc123", "src/models/weights.bin", "Alice Smith", "alice@test.com", Utc::now());

        let score_exact = fuzzy_search_score("weights.bin", &locked);
        let score_partial = fuzzy_search_score("mod", &locked);
        assert!(score_exact > score_partial);
    }

    #[test]
    fn test_fuzzy_score_owner_match() {
        let locked = test_lock_with_owner("sha256:abc123", "src/models/weights.bin", "Alice Smith", "alice@test.com", Utc::now());

        let score_name = fuzzy_search_score("Alice", &locked);
        let score_email = fuzzy_search_score("alice@test", &locked);
        let score_nothing = fuzzy_search_score("zzzznotfound", &locked);

        assert!(score_name > 0.0);
        assert!(score_email > 0.0);
        assert_eq!(score_nothing, 0.0);
    }

    #[test]
    fn test_fuzzy_score_id_match() {
        let locked = test_lock("sha256:abcdef123456", "file.bin", Utc::now());

        let score_partial = fuzzy_search_score("abcdef", &locked);
        assert!(score_partial > 0.0);
    }

    #[test]
    fn test_fuzzy_score_prefix_match() {
        let locked = test_lock_with_owner("sha256:abc", "data/train.csv", "Bob", "bob@test.com", Utc::now());

        let score_prefix = fuzzy_search_score("data/t", &locked);
        let score_no_match = fuzzy_search_score("zzzzz", &locked);

        assert!(score_prefix > 0.0);
        assert_eq!(score_no_match, 0.0);
    }

    fn fuzzy_search_score(query: &str, lock: &Lock) -> f64 {
        let q = query.to_lowercase();
        if q.is_empty() {
            return 1.0;
        }

        let fields = [
            lock.path.to_lowercase(),
            lock.owner.name.to_lowercase(),
            lock.owner.email.to_lowercase(),
            lock.id.to_lowercase(),
        ];

        let q_chars: Vec<char> = q.chars().collect();
        if q_chars.is_empty() {
            return 0.0;
        }

        let mut best_score = 0.0;

        for field in &fields {
            let field_chars: Vec<char> = field.chars().collect();
            let mut score = 0.0;
            let mut last_idx: isize = -1;
            let mut matched = true;

            for ch in &q_chars {
                let mut found = false;
                let start = if last_idx >= 0 { last_idx as usize + 1 } else { 0 };

                for (i, cc) in field_chars.iter().enumerate().skip(start) {
                    if *cc == *ch {
                        let gap = if last_idx < 0 {
                            0
                        } else {
                            i as isize - last_idx - 1
                        };
                        score += 1.0 / (1.0 + gap as f64);
                        last_idx = i as isize;
                        found = true;
                        break;
                    }
                }

                if !found {
                    matched = false;
                    break;
                }
            }

            if matched {
                let normalized = score / q_chars.len() as f64;
                // Bonus for word boundary and prefix match
                if last_idx >= 0 && last_idx < field_chars.len() as isize {
                    let last_char_pos = last_idx as usize;
                    if last_char_pos == 0 || !field_chars[last_char_pos - 1].is_alphanumeric() {
                        score += 0.2;
                    }
                }
                // Bonus for longer matches (more specific query)
                let length_bonus = q_chars.len() as f64 * 0.05;
                let final_score = normalized + length_bonus;
                if best_score < final_score {
                    best_score = final_score;
                }
            }
        }

        best_score
    }

    // ── Lock ownership tests ──────────────────────────────────

    #[test]
    fn test_parse_verified_locks_marks_ownership() {
        let json = json!({
            "ours": [{ "id": "1", "path": "mine.bin", "owner": { "name": "octo-user" } }],
            "theirs": [{ "id": "2", "path": "theirs.bin", "owner": { "name": "bob" } }]
        });
        let locks = parse_verified_locks(&json.to_string()).unwrap();
        assert_eq!(locks.len(), 2);
        assert!(locks[0].owned && locks[0].id == "1");
        assert!(!locks[1].owned && locks[1].id == "2");
    }

    #[test]
    fn test_parse_verified_locks_null_lists() {
        assert!(parse_verified_locks(r#"{"ours":null,"theirs":null}"#).unwrap().is_empty());
    }

    #[test]
    fn test_owner_matches_ignores_empty_identity() {
        let owner = Owner { name: "octo-user".into(), email: String::new() };
        assert!(!owner_matches(&owner, None, Some("")));
    }

    /// Serves HTTP with `respond`, which maps a request line such as
    /// "GET /locks HTTP/1.1" to a status and JSON body, and returns a repo that
    /// uses it as its LFS server.
    fn repo_with_lfs_server(
        respond: impl Fn(&str) -> (u16, serde_json::Value) + Send + 'static,
    ) -> tempfile::TempDir {
        use std::io::{BufRead, BufReader, Read, Write};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut request = String::new();
                let mut content_length = 0;
                reader.read_line(&mut request).unwrap();
                loop {
                    let mut header = String::new();
                    reader.read_line(&mut header).unwrap();
                    if header.trim().is_empty() {
                        break;
                    }
                    let header = header.to_lowercase();
                    if let Some(value) = header.strip_prefix("content-length:") {
                        content_length = value.trim().parse().unwrap();
                    }
                }
                reader.read_exact(&mut vec![0; content_length]).unwrap();

                let (status, body) = respond(&request);
                let body = body.to_string();
                write!(
                    stream,
                    "HTTP/1.1 {status} Status\r\nContent-Type: application/vnd.git-lfs+json\r\n\
                     Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        repo_with_lfs_url(&url)
    }

    /// A repo with one lock held by `owner`, on a server that answers ownership
    /// verification with `verify_status`.
    fn repo_with_lock(verify_status: u16, owner: &str) -> tempfile::TempDir {
        let lock = json!({
            "id": "1", "path": "a.bin", "locked_at": "2024-01-15T10:30:00Z",
            "owner": { "name": owner }
        });
        repo_with_lfs_server(move |request| {
            if !request.starts_with("POST") {
                (200, json!({ "locks": [lock] }))
            } else if verify_status == 200 {
                (200, json!({ "ours": [lock], "theirs": [] }))
            } else {
                (verify_status, json!({ "message": "unavailable" }))
            }
        })
    }

    /// A repo whose server answers every unlock with 404 `message`, and lock
    /// lookups with `lookup`.
    fn repo_with_failing_unlock(
        message: &'static str,
        lookup: (u16, serde_json::Value),
    ) -> tempfile::TempDir {
        repo_with_lfs_server(move |request| {
            if request.contains("/unlock") {
                (404, json!({ "message": message }))
            } else {
                lookup.clone()
            }
        })
    }

    #[test]
    fn test_unlock_succeeds_when_lock_already_released() {
        let repo = repo_with_failing_unlock("Lock not found", (200, json!({ "locks": [] })));
        let (success, message) = unlock_lock(&repo.path().to_path_buf(), "1", true);
        assert!(success, "{message}");
        assert_eq!(message, "Lock was already released.");
    }

    #[test]
    fn test_unlock_fails_when_repository_not_found() {
        let not_found = json!({ "message": "Repository not found" });
        let repo = repo_with_failing_unlock("Repository not found", (404, not_found));
        let (success, message) = unlock_lock(&repo.path().to_path_buf(), "1", true);
        assert!(!success);
        assert!(message.contains("Repository not found"), "{message}");
    }

    #[test]
    fn test_unlock_fails_when_lock_still_exists() {
        let lock = json!({
            "id": "1", "path": "a.bin", "locked_at": "2024-01-15T10:30:00Z",
            "owner": { "name": "bob" }
        });
        let repo = repo_with_failing_unlock("User not found", (200, json!({ "locks": [lock] })));
        let (success, message) = unlock_lock(&repo.path().to_path_buf(), "1", true);
        assert!(!success);
        assert!(message.contains("User not found"), "{message}");
    }

    fn repo_with_lfs_url(url: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_path_buf();
        for args in [
            vec!["init", "-q"],
            vec!["config", "lfs.url", url],
            vec!["config", "user.name", "Octo User"],
            vec!["config", "user.email", "octo@example.com"],
        ] {
            run_git(&args, Some(&path)).unwrap();
        }
        dir
    }

    #[test]
    fn test_list_locks_uses_server_verified_ownership() {
        let repo = repo_with_lock(200, "octo-user");
        let locks = list_locks(&repo.path().to_path_buf()).unwrap();
        assert_eq!(locks.len(), 1);
        assert!(locks[0].owned);
    }

    #[test]
    fn test_list_locks_falls_back_when_verify_unavailable() {
        for status in [403, 404, 501] {
            let repo = repo_with_lock(status, "octo user");
            let locks = list_locks(&repo.path().to_path_buf()).unwrap();
            assert_eq!(locks.len(), 1, "status {status}");
            assert!(locks[0].owned, "status {status}");

            let repo = repo_with_lock(status, "bob");
            let locks = list_locks(&repo.path().to_path_buf()).unwrap();
            assert_eq!(locks.len(), 1, "status {status}");
            assert!(!locks[0].owned, "status {status}");
        }
    }

    #[test]
    fn test_list_locks_reports_unreachable_server() {
        // Bind then drop, so nothing is listening on the port.
        let addr = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let repo = repo_with_lfs_url(&format!("http://{addr}"));
        assert!(list_locks(&repo.path().to_path_buf()).is_err());
    }

    fn locks_filtered_by_owner(
        locks: Vec<Lock>,
        user_name: Option<String>,
        user_email: Option<String>,
    ) -> Vec<Lock> {
        locks
            .into_iter()
            .filter(|lock| owner_matches(&lock.owner, user_name.as_deref(), user_email.as_deref()))
            .collect()
    }

    #[test]
    fn test_filter_by_email_match() {
        let locks = vec![
            test_lock_with_owner("1", "a.bin", "Alice", "alice@example.com", Utc::now()),
            test_lock_with_owner("2", "b.bin", "Bob", "bob@example.com", Utc::now()),
        ];

        let result = locks_filtered_by_owner(
            locks,
            Some("Alice".to_string()),
            Some("alice@example.com".to_string()),
        );
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].id, "1");
    }

    #[test]
    fn test_filter_by_name_match() {
        let locks = vec![
            test_lock_with_owner("1", "a.bin", "Alice", "alice@example.com", Utc::now()),
            test_lock_with_owner("2", "b.bin", "Bob", "bobby@example.com", Utc::now()),
        ];

        let result = locks_filtered_by_owner(
            locks,
            Some("Bob".to_string()),
            Some("alice@example.com".to_string()),
        );
        assert_eq!(result.len(), 2);
    }

    #[test]
    fn test_filter_by_name_only() {
        let locks = vec![
            test_lock_with_owner("1", "a.bin", "Alice", "alice@example.com", Utc::now()),
            test_lock_with_owner("2", "b.bin", "Bob", "bobby@example.com", Utc::now()),
        ];

        // Only name provided, should match by name only
        let result = locks_filtered_by_owner(
            locks,
            Some("Bob".to_string()),
            None,
        );
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].id, "2");
    }

    #[test]
    fn test_filter_name_does_not_match_email() {
        // This was the bug: comparing name to email would match incorrectly
        let locks = vec![test_lock_with_owner("1", "a.bin", "Alice", "alice@example.com", Utc::now())];

        // User with name "Alice" but different email should still match by name
        let result = locks_filtered_by_owner(
            locks.clone(),
            Some("Alice".to_string()),
            Some("different@example.com".to_string()),
        );
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].id, "1");

        // User with email "alice@example.com" but different name should still match by email
        let result2 = locks_filtered_by_owner(
            locks,
            Some("Alice Smith".to_string()),
            Some("alice@example.com".to_string()),
        );
        assert_eq!(result2.len(), 1);
        assert_eq!(result2[0].id, "1");
    }

    #[test]
    fn test_filter_no_match() {
        let locks = vec![
            test_lock_with_owner("1", "a.bin", "Alice", "alice@example.com", Utc::now()),
            test_lock_with_owner("2", "b.bin", "Bob", "bob@example.com", Utc::now()),
        ];

        let result = locks_filtered_by_owner(
            locks,
            Some("Charlie".to_string()),
            Some("charlie@example.com".to_string()),
        );
        assert_eq!(result.len(), 0);
    }

    #[test]
    fn test_filter_case_insensitive() {
        let locks = vec![test_lock_with_owner("1", "a.bin", "Alice", "Alice@Example.COM", Utc::now())];

        let result = locks_filtered_by_owner(
            locks,
            Some("alice".to_string()),
            Some("alice@example.com".to_string()),
        );
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].id, "1");
    }

    #[test]
    fn test_filter_no_user_creds_returns_empty() {
        let locks = vec![test_lock_with_owner("1", "a.bin", "Alice", "alice@example.com", Utc::now())];

        let result = locks_filtered_by_owner(locks, None, None);
        assert_eq!(result.len(), 0);
    }

    // ── SSH URL to HTTPS conversion tests ──────────────────────

    #[test]
    fn test_ssh_to_https_basic() {
        assert_eq!(
            ssh_to_https("git@github.com:org/repo.git"),
            "https://github.com/org/repo"
        );
    }

    #[test]
    fn test_ssh_to_https_without_git_suffix() {
        assert_eq!(
            ssh_to_https("git@gitlab.com:group/subgroup/project"),
            "https://gitlab.com/group/subgroup/project"
        );
    }

    #[test]
    fn test_ssh_to_https_with_lfs_path() {
        assert_eq!(
            ssh_to_https("git@github.com:org/repo.git/info/lfs"),
            "https://github.com/org/repo.git/info/lfs"
        );
    }

    #[test]
    fn test_ssh_to_https_nested_path() {
        assert_eq!(
            ssh_to_https("git@github.com:my-org/my-sub/my-repo.git"),
            "https://github.com/my-org/my-sub/my-repo"
        );
    }

    #[test]
    fn test_ssh_to_https_already_https() {
        assert_eq!(
            ssh_to_https("https://github.com/org/repo.git/info/lfs"),
            "https://github.com/org/repo.git/info/lfs"
        );
    }

    #[test]
    fn test_ssh_to_https_http_to_https() {
        assert_eq!(
            ssh_to_https("http://github.com/org/repo.git/info/lfs"),
            "https://github.com/org/repo.git/info/lfs"
        );
    }

    #[test]
    fn test_ssh_to_https_ssh_protocol() {
        assert_eq!(
            ssh_to_https("ssh://git@github.com/org/repo.git/info/lfs"),
            "https://github.com/org/repo.git/info/lfs"
        );
    }

    // ── parse_lfs_endpoint tests ──────────────────────────────

    fn parse_lfs_endpoint_from_output(output: &str) -> Option<String> {
        for line in output.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("Endpoint=") {
                let url_part = trimmed["Endpoint=".len()..].trim();
                let url = if let Some(idx) = url_part.find(" (auth=") {
                    url_part[..idx].trim()
                } else {
                    url_part
                };
                if !url.is_empty() {
                    return Some(url.to_string());
                }
            }
        }
        None
    }

    #[test]
    fn test_parse_lfs_endpoint_github_https() {
        let output = "git-lfs/3.3.0 (GitHub; windows amd64; go 1.21.0)
git version 2.43.0

LocalWorkingTree=C:\\Users\\test\\repo (Writable)
LocalGitStorage=C:\\Users\\test\\repo\\.git
LocalLFSStorage=C:\\Users\\test\\repo\\.git\\lfs
TempDir=C:\\Users\\test\\repo\\.git\\lfs\\tmp
ConcurrentTransfers=8
TTOTimeout=2.0s
BatchTransferTask=4
BasicTransfersOnly=false
SkipDownloadErrors=false
RecentRefsChecksumCommits=false
OSHostname=DESKTOP-ABC123
AccessDownload=LFS
AccessUpload=LFS
DownloadTransfers=basic,lfs-standalone-file,ssh
UploadTransfers=basic,lfs-standalone-file,ssh
GITLFSREDISCONNECTATTEMPTS=1
Endpoint=https://github.com/org/repo.git/info/lfs (auth=basic)
";
        let result = parse_lfs_endpoint_from_output(output);
        assert_eq!(
            result,
            Some("https://github.com/org/repo.git/info/lfs".to_string())
        );
    }

    #[test]
    fn test_parse_lfs_endpoint_ssh() {
        let output = "Endpoint=ssh://git@github.com/org/repo.git/info/lfs (auth=ssh)\n";
        let result = parse_lfs_endpoint_from_output(output);
        assert_eq!(
            result,
            Some("ssh://git@github.com/org/repo.git/info/lfs".to_string())
        );
    }

    #[test]
    fn test_parse_lfs_endpoint_no_endpoint_line() {
        let output = "git-lfs/3.3.0\ngit version 2.43.0\nLocalWorkingTree=/tmp/repo\n";
        let result = parse_lfs_endpoint_from_output(output);
        assert_eq!(result, None);
    }

    #[test]
    fn test_parse_lfs_endpoint_multiple_endpoints() {
        let output = "Endpoint=https://gitlab.com/org/repo.git/info/lfs (auth=basic)
Endpoint=https://custom-lfs.example.com/info/lfs (auth=basic)
";
        let result = parse_lfs_endpoint_from_output(output);
        // Should return the first endpoint
        assert_eq!(
            result,
            Some("https://gitlab.com/org/repo.git/info/lfs".to_string())
        );
    }

    #[test]
    fn test_parse_lfs_endpoint_no_auth_suffix() {
        let output = "Endpoint=https://github.com/org/repo.git/info/lfs\n";
        let result = parse_lfs_endpoint_from_output(output);
        assert_eq!(
            result,
            Some("https://github.com/org/repo.git/info/lfs".to_string())
        );
    }

    // ── check_lfs_server_reachable tests ──────────────────────

    #[tokio::test]
    async fn test_check_lfs_server_reachable_no_git_repo() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("nonexistent");
        let result = check_lfs_server_reachable(&repo).await;
        assert_eq!(result, Some(false));
    }

    // ── UnlockResult path field tests ─────────────────────────

    #[test]
    fn test_unlock_result_serialization_with_path() {
        let result = UnlockResult {
            success: true,
            message: "Successfully unlocked".to_string(),
            lock_id: "sha256:abc123".to_string(),
            path: "models/training_data.bin".to_string(),
        };

        let json = serde_json::to_string(&result).unwrap();
        let deserialized: UnlockResult = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.path, "models/training_data.bin");
        assert_eq!(deserialized.lock_id, "sha256:abc123");
        assert!(deserialized.success);
    }

    #[test]
    fn test_unlock_result_empty_path() {
        let result = UnlockResult {
            success: false,
            message: "Permission denied".to_string(),
            lock_id: "sha256:def456".to_string(),
            path: String::new(),
        };

        assert_eq!(result.path, "");
        assert!(!result.success);
    }

    #[test]
    fn test_unlock_result_vec_serialization() {
        let results = vec![
            UnlockResult {
                success: true,
                message: "Unlocked".to_string(),
                lock_id: "sha256:1".to_string(),
                path: "file1.bin".to_string(),
            },
            UnlockResult {
                success: false,
                message: "Permission denied".to_string(),
                lock_id: "sha256:2".to_string(),
                path: "file2.bin".to_string(),
            },
        ];

        let json = serde_json::to_string(&results).unwrap();
        let deserialized: Vec<UnlockResult> = serde_json::from_str(&json).unwrap();
        assert_eq!(deserialized.len(), 2);
        assert_eq!(deserialized[0].path, "file1.bin");
        assert_eq!(deserialized[1].path, "file2.bin");
        assert!(deserialized[0].success);
        assert!(!deserialized[1].success);
    }

    // ── LFS error message formatting tests ──────────────────────

    #[test]
    fn test_lfs_not_initialized_error_message() {
        let error = GitLfsError::GitCommand("git: 'lfs' is not a git command".to_string());
        let msg = error.to_string();
        assert!(msg.contains("not a git command"));
        assert!(msg.contains("'lfs'"));
    }

    #[test]
    fn test_lfs_not_initialized_error_message_variant() {
        let error = GitLfsError::GitCommand("Git LFS is not initialized".to_string());
        let msg = error.to_string();
        assert!(msg.contains("not initialized"));
    }

    #[test]
    fn test_lfs_server_not_reachable_error_message() {
        let error = GitLfsError::GitCommand("fatal: unable to access 'https://example.com': Could not resolve host".to_string());
        let msg = error.to_string();
        assert!(msg.contains("not found") || msg.contains("no such file") || !msg.contains("not a git command") && !msg.contains("not initialized"));
    }

    // ── Unlock command argument tests ───────────────────────────

    #[test]
    fn test_build_unlock_args_uses_unlock_flag() {
        let args = build_unlock_args("12345", false);
        assert_eq!(args, vec!["lfs", "unlock", "--id", "12345"]);
    }

    #[test]
    fn test_build_unlock_args_with_sha256_id() {
        let args = build_unlock_args("sha256:abcdef123456", false);
        assert_eq!(args, vec!["lfs", "unlock", "--id", "sha256:abcdef123456"]);
        assert_eq!(args[2], "--id");
    }

    #[test]
    fn test_build_unlock_args_does_not_use_locks_subcommand() {
        let args = build_unlock_args("any-id", false);
        assert_eq!(args[1], "unlock");
        for arg in &args {
            assert_ne!(*arg, "--un", "Must not use the truncated --un flag");
            assert_ne!(*arg, "--unlock", "Must not use --unlock flag (belongs to `locks`, not `unlock`)");
        }
    }

    #[test]
    fn test_build_unlock_args_adds_force_when_requested() {
        let args = build_unlock_args("12345", true);
        assert_eq!(args, vec!["lfs", "unlock", "--id", "12345", "--force"]);
    }

}
