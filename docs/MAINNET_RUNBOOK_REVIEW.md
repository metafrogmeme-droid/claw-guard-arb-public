# Mainnet runbook review (M7 7.6)

Review only, on 3 Nov 2026 at `main` 9c013ec, before M8 (Arbitrum One, Thu 3 Dec). Owner's words:
"7.6 mainnet runbook review: go (review only, no mainnet)." Nothing was run on Arbitrum One, and
`make demo-mainnet` was not run by the agent at all; CI checks its refusal on every run.

Reviewed: `docs/VERIFY.md` "Arbitrum One (M8)", `make demo-mainnet` (`Makefile`,
`offchain/src/cli/demo_mainnet.ts`, `offchain/src/mainnet_preflight.ts`),
`contracts/script/Deploy.s.sol` and `DeployGuards.sol`, their tests, and the CI refusal step.

Prototype. Not audited.

## Refusal tests (acceptance: green)

| Suite | Result |
|---|---|
| `contracts/test/Deploy.t.sol`, `DeployScript.t.sol` | 21 passed: Arbitrum One refused without `MAINNET_GO=yes` and in CI; any other unknown chain refused (fuzz); a USDC-named token refused on 42161 (fuzz over letter case); two roles sharing an address; a zero role; `TEAM_WALLET` unset or a demo key; a deploy that skips the guards; a config chain that is not the real chain |
| `offchain/test/mainnet_preflight.test.ts` | 18 passed: CI refused before any file is read; `MAINNET_GO` from the shell only (a `.env` line is ignored, R7); roles set, non-zero, distinct and matching their keys (a mismatched key is refused without showing it); `TEAM_WALLET` set and not a demo key; the CLI prints addresses only and stops with `ERR_NOT_READY` |
| CI step "demo-mainnet refuses in CI" | `make demo-mainnet` and the npm script both exit 1 with `ERR_MAINNET_REFUSED` even with `MAINNET_GO=yes` |

## What holds

- Three layers refuse CI: the Makefile, the TypeScript CLI (before it reads a file) and
  `Deploy.s.sol` (`DeployGuards.checkChain`).
- The go is per run: `MAINNET_GO=yes` must be in the shell for the TypeScript path (R7).
- The deploy runs every check in `plan()` before `vm.startBroadcast`, and again in `deploy()`, so an
  unchecked config cannot broadcast. It checks the token name against the chain it really runs on.
- Ownership moves in two steps to `TEAM_WALLET`, which must not be a demo key; the owner demo key
  stays owner until the MetaMask account accepts.
- Keys reach forge only through its environment, never on the command line (`story.ts`); messages
  name variables, never a key.
- Until M8 `make demo-mainnet` stops after the offline preflight with `ERR_NOT_READY` and sends
  nothing.

## Findings

| # | Severity | Finding | Proposed fix | Status |
|---|---|---|---|---|
| MR1 | Medium | **forge loads `contracts/.env` by itself.** Tested on 3 Nov: `forge script` reads a `.env` file in the Foundry project folder (`contracts/`) without being asked; a `.env` one folder up (the repo root, where the keys live) is not read. So a `MAINNET_GO=yes` line in a `contracts/.env` would count as a go for `Deploy.s.sol`, and R7 (shell only) holds only on the TypeScript path. | (a) Docs, done here: never create `contracts/.env`. (b) Code, for M8: `make demo-mainnet` and the CLI refuse when `contracts/.env` exists; the M8 run passes `MAINNET_GO` to forge explicitly from the shell, as `forgeDeploy` already strips it for Sepolia. A test for each | (a) done; (b) **fixed** (U14): `make demo-mainnet` and the CLI refuse while `contracts/.env` exists (`ERR_ENV_FILE`), tested; the M8 run will pass `MAINNET_GO` to forge from the shell |
| MR2 | Medium | **The second-opinion review predates the final contract.** The review covered `main` 811ed39; U11 (#45) and U12 (#48) changed `ClawGuard.sol` since. Hard rule 12 asks for two audits before any mainnet deploy. | Before M8: re-run the self-review checklist and a second-opinion pass on the commit M8 will deploy; record both in `docs/AUDIT.md` with that commit hash | **In place** (U14): the five steps and their record in `docs/AUDIT.md` "Before Arbitrum One (M8)"; they run right before M8, on the commit M8 deploys |
| MR3 | Low | The runbook said the web UI's Guard page "may offer" `acceptOwnership()`. It does not: the UI's write actions are pause, unpause, the rule setters and approve/reject. | Docs, done here: accept on Arbiscan only | Fixed (docs) |
| MR4 | Low | No source-verification step for Arbitrum One. `make verify-sepolia` is Sepolia only; the record table has no "verified" row. | M8: a `verify` step for chain 42161 (Arbiscan via an Etherscan v2 key, Sourcify as fallback), and a "Source verified" row in the record | **Fixed** (U14): `make verify-mainnet` (`src/cli/verify_mainnet.ts`, guards A and B since U15): chain 42161 only, never in CI, key through the environment only; "Sources verified" row in the record; tested |
| MR5 | Low | Nothing says what happens after the demo. The agent key stays on the operator computer and can propose until the rules expire (7 days). | Add a closing step: the guardian pauses the guard right after the demo (or the owner sets an expiry that has passed); the owner may withdraw the `cgTEST` vault | **Fixed** (U14): `MAINNET_GO=yes make pause-mainnet ARGS='--guard …'` (VERIFY M8 step 5): the guardian pauses right after the demo with the key from `.env`, never on a command line; same refusals as demo-mainnet plus a guardian check; a record row; tested |
| MR6 | Low | The preflight does not check that `.env` is private. `cg-keys` writes mode 600, but the three mainnet keys are made by hand with `cast wallet new`. | M8: refuse to run when `.env` is readable by group or others (`ERR_ENV_FILE`), with a test | **Fixed** (U14): the CLI refuses a `.env` with any group or other permission bit (`ERR_ENV_FILE`, "chmod 600"), tested |
| MR7 | Info | Funding is "a small amount of ETH" with no number. | M8: print the expected gas use before sending, from the Sepolia run (the Sepolia budget is 0.005 ETH at about 0.02 gwei, with a wide margin) and refuse below it, as `demo-sepolia` does | **Fixed** (U14): `src/mainnet_funds.ts`: each role key needs gas units × the RPC gas price × 3 (`ERR_NEEDS_FUNDS`, naming every short key), tested |
| MR8 | Info | The chain-id read (42161) is described but not built; it lands with the M8 run. | M8: read the RPC chain id before any transaction; refuse anything but 42161 (`assertSepoliaChain` has the same shape) | **Fixed** (U14): the RPC chain id is read first and must be 42161 (`ERR_USAGE`, nothing else is read), tested |

The review itself changed no code. Owner decision U14 (3 Nov 2026) took every finding as M8 prep,
in small PRs, docs and scripts only, with no mainnet transaction: MR1 (b) and MR6 (#54), MR7 and
MR8 (#55), MR4 (#57), MR2 and MR5 (this list's last PR). MR2's audits run right before M8.
