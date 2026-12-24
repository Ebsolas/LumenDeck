#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
# Use the "arch" podman toolbox when it is available, otherwise run tools directly.
if [ -z "${LUMENDECK_NO_PODMAN:-}" ] && command -v podman >/dev/null 2>&1 &&
  podman exec -w "$ROOT" arch true >/dev/null 2>&1; then
  ARCH=(podman exec -w "$ROOT" arch)
else
  ARCH=()
  cd "$ROOT"
fi

fail() {
  printf '%s\n' "$1"
  exit 1
}

run() {
  local out ec
  set +e
  out="$("${ARCH[@]}" "$@" 2>&1)"
  ec=$?
  set -e
  if [ "$ec" -ne 0 ]; then
    fail "$out"
  fi
}

run deno fmt --check .
run deno lint
run deno check src/plugin/main.ts src/shared/protocol.ts src/shared/commands.ts src/shared/config.ts src/shared/strip.ts src/shared/picker.ts src/shared/version.ts src/shared/png.ts src/plugin/bridge.ts src/plugin/ps-com.ts src/plugin/ps-com-script.ts src/plugin/manifest.ts src/profiles/build.ts scripts/build.ts scripts/generate_icons.ts scripts/icon_svgs.ts src/simulator/main.ts src/simulator/http.ts src/simulator/session.ts tests/protocol_test.ts tests/clamp_test.ts tests/commands_test.ts tests/net_auth_test.ts tests/bridge_test.ts tests/plugin_smoke_test.ts tests/profile_test.ts tests/ps_descriptors_test.ts tests/ps_com_test.ts tests/config_test.ts tests/manifest_test.ts tests/uxp_panel_test.ts tests/lr_init_test.ts tests/strip_test.ts tests/strip_input_test.ts tests/simulator_test.ts tests/app_switching_test.ts tests/dial_coalesce_test.ts tests/dial_busy_test.ts tests/picker_test.ts tests/picker_input_test.ts tests/icons_test.ts src/shared/leds.ts tests/leds_test.ts
run deno test -A --fail-fast tests/

set +e
lua_out="$(cd "$ROOT" && luajit tests/lua/run.lua 2>&1)"
lua_ec=$?
set -e
if [ "$lua_ec" -ne 0 ]; then
  fail "$lua_out"
fi

if command -v pwsh >/dev/null 2>&1; then
  set +e
  ps_out="$(pwsh -NoProfile -NonInteractive -File "$ROOT/tests/app_switching_test.ps1" 2>&1)"
  ps_ec=$?
  set -e
  if [ "$ps_ec" -ne 0 ]; then
    fail "$ps_out"
  fi
else
  printf 'app-switching tests: skipped (pwsh not on PATH)\n'
fi

printf 'verify: OK\n'
