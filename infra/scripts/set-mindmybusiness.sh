#!/usr/bin/env bash
# Type the MindMyBusiness orders address and push key into an infra/docker/.env file.
#
# Prompted rather than passed as arguments so the key never reaches your shell history. The key
# is not echoed back.
#
# Usage:
#   infra/scripts/set-mindmybusiness.sh                # the production stack on this VPS
#   infra/scripts/set-mindmybusiness.sh /path/to/.env  # a different one
#
# Unlike set-bobpay.sh this does not touch the dev stack: a test booking made there would land in
# the real books.
set -euo pipefail

TARGET="${1:-/srv/delicate-prod/infra/docker/.env}"
[[ -f "$TARGET" ]] || { echo "$TARGET does not exist; nothing to do." >&2; exit 1; }

echo "Will set MMB_ORDERS_URL and MMB_PUSH_KEY in $TARGET"
echo "Both are on the store page in MindMyBusiness."
echo
read -rp  "Orders address: " URL
read -rsp "Push key (hidden): " KEY; echo

[[ "$URL" == https://*/ingest/orders ]] || { echo "The address should start with https:// and end in /ingest/orders; nothing changed." >&2; exit 1; }
[[ "$KEY" == mmb_* ]] || { echo "The key should start with mmb_; nothing changed." >&2; exit 1; }

cp -p "$TARGET" "$TARGET.bak.$(date +%Y%m%d-%H%M%S)"
KEPT="$(grep -vE '^(MMB_ORDERS_URL|MMB_PUSH_KEY)=' "$TARGET" || true)"
# Written back into the same file, so its owner and permissions stay as they were.
printf '%s\nMMB_ORDERS_URL=%s\nMMB_PUSH_KEY=%s\n' "$KEPT" "$URL" "$KEY" > "$TARGET"

echo "Saved (key is ${#KEY} characters). Now restart that stack so it picks them up, e.g.:"
echo "  cd $(dirname "$TARGET") && docker compose --env-file .env -f compose.dev-host.yml -p delicate-prod up -d"
