# Stylus activation on Arbitrum Sepolia: application draft

**Status: DRAFT for the owner's review. Not submitted.** Owner decision U13 (4), 3 Nov 2026: "apply
when the Sepolia process opens; draft the application in docs/ for my review, don't submit." The
owner submits from his own account once the process opens; nothing in this repo sends it.

Prototype. Not audited.

## What we know about the process (and what we do not)

- Since 2 Oct 2026 new Stylus activations are paused: the activation gas charge is set to
  2^64 − 1 (`ArbWasm.activationGas()`), so `cargo stylus` refuses to activate. Programs already
  active keep running. Arbitrum notice: "Stylus activation pause"
  (https://docs.arbitrum.io/notices/stylus-activation-pause-notice).
- The owner's reading of that notice (3 Nov 2026): Arbitrum Sepolia follows the same activation
  process as Arbitrum One: an Activation Contract, a limited audit of the program, and a signature
  from the Arbitrum Foundation. For Sepolia this process is **not live yet**.
- **Not known yet, to fill in when the process opens** (each marked TBD below): where and how to
  apply, the form's fields, who does the limited audit and what it covers, what is signed (the
  program's code hash, its address, or both), whether the deployer or the Activation Contract pays
  for activation, and how long it takes.

The agent session that wrote this draft could not open docs.arbitrum.io (outside its network
allowance), so the notice was not re-read here. Before submitting, re-read it and correct this
section.

## Application

### 1. Project

| Field | Answer |
|---|---|
| Project | Claw Guard on Arbitrum |
| One line | A signing gate for AI trading agents: the agent only proposes; an owner-controlled guard contract checks each order or transfer against the owner's rules and answers allowed, blocked or "needs your OK", with an on-chain receipt for every decision. |
| Context | Arbitrum Open House Dubai: Online Buildathon (HackQuest) |
| Repository | `metafrogmeme-droid/ARB` (private now; public at submission, open question Q3) |
| Licence | MIT |
| Contact | TBD by the owner (his own account; no handles in this file) |
| Network | **Arbitrum Sepolia (421614) only.** No Arbitrum One activation is requested here. |

### 2. The program to activate

| Field | Answer |
|---|---|
| Crate | `stylus/policy-engine` (`claw-guard-policy-engine` 0.1.0) |
| What it is | The policy engine: two pure functions, `checkOrder` and `checkTransfer`, with the same ABI and results as the Solidity reference `PolicyEngineSol` (`contracts/src/IPolicyEngine.sol`) |
| State | None. No storage, no external calls, no value transfer, no `payable`. The guard calls it with `STATICCALL` (the interface is `pure`) |
| Code size | About 1,000 lines of Rust (`lib.rs` ABI glue 240, `rules.rs` rules 712) |
| Dependencies | `stylus-sdk` =0.10.10, `alloy-primitives` 1.5.7 and `alloy-sol-types` 1.5.7 (no default features); `mini-alloc` |
| Build | `no_std`, Rust 1.97.0 (`rust-toolchain.toml`), release profile `opt-level = "z"`, LTO, `panic = "abort"`; cargo-stylus 0.10.10 |
| WASM | Local build at `main` 9c013ec: 49,496 bytes, 18,866 bytes gzip (indicative). **TBD:** the reproducible build's code hash from `cargo stylus` on the operator computer at submission time |
| Deployer | The throwaway Sepolia test owner key, `0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a` (`docs/VERIFY.md`), unless the process wants a different account |
| Program address | TBD: `make stylus-sepolia ARGS='--deploy'` deploys it, but activation fails while paused; or the process deploys it |

### 3. Why it needs Stylus

The engine is the project's second, independent implementation of the same rules: Solidity and Rust
(compiled to WASM for Stylus), written separately and checked against each other. The owner picks
the engine per guard (`setEngine`, owner-only, with an event; flag `USE_STYLUS_ENGINE`, default off).
Two implementations that agree on every shared case make a rule bug in either one visible. The
Rust rules follow the earlier NEAR version of the same design.

### 4. Why the risk is low

- **The engine cannot move anything.** It holds no funds and no state. The guard holds the vault and
  the counters and makes every external call.
- **The guard does not take the engine's word for its limits** (owner decision U11, `docs/AUDIT.md`
  R1, R2, R11): it computes the order value itself, applies pause and expiry itself, refuses to count
  past the daily cap or the daily count, and refuses any (outcome, reason) pair it cannot word
  (`EngineFault`). With U16 (on `main`, not yet deployed) it also re-checks every per-proposal rule
  on any answer that lets a proposal through, so a wrong engine answer reverts instead of acting. Stateful invariant tests run with an engine that answers at random
  (`contracts/test/invariant/LyingEngine.invariant.t.sol`); the daily cap, the daily count, pause,
  expiry and the vault hold whatever it says.
- **Within those limits** the market, leverage and per-order rules come from the engine the owner
  chose (AUDIT C18). A wrong answer there can only be wrong within the owner's own caps.
- Testnet only; the guards hold a 6-decimal test token.

### 5. Evidence

| Item | Where |
|---|---|
| 26 Rust unit tests: one pass and one fail per rule, rounding, rule order, invalid input, ABI selectors and struct layout, all 251 shared vectors | `stylus/policy-engine/src` (`cargo test`) |
| 251 shared vectors, the same file for both engines | `contracts/test/fixtures/engine_vectors.json` |
| Live differential test on a real Nitro node: both engines deployed, 251 of 251 answers byte-identical, in every CI run | `scripts/stylus-rehearsal.sh`, `docs/VERIFY.md` "Stylus engine: differential test (M6)" |
| `cargo stylus check` on a local Nitro dev node, every CI run | `.github/workflows/ci.yml`, job `stylus` |
| `cargo fmt`, `clippy` with warnings denied | CI job `stylus` |
| Gas, local Nitro dev node, uncached: engine call about 85k L2 gas (Solidity about 51k) | README "Gas: Solidity vs Stylus engine" |
| Self-review checklist and second-opinion review | `docs/AUDIT.md` |
| Threat model | `docs/THREAT_MODEL.md` |

### 6. What we ask for

Activation of this one program on Arbitrum Sepolia, so that:

1. `make stylus-sepolia ARGS='--deploy'` can deploy and activate it, and the differential test runs
   against the live Sepolia program (expect `251 vectors, 251 identical, 0 different`);
2. `--cache-bid` can place a small cache bid (test ETH) and `--gas` can measure the cached cost on
   Sepolia for the README.

`--set-engine` stays off: no guard switches to the Stylus engine without a separate owner decision.

### 7. Limited audit: proposed scope

TBD against the process's own definition. Proposed: `stylus/policy-engine/src/lib.rs` and
`src/rules.rs` at the commit named in the application, the `Cargo.lock` dependency set, and the
build settings above. Out of scope: the Solidity contracts (reviewed separately, `docs/AUDIT.md`),
the off-chain code and the web app.

## Before submitting (owner)

- [ ] Re-read the Arbitrum notice and the Sepolia process; correct "What we know" above.
- [ ] Fill each TBD: contact, code hash from the reproducible build, program address if the process
      needs one, audit scope as the process defines it.
- [ ] Pin the commit the application names; no code change to `stylus/policy-engine` after that
      without telling the reviewers.
- [ ] The repository is readable by the reviewers (Q3), or share the crate another way.
- [ ] Submit from your own account. Nothing in this repo or CI submits it.
