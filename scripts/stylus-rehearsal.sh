#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# M6 6.4 rehearsal: every step of `make stylus-sepolia` on a LOCAL Arbitrum Nitro dev node (chain
# 412346), with throwaway keys made here and thrown away at the end. Nothing touches Arbitrum Sepolia.
#   1. deploy a guard like guard B (PolicyEngineSol, ClawGuard with the demo limits, venue, BTC listed);
#   2. stylus-sepolia --check, then --deploy (Stylus engine + all shared vectors against the guard's
#      PolicyEngineSol);
#   3. --set-engine is refused while USE_STYLUS_ENGINE is false; with true, guard B switches;
#   4. the agent proposes through the guard, now decided by the Stylus engine: one allowed, one blocked;
#   5. --revert-engine puts PolicyEngineSol back;
#   6. --gas measures both engines read-only; --cache-bid stops because a dev node has no CacheManager.
# Ends with "REHEARSAL OK" and exits non-zero on any mismatch.
#   scripts/stylus-rehearsal.sh      # needs Docker, Foundry, Rust and cargo-stylus 0.10.10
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
read -r AGENT AGENT_KEY < <(new_wallet)
read -r GUARDIAN GUARDIAN_KEY < <(new_wallet)
ENV_FILE="$TMP/.env"
cat >"$ENV_FILE" <<EOF
OWNER_ADDRESS=$OWNER
OWNER_PRIVATE_KEY=$OWNER_KEY
AGENT_ADDRESS=$AGENT
AGENT_PRIVATE_KEY=$AGENT_KEY
GUARDIAN_ADDRESS=$GUARDIAN
GUARDIAN_PRIVATE_KEY=$GUARDIAN_KEY
USE_STYLUS_ENGINE=false
EOF
GUARD_FILE="$TMP/guard-b.json"
RECORD_FILE="$TMP/stylus.json"

FUND_ADDRESS="$OWNER" "$ROOT/scripts/nitro-devnode.sh" start
as_owner=(--rpc-url "$RPC" --private-key "$OWNER_KEY")
cast send "${as_owner[@]}" "$AGENT" --value 0.01ether >/dev/null

echo "== 1. a guard like guard B (PolicyEngineSol, demo limits, BTC listed)"
# Options first: --constructor-args is variadic and would swallow anything after it.
create() { (cd "$ROOT/contracts" && forge create "${as_owner[@]}" --broadcast --json "$@" | python3 -c 'import json,sys; print(json.load(sys.stdin)["deployedTo"])'); }
SOL="$(create src/PolicyEngineSol.sol:PolicyEngineSol)"
EXPIRES=$(($(date +%s) + 604800))
GUARD="$(create src/ClawGuard.sol:ClawGuard --constructor-args "$OWNER" "$AGENT" "$GUARDIAN" "$SOL" "(500000000,1200000000,10,3,$EXPIRES,300000000)")"
VENUE="$(create src/MockPerpVenue.sol:MockPerpVenue --constructor-args "$GUARD")"
BTC="$(cast format-bytes32-string BTC)"
cast send "${as_owner[@]}" "$GUARD" "setVenue(address)" "$VENUE" >/dev/null
cast send "${as_owner[@]}" "$GUARD" "setMarket(bytes32,(bool,uint128))" "$BTC" "(true,1000000)" >/dev/null
printf '{"chainId":412346,"owner":"%s","engine":"%s","guard":"%s","venue":"%s"}\n' "$OWNER" "$SOL" "$GUARD" "$VENUE" >"$GUARD_FILE"
echo "guard $GUARD, PolicyEngineSol $SOL"

cg() { npm --prefix "$ROOT/offchain" run --silent stylus-sepolia -- --local-nitro --guard-file "$GUARD_FILE" --record-file "$RECORD_FILE" --env-path "$ENV_FILE" "$@"; }
echo "== 2. --check, then --deploy"
cg --check | grep -E "chain|guard B|stylus-sepolia --check|contract size"
cg --deploy | grep -E "Stylus engine|engine-diff|wrote"
STYLUS="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["engine"])' "$RECORD_FILE")"

echo "== 3. --set-engine: refused while USE_STYLUS_ENGINE=false, then switched"
if out="$(cg --set-engine 2>&1)"; then
  echo "expected a refusal, got: $out" >&2
  exit 1
fi
echo "$out" | grep -o "ERR_NOT_READY: USE_STYLUS_ENGINE is not true.*"
sed -i.bak 's/^USE_STYLUS_ENGINE=false$/USE_STYLUS_ENGINE=true/' "$ENV_FILE"
cg --set-engine | grep -E "engine-diff|now uses"
[ "$(cast call "$GUARD" "engine()(address)" --rpc-url "$RPC")" = "$STYLUS" ] || { echo "guard engine is not the Stylus engine" >&2; exit 1; }

echo "== 4. the agent proposes; the Stylus engine decides"
as_agent=(--rpc-url "$RPC" --private-key "$AGENT_KEY")
ORDER_SIG="proposeOrder((bytes32,bool,uint128,uint128,uint8,bool))"
cast send "${as_agent[@]}" "$GUARD" "$ORDER_SIG" "($BTC,true,500000,50000000000,1,false)" >/dev/null  # 0.005 BTC at 50000: 250 quote units
cast send "${as_agent[@]}" "$GUARD" "$ORDER_SIG" "($BTC,true,500000,50000000000,50,false)" >/dev/null # 50x leverage
TODAY="$(cast call "$GUARD" "today()(uint128,uint32)" --rpc-url "$RPC" | tr '\n' ' ')"
NEXT="$(cast call "$GUARD" "nextId()(uint256)" --rpc-url "$RPC")"
echo "receipts written: $NEXT; today (spent, count): $TODAY"
[ "$NEXT" = "2" ] && [[ "$TODAY" == "250000000 [2.5e8] 1 " ]] || { echo "expected 2 receipts, 1 allowed (250 quote units), 1 blocked" >&2; exit 1; }

echo "== 5. --revert-engine"
cg --revert-engine | grep -E "now uses"
[ "$(cast call "$GUARD" "engine()(address)" --rpc-url "$RPC")" = "$SOL" ] || { echo "guard engine is not PolicyEngineSol again" >&2; exit 1; }
echo "== 6. --gas (read-only), and --cache-bid refused on a node without a CacheManager"
cg --gas | grep -E "mean over all|not cached"
if out="$(cg --cache-bid 2>&1)"; then
  echo "expected a refusal, got: $out" >&2
  exit 1
fi
echo "$out" | grep -o "ERR_NOT_READY: this chain has no Stylus CacheManager.*"
echo "REHEARSAL OK (Stylus engine deployed, 251 vectors identical, switch refused with the flag off, switched with it on, 1 allowed + 1 blocked through the Stylus engine, reverted, gas measured, cache bid refused without a CacheManager)"
