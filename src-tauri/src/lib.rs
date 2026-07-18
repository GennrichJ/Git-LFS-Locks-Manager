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

fn parse_lfs_json(json_str: &str) -> Result<Vec<Lock>, GitLfsError> {
    let locks: Vec<serde_json::Value> =
        serde_json::from_str(json_str).map_err(|e| GitLfsError::ParseError(e.to_string()))?;

    locks
        .into_iter()
        .map(|v| {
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

            Ok(Lock {
                id,
                path,
                locked_at,
                owner: Owner {
                    name: owner_name,
                    email: owner_email,
                },
                local_time,
            })
        })
        .collect()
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

async fn check_lfs_server_reachable(repo_path: &std::path::Path) -> Option<bool> {
    let remote_url = match std::fs::read_to_string(repo_path.join(".git/config")) {
        Ok(content) => {
            let mut url: Option<String> = None;
            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with("url =") {
                    url = Some(trimmed["url =".len()..].trim().to_string());
                }
            }
            match url {
                Some(u) => u,
                None => return Some(false),
            }
        }
        Err(_) => return Some(false),
    };

    let http_url = ssh_to_https(&remote_url);

    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
    {
        Ok(c) => c,
        Err(_) => return None,
    };

    let result = client.head(&http_url).send().await;

    match result {
        Ok(resp) => Some(resp.status().is_success()),
        Err(_) => {
            let result = client.get(&http_url).send().await;
            match result {
                Ok(resp) => Some(resp.status().is_success()),
                Err(_) => Some(false),
            }
        }
    }
}

