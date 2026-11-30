# Claw Guard on Arbitrum: developer commands. Test networks only.
# `make help` lists the targets. CI runs the same commands (.github/workflows/ci.yml).
SHELL := /bin/bash
.DEFAULT_GOAL := help
GITLEAKS ?= gitleaks
# Fuzz and invariant gas averages vary between environments; the snapshot tracks unit tests only.
SNAPSHOT_FILTER := --no-match-test "^(testFuzz|invariant)"

.PHONY: help install hooks build abi coverage demo slither snapshot test test-contracts test-offchain lint copy-lint gitleaks keys demo-sepolia verify-sepolia redeploy-sepolia stylus-sepolia demo-mainnet verify-mainnet pause-mainnet ci

help:
	@echo "install         submodules + npm ci (offchain, web)"
	@echo "hooks           enable the pre-commit hook (gitleaks, .env refusal, copy-lint)"
	@echo "build           forge build + web build"
	@echo "test            forge tests + offchain vitest"
	@echo "abi             regenerate offchain/src/sdk/abi.ts from the Foundry build"
	@echo "coverage        forge coverage + gate: 90% of lines and branches in contracts/src"
	@echo "snapshot        regenerate contracts/.gas-snapshot (unit tests only)"
	@echo "lint            forge fmt --check, forge lint, eslint, tsc"
	@echo "slither         static analysis of contracts/src and contracts/script (pip install slither-analyzer==0.11.6)"
	@echo "copy-lint       user-facing copy rules (CLAUDE.md section 5)"
	@echo "gitleaks        history scan + rules self-test"
	@echo "demo            the whole story on a local anvil node (no .env needed), ends with DEMO OK"
	@echo "keys            test keys into .env (ARGS='--network anvil', '--role agent --force', ...)"
	@echo "demo-sepolia    the same story on Arbitrum Sepolia with the .env test keys (M4); ARGS='--check' sends nothing"
	@echo "verify-sepolia  publish contract sources for the demo-sepolia deployment (Arbiscan with ARBISCAN_API_KEY, else Sourcify)"
	@echo "redeploy-sepolia fresh guards A, B, C (U11) and ownership step 1 to ARGS='--new-owner 0x…'; operator computer only"
	@echo "stylus-sepolia  the Stylus engine on Arbitrum Sepolia (M6 6.4, 6.6): ARGS='--check' (default) | '--deploy' | '--set-engine' | '--revert-engine' | '--cache-bid' | '--gas [--write-readme]'"
	@echo "demo-mainnet    Arbitrum One demo (M8): checks only; ARGS='--run' deploys and runs it. Owner's operator computer, MAINNET_GO=yes, never CI"
	@echo "verify-mainnet  publish the Arbitrum One contract sources (M8; Arbiscan with ARBISCAN_API_KEY, else Sourcify); never CI"
	@echo "pause-mainnet   the guardian pauses the Arbitrum One guard right after the demo (M8): MAINNET_GO=yes, operator computer only, never CI"
	@echo "ci              everything CI runs, locally"

install:
	git submodule update --init
	npm --prefix offchain ci --no-audit --no-fund
	npm --prefix web ci --no-audit --no-fund

hooks:
	git config core.hooksPath .githooks
	@echo "pre-commit hook enabled (.githooks/pre-commit)"

build:
	cd contracts && forge build --sizes --deny warnings
	npm --prefix web run build

test: test-contracts test-offchain

test-contracts:
	cd contracts && forge test -vv && forge snapshot --check $(SNAPSHOT_FILTER)

test-offchain:
	npm --prefix offchain test

lint:
	cd contracts && forge fmt --check && forge lint
	npm --prefix offchain run lint
	npm --prefix offchain run typecheck
	npm --prefix web run typecheck

copy-lint:
	node scripts/copy-lint.mjs

gitleaks:
	$(GITLEAKS) git --config .gitleaks.toml --redact --no-banner .
	GITLEAKS=$(GITLEAKS) bash scripts/gitleaks-selftest.sh

abi:
	cd contracts && forge build
	node scripts/gen-abi.mjs

coverage:
	cd contracts && forge coverage --report summary --report lcov --no-match-coverage "(test|script|lib)/"
	node scripts/coverage-gate.mjs contracts/lcov.info 90 90

slither:
	cd contracts && slither . --config-file slither.config.json

snapshot:
	cd contracts && forge snapshot $(SNAPSHOT_FILTER)

demo:
	cd contracts && forge build
	npm --prefix offchain run --silent demo

keys:
	npm --prefix offchain run --silent cg-keys -- $(ARGS)

# Arbitrum Sepolia (M4). Test keys from `make keys`; never run by CI (CI is offline only).
demo-sepolia:
	@if [ -n "$$CI" ]; then echo "ERR_CI_REFUSED: CI never runs the Arbitrum Sepolia demo" >&2; exit 1; fi
	cd contracts && forge build
	npm --prefix offchain run --silent demo-sepolia -- $(ARGS)

verify-sepolia:
	@if [ -n "$$CI" ]; then echo "ERR_CI_REFUSED: CI never runs verification" >&2; exit 1; fi
	cd contracts && forge build
	npm --prefix offchain run --silent verify-sepolia -- $(ARGS)

# U11: fresh guards A, B and C with the hardened ClawGuard, then ownership step 1 to the owner's own
# wallet. Operator computer only, test keys from .env; never CI. ARGS='--new-owner 0x… [--check]'.
redeploy-sepolia:
	@if [ -n "$$CI" ]; then echo "ERR_CI_REFUSED: CI never runs a Sepolia redeploy" >&2; exit 1; fi
	cd contracts && forge build
	npm --prefix offchain run --silent redeploy-sepolia -- $(ARGS)

# M6 6.4: the Stylus engine on Arbitrum Sepolia, from the operator computer only. --set-engine needs
# USE_STYLUS_ENGINE=true in .env and touches guard B only. Rehearsal on a local node: scripts/stylus-rehearsal.sh
stylus-sepolia:
	@if [ -n "$$CI" ]; then echo "ERR_CI_REFUSED: CI never deploys or switches an engine" >&2; exit 1; fi
	npm --prefix offchain run --silent stylus-sepolia -- $(ARGS)

# Arbitrum One (M8). Only the owner runs this, on his operator computer (docs/VERIFY.md).
# M1: offline preflight only; it stops with ERR_NOT_READY and sends nothing.
demo-mainnet:
	@if [ -n "$$CI" ]; then echo "ERR_MAINNET_REFUSED: CI never runs mainnet" >&2; exit 1; fi
	@if [ -e contracts/.env ]; then echo "ERR_ENV_FILE: contracts/.env exists; forge reads it by itself (runbook review MR1). Move it into the repo root .env." >&2; exit 1; fi
	cd contracts && forge build
	npm --prefix offchain run --silent demo-mainnet -- $(ARGS)

verify-mainnet:
	@if [ -n "$$CI" ]; then echo "ERR_MAINNET_REFUSED: CI never runs mainnet" >&2; exit 1; fi
	cd contracts && forge build
	npm --prefix offchain run --silent verify-mainnet -- $(ARGS)

pause-mainnet:
	@if [ -n "$$CI" ]; then echo "ERR_MAINNET_REFUSED: CI never runs mainnet" >&2; exit 1; fi
	@if [ -e contracts/.env ]; then echo "ERR_ENV_FILE: contracts/.env exists; forge reads it by itself (runbook review MR1). Move it into the repo root .env." >&2; exit 1; fi
	npm --prefix offchain run --silent pause-mainnet -- $(ARGS)

ci: lint build test coverage slither copy-lint gitleaks
