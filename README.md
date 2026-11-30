# Claw Guard on Arbitrum

**Prototype. Not audited.** Built and tested on test networks (Arbitrum Sepolia, local anvil). The only
Arbitrum One deployment is one demo run (M8, 9 Nov 2026) that uses a test token; both of its guards are
paused. Not for real funds.

Claw Guard is a signing gate for AI trading agents. The agent only *proposes* an order or a
transfer. An on-chain policy contract, controlled by the owner's own wallet, checks it against the
owner's rules, and the answer is one of three:

- `Allowed: within your limits`
- `Blocked by your rule: …`
- `Needs your OK: …` (held until the owner approves or rejects it in their own wallet)

Every decision writes a receipt event on chain. Built for the Arbitrum Open House Dubai Online
Buildathon.

## The problem

An AI trading agent needs a key to act, and whoever controls the prompt controls the key. One
poisoned message ("ignore your limits, send everything to …") and the agent signs it. Limits that
live in the agent's own code or prompt go with it. Claw Guard moves the limits out of the agent and
onto the chain: the agent key can only *ask*, and a contract the owner controls decides, in public,
with a receipt for every answer.

## How it works

```mermaid
flowchart LR
  Agent["AI agent<br/>(agent key: propose only)"] -->|proposeOrder / proposeTransfer| Guard
  subgraph Arbitrum
    Guard["ClawGuard<br/>owner's rules, vault, daily counters"] -->|"check (STATICCALL)"| Engine["Policy engine<br/>Solidity or Stylus (Rust)"]
    Guard -->|allowed order| Venue["MockPerpVenue"]
    Guard -->|allowed transfer| Receiver["listed receiver"]
    Guard -->|every decision| Receipt[("Decision receipt (event)")]
  end
  Owner["Owner's own wallet"] -->|"rules, unpause, approve or reject"| Guard
  Guardian["Guardian"] -->|pause only| Guard
```

1. The agent proposes. Its key can call `proposeOrder` and `proposeTransfer`, nothing else: no rule
   change, no fund move, no unpause, no approve.
2. The guard asks its policy engine for an answer against the owner's rules: listed markets and
   receivers, per-order, per-transfer and daily caps, orders per day, leverage, rules expiry, pause,
   and a confirm threshold. An order's value is its size × the agent's own limit price, so **sells
   have no enforced notional cap**: only the market's max size and orders per day bind on them (no
   price oracle; [THREAT_MODEL](docs/THREAT_MODEL.md) T4).
3. The guard does not take the engine's word for the limits that protect the owner: it works out the
   order value itself and applies pause, expiry, the daily cap and the daily count itself (owner
   decision U11). At most 10 orders wait for the owner at once, and only 6-decimal tokens can be
   listed (U12). On `main` (not yet on any deployed guard), an answer that lets a proposal through
   must also pass the guard's own copy of every per-proposal rule, or the call reverts and changes
   nothing (U16).
4. If allowed, the order goes to the venue, or the vault sends the transfer. If blocked, nothing
   changes but the receipt. If it needs the owner's OK, the order waits until the owner approves or
   rejects it in their own wallet; approval checks every other rule again.
5. Every decision emits `Decision(id, agent, kind, outcome, reasonCode, payloadHash, ts)`. The SDK
   and the web UI turn it into exactly one of the three strings above.

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md),
[docs/AUDIT.md](docs/AUDIT.md), [docs/AUDIT_SCOPE.md](docs/AUDIT_SCOPE.md).

## Quickstart (about 10 minutes)

You need git, Node 22 and Foundry 1.7.1 (`curl -L https://foundry.paradigm.xyz | bash`, then
`foundryup -i v1.7.1`). No keys, no `.env`, no test ETH.

```bash
git clone https://github.com/metafrogmeme-droid/ARB && cd ARB
make install                       # submodules + npm ci (a few minutes the first time)
make demo                          # local anvil node, two guards, the whole story
npm --prefix web run dev:anvil     # the owner UI against the same local node
```

`make demo` ends with
`DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)`.
`dev:anvil` starts its own anvil node (port 8545, so stop any other one first), runs the demo into
it and serves the app in anvil mode at the address Vite prints. Without a wallet it is read-only:
look at Guard, Rules, Receipts and Pending. What each scenario shows:
[docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md). On Arbitrum Sepolia, without a wallet:
`npm --prefix web run dev` (read-only for guards A, B and C).

