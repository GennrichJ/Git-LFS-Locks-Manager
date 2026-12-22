use log::{info, warn};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::PathBuf;
#[cfg(target_os = "linux")]
use std::{ffi::OsString, path::Path};
use std::process::{Child, Command, Output, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use thiserror::Error;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(unix)]
use std::os::unix::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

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
    // Worded to stay clear of the phrases matched in `unlock_lock`
    #[error("Git didn't respond within {0} seconds. Make sure the server is reachable and you're signed in.")]
    Timeout(u64),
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
    pub can_force_unlock: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnlockResult {
    pub success: bool,
    pub message: String,
    pub lock_id: String,
    pub path: String,
}

// ─── Git subprocess helpers ────────────────────────────────────────

/// Long enough to list many locks or finish a pop-up sign-in.
const GIT_TIMEOUT: Duration = Duration::from_secs(60);

/// Environment changes that undo what the AppImage launcher set up for the app.
/// Its bundled libraries are older than the system's, so git and its helpers can
/// fail to start with them (`None` means: remove the variable).
#[cfg(target_os = "linux")]
fn appimage_env_cleanup(
    vars: impl Iterator<Item = (OsString, OsString)>,
    appdir: &Path,
) -> Vec<(OsString, Option<OsString>)> {
    vars.filter_map(|(name, value)| {
        if ["APPDIR", "APPIMAGE", "ARGV0", "OWD"].iter().any(|own| name == *own) {
            return Some((name, None));
        }
        let (bundled, kept): (Vec<PathBuf>, Vec<PathBuf>) =
            std::env::split_paths(&value).partition(|path| path.starts_with(appdir));
        if bundled.is_empty() {
            return None;
        }
        // Drop empty entries too: they mean "current folder" in search paths
        let kept: Vec<_> = kept.into_iter().filter(|path| !path.as_os_str().is_empty()).collect();
        let value = std::env::join_paths(&kept).ok().filter(|_| !kept.is_empty());
        Some((name, value))
    })
    .collect()
}

/// The folder the app was started from. The AppImage launcher changes to a
/// folder inside the image, but leaves the original one in the environment.
fn starting_dir() -> Option<PathBuf> {
    let current = std::env::current_dir().ok()?;
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPDIR").is_some_and(|appdir| current.starts_with(appdir)) {
        return ["OWD", "PWD"]
            .iter()
            .filter_map(std::env::var_os)
            .map(PathBuf::from)
            .find(|dir| dir.is_dir());
    }
    Some(current)
}

/// Runs a git command without terminal prompts, which nobody could answer, and
/// kills it if it takes longer than `timeout`.
fn run_with_timeout(mut cmd: Command, timeout: Duration) -> Result<Output, GitLfsError> {
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "linux")]
    if let Some(appdir) = std::env::var_os("APPDIR") {
        for (name, value) in appimage_env_cleanup(std::env::vars_os(), Path::new(&appdir)) {
            match value {
                Some(value) => cmd.env(name, value),
                None => cmd.env_remove(name),
            };
        }
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    // Own process group, so that git's children can be killed along with it
    #[cfg(unix)]
    cmd.process_group(0);

    let deadline = Instant::now() + timeout;
    let mut child = cmd
        .spawn()
        .map_err(|e| GitLfsError::GitCommand(format!("Failed to execute git: {}", e)))?;
    // Drain the pipes while waiting: git blocks once one is full
    let stdout = read_in_background(child.stdout.take());
    let stderr = read_in_background(child.stderr.take());

    let finished = (|| {
        let remaining = || deadline.saturating_duration_since(Instant::now());
        let stdout = stdout.recv_timeout(remaining()).ok()?;
        let stderr = stderr.recv_timeout(remaining()).ok()?;
        loop {
            if let Some(status) = child.try_wait().ok()? {
                return Some(Output { status, stdout, stderr });
            }
            if remaining().is_zero() {
                return None;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    })();

    finished.ok_or_else(|| {
        kill_tree(&mut child);
        GitLfsError::Timeout(timeout.as_secs())
    })
}

fn read_in_background(pipe: Option<impl Read + Send + 'static>) -> mpsc::Receiver<Vec<u8>> {
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        let _ = sender.send(bytes);
    });
    receiver
}

/// Kills a process started by `run_with_timeout` together with its children;
/// git does its network work in helpers such as git-lfs.
fn kill_tree(child: &mut Child) {
    #[cfg(unix)]
    // SAFETY: plain syscall. The child hasn't been reaped, so its ID, which is
    // also its process group ID, can't have been reused.
    unsafe {
        libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
    }
    #[cfg(windows)]
    let _ = Command::new("taskkill")
        .args(["/T", "/F", "/PID", &child.id().to_string()])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let _ = child.kill();
    let _ = child.wait();
}

