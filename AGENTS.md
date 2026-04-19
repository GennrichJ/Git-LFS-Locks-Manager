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
| All tests | Run both Rust and Playwright above |

## Frontend state flow
- `state.repoPath` stores user-selected repo path (set when user types path + Enter or clicks folder button)
- `tauriInvoke()` injects `repo_path` into every backend call when `state.repoPath` is set
- Backend fallback chain: `repo_path arg` → `SELECTED_REPO_PATH` static → `std::env::current_dir()`

## Linux dependencies
Requires: `libgtk-3-dev`, `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`
(See README for full install commands)

## Gotchas
- `cargo run --release` launches a GUI app — the process CWD may differ from your terminal
- Playwright tests use `npx serve` via the config's `webServer`; the `serve` binary is at `node_modules/serve/build/main.js`
- The `/` keyboard shortcut does **not** preventDefault when an input is focused (allows typing forward slashes in the repo path input)
