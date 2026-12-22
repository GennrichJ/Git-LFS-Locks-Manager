# Git LFS Lock Manager

A desktop application to view and manage Git Large File Storage (LFS) file locks. Built with Rust and Tauri for a fast, native experience.

## Features

- **View locked files** — See all LFS locks in your repository
- **My Locks** — Filter to only the files you've locked
- **Search** — Find files by path, owner name, owner email, or lock ID; every word you type must match
- **Permission-aware unlocks** — Release your own locks, or force unlock any lock when you have repository write permission
- **Filtered bulk unlocks** — Force-unlock every lock currently visible in the All Locks view
- **Unlock progress** — Blocking progress feedback prevents refreshes and other UI changes until unlock operations finish
- **Lock age indicators** — Visual cues for how long files have been locked (green/yellow/red)
- **Dark & light themes** — Toggle between themes, preference is saved automatically
- **Copy lock IDs** — One-click copy for sharing lock IDs
- **Remove Stale Locks** — Bulk-remove your own locks older than 7 days
- **Per-file unlock results** — See exactly which files could not be unlocked, and why
- **Platform detection** — Recognizes GitHub, GitLab, Bitbucket, Azure DevOps, and Gitea/Codeberg remotes
- **Sorting** — Order locks by path, owner, or age
- **Remembers your repository** — Reopens the last repository you used
- **Auto-refresh** — The lock list refreshes when the window regains focus
- **Keyboard shortcuts** — `Ctrl+R` to refresh, `/` to focus search, `Esc` to close modals

## System Requirements

### Windows
- Windows 10 or later (WebView2 is built into the OS)
- Git and Git LFS installed

### Linux
- glibc 2.35 or later for the pre-built packages (Ubuntu 22.04, Debian 12, or newer)
- GTK3 and WebKit2GTK installed (see below)
- Git and Git LFS installed

### macOS
- macOS 11 or later (the pre-built app needs Apple Silicon)
- Git and Git LFS installed

### Linux Dependencies

Only needed to build from source (one-time install per machine):

```bash
# Ubuntu/Debian
sudo apt install libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev

# Fedora/RHEL
sudo dnf install gtk3-devel webkit2gtk4.1-devel libayatana-appindicator3-devel

# Arch Linux
sudo pacman -S gtk3 webkit2gtk-4.1 ayatana-appindicator-gtk3
```

### Git LFS

Make sure Git LFS is installed:

```bash
git lfs install
```

## Installation

### Option 1: Pre-built Packages (Recommended)

Download the right file for your platform from the
[releases page](https://github.com/GennrichJ/Git-LFS-Locks-Manager/releases):

- **Linux**: the `.deb` / `.rpm` for your package manager (these also install Git
  and Git LFS), or the `.AppImage`, or the raw `tar.gz` (just the executable;
  needs GTK3 and WebKit2GTK installed)
- **Windows**: the `*-setup.exe` installer, or the raw `zip` for a portable,
  no-install build. The app isn't code-signed, so Windows may show a security
  warning. Click **More info**, then **Run anyway**
- **macOS (Apple Silicon)**: the `.dmg` — open it and drag the app to
  Applications. The app isn't notarized by Apple, so macOS blocks it the first
  time. Try to open it once, then go to System Settings → Privacy & Security,
  scroll down and click **Open Anyway**. This build is untested. Please
  [open an issue](https://github.com/GennrichJ/Git-LFS-Locks-Manager/issues) to
  tell me whether it works

### Option 2: Build from Source

```bash
# Install Rust 1.94 or later (if not already installed)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Clone and build
git clone https://github.com/GennrichJ/Git-LFS-Locks-Manager.git
cd Git-LFS-Locks-Manager
cargo build --release
```

The built executable will be in `target/release/git_lfs_lock_manager` (`git_lfs_lock_manager.exe` on Windows).

### Option 3: Development Mode

```bash
cargo run --release
```

This launches the app from source. There is no frontend build step — after
editing files in `frontend/`, restart the app to see your changes.

## Usage

1. Open the app. It shows the repository you started it from, or else the last one you used
2. To choose a different repository, click the folder button and pick the repository folder, or type its path in the box next to the button and press Enter
3. The app automatically finds your repository's LFS locks
4. Use the tabs to switch between "My Locks" and "All Locks"
5. Search to find specific files
6. Click "Unlock" to release a lock, "Unlock All My Locks" to release all of yours, or "Remove Stale Locks" to bulk-remove your own locks older than 7 days. The "All Locks" tab only shows unlock actions when your credentials have force-unlock permission, including an "Unlock All Visible Locks" action that respects the current search filter.

> **Locks missing from "My Locks"?** The app asks your LFS server which locks are
> yours. If the server doesn't support that or denies it (for example, when you only
> have read access), the app compares the lock owner with your `git config user.name`
> and `user.email` instead, so locks under a different name only appear under
> "All Locks".

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+R` (or `Cmd+R`) | Refresh lock list |
| `/` | Focus search bar |
| `Esc` | Clear search / Close modal |

## Testing

```bash
# Rust unit tests
cargo test

# Frontend tests (Playwright)
cd tests/frontend
npm ci                            # first time only
npx playwright install chromium   # first time only
npx playwright test
```

`tests/run-all-tests.sh` installs the Playwright dependencies and runs both suites.

## Releases

Maintainers cut releases from `main` with `scripts/release.sh`; see the Releases
section of [AGENTS.md](AGENTS.md) for details.

## License

[MIT](LICENSE)