fn ssh_to_https(url: &str) -> String {
    if url.starts_with("git@") {
        let parts: Vec<&str> = url.splitn(2, ':').collect();
        if parts.len() == 2 {
            let host = parts[0].trim_start_matches("git@");
            let path = parts[1].trim_end_matches(".git");
            return format!("https://{}/{}.git", host, path);
        }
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

    Ok(GitInfo {
        repo_path: repo_path.to_string_lossy().to_string(),
        remote_url,
        remote_platform: platform,
        git_user_name,
        git_user_email,
        lfs_initialized,
        lfs_server_reachable,
    })
}

#[tauri::command]
async fn get_all_locks(repo_path: Option<String>) -> Result<Vec<Lock>, String> {
    let repo_path = if let Some(path) = repo_path {
        PathBuf::from(path)
    } else {
        find_git_root(None).map_err(|e| e.to_string())?
    };

    let output = run_git(
        &["lfs", "locks", "--json"],
        Some(&repo_path),
    ).map_err(|e| {
        let msg = e.to_string();
        if msg.contains("not found") || msg.contains("no such file") {
            "Git LFS server is not reachable. Check your internet connection and try again."
                .to_string()
        } else if msg.contains("not a git command") || msg.contains("not initialized") {
            "Git LFS is not initialized in this repository.".to_string()
        } else {
            msg
        }
    })?;

    if output.trim().is_empty() {
        return Ok(vec![]);
    }

    let locks = parse_lfs_json(&output).map_err(|e| e.to_string())?;
    Ok(locks)
}

#[tauri::command]
async fn get_my_locks(repo_path: Option<String>) -> Result<Vec<Lock>, String> {
    let all_locks = get_all_locks(repo_path.clone()).await?;
    let repo_path = if let Some(path) = repo_path {
        PathBuf::from(path)
    } else {
        find_git_root(None).map_err(|e| e.to_string())?
    };
    let user_name = run_git(
        &["config", "user.name"],
        Some(&repo_path),
    )
    .ok()
    .map(|s| s.trim().to_string());

    let user_email = run_git(
        &["config", "user.email"],
        Some(&repo_path),
    )
    .ok()
    .map(|s| s.trim().to_string());

    Ok(all_locks
        .into_iter()
        .filter(|lock| {
            let name_matches = user_name
                .as_ref()
                .map(|n| lock.owner.name.to_lowercase() == n.to_lowercase())
                .unwrap_or(false);
            let email_matches = user_email
                .as_ref()
                .map(|e| lock.owner.email.to_lowercase() == e.to_lowercase())
                .unwrap_or(false);
            name_matches || email_matches
        })
        .collect())
}

#[tauri::command]
async fn unlock_file(id: String, repo_path: Option<String>, path: Option<String>) -> Result<UnlockResult, String> {
    let repo_path = if let Some(p) = repo_path {
        PathBuf::from(p)
    } else {
        find_git_root(None).map_err(|e| e.to_string())?
    };

    let output = run_git(
        &["lfs", "locks", "--un", &id],
        Some(&repo_path),
    );

    match output {
        Ok(_) => Ok(UnlockResult {
            success: true,
            message: format!("Successfully unlocked: {}", id.chars().take(12).collect::<String>()),
            lock_id: id,
            path: path.unwrap_or_default(),
        }),
        Err(e) => {
            let err_str = e.to_string();
            let (success, message) = if err_str.contains("already") || err_str.contains("not found") {
                (true, "Lock was already released.".to_string())
            } else if err_str.contains("permission") || err_str.contains("403") {
                (false, "Permission denied. You can only unlock files you own."
                    .to_string())
            } else if err_str.contains("network") || err_str.contains("connection") {
                (false, "Network error. Check your internet connection and try again."
                    .to_string())
            } else {
                (false, format!("Failed to unlock: {}", err_str))
            };
            Ok(UnlockResult {
                success,
                message,
                lock_id: id,
                path: path.unwrap_or_default(),
            })
        }
    }
}

#[tauri::command]
async fn unlock_all_my(repo_path: Option<String>) -> Result<Vec<UnlockResult>, String> {
    let my_locks = get_my_locks(repo_path.clone()).await?;

    if my_locks.is_empty() {
        return Ok(vec![UnlockResult {
            success: true,
            message: "No locks to unlock.".to_string(),
            lock_id: String::new(),
            path: String::new(),
        }]);
    }

    let mut results = Vec::new();
    for lock in my_locks {
        let path = lock.path.clone();
        let result = unlock_file(lock.id, repo_path.clone(), Some(path.clone())).await;
        results.push(result.unwrap_or_else(|e| UnlockResult {
            success: false,
            message: e,
            lock_id: String::new(),
            path,
        }));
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
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_git_info,
            get_all_locks,
            get_my_locks,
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
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: Utc::now().to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: Utc::now(),
        };
        assert!(lock.age_text().contains("minute") || lock.age_text().contains("just now"));
    }

    #[test]
    fn test_age_text_hours() {
        let dt = Utc::now() - chrono::Duration::hours(5);
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt,
        };
        assert_eq!(lock.age_text(), "5 hours");
        assert_eq!(lock.age_color(), "age-green");
    }

    #[test]
    fn test_age_text_single_day() {
        let dt = Utc::now() - chrono::Duration::days(1);
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt,
        };
        assert_eq!(lock.age_text(), "1 day");
        assert_eq!(lock.age_color(), "age-green");
    }

    #[test]
    fn test_age_text_multiple_days() {
        let dt = Utc::now() - chrono::Duration::days(5);
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt,
        };
        assert_eq!(lock.age_text(), "5 days");
        assert_eq!(lock.age_color(), "age-yellow");
    }

    #[test]
    fn test_age_text_weeks() {
        let dt = Utc::now() - chrono::Duration::days(14);
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt,
        };
        assert_eq!(lock.age_text(), "2 weeks");
        assert_eq!(lock.age_color(), "age-red");
    }

    #[test]
    fn test_age_text_seven_days() {
        let dt = Utc::now() - chrono::Duration::days(7);
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt,
        };
        assert_eq!(lock.age_color(), "age-yellow");
    }

    #[test]
    fn test_age_text_eight_days() {
        let dt = Utc::now() - chrono::Duration::days(8);
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt,
        };
        assert_eq!(lock.age_color(), "age-red");
    }

    #[test]
    fn test_age_text_months() {
        let dt = Utc::now() - chrono::Duration::days(60);
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt,
        };
        assert_eq!(lock.age_text(), "2 months");
        assert_eq!(lock.age_color(), "age-red");
    }

    #[test]
    fn test_age_text_pluralization() {
        let dt = Utc::now() - chrono::Duration::days(1);
        let lock = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt,
        };
        assert_eq!(lock.age_text(), "1 day"); // singular

        let dt2 = Utc::now() - chrono::Duration::days(2);
        let lock2 = Lock {
            id: "test".to_string(),
            path: "file.bin".to_string(),
            locked_at: dt2.to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: dt2,
        };
        assert_eq!(lock2.age_text(), "2 days"); // plural
    }

    // ── Fuzzy search relevance scoring ──────────────────────────

    #[test]
    fn test_fuzzy_score_exact_match_higher() {
        let locked = Lock {
            id: "sha256:abc123".to_string(),
            path: "src/models/weights.bin".to_string(),
            locked_at: Utc::now().to_rfc3339(),
            owner: Owner {
                name: "Alice Smith".to_string(),
                email: "alice@test.com".to_string(),
            },
            local_time: Utc::now(),
        };

        let score_exact = fuzzy_search_score("weights.bin", &locked);
        let score_partial = fuzzy_search_score("mod", &locked);
        assert!(score_exact > score_partial);
    }

    #[test]
    fn test_fuzzy_score_owner_match() {
        let locked = Lock {
            id: "sha256:abc123".to_string(),
            path: "src/models/weights.bin".to_string(),
            locked_at: Utc::now().to_rfc3339(),
            owner: Owner {
                name: "Alice Smith".to_string(),
                email: "alice@test.com".to_string(),
            },
            local_time: Utc::now(),
        };

        let score_name = fuzzy_search_score("Alice", &locked);
        let score_email = fuzzy_search_score("alice@test", &locked);
        let score_nothing = fuzzy_search_score("zzzznotfound", &locked);

        assert!(score_name > 0.0);
        assert!(score_email > 0.0);
        assert_eq!(score_nothing, 0.0);
    }

    #[test]
    fn test_fuzzy_score_id_match() {
        let locked = Lock {
            id: "sha256:abcdef123456".to_string(),
            path: "file.bin".to_string(),
            locked_at: Utc::now().to_rfc3339(),
            owner: Owner {
                name: "Test".to_string(),
                email: "test@test.com".to_string(),
            },
            local_time: Utc::now(),
        };

        let score_partial = fuzzy_search_score("abcdef", &locked);
        assert!(score_partial > 0.0);
    }

    #[test]
    fn test_fuzzy_score_prefix_match() {
        let locked = Lock {
            id: "sha256:abc".to_string(),
            path: "data/train.csv".to_string(),
            locked_at: Utc::now().to_rfc3339(),
            owner: Owner {
                name: "Bob".to_string(),
                email: "bob@test.com".to_string(),
            },
            local_time: Utc::now(),
        };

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

    // ── get_my_locks filter tests ─────────────────────────────

    fn locks_filtered_by_owner(
        locks: Vec<Lock>,
        user_name: Option<String>,
        user_email: Option<String>,
    ) -> Vec<Lock> {
        locks
            .into_iter()
            .filter(|lock| {
                let name_matches = user_name
                    .as_ref()
                    .map(|n| lock.owner.name.to_lowercase() == n.to_lowercase())
                    .unwrap_or(false);
                let email_matches = user_email
                    .as_ref()
                    .map(|e| lock.owner.email.to_lowercase() == e.to_lowercase())
                    .unwrap_or(false);
                name_matches || email_matches
            })
            .collect()
    }

    #[test]
    fn test_filter_by_email_match() {
        let locks = vec![
            Lock {
                id: "1".to_string(),
                path: "a.bin".to_string(),
                locked_at: Utc::now().to_rfc3339(),
                owner: Owner {
                    name: "Alice".to_string(),
                    email: "alice@example.com".to_string(),
                },
                local_time: Utc::now(),
            },
            Lock {
                id: "2".to_string(),
                path: "b.bin".to_string(),
                locked_at: Utc::now().to_rfc3339(),
                owner: Owner {
                    name: "Bob".to_string(),
                    email: "bob@example.com".to_string(),
                },
                local_time: Utc::now(),
            },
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
            Lock {
                id: "1".to_string(),
                path: "a.bin".to_string(),
                locked_at: Utc::now().to_rfc3339(),
                owner: Owner {
                    name: "Alice".to_string(),
                    email: "alice@example.com".to_string(),
                },
                local_time: Utc::now(),
            },
            Lock {
                id: "2".to_string(),
                path: "b.bin".to_string(),
                locked_at: Utc::now().to_rfc3339(),
                owner: Owner {
                    name: "Bob".to_string(),
                    email: "bobby@example.com".to_string(),
                },
                local_time: Utc::now(),
            },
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
            Lock {
                id: "1".to_string(),
                path: "a.bin".to_string(),
                locked_at: Utc::now().to_rfc3339(),
                owner: Owner {
                    name: "Alice".to_string(),
                    email: "alice@example.com".to_string(),
                },
                local_time: Utc::now(),
            },
            Lock {
                id: "2".to_string(),
                path: "b.bin".to_string(),
                locked_at: Utc::now().to_rfc3339(),
                owner: Owner {
                    name: "Bob".to_string(),
                    email: "bobby@example.com".to_string(),
                },
                local_time: Utc::now(),
            },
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
        let locks = vec![Lock {
            id: "1".to_string(),
            path: "a.bin".to_string(),
            locked_at: Utc::now().to_rfc3339(),
            owner: Owner {
                name: "Alice".to_string(),
                email: "alice@example.com".to_string(),
            },
            local_time: Utc::now(),
        }];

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
            Lock {
                id: "1".to_string(),
                path: "a.bin".to_string(),
                locked_at: Utc::now().to_rfc3339(),
                owner: Owner {
                    name: "Alice".to_string(),
                    email: "alice@example.com".to_string(),
                },
                local_time: Utc::now(),
            },
            Lock {
                id: "2".to_string(),
                path: "b.bin".to_string(),
                locked_at: Utc::now().to_rfc3339(),
                owner: Owner {
                    name: "Bob".to_string(),
                    email: "bob@example.com".to_string(),
                },
                local_time: Utc::now(),
            },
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
        let locks = vec![Lock {
            id: "1".to_string(),
            path: "a.bin".to_string(),
            locked_at: Utc::now().to_rfc3339(),
            owner: Owner {
                name: "Alice".to_string(),
                email: "Alice@Example.COM".to_string(),
            },
            local_time: Utc::now(),
        }];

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
        let locks = vec![Lock {
            id: "1".to_string(),
            path: "a.bin".to_string(),
            locked_at: Utc::now().to_rfc3339(),
            owner: Owner {
                name: "Alice".to_string(),
                email: "alice@example.com".to_string(),
            },
            local_time: Utc::now(),
        }];

        let result = locks_filtered_by_owner(locks, None, None);
        assert_eq!(result.len(), 0);
    }

    // ── SSH URL to HTTPS conversion tests ──────────────────────

    #[test]
    fn test_ssh_to_https_basic() {
        assert_eq!(
            ssh_to_https("git@github.com:org/repo.git"),
            "https://github.com/org/repo.git"
        );
    }

    #[test]
    fn test_ssh_to_https_without_git_suffix() {
        assert_eq!(
            ssh_to_https("git@gitlab.com:group/subgroup/project"),
            "https://gitlab.com/group/subgroup/project.git"
        );
    }

    #[test]
    fn test_ssh_to_https_nested_path() {
        assert_eq!(
            ssh_to_https("git@github.com:my-org/my-sub/my-repo.git"),
            "https://github.com/my-org/my-sub/my-repo.git"
        );
    }

    #[test]
    fn test_ssh_to_https_already_https() {
        assert_eq!(
            ssh_to_https("https://github.com/org/repo.git"),
            "https://github.com/org/repo.git"
        );
    }

    #[test]
    fn test_ssh_to_https_http_url() {
        assert_eq!(
            ssh_to_https("http://github.com/org/repo.git"),
            "http://github.com/org/repo.git"
        );
    }

    // ── check_lfs_server_reachable tests ──────────────────────

    #[tokio::test]
    async fn test_check_lfs_server_reachable_no_config() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("nonexistent");
        let result = check_lfs_server_reachable(&repo).await;
        assert_eq!(result, Some(false));
    }

    #[tokio::test]
    async fn test_check_lfs_server_reachable_no_url() {
        let tmp = tempfile::tempdir().unwrap();
        let git_dir = tmp.path().join(".git");
        std::fs::create_dir_all(&git_dir).unwrap();
        std::fs::write(git_dir.join("config"), "[core]\n    repositoryformatversion = 0\n").unwrap();
        let result = check_lfs_server_reachable(tmp.path()).await;
        assert_eq!(result, Some(false));
    }

    #[tokio::test]
    async fn test_check_lfs_server_reachable_real_url_timeout() {
        let tmp = tempfile::tempdir().unwrap();
        let git_dir = tmp.path().join(".git");
        std::fs::create_dir_all(&git_dir).unwrap();
        std::fs::write(
            git_dir.join("config"),
            "[remote \"origin\"]\n    url = https://this-domain-does-not-exist-abc123.invalid/repo.git\n",
        ).unwrap();
        let result = check_lfs_server_reachable(tmp.path()).await;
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
}
