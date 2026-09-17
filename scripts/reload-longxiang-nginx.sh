#!/usr/bin/env bash
set -euo pipefail

# 此钩子只处理本站证书；其他证书续期不触发本站重载。
if [[ "${RENEWED_LINEAGE:-}" != /etc/letsencrypt/live/lxenelectric.com ]]; then
    exit 0
fi

/usr/sbin/nginx -t
/usr/bin/systemctl reload nginx