fn run_git(args: &[&str], cwd: Option<&PathBuf>) -> Result<String, GitLfsError> {
    let mut cmd = Command::new("git");
    cmd.args(args);
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let output = run_with_timeout(cmd, GIT_TIMEOUT)?;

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
    .env("GCM_INTERACTIVE", "Never");

    run_with_timeout(cmd, Duration::from_secs(8)).is_ok_and(|output| output.status.success())
}

fn find_git_root(cwd: Option<&PathBuf>) -> Result<PathBuf, GitLfsError> {
    let dir = match cwd {
        Some(d) => d.clone(),
        None => starting_dir()
            .ok_or(GitLfsError::Other("Failed to determine directory".to_string()))?,
    };

    let output = run_git(
        &["rev-parse", "--show-toplevel"],
        Some(&dir),
    )?;
    let path = output.trim().to_string();
    Ok(PathBuf::from(path))
}

/// Resolves the repository to work on: the given path, or the auto-detected one.
/// Fails with a message for the user if it isn't a usable Git repository;
/// git-lfs itself runs outside repositories and only fails later, cryptically.
fn resolve_repo(repo_path: Option<String>) -> Result<PathBuf, String> {
    let not_a_repo = |e: &GitLfsError| e.to_string().contains("not a git repository");

    let Some(path) = repo_path.map(PathBuf::from) else {
        return find_git_root(None).map_err(|e| {
            if not_a_repo(&e) {
                "Choose a Git repository folder to see its locks.".to_string()
            } else {
                e.to_string()
            }
        });
    };
    if !path.is_dir() {
        return Err(format!("This folder doesn't exist: {}", path.display()));
    }
    match run_git(&["rev-parse", "--git-dir"], Some(&path)) {
        Ok(_) => Ok(path),
        Err(e) if not_a_repo(&e) => {
            Err(format!("This folder isn't a Git repository: {}", path.display()))
        }
        Err(e) => Err(e.to_string()),
    }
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
    match run_git(&["lfs", "locks", "--verify", "--json"], Some(repo_path)) {
        Ok(output) => {
            if let Ok(locks) = parse_verified_locks(&output) {
                if !locks.is_empty() {
                    return Ok(locks);
                }
            }
        }
        // Asking again would only double the wait
        Err(e @ GitLfsError::Timeout(_)) => return Err(e),
        Err(_) => {}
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

// ─── Tauri commands ────────────────────────────────────────────────

#[tauri::command]
async fn get_git_info(repo_path: Option<String>) -> Result<GitInfo, String> {
    let repo_path = resolve_repo(repo_path)?;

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
        can_force_unlock,
    })
}

#[tauri::command]
async fn get_all_locks(repo_path: Option<String>) -> Result<Vec<Lock>, String> {
    let repo_path = resolve_repo(repo_path)?;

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

// Must stay async: synchronous commands run on the main thread, where the
// blocking dialog call can deadlock the event loop.
#[tauri::command]
async fn open_folder_dialog(window: tauri::Window) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    window
        .dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|fp| fp.into_path().ok())
        .map(|p| p.to_string_lossy().to_string())
}

// ─── Entry point ───────────────────────────────────────────────────

/// Puts `dirs` in front of a PATH value, skipping any it already contains.
#[cfg(any(target_os = "macos", all(unix, test)))]
fn prepend_missing_dirs(
    path: &std::ffi::OsStr,
    dirs: &[&str],
) -> Result<std::ffi::OsString, std::env::JoinPathsError> {
    let existing: Vec<PathBuf> = std::env::split_paths(path).collect();
    let missing = dirs.iter().map(PathBuf::from).filter(|dir| !existing.contains(dir));
    std::env::join_paths(missing.chain(existing.iter().cloned()))
}

/// Apps opened from Finder get a minimal PATH without the folders where
/// Homebrew, MacPorts and the official installer put git-lfs.
#[cfg(target_os = "macos")]
fn extend_path() {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let dirs = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"];
    if let Ok(path) = prepend_missing_dirs(&path, &dirs) {
        std::env::set_var("PATH", path);
    }
}

