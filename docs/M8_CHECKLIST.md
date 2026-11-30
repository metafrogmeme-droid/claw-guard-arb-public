# M8 checklist: Arbitrum One, weekend 7–8 Nov 2026

Prepared on 3 Nov 2026 at `main` aba9041; B1 closed by the U15 PR. Nothing here has been run; no Arbitrum One transaction
has been sent. **Who runs it:** the owner only, on his operator computer, after his explicit go
quoted in the M8 PR. CI never runs mainnet, and the coding agent never does.

Prototype. Not audited.

## 0. Blockers before the weekend

| # | Blocker | What closes it |
|---|---|---|
| B1 | ~~The Arbitrum One run itself is not built.~~ **Built** (owner decision U15): `MAINNET_GO=yes make demo-mainnet ARGS='--run'` deploys guards A and B, runs the demo story and writes `deployments/42161-{A,B,demo}.json`. Without `--run` it stops after the checks and sends nothing. Tested with stubs; no mainnet transaction was sent. | Done once the U15 PR is merged |
| B2 | **Both audits must cover the commit M8 deploys** (hard rule 12, runbook review MR2). | `docs/AUDIT.md` "Before Arbitrum One (M8)", steps 1–4, done and recorded before the weekend (section 2 below). **Done** on `bcf9ee0` (#65–#67), **then reopened**: the U16 fix (8 Nov) changes `contracts/src` and `contracts/script`, so steps 1–4 run again on its merge commit T. |

## 0b. Rehearsal done here (local only, 3 Nov)

The `--run` path was rehearsed in the agent's session against a throwaway local anvil node started
with `--chain-id 42161`, using anvil's well-known test keys (not Arbitrum One; nothing left the
machine):
- The funding check refused a guardian key with 0 ETH (`ERR_NEEDS_FUNDS`), and nothing was sent.
- With every key funded, `demo-mainnet --run` deployed guards A and B and ended
  `DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)`. It printed the next
  three commands with the guard addresses.
- `pause-mainnet` with `--guard A --guard B` paused both. Run again, it left the paused guard as it
  was and sent nothing.
- On both guards, `pendingOwner()` was the team wallet and `owner()` was still the owner demo key,
  until `acceptOwnership`. The token was "Claw Guard Test Token" / `cgTEST`.

The rehearsal files (`deployments/42161-*.json`, the broadcast folder) were deleted afterwards. If you
repeat the rehearsal on your box, delete them too before the real run. They use the same file names.

## 1. Pinned commit

- **Contract code:** `contracts/src` and `contracts/script` last changed in #72 (merged as T2). Guards
  A, B and C on Arbitrum Sepolia run the older code from 6e78457 (U12, before U16); they are not
  evidence for the pin.
