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

### Option 1: Pre-built Binary (Recommended)

Download the latest release from the repository's releases page and run the executable.

### Option 2: Build from Source

```bash
# Install Rust (if not already installed)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Clone and build
git clone <repository-url>
cd git-lfs-lock-manager
cargo tauri build --release
```

The built executable will be in `src-tauri/target/release/` (or `src-tauri/target/release/bundle/` depending on your platform).

### Option 3: Development Mode

```bash
cargo tauri dev
```

This launches the app with hot-reload for the frontend.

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

## Building for Distribution

### Windows
```bash
cargo tauri build --release
```
Output: `src-tauri/target/release/bundle/nsis/` (installer) and `src-tauri/target/release/` (standalone .exe)

### Linux
```bash
cargo tauri build --release
```
Output: `src-tauri/target/release/bundle/appimage/` and `src-tauri/target/release/bundle/rpm/` or `deb/`

### macOS
```bash
cargo tauri build --release
```
Output: `src-tauri/target/release/bundle/dmg/`
