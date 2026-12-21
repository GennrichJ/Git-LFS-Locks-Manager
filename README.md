# Git LFS Lock Manager

A desktop application to view and manage Git Large File Storage (LFS) file locks. Built with Rust and Tauri for a fast, native experience.

## Features

- **View locked files** — See all LFS locks in your repository
- **My Locks** — Filter to only the files you've locked
- **Fuzzy search** — Quickly find files by path, owner name, owner email, or lock ID
- **Permission-aware unlocks** — Release your own locks, or force unlock any lock when you have repository write permission
- **Filtered bulk unlocks** — Force-unlock every lock currently visible in the All Locks view
- **Unlock progress** — Blocking progress feedback prevents refreshes and other UI changes until unlock operations finish
- **Lock age indicators** — Visual cues for how long files have been locked (green/yellow/red)
- **Dark & light themes** — Toggle between themes, preference is saved automatically
- **Copy lock IDs** — One-click copy for sharing lock IDs
- **Remove Stale Locks** — Bulk-remove locks older than 7 days
- **Per-file unlock results** — See individual success/failure when unlocking multiple files
- **Platform detection** — Recognizes GitHub, GitLab, Bitbucket, and Azure DevOps remotes
- **Keyboard shortcuts** — `Ctrl+R` to refresh, `/` to focus search, `Esc` to close modals

## System Requirements

### Windows
- Windows 10 or later (WebView2 is built into the OS)
- Git and Git LFS installed

### Linux
- GTK3 and WebKit2GTK installed (see below)
- Git and Git LFS installed

### macOS
- macOS 10.15 or later
- Git and Git LFS installed

### Linux Dependencies

One-time install per machine:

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

- **Linux**: the `.AppImage` (runs on any distro), or the `.deb` / `.rpm` for your
  package manager, or the raw `tar.gz` (just the executable; needs GTK3 and
  WebKit2GTK, see below)
- **Windows**: the `*-setup.exe` installer, or the raw `zip` for a portable,
  no-install build
- **macOS (Apple Silicon)**: the `.dmg` — open it and drag the app to
  Applications. The app is unsigned: on first launch, right-click it and choose
  Open

### Option 2: Build from Source

```bash
# Install Rust (if not already installed)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Clone and build
git clone https://github.com/GennrichJ/Git-LFS-Locks-Manager.git
cd Git-LFS-Locks-Manager
git lfs pull        # fetch the app icons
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

1. Open the app from any Git repository directory (it will auto-detect)
2. If the app doesn't detect your repository, click the 📁 folder button and enter the repository path
3. The app automatically finds your repository's LFS locks
4. Use the tabs to switch between "My Locks" and "All Locks"
5. Search to find specific files
6. Click "Unlock" to release a lock, "Unlock All My Locks" to release all of yours, or "Remove Stale Locks" to bulk-remove locks older than 7 days. The "All Locks" tab only shows unlock actions when your credentials have force-unlock permission, including an "Unlock All Visible Locks" action that respects the current search filter.

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+R` (or `Cmd+R`) | Refresh lock list |
| `Ctrl+Shift+I` | Open DevTools |
| `/` | Focus search bar |
| `Esc` | Clear search / Close modal |

## Releases

Releases are tagged `vX.Y.Z` and cut from `main` using `scripts/release.sh`:

```bash
scripts/release.sh patch    # 1.2.3 -> 1.2.4
scripts/release.sh minor    # 1.2.3 -> 1.3.0
scripts/release.sh major    # 1.2.3 -> 2.0.0
scripts/release.sh 1.2.3    # explicit version
scripts/release.sh current  # first release only: tag the existing version
```

The version's single source of truth is the root `Cargo.toml`
(`[workspace.package]`); `src-tauri` inherits it and `tauri.conf.json` picks it
up automatically. The script bumps the version, commits, tags `vX.Y.Z` and
pushes; the tag triggers the [Release workflow](.github/workflows/release.yml),
which builds all three platforms and publishes a GitHub release with:

- **Linux**: `.AppImage`, `.deb`, `.rpm`, and a raw `tar.gz` of the executable
- **Windows**: NSIS `*-setup.exe` installer and a raw `zip` of the executable
- **macOS (Apple Silicon)**: `.dmg` (unsigned — right-click → Open on first launch)

The raw archives contain the executable plus `LICENSE` and this README.
Release notes are generated automatically. To build bundles locally instead,
run `npx --yes @tauri-apps/cli@2 build --bundles deb,rpm,appimage`
(needs the Linux dependencies above).