- **Pin (owner decision, 9 Nov; `docs/AUDIT.md` "M8 re-pin review on `da0a652`"): T9 = `da0a652`**
  (merge of #83, after #81 and #82; `contracts/` byte-identical to T2 = `972f8b6`). CI on T9: run 42677150715,
  all 10 jobs green. It is carried by the docs-only merge commit D of the PR that records it, once D passes the
  T9-to-D check (Markdown under `docs/` only) and every check runs again on it. D's SHA and CI are recorded in that PR, not in AUDIT.md. T8 = `233b527`, T2,
  `bcf9ee0` and `bffd576` are **superseded** as pins. Any later change outside Markdown under `docs/` and
  `README.md` moves the pin again and needs a fresh review.
- **Before the run, the checkout must be clean at the pin (review V1),** not only free of committed changes:
  ```bash
  git rev-parse HEAD                     # exactly the pin
  git status --porcelain                 # must print nothing
  git diff --stat <pin> -- contracts/    # must print nothing (working tree)
  git submodule status                   # no line starting with + or - (or U)
  (cd contracts && forge clean)
  ```
  If `contracts/` differs, the audits in section 2 run again on the new code. Any other output: stop and find
  out why before going on.
- **`contracts/.env` stays absent for the whole run**, through `make verify-mainnet` (review S1; at T9
  demo-mainnet, pause-mainnet and verify-mainnet all refuse it).
- **No `make verify-sepolia` until M8 has finished** while it would use the shared `ARBISCAN_API_KEY` (review W1).
  If it must run: a clean shell with no `FOUNDRY_*`, `ETH_*`, `DAPP_*` or `VERIFIER_*` variables (any case),
  and no `contracts/.env`.
- The Arbitrum Sepolia guards run the code before the U16 fix; their records are not evidence for
  the new pin. A Sepolia run of the new code needs the owner's separate OK.
- **During M8:** no `setEngine`, `setVenue` or `setAgent` on guards A and B (review N1, K2, K7). The
  run calls none of them.
- Name the pin in the M8 PR; no change to `contracts/` after it.

## 2. The AUDIT.md re-run (MR2), before the weekend

From `docs/AUDIT.md` "Before Arbitrum One (M8): both audits on the deploy commit":

| Step | Who | Done when |
|---|---|---|
| 1. Pin the commit | owner | The M8 PR names it (section 1). Was `bcf9ee0` (#67); **open again** after the U16 fix: T, the fix PR's merge commit |
| 2. Self-review checklist | agent, owner reads | Every C, S and P row re-checked on the pin; changes noted in AUDIT.md. Done on `bcf9ee0` (#67); **open again** on T |
| 3. Second-opinion pass | a separate reviewer (not the author): a fresh review session, read-only | `contracts/src` and `contracts/script` at the pin; each finding fixed or answered in AUDIT.md. Done on `bcf9ee0`: K1–K8 (#67); **open again**: a fresh reviewer on T |
| 4. Tools | CI | slither 0 findings, `forge test`, the coverage gate and every CI job green on the pin. Done on `bcf9ee0`: CI run 41689329992 (#67); **open again** on T |
| 5. Owner's go | owner | His own words, quoted in the M8 PR, after steps 1–4. Open: `docs/M8_RUN_SHEET.md` section 0 |

## 3. Keys, wallets and ETH on Arbitrum One

Make the keys on the operator computer (`docs/VERIFY.md` "Arbitrum One (M8)", steps 1–3):
`cast wallet new` three times (owner, agent, guardian) into the repo root `.env`, `chmod 600 .env`,
no `contracts/.env`, and `TEAM_WALLET` = a fresh MetaMask account (not a demo key).

**ETH per key.** `make demo-mainnet` refuses a key below its share. The share is gas units × the
RPC's gas price at run time × 3 (`offchain/src/mainnet_funds.ts`, MR7). At 0.01 gwei:

| Key | Does | Gas units (budget) | Refused below (×3, at 0.01 gwei) | Suggested funding |
|---|---|---|---|---|
| Owner (demo key) | deploys guards A and B (each: engine, guard, venue, cgTEST token, rules, ownership move; 4.46M gas per guard on anvil), confirms the held order, unpauses in the demo | 16,000,000 | 0.00048 ETH | **0.003 ETH** |
| Agent (demo key) | the 13 demo proposals | 6,000,000 | 0.00018 ETH | **0.001 ETH** |
| Guardian (demo key) | pauses in the demo, and A and B right after it (`pause-mainnet`) | 300,000 | 0.000009 ETH | **0.0005 ETH** |
| `TEAM_WALLET` (MetaMask) | `acceptOwnership()`; optional `withdraw` of the cgTEST vault | not checked by the script | n/a | **0.0005 ETH** |

The suggested amounts leave 5× or more room over the estimate at 0.01 gwei, because Arbitrum also
counts the parent-chain data cost of the large deploy transactions in gas units. If the gas price is
higher on the day, the script prints the new estimate and refuses below it; top up and run it again.
Nothing is sent before every check passes.

## 4. Command order on the weekend

Run from the repo root on the operator computer, at the pinned commit:

```bash
git fetch && git checkout <pin> && make install    # the pin from section 1; not 233b527, 972f8b6, bcf9ee0 or bffd576
# 0. Clean checkout at the pin (review V1, section 1): rev-parse, status, diff, submodule status, forge clean.

# 1. Checks only (sends nothing, ends with ERR_NOT_READY). Everything is refused before any
#    transaction if a check fails: CI, MAINNET_GO, contracts/.env, .env mode, role keys, TEAM_WALLET,
#    chain 42161, funding, not within 20 minutes of 00:00 UTC.
MAINNET_GO=yes make demo-mainnet
#    Then the run: the same checks, then guards A and B and the demo story. Ends with DEMO OK and
#    prints the next commands with the guard addresses filled in.
MAINNET_GO=yes make demo-mainnet ARGS='--run'

# 2. Right after the demo: the guardian pauses the guard (MR5). It refuses unless the guard's
#    guardian is GUARDIAN_ADDRESS; an already paused guard is left as it is.
MAINNET_GO=yes make pause-mainnet ARGS='--guard <guard A> --guard <guard B>'   # from deployments/42161-{A,B}.json

# 3. Publish the sources (MR4). No transaction; Arbiscan with ARBISCAN_API_KEY, else Sourcify.
#    contracts/.env must still be absent (review S1).
make verify-mainnet
```

4. In MetaMask with `TEAM_WALLET`, on arbiscan.io, for guard A and then guard B: Write Contract,
   `acceptOwnership()`. Then Read Contract: `owner()` is `TEAM_WALLET` and `paused()` is `true`.
5. Fill in `docs/VERIFY.md` "Arbitrum One (M8)", step 7 (Record), commit `deployments/42161-{A,B,demo}.json`, and
   send the links: the agent makes the record PR.

**Why pause before verify:** the run leaves the agent key on the computer, and the guard accepts its
proposals until the rules expire (7 days). Pausing right away closes that window (MR5).
Verification only publishes source code and can wait.

**Never resume an Arbitrum One deploy (review G1):** never run `forge script` by hand on chain 42161, and never with `--resume`. `--resume` re-sends the unsent transactions of an earlier broadcast without running `run()` again, so the `MAINNET_GO`, CI and RPC chain-id checks would not run. If a `--run` stops part-way (RPC error, out of gas): stop, run every `pause-mainnet` command it printed (the confirmed guards together; each "possibly deployed" guard on its own, review J2), then any guard in `deployments/42161-{A,B}.json`, the broadcast folder or the owner's history on arbiscan.io that was not listed, move `deployments/42161-*.json`, the run lock `deployments/42161-run.lock` and `contracts/broadcast/Deploy.s.sol/42161/` aside (never delete them; they are the record of what was sent), note the addresses in the M8 PR, and deploy fresh with `make demo-mainnet ARGS='--run'` only after the owner's go again.

## 5. What is not on the list

- No Stylus engine on Arbitrum One: the Solidity engine only (`USE_STYLUS_ENGINE=false`); Stylus
  activations are paused there too (U13).
- No web UI write on mainnet: `VITE_ENABLE_MAINNET` stays off; ownership is accepted on Arbiscan.
- The keys hold gas only.
