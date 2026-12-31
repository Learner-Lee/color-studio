#!/usr/bin/env bash
set -euo pipefail

# Redeploy AI Color Grading Studio to https://web.alenli.cn/about/color-studio/
REMOTE="${DEPLOY_REMOTE:-root@100.127.72.36}"
REMOTE_DIR="${DEPLOY_REMOTE_DIR:-/var/www/color-studio}"
BASE_PATH="/about/color-studio/"

echo "==> Building production bundle for ${BASE_PATH}"
VITE_BASE_PATH="${BASE_PATH}" npm run build

echo "==> Uploading dist/ atomically to ${REMOTE}:${REMOTE_DIR}/"
COPYFILE_DISABLE=1 tar --exclude='.DS_Store' --exclude='._*' -czf - -C dist . | \
  ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 "${REMOTE}" \
  "rm -rf ${REMOTE_DIR}.tmp && mkdir -p ${REMOTE_DIR}.tmp /etc/nginx/snippets && tar -xzf - -C ${REMOTE_DIR}.tmp && rm -rf ${REMOTE_DIR} && mv ${REMOTE_DIR}.tmp ${REMOTE_DIR} && chown -R www-data:www-data ${REMOTE_DIR}"

echo "==> Syncing nginx snippet and reloading nginx"
ssh -o BatchMode=yes -o ConnectTimeout=10 "${REMOTE}" \
  "cat > /etc/nginx/snippets/color-studio.conf && nginx -t && systemctl reload nginx" \
  < deploy/blog-server/color-studio.conf

echo "==> Verifying live endpoint"
curl -fsSI "https://web.alenli.cn/about/color-studio/" | head -n 10
echo "Done: https://web.alenli.cn/about/color-studio/"
