# AGENTS.md — Git LFS Lock Manager

## Architecture
- Tauri 2 app: Rust backend (`src-tauri/src/lib.rs`) + vanilla JS frontend (`frontend/`)
- Frontend is a **plain HTML file** — no bundler, no build step for the web layer
- `withGlobalTauri: true` in `tauri.conf.json` exposes `window.__TAURI__` globally

## Tauri 2 API — critical
- `window.__TAURI__.core.invoke` is the invoke function (Tauri 2 structure)
- Fallback: `window.__TAURI__.invoke` (Tauri 1 compat)
- **Never** use `import('tauri:app')` — ES imports don't work in the plain HTML file
- See `frontend/main.js` `loadTauri()` for the correct pattern

## Commands
| Action | Command |
|--------|---------|
| Run app (dev) | `cargo run --release` (from repo root) |
| Build app | `cargo build --release` (in `src-tauri/`) |
| Rust tests | `cargo test` (in `src-tauri/`) |
| Frontend tests | `cd tests/frontend && npx playwright test` |
| Frontend test setup (first time) | `cd tests/frontend && npm ci && npx playwright install chromium` |
| All tests | `tests/run-all-tests.sh` (also installs Playwright dependencies), or run both of the above |
| Cut a release | `scripts/release.sh <major\|minor\|patch\|X.Y.Z\|current>` — user runs this only; it commits, tags and pushes |
| Build bundles locally | `npx --yes @tauri-apps/cli@2 build --bundles deb,rpm,appimage` (from repo root; needs the Linux deps) |

## Frontend state flow
- `state.repoPath` stores user-selected repo path (set when user types path + Enter or picks a folder); if unset, `loadGitInfo()` fills it with the auto-detected repo, or the `lastRepo` saved in localStorage when none is detected
- `tauriInvoke()` injects `repoPath` (Tauri maps it to the Rust `repo_path` argument) into every backend call when `state.repoPath` is set
- Backend fallback chain: `repo_path` arg → `std::env::current_dir()`
- `#repo-path-input` is always visible in the header; it receives focus when repo detection or the folder picker fails

## Linux dependencies
Requires: `libgtk-3-dev`, `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`
(See README for full install commands)

## Gotchas
- The AppImage's bundled WebKit crashes when it draws vector color fonts (Fedora's emoji) with a newer system FreeType. `src-tauri/appimage-fonts.conf` hides those fonts from it. Use the SVG icons in `index.html` for UI icons, not emoji
- In the AppImage, the launcher changes the working folder and points `LD_LIBRARY_PATH` etc. at bundled libraries; `starting_dir()` and `appimage_env_cleanup()` undo that. Start child processes through `run_with_timeout()` so they get the cleaned environment
- macOS apps opened from Finder get a minimal PATH; `extend_path()` adds the Homebrew/MacPorts folders so `git lfs` is found
- `cargo run --release` launches a GUI app — the process CWD may differ from your terminal
- Playwright's `webServer` config runs `serve` directly with `node`, from `tests/frontend/node_modules/serve/build/main.js`
- The `/` keyboard shortcut does **not** preventDefault when an input is focused (allows typing forward slashes in the repo path input)

## CI
- `.github/workflows/ci.yml` runs the Rust tests on Linux, Windows and macOS and the frontend tests on Linux, for pushes to `main` and pull requests. `release.yml` calls it before building.

## Releases
- The app version lives **only** in the root `Cargo.toml` (`[workspace.package]`). `src-tauri/Cargo.toml` uses `version.workspace = true`, and `tauri.conf.json` has no `version` field (Tauri 2 falls back to the Cargo.toml version — verified in tauri-utils source). Do not add version fields elsewhere.
- `scripts/release.sh <major|minor|patch|X.Y.Z|current>` bumps the version, refreshes `Cargo.lock` via `cargo update --workspace`, commits `Release vX.Y.Z`, tags, and pushes. The `vX.Y.Z` tag triggers `.github/workflows/release.yml`, which builds on Linux/Windows/macOS runners via the Tauri CLI (`npx @tauri-apps/cli@2 build --bundles ...`) and publishes the GitHub release with auto-generated notes. The builds only start once the test suites pass.
- `Cargo.lock` **is** tracked (the `*.lock` gitignore line has a `!/Cargo.lock` exception) so release builds are reproducible; CI builds with the lockfile committed. Do not re-ignore it.
- The Linux release job runs on `ubuntu-22.04` on purpose: its glibc sets the oldest distro the binaries run on. Do not switch it to `ubuntu-latest`.
- Release artifacts: Linux AppImage + deb + rpm + raw `tar.gz`; Windows NSIS installer + raw `zip`; macOS Apple-Silicon DMG (ad-hoc signed via `signingIdentity: "-"`, not notarized). Raw archives hold just the executable + `LICENSE` + `README.md`.
- The app icons are regular git files, not Git LFS objects, because every build needs them. `src-tauri/icons/icon.svg` is the source for every other icon file. If it changes, run `npx @tauri-apps/cli@2 icon src-tauri/icons/icon.svg -o <temp dir>` and copy back only the six existing files (`32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, `icon.icns`, `icon.ico`).
- Never run `scripts/release.sh` or push tags yourself — it commits AND pushes; the user runs it (or explicitly grants permission).
