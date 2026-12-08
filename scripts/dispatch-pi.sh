#!/usr/bin/env bash
# Step ⑥ native wrapper: invokes sibling compiled `themis` / `themis.exe` or source CLI via Bun.
set -euo pipefail

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)

for candidate in "$here/themis.exe" "$here/themis" "$here/../dist/themis.exe" "$here/../dist/themis"; do
  if [[ -f "$candidate" ]]; then
    exec "$candidate" "$@"
  fi
done

cli_main="$here/../ts/packages/cli/src/main.ts"
bunfig="$here/../ts/bunfig.toml"
if [[ -f "$cli_main" ]]; then
  if command -v bun >/dev/null 2>&1; then
    if [[ -f "$bunfig" ]]; then
      exec bun --no-env-file --config="$bunfig" run "$cli_main" "$@"
    fi
    exec bun --no-env-file run "$cli_main" "$@"
  fi
fi

if command -v themis >/dev/null 2>&1; then
  exec themis "$@"
fi
if command -v themis.exe >/dev/null 2>&1; then
  exec themis.exe "$@"
fi

echo 'ERROR: 找不到 themis 可执行程序或 bun + ts/packages/cli/src/main.ts' >&2
exit 2
