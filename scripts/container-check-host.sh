#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" == "Darwin" ]]; then
  cat >&2 <<'MESSAGE'
Container execution is disabled on macOS: the amd64 Bun image crashes under Mac emulation.
Use `bun run serve` for local development. Run container checks on a native Linux amd64 host.
MESSAGE
  exit 1
fi
