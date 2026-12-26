#!/usr/bin/env bash
set -euo pipefail
umask 077

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
root="$(cd -- "$script_dir/.." && pwd -P)"
# cron has a minimal PATH; prefer the runtime selected by this checkout.
major="$(tr -d '[:space:]' < "$root/.nvmrc")"
nvm_root="${NVM_DIR:-$HOME/.nvm}"
candidates=("$nvm_root"/versions/node/v"$major".*/bin/node)
node_bin="$(printf '%s\n' "${candidates[@]}" | sort -V | tail -n 1)"
[[ -x "$node_bin" ]] || node_bin="$(command -v node || true)"
if [[ ! -x "$node_bin" ]] || [[ "$("$node_bin" -p 'process.versions.node.split(".")[0]')" != "$major" ]]; then
    echo "Backup refused: Node $major required in nvm or PATH." >&2
    exit 1
fi

# Keep the scheduled task and manual reruns from rotating the same set concurrently.
if [[ "$OSTYPE" == linux* ]]; then
    exec 9< "$script_dir/backup-longxiang.sh"
    flock -n 9 || { echo 'Unable to acquire the daily backup lock.' >&2; exit 1; }
fi
exec "$node_bin" "$script_dir/backup-longxiang.js" "$@"
