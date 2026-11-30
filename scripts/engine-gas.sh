#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# M6 6.5: the gas table, PolicyEngineSol vs the Stylus engine (PROPOSALS P7), on a LOCAL Arbitrum
# Nitro dev node with throwaway keys made here and thrown away at the end. Deploys both engines and
# one guard per engine with the same rules (demo limits, BTC listed), then measures L2 gas with
# NodeInterface.gasEstimateComponents (read-only): every valid shared vector against each engine,
# and four proposals through each guard.
#   scripts/engine-gas.sh                  # print the table
#   scripts/engine-gas.sh --write-readme   # also replace the engine-gas block in README.md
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

new_wallet() { cast wallet new --json | python3 -c 'import json,sys; w=json.load(sys.stdin)[0]; print(w["address"], w["private_key"])'; }
read -r OWNER OWNER_KEY < <(new_wallet)
read -r AGENT _ < <(new_wallet)
read -r GUARDIAN _ < <(new_wallet)
printf '%s' "$OWNER_KEY" >"$TMP/key"

FUND_ADDRESS="$OWNER" "$ROOT/scripts/nitro-devnode.sh" start
as_owner=(--rpc-url "$RPC" --private-key "$OWNER_KEY")
# Options first: --constructor-args is variadic and would swallow anything after it.
create() { (cd "$ROOT/contracts" && forge create "${as_owner[@]}" --broadcast --json "$@" | python3 -c 'import json,sys; print(json.load(sys.stdin)["deployedTo"])'); }

SOL="$(create src/PolicyEngineSol.sol:PolicyEngineSol)"
(cd "$ROOT/stylus/policy-engine" && cargo stylus deploy -e "$RPC" --private-key-path "$TMP/key" --no-verify) >"$TMP/stylus.log" 2>&1 || {
  cat "$TMP/stylus.log" >&2
  exit 1
}
STYLUS="$(sed 's/\x1b\[[0-9;]*m//g' "$TMP/stylus.log" | grep -oiE 'deployed code at address: *0x[0-9a-fA-F]{40}' | grep -oE '0x[0-9a-fA-F]{40}' | tail -1)"

EXPIRES=$(($(date +%s) + 604800))
BTC="$(cast format-bytes32-string BTC)"
guard_with() {
  local engine="$1" guard venue
  guard="$(create src/ClawGuard.sol:ClawGuard --constructor-args "$OWNER" "$AGENT" "$GUARDIAN" "$engine" "(500000000,1200000000,10,3,$EXPIRES,300000000)")"
  venue="$(create src/MockPerpVenue.sol:MockPerpVenue --constructor-args "$guard")"
  cast send "${as_owner[@]}" "$guard" "setVenue(address)" "$venue" >/dev/null
  cast send "${as_owner[@]}" "$guard" "setMarket(bytes32,(bool,uint128))" "$BTC" "(true,1000000)" >/dev/null
  echo "$guard"
}
GUARD_SOL="$(guard_with "$SOL")"
GUARD_STYLUS="$(guard_with "$STYLUS")"

NITRO_TAG="$(grep -oE '# v[0-9][^ ]*' "$ROOT/scripts/nitro-devnode.sh" | head -1 | cut -c3-)"
CONTEXT="Nitro dev node $NITRO_TAG, cargo-stylus $(cargo stylus --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1), Stylus program not cached (the dev node has no CacheManager), $(date -u +%Y-%m-%d)."
npm --prefix "$ROOT/offchain" run --silent engine-gas -- --rpc "$RPC" --sol "$SOL" --stylus "$STYLUS" \
  --guard-sol "$GUARD_SOL" --guard-stylus "$GUARD_STYLUS" --agent "$AGENT" --context "$CONTEXT" "$@"