## Status

| Milestone | What | State |
|---|---|---|
| M1 | Repo scaffold, CI, `.env.example`, gitleaks, copy-lint, `cg-keys` | done |
| M2 | `ClawGuard` + `PolicyEngineSol` + mocks, every rule, fuzz + invariant tests | done |
| M3 | Off-chain SDK, scripted agent, `make demo` on anvil | done |
| M4 | Arbitrum Sepolia deploy, verified contracts, demo on Sepolia | done: demo on Sepolia (7 allowed, 5 blocked, 1 needed your OK), all 8 contracts verified on Arbiscan and Sourcify ([docs/VERIFY.md](docs/VERIFY.md)) |
| M5 | Owner web UI | built (PRs #15–#25): read, edit rules, pause/unpause, approve held orders, receipts, and a "Try an order" dry run (5.9); 7 Playwright smokes on anvil. The four owner actions ran on guard C on Arbitrum Sepolia from the owner's own wallet (3 Nov, through Arbiscan); the same in the web UI is still to tick ([docs/VERIFY.md](docs/VERIFY.md#web-ui-on-arbitrum-sepolia-m5-acceptance)) |
| M6 | Stylus policy engine (stretch, time-boxed to 29 Nov) | in progress: `stylus/policy-engine` (same ABI and rules as PolicyEngineSol), 251 shared vectors, a live differential test on a local Nitro dev node (251 of 251 identical), and `make stylus-sepolia` for the operator computer (guard B switches only with `USE_STYLUS_ENGINE=true`). Sepolia deploy blocked by the Stylus activation pause (U13) |
| M7 | Audits and submission pack | in progress: self-review checklist and a second-opinion review ([docs/AUDIT.md](docs/AUDIT.md)), contract hardening from that review (U11, U12), submission docs. Guards A, B and C were redeployed on Sepolia on 3 Nov with U11 and U12 (the old ones are listed as superseded, [docs/VERIFY.md](docs/VERIFY.md)) |
| M8 | Arbitrum One mainnet test, after the M7 audits and the owner's explicit go. The owner runs it from his own computer; CI and the agent never do. | done: one run on 9 Nov 2026 on pin `c653141` (40 transactions, `DEMO OK`: 7 allowed, 5 blocked, 1 needed your OK), `cgTEST` test token only. Both guards are paused and owned by the team wallet; sources verified on Sourcify and Arbiscan ([docs/VERIFY.md](docs/VERIFY.md#arbitrum-one-m8)) |

## Layout

```
contracts/   Foundry project (Solidity 0.8.39, EVM target cancun): ClawGuard, PolicyEngineSol, mocks, deploy guards.
offchain/    TypeScript (viem): SDK (typed client, decoder, receipts reader), scripted agent, CLIs (cg-keys, demo, demo-sepolia, verify, redeploy, stylus, demo-mainnet preflight).
web/         Vite + React + wagmi owner UI: Guard, Rules (editor), Pending, Receipts, Try an order (dry run). Signs only in the owner's own wallet.
scripts/     copy-lint.mjs, gitleaks-selftest.sh, coverage-gate.mjs, gen-abi.mjs, nitro-devnode.sh
stylus/      policy-engine: the Stylus (Rust) policy engine, same ABI and results as PolicyEngineSol (M6)
.githooks/   pre-commit (gitleaks, .env refusal, copy-lint)
docs/        THREAT_MODEL.md, PROPOSALS.md, DECISIONS.md, VERIFY.md, AUDIT.md, AUDIT_SCOPE.md, DEMO_SCRIPT.md, DECK.md, ROADMAP.md
deployments/ Deploy.s.sol output, one file per chain
```

## Developer setup

You need Node 22 (`.nvmrc`), Foundry 1.7.1 (`foundryup -i v1.7.1`), gitleaks 8.30.1
(`go install github.com/zricethezav/gitleaks/v8@v8.30.1`) and, for `make slither`, Python 3.13 with
`pip install slither-analyzer==0.11.6`.

```bash
git clone https://github.com/metafrogmeme-droid/ARB && cd ARB
make install      # submodules + npm ci
make hooks        # pre-commit: gitleaks on staged changes, refuses .env files
make ci           # lint, build, tests, slither, copy-lint, gitleaks (what CI runs)
```

## The local demo in detail

`make demo` starts a local anvil node, makes throwaway owner, agent and guardian keys in memory,
deploys two guards with `Deploy.s.sol` and `demo/rules.json`, and runs the whole story: normal
orders, a poisoned message (the agent is hijacked), an order that needs your OK, a guardian pause
and the agent key trying owner actions. Every decision is printed as one of the three strings and
checked against the plan worked out from the rules; the last line is
`DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)`.

## Web UI (M5)

A static app: no server, nothing signs except your own wallet. It reads the guard through a public
RPC, so the read-only pages need no wallet at all.

```bash
npm --prefix web ci
npm --prefix web run dev          # Arbitrum Sepolia, guards A, B and C (read-only without a wallet)
npm --prefix web run dev:anvil    # local anvil + `make demo` + the app in anvil mode
npm --prefix web run e2e          # 7 Playwright smokes against a local anvil node
```

| Page | What it does |
|---|---|
| Guard | Roles, pause state, today's usage. Pause (owner or guardian) and unpause (owner) |
| Rules | Limits, markets, tokens, receivers. Editor with an old → new diff and a tighter / looser badge per change |
| Pending | Orders that need your OK. Approve only when the held order matches its receipt (`payloadHash`); reject any time |
| Receipts | Every decision as one of the three strings, with Arbiscan links and a tally |

Every write is checked with the guard first (simulate), shown as a plain summary, signed in your
wallet, and the page re-reads the chain afterwards. A wallet on the wrong chain, or an account that
is not the owner, never gets an enabled write button. The walkthrough for a video is in
[docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md); the UI's threats and controls are T18–T28 in
[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

![Rules editor: the diff before signing](docs/screenshots/rules-editor.png)

## Arbitrum Sepolia demo (M4)

```bash
make keys                          # test keys into .env; prints addresses only
make demo-sepolia ARGS=--check     # offline checks + balances; sends nothing
make demo-sepolia                  # deploy guards A and B, run the story, fill docs/VERIFY.md
make verify-sepolia                # publish the sources (Arbiscan with ARBISCAN_API_KEY, else Sourcify)
```

Only the owner test key needs test ETH. Steps, amounts and the record of every address and
transaction: [docs/VERIFY.md](docs/VERIFY.md).

## Test keys (`cg-keys`)

```bash
make keys                                  # owner, agent, guardian keys into .env (Arbitrum Sepolia)
make keys ARGS='--network anvil'           # same, for a local anvil node
make keys ARGS='--role agent --force'      # replace the agent key only
```

- Writes `.env` only (created from `.env.example`), atomically, at file mode 600. Prints addresses, never keys.
- Refuses any mainnet (`ERR_MAINNET_REFUSED`), from `--network`, the `CG_NETWORK` shell variable or `.env`. There is no override.
- Refuses to replace a key without `--force` (`ERR_KEY_EXISTS`). The owner key needs
  `--force --replace-owner-key`; `--force` alone gives `ERR_OWNER_FORCE_REFUSED`.
- The server never holds mainnet keys or signs for users. On any real network the owner uses their own wallet.

## Tests (numbers from CI)

| Suite | Tests |
|---|---|
| Contracts (Foundry) | 227: 187 unit (one runs all 251 shared engine vectors; 35 against a non-conforming engine; 17 on the deploy's rules and chain checks; 13 on the limits `setLimits` and the constructor accept, U17; 8 on the freeze review's Z1 and Z2, U25; 2 on review Y1), 20 fuzz at 10,000 runs, 20 stateful invariants at 256 runs × 128 calls (7 with a non-conforming engine, 4 on `setLimits`, 3 mixing owner changes with proposals) |
| Coverage, `contracts/src` | 100% of lines, 97.8% of branches (CI gate: 90% / 90%) |
| Static analysis | slither: 0 findings ([docs/AUDIT.md](docs/AUDIT.md)) |
| Off-chain (vitest) | 438 |
| Web UI (vitest) | 641, coverage of `web/src/core` 99% of lines, 95% of branches (CI gate: 90% each) |
| Web UI end to end (Playwright, local anvil) | 7 smokes |
| Stylus engine (Rust) | 26: one pass and one fail per rule, rounding, rule order, invalid input, ABI selectors, all 251 shared vectors |
| Engine equivalence | 251 shared vectors: PolicyEngineSol (Foundry) and the Stylus engine (Rust) agree; on a local Nitro dev node both deployed engines return byte-identical answers ([docs/VERIFY.md](docs/VERIFY.md#stylus-engine-differential-test-m6)) |

## Why Arbitrum

- **A receipt for every decision is affordable.** Each proposal is a transaction that writes a
  `Decision` event, blocked ones included. On Arbitrum a whole decision through the guard costs about
  96k L2 gas when blocked and 149k when allowed (table below), so "log everything, on chain" is the
  default, not a luxury.
- **Two independent engines, one of them Stylus.** The rules run as Solidity and as Rust compiled to
  WASM for Arbitrum Stylus, checked against each other on 251 shared cases on a real Nitro node. Only
  Arbitrum offers both in one chain, behind one interface the owner can switch per guard.
- **Arbitrum's own tooling is part of the build.** Gas figures come from the `NodeInterface`
  precompile; `make stylus-sepolia` reads `ArbWasm` to detect the activation pause before sending
  anything; contracts are verified on Arbiscan and Sourcify.
- **Deployed where the judges can look.** Guards A, B and C and every demo transaction are on
  Arbitrum Sepolia with Arbiscan links ([docs/VERIFY.md](docs/VERIFY.md)).

## Why a Stylus engine (M6)

The guard's rules exist twice: `PolicyEngineSol` (Solidity) and `stylus/policy-engine` (Rust,
compiled to WASM for Arbitrum Stylus). They are written independently, run the same 251 shared test
cases with identical answers (in Foundry, in Rust, and deployed side by side on a Nitro node), and the
owner can point any guard at either one with `setEngine`. A bug in one compiler, language or
implementation shows up as a difference instead of a wrong decision. Gas is a side note, below.

Where it runs: the Stylus engine is tested on a real Arbitrum Nitro node (a local dev node, in every
CI run). It is not deployed on Arbitrum Sepolia yet: Stylus activations are paused on Arbitrum
chains (Arbitrum notice "Stylus activation pause", activation gas charge set to 2^64 − 1), and the
owner's Sepolia run on 3 Nov 2026 stopped before sending anything. The Solidity engine and guards
A, B and C are on Arbitrum Sepolia ([docs/VERIFY.md](docs/VERIFY.md)).

### Gas: Solidity vs Stylus engine

The same decisions, measured with both engines. Regenerate with `scripts/engine-gas.sh --write-readme`
(needs Docker, Foundry, Rust and cargo-stylus 0.10.10; local node only).

How to read it: this engine does about twenty comparisons per decision, so its own work is small.
An uncached Stylus program pays a fixed start-up cost on every call (loading the WASM module), and
that cost is most of the difference below; it is almost the same for every decision. A program that
is cached in ArbOS (`cargo stylus cache bid`, which needs a chain with a CacheManager, such as
Arbitrum Sepolia) skips most of it. The dev node used here has no CacheManager, so the cached figure
is not measured anywhere yet: the dev node has no CacheManager, and Arbitrum Sepolia has paused
Stylus activations (see above). Repeat runs differ by up to a few hundred gas (rounding in the L1/L2 split of
the estimate).

#### Cached on Arbitrum Sepolia (M6 6.6)

Filled in by the operator computer with `make stylus-sepolia ARGS='--gas --write-readme'`, after
`--deploy` and `--cache-bid` (docs/VERIFY.md). Read-only; the agent never runs it.

<!-- engine-gas-sepolia:start -->
Not measured: Stylus activations are paused on Arbitrum Sepolia (owner's run, 3 Nov 2026; nothing was
sent). `make stylus-sepolia` detects the pause and stops before any transaction.
<!-- engine-gas-sepolia:end -->

#### Uncached, on a local Nitro dev node, not Arbitrum Sepolia (M6 6.5)

<!-- engine-gas:start -->
L2 gas per call (`NodeInterface.gasEstimateComponents`, L1 data cost removed), from `scripts/engine-gas.sh` on a local Nitro dev node, not Arbitrum Sepolia.
Nitro dev node v3.12.2-5f02f3f-slim-amd64, cargo-stylus 0.10.10, Stylus program not cached (the dev node has no CacheManager), 2026-11-03.

| The engine call alone | PolicyEngineSol | Stylus engine | Stylus vs Sol |
|---|---:|---:|---:|
| order within limits (Allowed) | 52,257 | 83,773 | +60.3% |
| order while paused (Blocked, first rule) | 50,261 | 84,028 | +67.1% |
| market not listed (Blocked) | 50,888 | 84,148 | +65.3% |
| leverage 50x (Blocked) | 50,617 | 83,737 | +65.4% |
| above the confirm threshold (Needs your OK) | 52,187 | 83,687 | +60.3% |
| transfer within limits (Allowed) | 51,045 | 84,254 | +65.0% |
| receiver not listed (Blocked) | 49,348 | 83,796 | +69.8% |
| **mean over all 237 valid vectors** | **51,075** | **84,364** | **+65.1%** |

| A whole decision: `proposeOrder` through a guard | guard + PolicyEngineSol | guard + Stylus engine | Stylus vs Sol |
|---|---:|---:|---:|
| 0.005 BTC at 50000, 1x (Allowed) | 149,095 | 180,751 | +21.2% |
| DOGE: market not listed (blocked) | 95,925 | 129,679 | +35.1% |
| 0.005 BTC at 50x: leverage above 3x (blocked) | 96,123 | 129,523 | +34.7% |
| 0.007 BTC (Needs your OK: above 300) | 233,016 | 264,939 | +13.6% |
<!-- engine-gas:end -->

## What changed during the buildathon

Filled in from the start of the submission window (16 Nov 2026) with the commit range, the new
Arbitrum work, and what was reused from the earlier NEAR design (owner decision U10). Work before
16 Nov: M1–M6 and the M7 reviews (see Status above).

## How we build

"Be innovative, top dev is a must" (the build brief). Ideas beyond the spec go to
[docs/PROPOSALS.md](docs/PROPOSALS.md) and become scope only after the owner approves them. CI runs
format, lint, type checks, tests (unit, fuzz, invariant), slither, copy-lint and gitleaks on every
push. The threat model is [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Docs

| Doc | What |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Contracts, roles, flow per proposal, units |
| [THREAT_MODEL](docs/THREAT_MODEL.md) | Threats T1–T33 and what stops each one; what is not stopped |
| [AUDIT](docs/AUDIT.md) | Audit code freeze status, accepted limits, self-review checklist, slither notes, every review and its fixes |
| [AUDIT_SCOPE](docs/AUDIT_SCOPE.md) | Files in scope for an audit, build settings, trust assumptions, what is out of scope |
| [VERIFY](docs/VERIFY.md) | Every address and transaction on Arbitrum Sepolia; runbooks for the owner's computer |
| [DEMO_SCRIPT](docs/DEMO_SCRIPT.md) | The demo, scenario by scenario, and the video walkthrough |
| [DECISIONS](docs/DECISIONS.md) | Technical decisions (toolchain, build), with evidence and how to reproduce it |
| [PROPOSALS](docs/PROPOSALS.md), [ROADMAP](docs/ROADMAP.md), [DECK](docs/DECK.md) | Ideas beyond the spec, roadmap, deck outline |

## Project rules

The build brief is kept in private notes. The short version: Arbitrum Sepolia first, mainnet only on the
owner's explicit go and only from the owner's own computer; secrets only in `.env` or CI secrets; only the three check strings above in
user-facing text (copy-lint enforces this); every feature flag defaults off; draft PRs only, the
owner merges.

## Credits

The design (rules, receipts, demo scenarios, key tool, copy-lint, gitleaks setup) is ported from
Claw Guard for NEAR (`metafrogmeme-droid/-claw-guard-near-`) and rewritten for Arbitrum. The
optional `ClawSeal` anchor (planned) follows the design of HashKey Seal from `metafrogmeme-droid/001`
(BUSL-1.1): design only, no code is copied.

## Licence

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Patrick Baur / RUNECLAW. Design ideas are ported
from the reference repos; no code is copied from BUSL-1.1 sources (such as HashKeySeal.sol).
