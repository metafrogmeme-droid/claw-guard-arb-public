#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# M6 6.3: the differential test on a LOCAL Arbitrum Nitro dev node. Makes a throwaway key in memory
# (never written to the repo or printed), starts the dev node funding only that address, deploys
# PolicyEngineSol (forge create) and the Stylus engine (cargo stylus deploy), then sends every
# shared vector to both with eth_call (npm --prefix offchain run engine-diff). Exits non-zero on any
# difference. The node and the key are thrown away at the end.
#   scripts/engine-diff.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RPC="http://127.0.0.1:8547"
TMP="$(mktemp -d)"
cleanup() {
  "$ROOT/scripts/nitro-devnode.sh" stop || true
  rm -rf "$TMP"
}
trap cleanup EXIT

umask 077
cast wallet new --json >"$TMP/wallet.json"
KEY_FILE="$TMP/key"
python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[0]["private_key"], end="")' "$TMP/wallet.json" >"$KEY_FILE"
ADDR="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[0]["address"])' "$TMP/wallet.json")"
rm -f "$TMP/wallet.json"

FUND_ADDRESS="$ADDR" "$ROOT/scripts/nitro-devnode.sh" start

echo "deploying PolicyEngineSol"
SOL="$(cd "$ROOT/contracts" && forge create src/PolicyEngineSol.sol:PolicyEngineSol --rpc-url "$RPC" \
  --private-key "$(cat "$KEY_FILE")" --broadcast --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["deployedTo"])')"
echo "PolicyEngineSol at $SOL"

echo "deploying the Stylus engine"
(cd "$ROOT/stylus/policy-engine" && cargo stylus deploy -e "$RPC" --private-key-path "$KEY_FILE" --no-verify) >"$TMP/stylus-deploy.log" 2>&1 || {
  cat "$TMP/stylus-deploy.log" >&2
  exit 1
}
STYLUS="$(sed 's/\x1b\[[0-9;]*m//g' "$TMP/stylus-deploy.log" | grep -oiE 'deployed code at address: *0x[0-9a-fA-F]{40}' | grep -oE '0x[0-9a-fA-F]{40}' | tail -1)"
echo "Stylus engine at $STYLUS"

npm --prefix "$ROOT/offchain" run --silent engine-diff -- --sol "$SOL" --stylus "$STYLUS" --rpc "$RPC"
