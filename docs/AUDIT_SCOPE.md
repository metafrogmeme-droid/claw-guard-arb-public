# Audit scope

What an auditor reviews in Claw Guard on Arbitrum, how it is built, and what is out of scope. Prototype. Not
audited by a third party.

**Freeze candidate (owner, 26 Nov 2026): `9795dcaf85c315a6ff388eebc37d6c23d65aeb9e`**, `main` after #97, #98 and #99.
- **What changed since the last freeze.** It differs from `ac02d1a` in `contracts/` by the Y1 change only.
- **Both audits on it are done:** a self-review checklist and an independent second-opinion pass, recorded in [AUDIT.md](AUDIT.md), "Audits on the freeze candidate `9795dca`" (U28).
- **Result.** No Critical, High, Medium or Low issue. One Info item, X1 (stale docs), is fixed in the docs PR that records the audits.
- **CI.** It has not run on `9795dca`, because GitHub Actions is paused by a billing lock. The CI evidence is the green run on #97's head `1781a70`, whose code is identical.
- **The owner names the freeze.**

**Earlier freezes:**
- **`ac02d1a` (owner, 25 Nov 2026), the merge of #96.** Both audits on it found no Critical, High, Medium or Low issue, and three Info items: Y1, a contract fix (#97), and Y2 and Y3, docs (#98). All three were merged on 26 Nov.
- **`9c0e1b4` (24 Nov).** Audited too. Its Low findings Z1 and Z2 were fixed by U25, which `ac02d1a` carries.

The line counts below are those of `9795dca`. Re-check any commit with the commands at the end.

## In scope

The contracts that hold the rules and the vault, plus the deploy script that checks the chain, the roles and the
rules before anything is broadcast.

| File | Lines | Code lines | What it is |
|---|---|---|---|
| `contracts/src/ClawGuard.sol` | 491 | 339 | The guard: rules, test-token vault, roles (owner two-step, guardian, agent), pause, held orders, receipts, the guard's own re-checks of every engine answer (U11, U16, F2), the limits checks (U17) |
| `contracts/src/PolicyEngineSol.sol` | 93 | 72 | The reference policy engine: pure `checkOrder` / `checkTransfer`, first failure wins |
| `contracts/src/ClawGuardTypes.sol` | 109 | 64 | Shared structs, enums (append-only receipt format) and units |
| `contracts/src/IClawGuard.sol` | 170 | 93 | The guard's interface: events, errors, functions |
| `contracts/src/IPolicyEngine.sol` | 39 | 16 | The engine interface both engines implement |
| `contracts/src/IPerpVenue.sol` | 10 | 5 | The venue interface the guard calls |
| `contracts/src/TransferLib.sol` | 20 | 11 | Token transfer with return-value and contract checks |
| `contracts/script/Deploy.s.sol` | 270 | 200 | The one deploy path: environment, chain checks, deploy, configuration, deployment record |
| `contracts/script/DeployGuards.sol` | 175 | 127 | The pure deploy-time checks: chain allowlist, `MAINNET_GO`, CI, roles, team wallet, token name, rules (K1), RPC chain id (F1) |
| `contracts/foundry.toml` | | | Compiler settings (below) and the script's file permissions |

"Code lines" leaves out blank lines and comment lines.

**Demo contracts, reviewed only where they meet the guard** (AUDIT C19). They are not a product:

| File | Lines | Code lines | What to check |
|---|---|---|---|
| `contracts/src/MockPerpVenue.sol` | 32 | 21 | It accepts orders only from its own guard |
| `contracts/src/TestToken.sol` | 31 | 18 | 6 decimals and one minter; deployed as cgTEST on Arbitrum One, Mock USDC on test networks |

## Build

| Setting | Value |
|---|---|
| Compiler | solc **0.8.39**, exact pragma in every file (TD-1 in `docs/DECISIONS.md`: no known bugs on the official list) |
| Pipeline | legacy (evmasm), no via-IR |
| Optimizer | on, 200 runs |
| EVM target | `cancun` |
| Metadata | `bytecode_hash = "none"`, `cbor_metadata = false`, so the bytes depend only on the source and the compiler |
| Dependencies | The guard and the engine (`ClawGuard`, `PolicyEngineSol`, `TransferLib`, the types and interfaces) import nothing outside `contracts/src`. The demo `TestToken` imports OpenZeppelin `ERC20`, and `contracts/script` imports OpenZeppelin `SafeCast` (submodule commit `cab1993`, package 5.7.0) and forge-std (submodule `v1.17.0`, commit `f3dae6e`). Tests use forge-std only |
| Toolchain in CI | Foundry v1.7.1, slither 0.11.6 (fails on low and above), forge fmt and lint, coverage gate 90/90 on `contracts/src` |

## Chains

Claw Guard is Arbitrum-only (owner, 21 Nov 2026: the proposed Base allowlist was dropped from the freeze).
`DeployGuards.checkChain` allows anvil (31337) and Arbitrum Sepolia (421614), plus Arbitrum One (42161) only with
`MAINNET_GO=yes` and outside CI. Every other chain is refused. On Arbitrum One the script deploys only cgTEST,
refuses a USDC-like token name and starts the two-step ownership move to `TEAM_WALLET`.

## Trust assumptions

- **Owner:** trusted (their own wallet). The owner sets rules, approves or rejects held orders, pauses and
  unpauses, picks the engine and the venue, and withdraws from the vault. A stolen owner key is out of scope
  (THREAT_MODEL T8).