/// Makes the AppImage use its own font rules; see `appimage-fonts.conf`.
#[cfg(target_os = "linux")]
fn use_appimage_font_rules() {
    let Some(appdir) = std::env::var_os("APPDIR") else { return };
    let rules = Path::new(&appdir).join("usr/share/git-lfs-lock-manager/fonts.conf");
    if rules.is_file() && std::env::var_os("FONTCONFIG_FILE").is_none() {
        std::env::set_var("FONTCONFIG_FILE", rules);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything else, while no other threads can be reading the environment
    #[cfg(target_os = "macos")]
    extend_path();
    #[cfg(target_os = "linux")]
    use_appimage_font_rules();

    tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_git_info,
            get_all_locks,
            unlock_file,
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

    // ── Timeout tests ─────────────────────────────────────────

    /// A git command that runs `script` in a shell child process.
    fn git_running(script: &str, dir: &std::path::Path) -> Command {
        let mut cmd = Command::new("git");
        cmd.arg("-c").arg(format!("alias.x=!{script}")).arg("x").current_dir(dir);
        cmd
    }

    #[test]
    fn test_run_with_timeout_returns_large_output() {
        let dir = tempfile::tempdir().unwrap();
        // More than a pipe buffer, which would block git if it weren't drained
        let cmd = git_running("head -c 300000 /dev/zero", dir.path());
        let output = run_with_timeout(cmd, Duration::from_secs(20)).unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout.len(), 300_000);
    }

    #[test]
    fn test_run_with_timeout_stops_hanging_command() {
        let dir = tempfile::tempdir().unwrap();
        let started = Instant::now();
        let cmd = git_running("sleep 20", dir.path());
        let result = run_with_timeout(cmd, Duration::from_millis(500));
        assert!(matches!(result, Err(GitLfsError::Timeout(_))));
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[cfg(unix)]
    #[test]
    fn test_run_with_timeout_kills_child_processes() {
        let dir = tempfile::tempdir().unwrap();
        let cmd = git_running("touch started; sleep 2; touch finished", dir.path());
        assert!(run_with_timeout(cmd, Duration::from_secs(1)).is_err());
        assert!(dir.path().join("started").exists());
        std::thread::sleep(Duration::from_millis(2000));
        assert!(!dir.path().join("finished").exists());
    }

    // ── AppImage tests ────────────────────────────────────────

    #[cfg(target_os = "linux")]
    #[test]
    fn test_appimage_env_cleanup() {
        let vars = [
            ("APPDIR", "/tmp/.mount_x"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_x/usr/lib/:/tmp/.mount_x//lib64/:"),
            ("PATH", "/tmp/.mount_x/usr/bin/:/home/me/bin:/usr/bin"),
            ("PYTHONHOME", "/tmp/.mount_x/usr/"),
            ("HOME", "/home/me"),
            ("SSH_AUTH_SOCK", "/tmp/.mount_xyz/agent"),
        ];
        let vars = vars.into_iter().map(|(name, value)| (name.into(), value.into()));
        let changes = appimage_env_cleanup(vars, Path::new("/tmp/.mount_x"));
        let expected: Vec<(OsString, Option<OsString>)> = vec![
            ("APPDIR".into(), None),
            ("LD_LIBRARY_PATH".into(), None),
            ("PATH".into(), Some("/home/me/bin:/usr/bin".into())),
            ("PYTHONHOME".into(), None),
        ];
        assert_eq!(changes, expected);
    }

    // ── PATH tests ────────────────────────────────────────────

    #[cfg(unix)]
    #[test]
    fn test_prepend_missing_dirs() {
        let dirs = ["/opt/homebrew/bin", "/usr/local/bin"];
        // Finder's minimal PATH
        let path = prepend_missing_dirs("/usr/bin:/bin".as_ref(), &dirs).unwrap();
        assert_eq!(path, "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin");
        // A terminal's PATH keeps the user's own order
        let path = prepend_missing_dirs("/usr/bin:/usr/local/bin".as_ref(), &dirs).unwrap();
        assert_eq!(path, "/opt/homebrew/bin:/usr/bin:/usr/local/bin");
    }

    // ── Repository resolution tests ───────────────────────────

    #[test]
    fn test_resolve_repo_accepts_repo_and_subfolder() {
        let repo = repo_with_lfs_url("http://127.0.0.1:1");
        let sub = repo.path().join("assets");
        std::fs::create_dir(&sub).unwrap();
        for path in [repo.path(), sub.as_path()] {
            let given = path.to_string_lossy().to_string();
            assert_eq!(resolve_repo(Some(given)).unwrap(), path);
        }
    }

    #[test]
    fn test_resolve_repo_explains_unusable_folders() {
        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().to_string_lossy().to_string();
        let error = resolve_repo(Some(plain)).unwrap_err();
        assert!(error.contains("isn't a Git repository"), "{error}");

        let missing = dir.path().join("missing").to_string_lossy().to_string();
        let error = resolve_repo(Some(missing)).unwrap_err();
        assert!(error.contains("doesn't exist"), "{error}");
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
        use std::io::{BufRead, BufReader, Write};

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
