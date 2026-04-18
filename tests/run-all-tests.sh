#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

echo "═══════════════════════════════════════"
echo " Git LFS Lock Manager - Test Suite"
echo "═══════════════════════════════════════"
echo ""

# ─── Rust Unit Tests ─────────────────────────────────────────────
echo "→ Running Rust unit tests..."
cd "$REPO_ROOT/src-tauri"
cargo test --lib --quiet
echo "  ✓ Rust tests passed"
echo ""

# ─── Playwright UI Tests ─────────────────────────────────────────
echo "→ Installing Playwright dependencies..."
cd "$SCRIPT_DIR/frontend"
npm install --silent 2>&1 | tail -3

echo "→ Installing Playwright browsers..."
npx playwright install --with-deps chromium 2>&1 | tail -5

echo "→ Running Playwright UI tests..."
npx playwright test 2>&1
echo "  ✓ Playwright tests passed"
echo ""

echo "═══════════════════════════════════════"
echo " All tests passed!"
echo "═══════════════════════════════════════"
