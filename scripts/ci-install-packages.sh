#!/usr/bin/env bash
#
# Install apt packages on a CI runner: scripts/ci-install-packages.sh <package>...
#
# Package mirrors sometimes stop responding without closing the connection, so
# everything that uses the network gets a time limit and is retried. The actual
# installation is not limited, because interrupting dpkg can break the system.
#
set -euo pipefail

apt=(apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30)

download() {
  sudo timeout --kill-after=10 180 "${apt[@]}" update &&
    sudo timeout --kill-after=10 300 "${apt[@]}" install -y --download-only "$@"
}

for attempt in 1 2 3; do
  if download "$@"; then
    sudo "${apt[@]}" install -y "$@"
    exit
  fi
  echo "Downloading packages failed or timed out (attempt $attempt of 3)" >&2
  sleep "$((attempt * 5))"
done
exit 1