- **Agent:** untrusted; assume it is hijacked. It can only call `proposeOrder` and `proposeTransfer`.
- **Guardian:** partly trusted; it can only pause.
- **Policy engine:** chosen by the owner and called read-only. The guard does not take its word for any rule that
  lets a proposal through: pause, expiry, the order value, the daily cap and count, valid (outcome, reason) pairs,
  and every per-proposal rule are re-checked, or the call reverts `EngineFault` (U11, U16, F2; THREAT_MODEL T30).
  The engine still chooses the wording of a block (AUDIT K4).
- **Venue:** a demo contract chosen by the owner. It is called after state and the receipt are written, under a
  reentrancy lock.
- **Sequencer:** trusted for ordering and liveness, not validity. Block timestamps define the UTC day and the
  expiry (THREAT_MODEL T14, T15).

## Accepted limits (owner decisions, not findings to re-open)

| Limit | Why | Where |
|---|---|---|
| No enforced notional cap on sells | The order value is size × the agent's own limit price, and there is no price oracle (non-goal). Only the market's max size and the decisions per day bind a sell | THREAT_MODEL T4, AUDIT F3 |
| The daily counters reset on the calendar UTC day | Not a rolling 24 hours, so about two days' budget can be used around 00:00 UTC | THREAT_MODEL "Not stopped", AUDIT R10 and C12 |
| Tokens are locked if ownership is renounced with a non-empty vault | Renounce needs a paused guard, and afterwards nobody can unpause or withdraw. Withdraw first | THREAT_MODEL T32, AUDIT F8 |
| The confirm threshold is the owner's choice | 0 holds every order; at or above the per-order cap only flagged orders are held | THREAT_MODEL T31, OPEN_QUESTIONS U17 |
| At most 10 held orders; approve while paused or expired uses the order up; the engine picks the block reason | Decided behaviour | AUDIT H7 |

## Findings on the freeze candidate `9795dca`

| # | Sev. | What | Status |
|---|---|---|---|
| X1 | Info | The docs still called `ac02d1a` the freeze, and some numbers were those of `ac02d1a`: C21, the line counts above, THREAT_MODEL T1's fuzz count, and there was no bytecode table for `9795dca` | Fixed in the docs PR that records the audits (Markdown only) |

## Findings on the freeze `ac02d1a`

| # | Sev. | What | Status |
|---|---|---|---|
| Y1 | Info | `setToken` checks for code even when unlisting, so a listed token whose code is gone cannot be unlisted | Fixed in #97 (merged 26 Nov, after the freeze) |
| Y2 | Info | The docs understated the sequencer's timestamp bound (up to 24 hours behind, 1 hour ahead), so expired rules can stay live for up to a day; pause is the hard stop | Fixed in #98 (merged 26 Nov) |
| Y3 | Info | Three wording slips in AUDIT and AUDIT_SCOPE | Fixed in #98 (merged 26 Nov) |

## Findings on the earlier freeze `9c0e1b4`

| # | Sev. | What | Status |
|---|---|---|---|
| Z1 | Low | `approvePending` cleared `ownerOkRequested` on a memory alias of the held order, so for an order held only by the agent's flag the approve receipt's `payloadHash`, and the order sent to the venue, were those of the flag-cleared order. No effect on funds, limits or pause | Fixed in U25 (after the freeze) |
| Z2 | Low | The agent's own address could be a listed receiver on-chain, so a hijacked agent could pay itself up to the caps | Fixed in U25: `setReceiver` and `setAgent` refuse it (`AgentIsReceiver`). Guards deployed before U25 lack the check |

The four stale comments found at the freeze (the `DeployGuards.sol` header, the `_decimals` comment, the
`foundry.toml` header, and the `payloadHash` NatSpec) are fixed in U25 too.

## Out of scope

| Path | Why |
|---|---|
| `contracts/test/**` | The evidence, not the product: unit, fuzz, invariant and engine-vector tests. Read them to check claims |
| `contracts/lib/**` | Third-party submodules pinned by commit (forge-std, OpenZeppelin). From OpenZeppelin, only `ERC20` (in the demo `TestToken`) and `SafeCast` (in the deploy script) are compiled in |
| `stylus/policy-engine` | The optional Stylus engine (stretch). `USE_STYLUS_ENGINE` is off, it is not deployed on Arbitrum One, and it is not a default engine; it answers the same 251 shared vectors as `PolicyEngineSol` |
| `offchain/` | TypeScript SDK, scripted agent and operator tooling. Reviewed separately (AUDIT O-rows, T33) |
| `web/` | The owner's UI: no server, signs only in the owner's wallet. Reviewed separately (AUDIT W-rows) |
| `deployments/`, `docs/` | Records and documentation |

## Where to start

- [THREAT_MODEL.md](THREAT_MODEL.md): actors, threats T1–T33 and what stops each one.
- [AUDIT.md](AUDIT.md): the self-review checklist (C1–C24), static-analysis notes, and every earlier review's
  findings with their status.
- [DECISIONS.md](DECISIONS.md): technical decisions (TD-1: the compiler pin).

## Re-check on the freeze commit

```bash
cd contracts && forge build --force --sizes --deny warnings && forge test && forge snapshot --check --no-match-test "^(testFuzz|invariant)"
```

```bash
cd contracts && forge coverage --report summary --report lcov --no-match-coverage "(test|script|lib)/" && node ../scripts/coverage-gate.mjs lcov.info 90 90
```

```bash
cd contracts && slither . --config-file slither.config.json
```

```bash
git diff --stat <freeze-sha> -- contracts/src contracts/script contracts/foundry.toml
```
