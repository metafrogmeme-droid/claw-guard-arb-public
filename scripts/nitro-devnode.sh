#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# A local Arbitrum Nitro dev node (chain 412346) for `cargo stylus check` and the Stylus engine
# tests. Local only: http://127.0.0.1:8547, no public network. The image is pinned by digest.
#   scripts/nitro-devnode.sh start   # pull if needed, start, wait until it answers
#   scripts/nitro-devnode.sh stop
# FUND_ADDRESS=0x… funds that address at genesis (a throwaway key made at runtime by the caller), so
# no key is ever stored in this repository.
set -euo pipefail

IMAGE="offchainlabs/nitro-node@sha256:3fa7a9d87adf7cfe47c4db8a247e9dc8cac7482d85dd2ca00ea318d667db3a2d" # v3.12.2-5f02f3f-slim-amd64
NAME="claw-guard-nitro-dev"
RPC="http://127.0.0.1:8547"

case "${1:-}" in
  start)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    fund=()
    if [ -n "${FUND_ADDRESS:-}" ]; then fund=(--init.dev-init-address "$FUND_ADDRESS"); fi
    docker run -d --name "$NAME" --network host "$IMAGE" \
      --dev "${fund[@]}" --http.addr 127.0.0.1 --http.port 8547 --http.api=net,web3,eth,debug >/dev/null
    for _ in $(seq 1 60); do
      if curl -sf -m 2 -X POST -H 'content-type: application/json' \
        --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$RPC" >/dev/null; then
        echo "nitro dev node up at $RPC (chain 412346)"
        exit 0
      fi
      sleep 2
    done
    docker logs "$NAME" | tail -20 >&2
    echo "nitro dev node did not start" >&2
    exit 1
    ;;
  stop)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    ;;
  *)
    echo "usage: $0 start|stop" >&2
    exit 2
    ;;
esac
