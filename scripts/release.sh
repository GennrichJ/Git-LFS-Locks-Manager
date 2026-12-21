#!/usr/bin/env bash
#
# Cut a release of Git LFS Lock Manager.
#
# Usage:
#   scripts/release.sh current    Tag the version already declared in Cargo.toml
#                                 (for the very first release)
#   scripts/release.sh patch      Bump 1.2.3 -> 1.2.4, commit, tag and push
#   scripts/release.sh minor      Bump 1.2.3 -> 1.3.0, commit, tag and push
#   scripts/release.sh major      Bump 1.2.3 -> 2.0.0, commit, tag and push
#   scripts/release.sh 1.2.3      Release an explicit version
#
# The version's single source of truth is the root Cargo.toml
# ([workspace.package] version). src-tauri inherits it via
# `version.workspace = true`, and tauri.conf.json falls back to it.
#
# The pushed vX.Y.Z tag triggers .github/workflows/release.yml, which builds
# the Linux tarball and Windows zip and publishes the GitHub release.
#
set -euo pipefail

die() {
  printf 'release: error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat >&2 <<'EOF'
Usage: scripts/release.sh <current|major|minor|patch|X.Y.Z>

  current   Tag the version already declared in Cargo.toml (first release only)
  major     Bump 1.2.3 -> 2.0.0, commit, tag and push
  minor     Bump 1.2.3 -> 1.3.0, commit, tag and push
  patch     Bump 1.2.3 -> 1.2.4, commit, tag and push
  X.Y.Z     Release an explicit version
EOF
}

bump_kind=${1:-}
[[ -n $bump_kind ]] || { usage; exit 1; }

# Always operate from the repo root, however we were invoked.
cd "$(git rev-parse --show-toplevel)" || die "not inside a git repository"
[[ -f Cargo.toml ]] || die "Cargo.toml not found at the repo root"

# ---------------------------------------------------------------- pre-flight

[[ -z $(git status --porcelain) ]] || die "working tree is not clean — commit or stash first"

branch=$(git branch --show-current)
[[ $branch == main ]] || die "releases are cut from 'main' (you are on '$branch')"

git fetch origin main --quiet || die "could not fetch origin/main — check your network"
[[ $(git rev-parse HEAD) == "$(git rev-parse origin/main)" ]] || \
  die "HEAD is not in sync with origin/main — push or pull first"

if git check-ignore -q Cargo.lock; then
  die "Cargo.lock is gitignored — it must be tracked for reproducible release builds (see .gitignore)"
fi

# --------------------------------------------------------------- new version

current_version=$(sed -n 's/^version = "\([^"]*\)"$/\1/p' Cargo.toml)
if [[ -z $current_version || $(printf '%s\n' "$current_version" | wc -l) -ne 1 ]]; then
  die "expected exactly one 'version = \"X.Y.Z\"' line in Cargo.toml"
fi
[[ $current_version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || \
  die "current version '$current_version' is not MAJOR.MINOR.PATCH"

if [[ $bump_kind == current ]]; then
  new_version=$current_version
elif [[ $bump_kind =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  new_version=$bump_kind
else
  IFS='.' read -r major minor patch <<<"$current_version"
  case $bump_kind in
    major) major=$((major + 1)); minor=0; patch=0 ;;
    minor) minor=$((minor + 1)); patch=0 ;;
    patch) patch=$((patch + 1)) ;;
    *) usage; die "unknown version spec: '$bump_kind'" ;;
  esac
  new_version="$major.$minor.$patch"
fi

tag="v$new_version"

if [[ $bump_kind != current && $new_version == "$current_version" ]]; then
  die "version is already $current_version — use 'current' to tag it, or pick a higher version"
fi

if git rev-parse -q --verify "refs/tags/$tag" > /dev/null 2>&1; then
  die "tag $tag already exists"
fi

# ------------------------------------------------------------------- release

if [[ $bump_kind == current ]]; then
  echo "==> Tagging current version $current_version as $tag"
else
  echo "==> Bumping version $current_version -> $new_version"
  sed -i "s/^version = \"$current_version\"$/version = \"$new_version\"/" Cargo.toml
  # Refresh Cargo.lock for the new version without touching any dependencies.
  if ! cargo update --workspace --quiet; then
    git checkout -- Cargo.toml
    die "cargo update --workspace failed — Cargo.toml rolled back"
  fi
  git add Cargo.toml Cargo.lock
  git commit --quiet -m "Release $tag"
fi

git tag --annotate "$tag" -m "Git LFS Lock Manager $tag"

if [[ $bump_kind == current ]]; then
  git push origin "$tag"
else
  git push --atomic origin main "$tag"
fi

web_url=$(git remote get-url origin | sed -e 's#^git@github\.com:#https://github.com/#' -e 's#\.git$##')
echo "==> Pushed $tag."
echo "    GitHub Actions is building the Linux tarball and Windows zip:"
echo "    $web_url/actions"
echo "    The release will appear at $web_url/releases when it completes."
