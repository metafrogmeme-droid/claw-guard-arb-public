# Audit log

Prototype. Not audited by a third party. CLAUDE.md §5 rule 12 needs two
audits before any mainnet deploy: the self-review checklist (completed in M7) and a second-opinion
pass. This file starts with the current state (the audit code freeze and both audits on it), then the
static-analysis triage, which CI enforces on every push, and then every review in order.

## Audit code freeze prep (21 Nov 2026)

The owner's go (21 Nov) was to prepare the audit code freeze as small draft PRs. The files in scope, the build
settings, the trust assumptions and what is out of scope are in [AUDIT_SCOPE.md](AUDIT_SCOPE.md).
- **Freeze candidate (owner, 26 Nov 2026): `9795dca`**, `main` after #97, #98 and #99.
  - Both audits on it are in the next section. They found no Critical, High, Medium or Low issue.
  - Their one Info item, X1, covered stale docs and is fixed in the same docs PR.
  - The owner names the freeze.
- **Last freeze the owner named (25 Nov 2026): `ac02d1a`**, the merge of #96. Its audits come after the next section.
- **Earlier freeze `9c0e1b4` (24 Nov):** audited too. Its two Low findings were fixed in U25 (#96), which `ac02d1a` carries.

**Update 26 Nov 2026:** the owner merged #98 (Y2, Y3; Markdown only) and #97 (Y1; contract change) into `main`. `main` is now `9795dca`: the merge of #99, which is docs only, on top of `b54f9ca`, the merge of #97. Its `contracts/` differs from the audited freeze `ac02d1a` by the Y1 change only: `setToken` checks for code when listing only, plus `ReviewY.t.sol`, NatSpec and `.gas-snapshot`. The owner asked for both audits on `9795dca` as the next freeze candidate (U28, 26 Nov). They are done: see "Audits on the freeze candidate `9795dca`" below.

| PR | Change | Effect on `contracts/` |
|---|---|---|
| A, #91 | solc 0.8.39 instead of 0.8.37 (TD-1 in [DECISIONS.md](DECISIONS.md), owner decision U22) | The 24 pragma lines and `solc_version`. The bytecode of `ClawGuard`, `PolicyEngineSol`, `MockPerpVenue` and `TestToken` is identical to the 0.8.37 build |
| B, #92 | `setLimits` and the constructor refuse limits that do not fit together (U17, C23, THREAT_MODEL T31) | `ClawGuard` gains `_checkLimits` and three errors. 211 Foundry tests; coverage of `contracts/src` 100% lines, 97.73% branches; slither 0 findings |
| D, #93 (merged to `main` with B in #94) | This section, the wording below, [AUDIT_SCOPE.md](AUDIT_SCOPE.md) | None (Markdown only) |
| C | Base (8453) in the deploy allowlist | **Dropped** by the owner (21 Nov): Claw Guard stays Arbitrum-only (U23) |

**What the deployed guards run:**
- **Arbitrum One guards A and B** (M8, 9 Nov, pin `c653141`):
  - `git diff 972f8b6 c653141 -- contracts/` is empty, so they run the code reviewed on T2: U11, U12, **U16 (`_orderFloor`, `_transferFloor`)** and F2.
  - Their sources are an exact match (creation and runtime bytecode) on Sourcify for all 8 contracts, and verified on Arbiscan (`docs/VERIFY.md` step 7, owner-recorded).
  - The agent checked only the repository side of that claim (the empty diff above). sourcify.dev cannot be reached from the agent's container.
  - They were built with 0.8.37 and do not have U17. Both are paused and owned by the team wallet.
- **Arbitrum Sepolia guards A, B and C** run the earlier build from `6e78457` (U11, U12). That build does not have U16, F2 or U17.

**What the freeze commit needed** (hard rule 12, the same steps as "Before Arbitrum One (M8)" below): the
self-review checklist re-checked on it, a fresh second-opinion pass by a reviewer who did not write the code,
and every tool and CI green on it. Done on `9c0e1b4`, on `ac02d1a` and on the candidate `9795dca` (CI there: see its
section). The sections below hold the results, newest first.

A new deploy of the frozen code (Sepolia first, Arbitrum One only after that) needs the owner's separate go.

### Accepted limits

These are owner decisions, not open findings. Each one is documented where it applies, and nothing may claim
otherwise.

| Limit | What it means | Decided | Where |
|---|---|---|---|
| No enforced notional cap on sells | The order value is size × the agent's own limit price. A sell at a tiny limit price counts as almost nothing, so the per-order cap, the daily cap and the threshold hold do not bind on it. Only the market's max size and the decisions per day do. A real fix needs a price reference (PROPOSALS C1; no oracle is a non-goal) | Owner, 8 Nov (U18, review F3) | THREAT_MODEL T4, "Not stopped" |
| The daily counters reset on the calendar UTC day | Not a rolling 24 hours, so about two days' budget can be used around 00:00 UTC. Keep caps small | Accepted for the prototype (review R10) | C12, THREAT_MODEL T15, "Not stopped" |
| Tokens are locked if ownership is renounced with a non-empty vault | Renounce needs a paused guard (R9), and afterwards nobody can unpause or `withdraw`. Withdraw the vault before renouncing | Owner, 8 Nov (U18, review F8) | THREAT_MODEL T32, "Not stopped" |

## Audits on the freeze candidate `9795dca` (26 Nov 2026)

Owner (26 Nov, U28): "Run both audits read-only and offline on 9795dca as the freeze candidate, same rules as before: no
deploys, no live or testnet runs, no paid calls, no key use, and put the findings in a small draft PR."

**F3 = `9795dcaf85c315a6ff388eebc37d6c23d65aeb9e`**, the merge of #99 on `main`.
- **What changed in `contracts/` since F2 = `ac02d1a`.** Only Y1 (#97). `git diff --stat ac02d1a 9795dca -- contracts/` shows 4 files, +69 −16:
  - `setToken` checks for code and 6 decimals only when listing (`ClawGuard.sol`, 3 more lines);
  - the `setToken` NatSpec in `IClawGuard.sol`;
  - `ReviewY.t.sol` (2 unit tests and 1 fuzz test);
  - `.gas-snapshot`.
- **Other code.** `offchain/`, `web/`, `stylus/`, `scripts/`, the CI workflow and the `Makefile` are byte-identical to F2.
- **How it was checked.** Every check below ran offline on detached checkouts of F3.
  - Nothing used an RPC, sent a transaction, called a paid service or used a key of any kind, anvil's public development keys included.
  - So `make demo` and the Playwright smokes did not run on F3 (see "CI on F3" below).

### Bytecode of F3

solc 0.8.39, optimizer 200, `cancun`, no metadata. Built with `forge build --force`:

| Contract | Creation (bytes) | Runtime (bytes) | keccak256 of the runtime bytecode |
|---|---|---|---|
| `ClawGuard` | 15,382 | 13,741 | `0x5ceb1d7f23d9dfa125670dc08eaf5d22310dbc9be9d6fd815d20454f13ee2bf8` |
| `PolicyEngineSol` | 2,368 | 2,340 | `0x30f8481243b11d40b9f129569b59ac55c70adec35e8187a652ef26b08749ec6c` |
| `MockPerpVenue` | 805 | 636 | `0x8912849ee28f2c9eb4d5f16273dd948af218735beb020b6ef18576a817b7f3e1` |
| `TestToken` | 2,743 | 1,955 | `0xea22d4b845886e9749861b84805ec1fdf37e18ec816858da360e47e4d02a012c` |

- **`ClawGuard`** changed because of Y1. The other three contracts are identical to F2.
- **Compiler check.** The reviewer also built `src` with 0.8.37 and got the same `ClawGuard` and `PolicyEngineSol` bytes as with 0.8.39.

### Step 2: self-review checklist on F3 (author)

- **C1–C24.** Re-checked on F3.
  - The counts at F3 are 227 tests (187 unit, 20 fuzz × 10,000 runs, 20 invariants), 100% lines (253/253) and 97.80% branches (89/91). C21 now carries these numbers (X1 below).
  - A script checked that all 69 test names and groups cited in C1–C24 exist at F3, and all pass.
- **C6 and C7.** As at F2:
  - `tx.origin`, `delegatecall`, `selfdestruct` and `assembly` appear only in the ClawGuard doc comment;
  - nothing is `payable`, and there is no `receive` or `fallback`;
  - there are no `unchecked` blocks.
- **S1–S4.** As at F2, and Y1 adds no suppression:
  - `ClawGuard`: 10, 5 of them with `incorrect-equality`;
  - `TransferLib`: 1;
  - `Deploy.s.sol`: two start/end blocks.
- **The 2 uncovered branches** are the same defensive branches as at F2, now three lines lower: `ClawGuard.sol:186` (`VenueNotSet` in `approvePending`) and `:335` (the agent check in `acceptOwnership`). Neither can be reached, and the reviewer agrees.
- **R6 row and NatSpec.** The R6 row, `IClawGuard.setToken` and the `ClawGuard` comment describe Y1 correctly.
- **Stylus, O, W and P rows.** They hold. The Stylus engine, `IPolicyEngine` and `PolicyEngineSol` are unchanged.
- **Author finding.** None of its own. The stale numbers the author found are the same as the reviewer's X1.

### Step 3: second-opinion pass on F3

**How it ran.**
- A fresh, separate review session reviewed `contracts/src`, `contracts/script` and the compiler settings at F3.
  - It did not write Y1.
  - It is neither of the sessions that reviewed F and F2.
- It worked on its own detached checkout, was given the code, and was told to treat the docs as claims.
- Limits: offline; no RPC, no transaction, no key, no anvil, no `.env`.
- Its probe copies were made without `.git`. It confirmed HEAD = F3 and a clean status before and after, and the author checked this again afterwards.
- **The only key-shaped value involved** is the made-up `0xA11CE`, set by the repo's own test `test_RevertWhen_RunOnArbitrumOneWithoutMainnetGoOrInCi`.
  - That test refuses before anything is broadcast.
  - The reviewer's probes use no key.

**Its tool results:**
- 227 tests;
- a second fuzz seed (`0x9795dcaf85`): 42 passed, the 40 fuzz and invariant tests plus its 2 probe fuzz tests;
- `forge snapshot --check` matches;
- coverage as in step 2;
- slither 0 (75 contracts, 102 detectors).

**Mutation check.** The reviewer tried 3 mutants and its probes caught each one:
- **M1, the `setToken` from before Y1:** only the unlisting checks fail. The listing checks still pass, which shows the listing refusals are unchanged.
- **M2, listing without the code check:** caught, because the revert data is `0x` instead of `NotAContract`.
- **M3, `_transferFloor` without its `listed` check:** caught by the allow-all engine probe and by the fuzz probe.

After each mutant, the reviewer restored the source and checked it with `diff`.

**The author re-ran its 9 probes** (7 unit tests and 2 fuzz tests at 10,000 runs) on a copy identical to F3, and all pass. The probe file contains no RPC, fork, broadcast, FFI or key use.

**Result: no Critical, High, Medium or Low finding. Y1 is correct.**
- **Listing** refuses exactly what it refused at F2, with the same errors in the same order. A fuzz probe compares it with the F2 logic for:
  - an address with no code;
  - a token without 6 decimals;
  - a `decimals()` that reverts;
  - return data that does not decode.
- **Unlisting** an address with no code, `address(0)` included, is now accepted. Only the owner can do it; it stores `{listed: false, cap}` and emits `TokenSet`.
- **A stale cap on an unlisted token never matters.**
  - `PolicyEngineSol` and the guard's `_transferFloor` both check `listed` first, so every engine answer ends in a block or in `EngineFault`.
  - Listing again overwrites the whole rule.

| # | Sev. | Touches | Finding | Status |
|---|---|---|---|---|
| X1 | Info | docs | At F3 the docs still called `ac02d1a` the freeze and #97 an optional, unmerged fix. Some numbers were also out of date:<br>- C21: 224 tests, 252/252 lines and 88/90 branches, against 227, 253/253 and 89/91 at F3;<br>- AUDIT_SCOPE line counts: `ClawGuard.sol` 488 and `IClawGuard.sol` 169, against 491 and 170 at F3;<br>- THREAT_MODEL T1: "6 fuzz tests" plus a differential one in `PolicyEngineSol.t.sol`, where there are 8 in all;<br>- there was no bytecode table for F3, so a reader could check against F2's table | **Fixed in this docs PR**, which also carries #100's freeze-status wording: this section, C21, AUDIT_SCOPE, THREAT_MODEL T1, OPEN_QUESTIONS U28. Markdown only |

**Observation, not a finding.** Unlisting a token has no zero-address check, while `setReceiver` refuses `address(0)` even when unlisting. The only effect is cosmetic: the Rules page would show such an address as an unlisted token. No action.

**Behaviour the probes confirmed, by design:**
- held orders from a replaced agent key keep their places in the queue until the owner rejects them (K3);
- an order held on day D and approved on day D+1 counts on D+1;
- an engine answer with an out-of-range enum reverts, with no receipt and no id used.

**Areas the reviewer checked and found sound:**
- access control, two-step ownership and renounce;
- keeping the agent apart from every role and from the receiver list;
- the agent's powers;
- pause and expiry applied by the guard;
- the engine-answer re-checks;
- `_record` across UTC days, after mid-day limit changes, and on an approve the next day;
- held orders;
- rounding and overflow;
- checks-effects-interactions and the transient lock;
- `TransferLib` and ETH rejection;
- `setToken` (Y1), `_checkLimits`, and the Z1 and Z2 fixes;
- the deploy script: `run()` is the only entry point; chains 31337, 421614, and 42161 only with `MAINNET_GO=yes` outside CI; the RPC chain id is checked; the rules are checked twice; `SafeCast` on the expiry;
- the compiler settings.

### Step 4: tools on F3 (author, offline)

| Tool | Result |
|---|---|
| `forge fmt --check`, `forge build --force --sizes --deny warnings`, `forge lint` | OK, 0 warnings; `ClawGuard` runtime 13,741 B |
| `forge test` | 227 passed, 0 failed (187 unit, 20 fuzz × 10,000 runs, 20 invariants × 256 runs × 128 calls) |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines (253/253), 97.80% branches (89/91); `coverage-gate` 90/90 passes |
| slither 0.11.6 | 0 findings (75 contracts, 102 detectors) |
| `gen-abi --check`, `gen-vectors --check` | OK |
| Off-chain eslint, tsc, vitest | OK; 438 passed |
| Web eslint, tsc, vitest, vite build, bundle scan, CSP | OK; 641 passed |
| copy-lint, gitleaks (full history and self-test) | OK |

**CI on F3: no run.** GitHub Actions is paused by a billing lock on the account (owner, 26 Nov), so nothing started for the push of F3 to `main`. That is not a code failure.
- **The closest evidence** is run [45704178695](https://github.com/metafrogmeme-droid/ARB/actions/runs/45704178695) (ci #265) on #97's head `1781a70`: **success, all 10 jobs**, including `make demo` and the Playwright smokes.
- **Why it applies.** `git diff 1781a70 9795dca` touches only `docs/AUDIT.md`, `docs/AUDIT_SCOPE.md`, `docs/OPEN_QUESTIONS.md` and `docs/THREAT_MODEL.md`. So `contracts/`, the tests, `offchain/`, `web/`, the scripts and the workflow are byte-identical to that run.
- **Suggested:** let CI run on `main` once Actions is back, before the freeze is named.

### Verdict on F3

Both audits ran on F3, and every tool is green offline. **There is no Critical, High, Medium or Low finding, and Y1 is correct. F3 = `9795dca` meets hard rule 12 for its code and can carry the freeze.**
- **X1** is docs only and fixed in this PR. Merging it keeps F3 as the candidate, because a Markdown-only diff passes the T-to-D check.
- **CI** has not run on F3 itself, because of the billing lock. The CI evidence is the green run on `1781a70`, whose code is identical.
- **The owner names the freeze.**

Any deploy still needs the owner's separate go, with Sepolia first.

## Audits on the freeze commit `ac02d1a` (25 Nov 2026)

Owner (25 Nov): "freeze is ac02d1a. Run both audits read-only on ac02d1a and report findings; any fixes as separate
draft PRs only, no deploy, no mainnet, no merge."

**F2 = `ac02d1a97c6b117c61a0db769109e4d7be957e59`**, the merge of #96 on `main`.
- **What changed in `contracts/` since the previous freeze F = `9c0e1b4`.** Only U25:
  - the Z1 and Z2 fixes in `ClawGuard.sol` and `IClawGuard.sol`;
  - comment fixes in `DeployGuards.sol` and the `foundry.toml` header;
  - `ReviewZ.t.sol` and `MidDayLimits.invariant.t.sol`;
  - `.gas-snapshot`.
- **How it was checked.** Every check below ran offline on detached checkouts of F2. No RPC, no transaction, and no key of any kind were used, anvil's public development keys included. `make demo` and the Playwright smokes ran only in CI.

### Bytecode of F2

solc 0.8.39, optimizer 200, `cancun`, no metadata. Built with `forge build --force`:

| Contract | Creation (bytes) | Runtime (bytes) | keccak256 of the runtime bytecode |
|---|---|---|---|
| `ClawGuard` | 15,387 | 13,746 | `0xfd3d58e82a71eaf6628e974ac40d29577c85fcb2b5227c0dcc41f7b0d7fa428c` |
| `PolicyEngineSol` | 2,368 | 2,340 | `0x30f8481243b11d40b9f129569b59ac55c70adec35e8187a652ef26b08749ec6c` |
| `MockPerpVenue` | 805 | 636 | `0x8912849ee28f2c9eb4d5f16273dd948af218735beb020b6ef18576a817b7f3e1` |
| `TestToken` | 2,743 | 1,955 | `0xea22d4b845886e9749861b84805ec1fdf37e18ec816858da360e47e4d02a012c` |

The reviewer built F2 with both 0.8.37 and 0.8.39 and got identical bytes for all four contracts.

### Step 2: self-review checklist on F2 (author)

- **C1–C24.** Re-checked on F2.
  - The C21 and C24 counts match: 224 tests (185 unit, 19 fuzz × 10,000 runs, 20 invariants), 100% lines (252/252), 97.78% branches (88/90).
  - A script checked that all 68 test names and groups cited in C1–C24 exist at F2, and all pass.
- **C6 and C7.**
  - `tx.origin`, `delegatecall`, `selfdestruct` and `assembly` appear only in the ClawGuard doc comment.
  - There is nothing `payable` and no `receive` or `fallback`.
  - There are no `unchecked` blocks.
- **S1–S4.** The suppressions in the code match the table:
  - `ClawGuard`: 10, 5 of them with `incorrect-equality`;
  - `TransferLib`: 1;
  - `Deploy.s.sol`: two start/end blocks.
- **The 2 uncovered branches** (`ClawGuard.sol:186`, `VenueNotSet` in `approvePending`, and `:332`, the agent check in `acceptOwnership`) are the same defensive branches as at F. Neither can be reached, and the reviewer agrees.
- **Stylus, O, W and P rows.** They hold. The Stylus engine and `IPolicyEngine` are unchanged.

| # | Sev. | Touches | Author's note | Status |
|---|---|---|---|---|
| SR4 | Info | other (maintenance) | The Z1 fix builds the re-check `Order` field by field. If `Order` ever gains a field, this copy must gain it too, or the engine re-checks a default value. The receipt-hash fuzz test would not catch a field missing only from the re-check copy | **Answered:** `ClawGuardTypes` is append-only and part of the receipt format. Any change to `Order` must update `approvePending`'s copy, and should come with a test |

### Step 3: second-opinion pass on F2

**How it ran.**
- A fresh, separate review session reviewed `contracts/src`, `contracts/script` and the compiler settings at F2. It was neither the author of U25 nor the session that reviewed F.
- It worked on its own detached checkout, was given the code, and was told to treat the docs as claims.
- Limits: offline; no RPC, no transaction, no key, no anvil, no `.env`.
- Its probe copies were made without `.git`, so no git command could reach its worktree, and it confirmed HEAD = F2 and a clean status before and after.
- The only key-shaped value involved is the made-up `0xA11CE` that the repo's own test `test_RevertWhen_RunOnArbitrumOneWithoutMainnetGoOrInCi` sets. That test refuses before anything is broadcast.

**Its tool results:**
- 224 tests;
- the same suite passes with another fuzz seed (`0x5eed2b0b7a11`);
- coverage as in step 2;
- slither 0;
- 0.8.37 and 0.8.39 give identical bytes.

**Mutation check.** It put F's alias back and removed both Z2 checks. Its Z1 and Z2 probes and its invariant fail on that mutant, which paid the agent 2,588,407 token units, and pass on F2.

**The author re-ran its 12 probes** (10 unit tests and 2 invariants) on an identical copy of F2, and all pass.

**Result: no Critical, High, Medium or Low finding. Z1 and Z2 are fully fixed.**
- **Z1.** `held.order` is never written after it is loaded. Both receipts and the venue get the order exactly as proposed, also when the engine answers NeedsOwnerOk to everything. Calldata that is not canonical reverts, so the hold hash always equals the stored order's hash.
- **Z2.** `isReceiver` is written only in `setReceiver`, and `agent` only in the constructor (when no receivers exist) and in `setAgent`; both now check. Vault funds leave only through a listed receiver or the owner's `withdraw`.

| # | Sev. | Touches | Finding | Status |
|---|---|---|---|---|
| Y1 | Info | other (operations) | `setToken` checks for code even when unlisting. A listed token whose code is gone can then never be unlisted, and transfers in it revert inside the token call with no receipt instead of being blocked. Code can disappear through an EIP-7702 delegation cleared later, or a contract created and destroyed in one transaction. Contrived; no effect on funds, limits or pause (probe `test_P6_*`, re-run by the author) | **Fixed after the freeze in #97** (merged 26 Nov): the code check applies to listing only. A contract change, so `main` (`9795dca`) no longer matches `ac02d1a` |
| Y2 | Info | limits, pause (docs) | T15, S2 and C20 said the sequencer's timestamp bound affects "at most one day's counter near midnight". The reviewer flagged this as speculative; the author verified it on docs.arbitrum.io ("Block numbers and time", read 25 Nov 2026): a block timestamp may be up to 24 hours earlier or 1 hour later than the current time. So expired rules can stay live for up to a day, and pause, not expiry, is the hard stop | **Doc fix in draft #98** (Markdown only, freeze unchanged) |
| Y3 | Info | docs | Three wording slips:<br>- AUDIT_SCOPE cites C1–C23 (C24 exists);<br>- C5 says "before any external call", but the engine's STATICCALL and `setToken`'s `decimals()` are read-only calls that come before any write;<br>- C8 names only one of the two TransferLib test groups | **Doc fix in draft #98** |

**Residual behaviour, by design and not findings** (the reviewer's probes P5, P7, P8):
- a replaced agent key can be listed and then paid by the new agent;
- addresses the agent controls, other than its own key, are invisible to the guard;
- guards deployed before U25 lack the Z2 check;
- the agent can use up the day's budget before an approve lands (H7.2);
- a restored agent key revives its held orders (R4, K2).

**Areas the reviewer checked and found sound:**
- access control, two-step ownership and renounce;
- the agent's powers;
- pause and expiry applied by the guard;
- the engine-answer re-checks;
- `_record` across UTC days and after mid-day limit changes;
- held orders;
- arithmetic;
- the transient lock, which is released after a revert;
- `TransferLib` and ETH rejection;
- `setToken`'s decimals check and `_checkLimits`;
- the deploy script: `run()` is the only entry point; chains 31337, 421614, and 42161 only with `MAINNET_GO=yes` outside CI; the RPC chain id is checked; the rules are checked twice; `SafeCast` on the expiry;
- the compiler settings.

### Step 4: tools on F2

| Tool | Result |
|---|---|
| `forge fmt --check`, `forge build --force --sizes --deny warnings`, `forge lint` | OK, 0 warnings; `ClawGuard` runtime 13,746 B |
| `forge test` | 224 passed, 0 failed (185 unit, 19 fuzz × 10,000 runs, 20 invariants × 256 runs × 128 calls) |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines (252/252), 97.78% branches (88/90); `coverage-gate` 90/90 passes |
| slither 0.11.6 | 0 findings (74 contracts, 102 detectors) |
| `gen-abi --check`, `gen-vectors --check` | OK |
| Off-chain eslint, tsc, vitest | OK; 438 passed |
| Web eslint, tsc, vitest with coverage, vite build, bundle scan, CSP | OK; 641 passed |
| copy-lint, gitleaks (full history and self-test) | OK |

**CI on F2:** run [45570705947](https://github.com/metafrogmeme-droid/ARB/actions/runs/45570705947) (ci #262), push to `main`: **success, all
10 jobs**, including `make demo` and the Playwright smokes.

### Verdict on F2

Both audits ran on F2, with every tool green locally and in CI. **There is no Critical, High, Medium or Low finding, and
Z1 and Z2 are confirmed fixed. F2 = `ac02d1a` meets hard rule 12 for its code and can carry the freeze.** The
three Info items do not block it:
- **Y2 and Y3** are docs only (#98). Merging them keeps the freeze, because a Markdown-only diff passes the T-to-D check.
- **Y1** is an optional contract change (#97). Merging it moves the freeze off `ac02d1a`, and both audits would run again. The author recommended keeping `ac02d1a` as the freeze and carrying #97 into the next contract change after any external audit (OPEN_QUESTIONS U27).
- **Update 26 Nov:** the owner merged #98 and #97, then #99. `main` is now `9795dca`. Everything in `contracts/` that this audit covers is unchanged there, except the Y1 change. Both audits on `9795dca` are needed before it can carry the freeze; the owner asked for them (U28). They are done: see "Audits on the freeze candidate `9795dca`" above.

Any deploy still needs the owner's separate go, with Sepolia first.

## Audits on the freeze commit `9c0e1b4` (24 Nov 2026)

Owner (24 Nov): "Freeze is 9c0e1b4. Run both audits on it, offline only, no transactions, results as a draft PR
or report."

**F = `9c0e1b494f62c47730fedd6939b1fedec6e87d20`**, the merge of #94 on `main`.
- What `contracts/` changed since T2 `972f8b6`, the last commit with an independent review of the contracts:
  - the 24 pragma lines and `solc_version` (TD-1);
  - U17 in `ClawGuard.sol` and `IClawGuard.sol` (C23);
  - three new test files and `.gas-snapshot`.
- `contracts/script`, `PolicyEngineSol`, `TransferLib`, `MockPerpVenue` and `TestToken` changed only on their pragma lines. `stylus/` is unchanged.
- Every check below ran offline on detached checkouts of F. No RPC, no transaction, and no key of any kind were used, anvil's public development keys included. `make demo` and the Playwright smokes ran only in CI.

### Bytecode of F

solc 0.8.39, optimizer 200, `cancun`, no metadata. Built with `forge build --force`:

| Contract | Creation (bytes) | Runtime (bytes) | keccak256 of the runtime bytecode |
|---|---|---|---|
| `ClawGuard` | 15,173 | 13,532 | `0x20047e0eba1b7a0845f1a95ec72f810fb20e12be483c37a9268802b9093cae48` |
| `PolicyEngineSol` | 2,368 | 2,340 | `0x30f8481243b11d40b9f129569b59ac55c70adec35e8187a652ef26b08749ec6c` |
| `MockPerpVenue` | 805 | 636 | `0x8912849ee28f2c9eb4d5f16273dd948af218735beb020b6ef18576a817b7f3e1` |
| `TestToken` | 2,743 | 1,955 | `0xea22d4b845886e9749861b84805ec1fdf37e18ec816858da360e47e4d02a012c` |

- `PolicyEngineSol`, `MockPerpVenue` and `TestToken` give the same compiler output as at the M8 pin (TD-1).
- `ClawGuard` differs from the M8 build by U17 only.
- The reviewer built F with both 0.8.37 and 0.8.39 and got identical bytes for all four contracts.

### Step 2: self-review checklist on F (author)

- **C1–C23.** Re-checked on F.
  - The rows that rest on unchanged code hold as written.
  - C21 and C23 match F: 211 tests (177 unit, 17 fuzz × 10,000 runs, 17 invariants), 100% lines (251/251) and 97.73% branches (86/88).
  - A script checked that all 65 test names and groups cited in C1–C23 exist at F, and all pass.
- **C6 and C7.**
  - `tx.origin`, `delegatecall`, `selfdestruct` and `assembly` appear only in the ClawGuard doc comment.
  - There is nothing `payable` and no `receive` or `fallback`.
  - There are no `unchecked` blocks.
- **S1–S4.** The suppressions in the code match the table:
  - `ClawGuard`: 10 `slither-disable-next-line`, 5 of them with `incorrect-equality`;
  - `TransferLib`: 1;
  - `Deploy.s.sol`: two start/end blocks.
- **The 2 uncovered branches of 88 are defensive and cannot be reached:**
  - `approvePending`'s `VenueNotSet`: a held order needs a venue, and `setVenue` never sets zero;
  - `acceptOwnership`'s agent check: `transferOwnership` and `setAgent` keep the pending owner and the agent apart.
- **S-1 to S-5 (Stylus).** `IPolicyEngine` and the Stylus engine are unchanged apart from the pragma line, and the 251-vector differential is green in CI on F.
- **O and W rows.** Unchanged since T9 except the U17 error sentences in `writeErrors.ts`, which now carries a test that every guard error has a sentence.
- **P1–P5.**
  - P1: gitleaks is clean over the full history, and its self-test passes.
  - P2: slither 0.
  - P3: 28 of 28 `uses:` lines are pinned by SHA, and lockfiles are committed.
  - P4: CI holds no keys.
  - P5 stays open: not audited by a third party.

| # | Sev. | Touches | Author's note | Status |
|---|---|---|---|---|
| SR1 | Info | docs | `docs/AUDIT_SCOPE.md` said `contracts/src` imports nothing outside itself. `TestToken.sol` imports OpenZeppelin `ERC20` (submodule `cab1993`, package 5.7.0) | **Fixed** in this docs PR |
| SR2 | Info | docs | S4 named `Deploy.deploy`; it has been `_deploy` since N2 (#66) | **Fixed** in this docs PR |
| SR3 | Info | other (deploy) | Since U17 the constructor refuses an expiry at or before the block time. `Deploy.s.sol` works out `expiresAt` in forge's simulation, so a rules file whose `expiresInSeconds` is shorter than the time to inclusion makes the guard creation revert at broadcast. It fails closed: forge stops, and the engine may be left deployed. `demo/rules.json` uses 604,800 s | **Answered:** no change; keep `expiresInSeconds` in days |

### Step 3: second-opinion pass on F

**How it ran.**
- A fresh, separate review session reviewed `contracts/src`, `contracts/script` and the compiler settings at F. It was not the author of U17 or TD-1.
- It worked on its own detached checkout, was given the code rather than the author's conclusions, and was told to treat the docs as claims to verify.
- Limits: offline; no RPC, no transaction, no key, no anvil, no `.env`; probes only in scratch copies.
- It confirmed HEAD = F and a clean status, both before and after.
- **It reported one slip itself.** It ran `git checkout -- .` inside a scratch copy whose `.git` file still pointed at its worktree. That rewrote only the copy's files, and at most refreshed the worktree's index stat cache. The author re-checked afterwards: HEAD = F and the status is clean.
- The only key-shaped value involved is the made-up `0xA11CE` that the repo's own test `test_RevertWhen_RunOnArbitrumOneWithoutMainnetGoOrInCi` sets. That test refuses before anything is broadcast.

**Its tool results** matched step 4: 211 tests, the same coverage, and slither 0.
- It could not check the 0.8.39 bug list against the official source, because it had no network access.
- It notes that 0.8.39 was 5 days old at the freeze, so "no known bugs" carries little weight on its own. The identical bytecode across 0.8.37 and 0.8.39 is the stronger evidence.

**The author re-ran its 7 probe tests** on an identical copy of F, and all pass. So the behaviour in Z1 and Z2 is real.

**Result: no Critical, High or Medium finding.** Nothing lets the agent change rules, move funds outside the listed
receivers and caps, approve its own order, or get past pause or expiry.

| # | Sev. | Touches | Finding | Status |
|---|---|---|---|---|
| Z1 | Low | other: receipt integrity | **In `approvePending`, `Order memory recheck = held.order` aliases the memory copy**, so clearing `ownerOkRequested` for the re-check also clears it in `held.order`. For an order held only because the agent flagged it:<br>- the approve receipt's `payloadHash` is the hash of the flag-cleared order, while the hold receipt and a reject carry the proposed order's hash;<br>- the venue receives the flag-cleared order.<br>No effect on funds, limits or pause: every other field is the same, and the order still passes every rule. Present in every deployed build. Not caught so far: `test_ApproveKeepsTheAgentAskedFlagOutOfTheWay` does not check the hash, and the demo's held order is held by threshold; the scripted demo never sends a flagged order. The web Pending page compares the stored order with the hold receipt only, so it is not affected (probes `test_Z1_*`) | **Fixed (U25, "go", 25 Nov), after the freeze:** `approvePending` builds a separate copy with the flag cleared for the re-check, so both receipts and the venue get the order as proposed (`ReviewZ.t.sol` `test_Z1_*`, `testFuzz_Z1_BothReceiptsOfAHeldOrderCarryTheSameHash`). See "U25 fix after the freeze" below |
| Z2 | Low | funds (bounded by the per-transfer and daily caps; needs an owner action) | **On-chain, the agent's own address can be a listed receiver.**<br>- `setReceiver(agent, true)` is accepted.<br>- `setAgent(x)` is accepted when `x` is already a listed receiver, for example a payout wallet reused as the new agent key.<br>A hijacked agent can then pay itself up to the caps. The deploy script refuses a role address as a receiver (K1), but only at deploy time. T31 and C23 did not list this case, and their reason ("no list to compare against") does not apply, because the guard knows the agent (probes `test_Z2_*`) | **Fixed (U25, after the freeze):** `setReceiver` refuses to list the agent and `setAgent` refuses a listed receiver (`AgentIsReceiver`); taking an address off the list needs no check (`ReviewZ.t.sol` `test_Z2_*`, `testFuzz_Z2_TheAgentIsNeverAListedReceiver`, invariant `invariant_Z2_TheAgentIsNeverAListedReceiver`). The deployed guards predate the fix; their only listed receiver is `0x1111…1111` |
| Z3 | Info | limits (test evidence) | No invariant suite combines `setLimits` with proposals, so mid-day limit changes were backed by reasoning only. The reviewer's probe (10,000 runs, with the real engine and with an always-allow engine) finds the behaviour sound. After the owner lowers a cap, `today().spent` can sit above it, but no allowed proposal goes past the cap or count in force | **Fixed (U25, after the freeze):** `MidDayLimits.invariant.t.sol` mixes owner limit changes mid-day, receiver and agent edits, day changes and proposals (real engine or an always-allow engine); `invariant_Z3_AllowedNeverPassesTheLimitsInForce`, `invariant_Z3_StoredLimitsAlwaysFitTogether` |
| Z4 | Info | limits, pause (operations) | Since U17, on an expired guard any `setLimits` must carry a future expiry. So tightening a rule while expired also re-arms the agent the moment it lands | **Documented** in T31 (this PR): pause first, then `setLimits`, then unpause |

**Doc claims corrected in this PR** (Markdown only):
- K8 and N7 said a comment change in `contracts/src` changes the bytecode metadata. It does not: `bytecode_hash = "none"` and `cbor_metadata = false`, which the reviewer re-checked. It changes only the verified source, so it still moves the freeze. Notes are added to both rows.
- SR1 and SR2 above.
- T30 said `EngineDefence.t.sol` has 31 tests; it has 38.
- C11 says "4 of its 5" invariants; the suite now has 7.
- C9 now notes Z1.
- T31 and C23 now list Z2 and Z4.

**Stale text left as is**, because changing it moves the freeze. All of these are comment-only and would not change the bytecode:
- the `DeployGuards.sol` header still says `ClawGuard.setLimits` checks none of the rules, which has been stale since U17 (the author missed it in #92);
- the `_decimals` comment in `ClawGuard.sol` (N7);
- the `foundry.toml` header (K8);
- the `payloadHash` NatSpec in `IClawGuard.sol`, which does not hold for Z1's case until Z1 is fixed.

**Areas the reviewer checked and found sound:**
- access control and two-step ownership, renounce, and the guardian's pause-only role;
- the agent's powers: external calls go only to the owner-set engine (read-only), the owner-set venue and listed tokens;
- pause and expiry applied after the engine;
- `_validPair`, the guard's own order value, `_orderFloor` and `_transferFloor`;
- `_record` with the daily cap and count, including mid-day limit changes (Z3 probe);
- held-order accounting;
- rounding and overflow;
- checks-effects-interactions and the transient lock, which is released between calls within one transaction (probe);
- `TransferLib`, ETH rejection, and `setToken`'s decimals check;
- U17's ordering and boundaries;
- the deploy script: `run()` is the only entry point; the chain allowlist; `MAINNET_GO` and CI; the RPC chain id; the rules checks before the broadcast; roles, team wallet and cgTEST;
- the compiler settings.

### Step 4: tools on F

| Tool | Result |
|---|---|
| `forge fmt --check`, `forge build --force --sizes --deny warnings`, `forge lint` | OK, 0 warnings; `ClawGuard` runtime 13,532 B |
| `forge test` | 211 passed, 0 failed (177 unit, 17 fuzz × 10,000 runs, 17 invariants × 256 runs × 128 calls) |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines (251/251), 97.73% branches (86/88); `coverage-gate` 90/90 passes |
| slither 0.11.6 | 0 findings (70 contracts, 102 detectors) |
| `gen-abi --check`, `gen-vectors --check` | OK |
| Off-chain eslint, tsc, vitest | OK; 438 passed |
| Web eslint, tsc, vitest with coverage, vite build, bundle scan, CSP | OK; 640 passed |
| copy-lint, gitleaks (full history and self-test) | OK |

**CI on F:** run [45231806743](https://github.com/metafrogmeme-droid/ARB/actions/runs/45231806743) (ci #258), push to `main`: **success, all
10 jobs**. That covers contracts, slither, demo (`make demo` DEMO OK), offchain, web, web-e2e, stylus (251-vector differential), audit, copy-lint
and gitleaks.

### Verdict on F

Both audits ran on F: the self-review checklist (step 2) and an independent second-opinion pass (step 3), with
every tool green locally and in CI (step 4). **There is no Critical, High or Medium finding.** Two Low findings are
open, Z1 (the receipt hash when approving a flagged order) and Z2 (the agent as a listed receiver). Both have
small proposed fixes that change `contracts/src`. Both are also present in the deployed guards, where neither has a
live path in the recorded runs: the guards are paused, the only receiver is `0x1111…1111`, and no flagged order was
approved.

The choice is the owner's (OPEN_QUESTIONS U25):
- **(a)** Keep F as the freeze. Z1, Z2 and the stale comments go to any external auditor as known findings, and Z2's operating rule applies.
- **(b)** Fix Z1, Z2, the four stale comments and the Z3 test gap in one small PR. Its merge commit becomes the new freeze and needs steps 2–4 again.

The author recommends (b) before any new deploy of this code. Either option meets hard rule 12, as long as the
commit that is deployed is the one that was audited. Any deploy still needs the owner's separate go.

### U25 fix after the freeze (25 Nov 2026)

Owner (25 Nov), in reply to the U25 question: "go", meaning option (b). One contract PR, written tests first. It
**moves the freeze:** the merge commit of this PR is the next freeze candidate, and it needs both audits and every
check again before it can carry the pin. F's evidence above covers F only.

| Item | Change | Tests (failing before the fix, passing after) |
|---|---|---|
| Z1 | `approvePending` re-checks a separate `Order` built with `ownerOkRequested: false`, so `held.order` stays as proposed for the receipt and the venue | `ReviewZ.t.sol`: 4 unit tests and `testFuzz_Z1_BothReceiptsOfAHeldOrderCarryTheSameHash`. Before the fix, 4 of these 5 failed; `test_Z1_TheRecheckStillIgnoresTheAgentsRequest` passes both ways |
| Z2 | `setReceiver(agent, true)` and `setAgent(<listed receiver>)` revert `AgentIsReceiver(address)`. Unlisting never needs a check, so state from before the fix can always be cleaned up | `ReviewZ.t.sol`: 4 unit tests and `testFuzz_Z2_TheAgentIsNeverAListedReceiver`; `invariant_Z2_TheAgentIsNeverAListedReceiver`. Before the fix, 4 of these 6 failed; unlisting and the unlisted-then-agent path pass both ways |
| Z3 | New `MidDayLimits.invariant.t.sol`: owner limit changes mid-day, receiver and agent edits, day changes and proposals with the real engine or an always-allow engine | The 2 Z3 invariants pass before and after, which is the reviewer's "sound". A run logged 22 limit changes and 11 allowed proposals, so it is not vacuous |
| Comments | `DeployGuards.sol` header (on-chain checks since U17 and U25), the `_decimals` comment (N7), the `foundry.toml` header (K8), and the `payloadHash` and setter NatSpec in `IClawGuard.sol` | None (comments only) |

**Ripple.**
- `abi.ts` regenerated with `AgentIsReceiver`.
- The web gives a sentence for it, with a test; the every-error test also covers it.
- `.gas-snapshot` regenerated:
  - `approvePending` about +188 gas (the copy);
  - `setAgent` about +2,212 (one storage read of the receiver list);
  - `setReceiver` about +40 when listing;
  - `ClawGuard` deploy about +43k, runtime 13,532 → 13,746 B;
  - propose and reject unchanged.

**Local checks on the U25 branch:**
- fmt, build with warnings denied, and lint: OK;
- 224 tests (185 unit, 19 fuzz × 10,000, 20 invariants);
- coverage 100% lines (252/252), 97.78% branches (88/90);
- slither 0 findings;
- `gen-abi` and `gen-vectors`: OK;
- off-chain 438, web 641;
- copy-lint and gitleaks: OK.

## Static analysis (slither 0.11.6, CI job `slither`, fails on low and above)

Current result: **0 findings** over `contracts/src` and `contracts/script`. Every suppression is
line-level, names its detector, and is listed here with its reason.

| Id | Detector | Where | Why it is suppressed |
|---|---|---|---|
| S1 | `incorrect-equality` | `ClawGuard.proposeOrder`, `proposeTransfer`, `approvePending`, `_validPair` (U11), `_orderFloor` (U16) | Slither sees `block.timestamp` flow into the engine call and flags every `==` on the engine's answer. The comparisons are on the `Outcome` enum, where `==` is the only correct comparison. |
| S2 | `timestamp` | the same three functions, `ClawGuard.today`, `ClawGuard._record`, `_vetOrderAnswer`, `_validPair`, `_pauseAndExpiry` (U11), `_orderFloor` (U16), `_checkLimits` (U17: the expiry must be after the block time) | The UTC-day counters and the rules expiry are defined on `block.timestamp` (CLAUDE.md §2). The sequencer can move timestamps only within protocol bounds: up to 24 hours behind or 1 hour ahead of the current time. Threat model T15 covers the effect: the day counters can roll over up to a day late, and expired rules can keep allowing proposals for up to a day; pause is the hard stop (review Y2). |
| S3 | `low-level-calls` | `TransferLib.transferOrRevert` | The low-level call is how the library accepts tokens that return nothing; the result and return data are checked, and non-contracts are refused (`PeripheryTest`). |

| S4 | `calls-loop` | `Deploy._deploy` (named `deploy` before N2), `Deploy.parseRules` (script only, start/end block) | Loops over the rules file in an off-chain deploy script. If any call reverts the whole deploy must abort, which is the intended behaviour; the detector's concern (one failing item blocking an on-chain loop) does not apply. The detector stays on for `contracts/src`. |

Fixed instead of suppressed (M3c): `unused-return` and then `write-after-write` on the forge-std
JSON serializer calls in `Deploy._writeDeployment` (the accumulate-by-key pattern); the file is now
built with `string.concat`.

Fixed instead of suppressed (M2b): `shadowing-local` on eight `IClawGuard` parameter names
(renamed).

## Self-review checklist (M7 7.1)

Done by the author on 3 Nov 2026 at `main` 811ed39. Status: **Yes** (holds, with evidence), **By
design** (a stated choice, with the reason), or **Open** (a known limit, with what covers it).
The second-opinion pass (7.2) is a separate section below.

### Contracts (`contracts/src`)

| # | Check | Status | Evidence |
|---|---|---|---|
| C1 | The agent can only propose: no rule change, no fund move, no unpause, no role change, no approve | Yes | `onlyOwner` on every setter, `withdraw`, `unpause`, `approvePending`, `rejectPending`; `test_AgentKeyIsLocked`, `test_RevertWhen_NonOwnerCallsAnyOwnerFunction`, `test_AgentCannotApproveItsOwnRequest`; invariant `invariant_RolesUnchanged` |
| C2 | The agent can never become owner or guardian | Yes | `transferOwnership` and `acceptOwnership` refuse the agent; `setGuardian` refuses the agent; `test_TransferOwnershipCanBeCancelledAndNeverGoesToTheAgent`, `test_PendingOwnerCannotAcceptAfterBecomingTheAgent`, `test_SetGuardianRefusesAgentOrZero` |
| C3 | Two-step ownership; renounce only with an explicit confirm argument, and only while paused | Yes | `transferOwnership` + `acceptOwnership`; `renounceOwnership(bytes32 confirm)` reverts with `NotPaused` on a running guard (U12, R9); `test_TwoStepOwnership`, `test_RenounceNeedsTheConfirmation`, `test_R9_*` |
| C4 | The guardian can only pause; only the owner unpauses; the pause holds whatever the engine says | Yes | `pause` (guardian or owner), `unpause` `onlyOwner`; the guard applies pause and expiry itself after the engine call (U11, review R2); `test_GuardianPausesOnlyOwnerUnpauses`, `test_PauseAndUnpauseAreIdempotent`, `test_PauseHoldsWhateverTheEngineSays`, `test_PauseHoldsForTransfersWhateverTheEngineSays`, `test_ExpiryHoldsWhateverTheEngineSays`, `test_ApproveWhilePausedIsBlockedWhateverTheEngineSays` |
| C5 | Checks-effects-interactions: state and the receipt are written before any external call that could change state | Yes | `proposeOrder`, `proposeTransfer`, `approvePending`, `withdraw`: `_record`, `nextId++`, pending state and `emit Decision` come before `submitOrder` / `TransferLib`; plus a `nonReentrant` guard; `test_RevertWhen_VenueReentersTheGuard`. Two read-only calls come before any write by design: the engine (`checkOrder` / `checkTransfer`, called with STATICCALL because the interface is `pure`) inside the lock, and `decimals()` in the owner-only `setToken` (wording corrected, review Y3) |
| C6 | No `tx.origin`, no `delegatecall`, no `selfdestruct`, no inline assembly, no upgradeability | Yes | `grep` over `contracts/src` finds none; no proxy; slither clean |
| C7 | Rejects ETH | Yes | No `receive`, `fallback` or payable function; `test_RejectsEth` |
| C8 | Token transfers check the return value and refuse non-contracts | Yes | `TransferLib.transferOrRevert`; `test_TransferLib_*` (2: standard, no return value) and `test_RevertWhen_TransferLib_*` (4: returns false, odd return data, not a contract, reverts) |
| C9 | Every decision writes a receipt; invalid input writes none and uses no id | Yes | `emit Decision` on every path; `test_IdsIncreaseAcrossOrdersAndTransfers`, `test_RevertWhen_InvalidProposalNoReceiptNoId`. A held order gets two receipts with the same id by design: the hold, then the owner's approve or reject (review note). A proposal that would be held while `MAX_HELD_ORDERS` already wait reverts (`TooManyHeld`): no receipt, no id (U12, R3). Both receipts of a held order carry the hash of the order as proposed, also when it was held only by the agent's flag (fixed in U25, review Z1; at the freeze `9c0e1b4` the approve receipt of such an order carried the flag-cleared hash) |
| C10 | A blocked proposal changes nothing but the receipt | Yes | `test_BlockedOrderChangesNothingButTheReceipt`, `test_TransferToUnlistedReceiverMovesNothing`, `test_TransferAboveCapMovesNothing`; invariant `invariant_VenueSawOnlyAllowedOrders` |
| C11 | The daily cap and the daily count hold whatever the engine answers | Yes | The guard works out the order value itself and refuses an engine value that differs; `_record` reverts with `EngineFault` past the daily cap or the daily count (U11, review R1). `test_RevertWhen_EngineUnderstatesTheOrderValue`, `test_RevertWhen_EngineOverstatesTheOrderValue`, `test_RevertWhen_EngineAllowsPastTheDailyCount`, `test_RevertWhen_EngineAllowsATransferPastTheDailyCount`, `test_RevertWhen_EngineAllowsOverTheDailyCap`, `testFuzz_NoEngineAnswerGetsPastTheGuard` (10,000 runs); invariants `invariant_DailyAllowedNeverExceedsTheDailyCap` and, with random engine answers, `invariant_LyingEngine_DailyCapHolds`, `invariant_LyingEngine_DailyCountHolds`, `invariant_LyingEngine_CountersMatchTheTrueValues`, `invariant_LyingEngine_NothingAllowedWhilePausedOrExpired` (`LyingEngine.invariant.t.sol`; 4 of its first 5 failed against the ClawGuard before U11; the suite has 7 since U16) |
| C12 | Orders and transfers share one daily counter; it resets per UTC day | Yes, with a limit | `test_TransfersAndOrdersShareTheDailyCounters`, `test_CountersResetOnANewUtcDay`; invariants `invariant_CountersMatchWhatWasAllowed`, `invariant_DailyCountWithinTheLimit` (with the shipped engines). Limit: the day is the calendar UTC day, so about two days' budget can be used around 00:00 UTC (review R10, THREAT_MODEL "Not stopped") |
| C13 | Held orders: not sent, not counted until approved; approval re-checks every other rule now; at most 10 wait at once; one from a replaced agent key can only be rejected | Yes | `test_HeldOrderIsStoredNotSentNotCounted`, `test_ApproveRechecksTheDailyCap`, `test_ApproveWhilePausedIsBlocked`, `test_ApproveAfterTheMarketWasDelistedIsBlocked` (owner decision Q19); `MAX_HELD_ORDERS`, `heldCount`, `test_R3_*`, `testFuzz_R3_HeldCountIsTheNumberOfHeldOrders`; `HeldByFormerAgent`, `test_R4_*` (U12) |
| C14 | Rounding never loosens a cap: order value rounds up | Yes | `test_Order_NotionalRoundsUp`, `test_Order_TinyFractionOverTheCapIsBlocked`, `testFuzz_RoundingAtThePerOrderCap`, `testFuzz_RoundingAtTheDailyCap` (10,000 runs each) |
| C15 | Rule order is stable and documented; first failure wins | Yes | `IPolicyEngine` comment; `test_Order_FirstFailureWinsInDocumentedOrder`, `test_Transfer_FirstFailureWinsInDocumentedOrder`; 251 shared vectors (`EngineVectors.t.sol`) |
| C16 | Enum values (kind, outcome, reason code) are stable | Yes | `test_KindValuesAreStable`, `test_OutcomeValuesAreStable`, `test_ReasonCodeValuesAreStable` |
| C17 | Vault tokens are conserved: they leave only through an allowed transfer or the owner's withdraw | Yes | Invariant `invariant_VaultTokensConserved`; `test_RevertWhen_VaultCannotPay_LeavesNoTrace` |
| C18 | The engine is trusted by the owner who picks it, within the guard's own limits | By design | `setEngine` is owner-only and needs a contract. The guard keeps pause, expiry, the order value, the daily cap and the daily count itself, and refuses any answer it cannot word (U11). Since U16 (#69, reviewed on T2 `972f8b6`), any answer that lets a proposal through must also pass the guard's own copy of every per-proposal rule (`_orderFloor`, `_transferFloor`, plus the F2 zero checks), or `EngineFault`; the engine then only chooses the wording of a block. **U16 is in force on the Arbitrum One M8 guards A and B** (pin `c653141`, `contracts/` identical to T2; Sourcify exact match per `docs/VERIFY.md` step 7). The Arbitrum Sepolia guards run the earlier build from `6e78457`, without it. Both shipped engines answer identically on 251 vectors; `--set-engine` re-runs them live before switching. THREAT_MODEL T30 |
| C19 | `MockPerpVenue` and `TestToken` are demo contracts | By design | The venue accepts orders only from its guard (`test_VenueAcceptsOnlyItsGuard`); the test token has one minter. Neither is a product |
| C20 | Block timestamps (expiry, UTC day) | By design | Slither S2 above. The sequencer can set a timestamp up to 24 hours behind or 1 hour ahead of the current time. Worst case with a misbehaving sequencer: the UTC-day counters roll over up to a day late (within the accepted two-days budget, R10), and expired rules keep allowing proposals for up to a day, or stop up to an hour early. Pause, not expiry, is the hard stop (THREAT_MODEL T15, review Y2 on the freeze `ac02d1a`) |
| C21 | Coverage | Yes | `contracts/src`: 100% lines (253/253), 97.80% branches (89/91) (CI gate 90/90); 227 Foundry tests: 187 unit, 20 fuzz × 10,000 runs, 20 invariants (7 with a non-conforming engine, 4 on `setLimits`, 3 mixing owner changes with proposals). Local, on the freeze candidate `9795dca` (26 Nov 2026); at the freeze `ac02d1a`: 224 tests, 97.78% branches; at the freeze `9c0e1b4`: 211 tests, 97.73% branches; at T2: 192 tests, 97.56% branches |
| C22 | Deploy script refuses Arbitrum One without `MAINNET_GO=yes`, refuses it in CI, refuses unknown chains | Yes | `DeployGuards.checkChain`; `test_RevertWhen_ArbitrumOneWithoutMainnetGo`, `test_RevertWhen_ArbitrumOneInCi`, `testFuzz_RevertWhen_AnyOtherChain`, `test_RevertWhen_RunOnArbitrumOneWithoutMainnetGoOrInCi` |
| C23 | The limits fit together: no 0 per-order cap, daily cap, decisions per day or max leverage; the per-order cap at most the daily cap; the expiry after the block time. Checked in `setLimits` and the constructor before anything is stored or emitted; the confirm threshold is the owner's choice | Yes (U17, 21 Nov 2026) | `_checkLimits` (`LimitIsZero`, `OrderCapAboveDailyCap`, `ExpiryNotInFuture`); `LimitsU17.t.sol` (13 unit, `testFuzz_U17_SetLimitsAcceptsExactlyTheConsistentOnes`, `testFuzz_U17_ConstructorAcceptsExactlyTheConsistentOnes` at 10,000 runs against `helpers/LimitsRules.sol`), `LimitsU17.invariant.t.sol` (4 invariants). Not compared on-chain: a token's per-transfer cap with the daily cap, a market max size of 0 (no list to compare against; THREAT_MODEL T31). The agent as a listed receiver is refused on-chain since U25 (C24). On an expired guard, `setLimits` must carry a future expiry, so pause first when only tightening (Z4) |
| C24 | The agent key is never a listed receiver, so it can never pay itself; both receipts of a held order carry the hash of the order as proposed | Yes (U25, 25 Nov 2026, after the freeze) | `setReceiver` refuses to list the agent and `setAgent` refuses a listed receiver (`AgentIsReceiver`); `approvePending` re-checks a separate copy with the flag cleared. `ReviewZ.t.sol` (8 unit, `testFuzz_Z1_BothReceiptsOfAHeldOrderCarryTheSameHash`, `testFuzz_Z2_TheAgentIsNeverAListedReceiver` at 10,000 runs), `MidDayLimits.invariant.t.sol` (`invariant_Z2_TheAgentIsNeverAListedReceiver`, plus the Z3 mid-day invariants) |

### Stylus engine (`stylus/policy-engine`)

| # | Check | Status | Evidence |
|---|---|---|---|
| S-1 | Same ABI as `IPolicyEngine` (selectors and the `InvalidProposal()` error) | Yes | `abi_tests`: `checkOrder` `0xc860f183`, `checkTransfer` `0x928495a0`, `InvalidProposal` `0xee032808` |
| S-2 | Same answers as `PolicyEngineSol` | Yes | 251 shared vectors in Rust (`vector_tests`), in Foundry, and deployed side by side on a Nitro node (`scripts/engine-diff.sh`: 251 of 251 identical; CI `stylus` job) |
| S-3 | No overflow: order value multiplied in U256, rounded up | Yes | `rules.rs` `notional()`; vector "largest inputs (no overflow)" |
| S-4 | No storage, no external calls, no `unsafe` | Yes | `sol_storage!` struct is empty; the methods are pure; `cargo clippy -D warnings` |
| S-5 | Gas | Open | Uncached it costs more per call than Solidity (README table). Pitched as a second independent implementation (owner decision U9); the cached Sepolia figure comes from the operator run (6.6) |

### Off-chain tools and SDK (`offchain/`)

| # | Check | Status | Evidence |
|---|---|---|---|
| O1 | `cg-keys` never prints a key; `.env` mode 600, written atomically; mainnet refused; owner key replaced only with `--force --replace-owner-key` | Yes | `cg_keys.test.ts` (in-process and real-process output checks, mode 600 under umask 000, symlink refused, `ERR_MAINNET_REFUSED`, `ERR_OWNER_FORCE_REFUSED`) |
| O2 | Every network tool refuses CI and every mainnet; no override in code | Yes | `networks.ts` (`MainnetRefusedError`), `refuseSepoliaInCi`; `stylus_deploy.test.ts` (chain 42161 refused for every `stylus-sepolia` action before any other RPC call); CI steps "demo-mainnet refuses in CI", "demo-sepolia and verify-sepolia refuse in CI" |
| O3 | Keys never on a command line | Yes | `forge` gets the owner key through its environment only; `cargo stylus` through a mode-600 file in a private temp dir, deleted after (`withKeyFile`) |
| O4 | Output is redacted | Yes | `Secret` wrapper plus `redact` on every log line (`log.ts`); `networks_log.test.ts` |
| O5 | Only three user-facing verdict strings; unknown pairs never invent a fourth | Yes | `sdk/decode.ts` throws on an impossible pair; `decode.test.ts`; copy-lint in CI over README, docs, web, CLI and demo output |
| O6 | Receipts come from logs, not an indexer | Yes | `sdk/receipts.ts`; `receipts.test.ts` |

### Web UI (`web/`)

| # | Check | Status | Evidence |
|---|---|---|---|
| W1 | No key in the browser, no local signing, no server | Yes | `hardening.test.ts` (T18, T19), bundle scan in CI (T18, T20) |
| W2 | Writes only from the owner's own wallet, on the guard's chain, after a simulate and a plain summary | Yes | `writeGate.ts` (400-row table test), `writeButton.test.tsx`, e2e smoke 6 |
| W3 | Approve only when the held order hashes to its receipt's payloadHash | Yes | `pending.ts` (T23); `pending.test.ts`, e2e smoke 4 |
| W4 | No `dangerouslySetInnerHTML`; strict CSP | Yes | ESLint rule; `hardening.test.ts` (T26); e2e smoke 1 (no CSP violation) |
| W5 | Amounts are bigint only in the editor and the dry run (no float) | Yes | ESLint no-float rule on `rulesEdit.ts`, `RulesEditor*.tsx`, `dryRun.ts`, `TryOrderView.tsx`; `noFloat.test.ts` |
| W6 | "Try an order" signs nothing and asks the guard's own engine at one block | Yes | `dryRun.test.ts`; e2e smoke 7 (`nextId` unchanged); THREAT_MODEL T29 |
| W7 | Clickjacking when hosted | Open | `frame-ancestors` cannot go in a meta tag; it goes in the host's headers if the UI is ever hosted (T28, owner decision U3: no hosting yet) |

### Process

| # | Check | Status | Evidence |
|---|---|---|---|
| P1 | No secrets in the repository or its history | Yes | gitleaks over the full history plus a self-test in CI; pre-commit hook |
| P2 | Static analysis clean | Yes | slither 0 findings (table above) |
| P3 | Dependencies pinned and audited | Yes | Lockfiles committed, `npm ci`, CI `audit` job (high and above); actions pinned by SHA; Rust toolchain and cargo-stylus pinned |
| P4 | Mainnet never run by CI or the agent | Yes | CI holds no keys and no RPC; refusals above; M8 runs only on the owner's operator computer after his go |
| P5 | Not audited by a third party | Open | Stated in the README, the UI footer and this file ("Prototype. Not audited.") |

## Second-opinion pass (M7 7.2)

An independent review on 3 Nov 2026 at `main` 811ed39, by a separate reviewer that did not write the
code, over `contracts/src`, the deploy script, the Stylus engine, `offchain/src` and `web/src`. Result:
no critical or high finding; under the shipped engines the agent cannot change rules, move funds,
approve its own held order or get past pause or expiry. The author re-checked every finding against
the code; all of them hold.

| # | Severity | Finding | Status |
|---|---|---|---|
| R1 | Medium | `_record` counts the order value the engine reports and does not re-check the daily count, so a non-conforming engine could allow an order with a reported value of 0 or past `maxOrdersPerDay` | **Fixed** (U11): the guard works out the order value itself and refuses a different one; `_record` checks the daily count (`EngineDefence.t.sol`) |
| R2 | Medium | Pause and rules expiry are checked only inside the engine; with a non-conforming engine the guardian's pause would not stop proposals | **Fixed** (U11): the guard applies pause and expiry itself after the engine call (`EngineDefence.t.sol`) |
| R3 | Low | Held orders are not bounded; an agent can ask for the owner's OK on every proposal and fill the Pending page | **Fixed** (U12): at most `MAX_HELD_ORDERS` = 10 wait at once; the next one reverts with `TooManyHeld` (`OwnerDecisionU12.t.sol`). T3 updated |
| R4 | Low | A held order outlives `setAgent`: the old agent's held orders can still be approved | **Fixed** (U12): `approvePending` reverts with `HeldByFormerAgent`; reject still works, and the Pending page turns Approve off for such an order (`OwnerDecisionU12.t.sol`, `pending.test.ts`) |
| R5 | Low | Approving while paused or expired uses the held order up for good, and the UI offered Approve | **Fixed** (this PR): Approve disabled with a reason while paused or expired (`writeGate.ts`, `writeGate.test.ts`) |
| R6 | Low | `setToken` accepts a token of any decimals, so the shared daily cap means something different per token | **Fixed** (U12): listing a token needs `decimals() == 6`, else `TokenNotSixDecimals`; taking a token off the list needs no check (`OwnerDecisionU12.t.sol`). Since review Y1 (freeze `ac02d1a`, Info) the contract check applies to listing only too, so a token whose code is gone can still be unlisted (`ReviewY.t.sol`) |
| R7 | Low | `demo-mainnet` also read `MAINNET_GO` from `.env`, turning one go into a standing one | **Fixed** (this PR): shell only (`mainnet_preflight.ts`, test). Never put `MAINNET_GO` in `.env` |
| R8 | Info | Guard page said proposals are "held back" while paused; they are blocked and dropped | **Fixed** (this PR): "every proposal is blocked until the owner unpauses" |
| R9 | Info | `renounceOwnership` works while the agent is still active, which would freeze the rules and the vault | **Fixed** (U12): renounce needs a paused guard (`NotPaused`) as well as the confirmation value, so the agent is stopped for good (`OwnerDecisionU12.t.sol`) |
| R10 | Info | The daily counters reset on the calendar UTC day, so about two days' budget can be used around 00:00 UTC | Answered: accepted for the prototype; listed under "Not stopped" in THREAT_MODEL; C12 says so |
| R11 | Info | An engine answer that is not a valid (outcome, reason) pair still gets a receipt (for example "Needs your OK" on a transfer, where nothing is held) | **Fixed** (U11): the guard refuses such a pair with `EngineFault` (`EngineDefence.t.sol`) |

Claims the reviewer found the code does not back, all corrected in this PR: C4, C9 (a held order
has two receipts by design), C11, C12, T3, T30. One more is a spec difference, not a code gap: the
brief names WalletConnect, which owner decision U2 left out.

## Before Arbitrum One (M8): both audits on the deploy commit

Hard rule 12 asks for two audits before any mainnet deploy, and they must cover the code M8 deploys.
The self-review checklist (M7 7.1) and the second-opinion pass (M7 7.2) ran on `main` 811ed39, before
the hardening from U11 (#45) and U12 (#48) (runbook review MR2). Right before M8, on the commit M8
will deploy:

| Step | Done when | Record |
|---|---|---|
| 1. Pin the commit | The M8 PR names one commit hash; no contract change after it | **Candidate: T2 = `972f8b6`** (merge of #72), reviewed and checked ("Review and checks on T2" below). The pin is T2, or the docs-only commit D that records this, once D passes the T-to-D check and every check runs again on D. Any later change outside Markdown under `docs/` and `README.md` (for example the G1(b) tooling follow-up) moves the pin again and needs a fresh review. `bffd576` (T) is not pinnable. Earlier pins: `5854d11`, `bcf9ee0` |
| 2. Self-review checklist | Every C, S and P row above re-checked on that commit, with any change noted | Done on T2 (below; C21 counts updated in #72). Earlier: T (`bffd576`), `bcf9ee0`, `5854d11` |
| 3. Second-opinion pass | A separate reviewer (not the author) reviews `contracts/src` and `contracts/script` at that commit; each finding fixed or answered here | Done on T2: findings G1–G4, below, each answered (G1 by a runbook rule; tooling follow-up G1(b) separate). Earlier: T (F1–F10; F1 and F2 fixed in #72), `bcf9ee0` (K1–K8), `5854d11` (N1–N8) |
| 4. Tools | slither 0 findings, `forge test` and coverage gate green, CI green on that commit | Done on T2: CI run [42460251958](https://github.com/metafrogmeme-droid/ARB/actions/runs/42460251958) (ci #211), success; local checks below. Earlier: T, CI run [42455126908](https://github.com/metafrogmeme-droid/ARB/actions/runs/42455126908) |
| 5. Owner's go | The owner's own words, quoted in the M8 PR, after steps 1-4 | (M8) |

## Candidate after the U16 fix (record from 8 Nov; since reviewed on T2 and deployed in M8)

Kept as written on 8 Nov. U16 was then reviewed on T2 `972f8b6` and deployed on the Arbitrum One guards in M8 (pin
`c653141`); see "Audit code freeze prep" at the top. `setLimits` was changed later by U17 (C23).

Owner decision U16 (8 Nov 2026): fix N1 before M8 by reverting `EngineFault`; fix K1 in the deploy
script only; leave `ClawGuard.setLimits` unchanged, with its gap documented (THREAT_MODEL T31,
OPEN_QUESTIONS U17). Leaving it out is **not** a security sign-off.

What the fix changes:
- `contracts/src/ClawGuard.sol`: on an answer that lets a proposal through, the guard checks its own
  copy of the per-proposal rules (`_orderFloor`, `_transferFloor`) and reverts `EngineFault` on any
  breach. Orders: market listed, max size, per-order cap, leverage, and on propose the owner-OK hold
  (flag or threshold). Transfers: token listed, receiver listed, per-transfer cap. Blocked answers,
  pause and expiry, the daily counters and `setLimits` are unchanged. No ABI change.
- `contracts/script/DeployGuards.sol`, `Deploy.s.sol`: `checkRules`, called after the rules file is
  read and again before the broadcast.

**Evidence status: none yet for the code that would be deployed.**
- **T (tested commit):** the merge commit of the fix PR on `main`. Its full SHA, the fresh
  independent review (every finding fixed or answered) and the link to its green CI run are
  recorded here in a later docs PR. Until then steps 2–4 above are open.
- **D (final pin, if a docs commit follows T):** recorded in that PR's description or a release note,
  never in this file (no commit names its own hash). Before D can be the pin, the full
  `git diff T D` (additions, deletions, renames, file modes) must change only Markdown files under
  `docs/` or `README.md`; every required check runs again on D, with a linked green CI run. Any other
  change after T voids T's review and test evidence and needs a fresh review.
- **Arbitrum Sepolia:** guards A, B and C run bytecode built from 6e78457 (the same `contracts/src` as
  `bcf9ee0`). Their demo run, verified sources and owner actions are evidence for that bytecode only,
  not for this fix. A Sepolia run of the new code needs the owner's separate OK.

### Review and checks on T (8 Nov 2026): T is not pinnable

**T = `bffd576b968b72d675c9aeda6bf42a4d193d7113`**, the merge commit of #69 on `main`. Its first parent is the merge of #70 (Sepolia
evidence for guard C: `deployments/421614-C.chain-evidence.json` and `docs/VERIFY.md`, no contract
change); `contracts/` at T is byte-identical to #69's head `7240678`.

**Tools on T**, local checkout of T:

| Tool | Result |
|---|---|
| `forge build --force --sizes --deny warnings`, `forge fmt --check`, `forge lint` | OK, 0 warnings; `ClawGuard` runtime 12,849 B |
| `forge test` | 180 passed (153 unit, 14 fuzz × 10,000 runs, 13 invariants × 256 runs × 128 calls) |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines (240/240), 97.50% branches (78/80); `coverage-gate` 90/90 passes |
| slither 0.11.6 (`slither.config.json`) | 0 findings (66 contracts, 102 detectors) |
| `gen-abi --check`, copy-lint, gitleaks (full history) | OK |
| `make demo` (anvil) | `DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)` |

**CI on T:** run [42455126908](https://github.com/metafrogmeme-droid/ARB/actions/runs/42455126908) (ci #206), push to `main`: **success**, every job.

**Second-opinion pass on T.** A separate review session, not the author, reviewed `contracts/src` and
`contracts/script` at T read-only on its own detached checkout (it confirmed `git rev-parse HEAD` = T
and left the checkout unchanged). It wrote its probe tests only in a scratch copy, sent no transaction,
read no `.env`, and did not broadcast. It could see the repo docs, which hold the author's claims; it
was told to treat them as claims to verify. The author re-ran its 7 probe tests against code identical
to T: all pass, so the behaviour in F2–F7 is real. **Result: no Critical or High finding**; with the
shipped engine the agent cannot break a listed rule or get past pause, expiry or the owner-OK hold.

| # | Sev. | Finding | Status |
|---|---|---|---|
| F1 | Low | `Deploy.s.sol` checks the chain through `block.chainid`, which `forge script --chain <id>` overrides. Confirmed in a simulation on a local anvil started with `--chain-id 42161`: with `--chain 421614` the script sees 421614. Against an Arbitrum One RPC that would pass as a test network and skip the `MAINNET_GO` and CI checks, the cgTEST naming rule and the `TEAM_WALLET` handover. Not checked whether forge's broadcast step catches the mismatch (broadcasting was off-limits). Needs an operator mistake; `forgeDeploy` never passes `--chain` | **To be fixed before M8** (owner, 8 Nov): before any broadcast, `run()` compares the RPC's real chain id (`eth_chainId`) with `block.chainid` and refuses a mismatch. Fix PR pending |
| F2 | Low | The guard does not reject `size`, `limitPrice` or `leverage` of 0 itself (only the engine does). With a non-conforming engine, a 0-price or 0-size order reaches the venue, counts 0 toward the caps and skips the hold (probes `test_ZeroPriceZeroLeverageOrderReachesVenue`, `test_ZeroSizeOrderReachesVenue`) | **To be fixed before M8** (owner, 8 Nov): `EngineFault` on a zero size, price or leverage, and on a zero transfer amount or receiver. Fix PR pending |
| F3 | Medium (product) | Sell orders understate their value even with the shipped engine: the guard counts size × the agent's own limit price, so 0.01 BTC sold at a limit price of 1e-6 counts as 1 unit, and the per-order cap, the daily cap and the threshold hold do not bind; only the market max size and the orders-per-day limit do (probe `test_TinyLimitPriceSellUndercounts`) | **Answered (owner, 8 Nov): documented, no code change for M8.** Sells have no enforced notional cap; nothing may claim otherwise (THREAT_MODEL T4, README). A real fix needs a price reference (PROPOSALS C1) |
| F4 | Low | `setLimits` stores any values: `confirmAbove` = max switches off the hold; a per-order cap above the daily cap, a past expiry or a zero cap are accepted (probe `test_SetLimitsDisablesHold`) | **Answered:** owner decision U16 keeps `setLimits` unchanged for now; open as THREAT_MODEL T31 / OPEN_QUESTIONS U17, **not signed off**. **Update 21 Nov (U17): fixed** for zero caps, count and leverage, a per-order cap above the daily cap and a past expiry, in `setLimits` and the constructor (C23). `confirmAbove` stays the owner's choice (owner's answer), so a high threshold still holds only flagged orders, by decision |
| F5 | Low | The agent can fill the 10 held-order slots with flagged orders; later orders that need the owner's OK revert `TooManyHeld` until the owner rejects them (probe `test_AgentFillsHoldQueue`) | **Answered:** U12/R3 as built (N5). Bounded, the agent pays the gas, reject never calls out. A "reject all" is a later option |
| F6 | Info | Restoring a replaced agent key revives its held orders (probe `test_RestoredAgentReenablesHeldOrders`) | **Answered:** same as K2; an agent epoch is proposed after M8. The M8 run never calls `setAgent` |
| F7 | Info | Approving while paused or expired uses up the held order with a Blocked receipt (probe `test_ApproveWhilePausedConsumesOrder`) | **Answered:** decided behaviour (Q19, N4); the web UI disables Approve while paused or expired (R5) |
| F8 | Info | Renouncing ownership while the vault holds tokens locks them for good: renounce needs a pause, and afterwards nobody can unpause or withdraw | **Answered (owner, 8 Nov): documented, no contract change** (THREAT_MODEL T32). The demo vaults hold only cgTEST |
| F9 | Info | On Arbitrum One the demo owner key stays owner until `TEAM_WALLET` accepts, and stays cgTEST minter for good | **Answered:** same as N3; `acceptOwnership` and the `owner()` check are runbook steps (`docs/M8_CHECKLIST.md` §4) |
| F10 | Info | With a non-conforming engine, an out-of-rule proposal while paused reverts `EngineFault` instead of writing a PAUSED receipt (the rule re-check runs before pause and expiry) | **Answered:** ordering only, nothing gets through; documented in #69 |

**Verdict: T is not pinnable.** F1 and F2 change `contracts/script` and `contracts/src`; once their fix
is merged, steps 2–4 run again on that merge commit, with a fresh independent review. T's evidence
stays here as the record for T only; it does not cover the fixed code.

## M8 re-run on bcf9ee0 (superseded by the U16 fix)

Pinned commit **`bcf9ee035ec8d6cef7709e41590c4f449451eeb8`** (`main`, merge of #66). This is
the M8 pin. It replaces `5854d11` because #66 (the N2 fix) changed `contracts/script` (owner's rule:
"if it does, re-pin to the new main commit and re-run 2-4 on it").
- `git diff 8dbd140 bcf9ee0 -- contracts/src` is empty. The guard bytecode is the U12 code, which
  guards A, B and C run on Arbitrum Sepolia.
- `git diff 5854d11 bcf9ee0 -- contracts/` touches only `script/Deploy.s.sol`, `test/DeployScript.t.sol` and `.gas-snapshot`.

### Step 2: self-review checklist, re-checked on bcf9ee0

Done on 3 Nov 2026 by the author, on `bcf9ee0`. Everything recorded for `5854d11` below still holds,
because `contracts/src` did not change. On top of that:
- **C21:** 145 tests, of which 122 unit, 12 fuzz at 10,000 runs and 11 invariants at 256 runs. The one
  new test is the N2 test.
- **C22 and the Arbitrum One deploy path:** 22 deploy-script tests (13 in `Deploy.t.sol`, 9 in
  `DeployScript.t.sol`). The new one is `test_TheScriptExposesNoDeployWithAConfig`: the old public
  `deploy(Config, DemoRules)` selector is refused. The script's public functions are `IS_SCRIPT`,
  `checkToken`, `parseRules`, `plan` and `run`, so `run()`, which reads `MAINNET_GO` and `CI` itself,
  is the only way to broadcast.
- **C6 / C7 greps:** unchanged (`contracts/src` is the same).

### Step 3: second-opinion pass on bcf9ee0

A fresh reviewer, a separate session that did not write the code, reviewed `contracts/src` and
`contracts/script` at `bcf9ee0` read-only on 3 Nov 2026, on its own detached checkout. It changed no
file, read no `.env` and sent no transaction. It had access to the repo's docs, this file included,
so it saw R1–R11 and N1–N8. It says it re-checked those and agrees with the recorded answers.

**Result:** no High or Medium finding. The reviewer repeats one precondition from N1 for the M8 run:
the guards keep the `PolicyEngineSol` deployed next to them, and nobody calls `setEngine`. Every finding
is answered below. The fixes on offer (K1, K2, K4) would change `contracts/`, which would move the pin
again, so they are proposed for after M8 unless the owner says otherwise.

| # | Sev. | Finding | Status |
|---|---|---|---|
| K1 | Low | `Deploy.s.sol` `parseRules` checks only value ranges, not whether the rules make sense together. The script, the constructor and `setLimits` all accept rules where no order is ever held (`confirmAbove >= maxOrderNotional`), where everything is blocked (`maxLeverage` or `maxOrdersPerDay` 0, `expiresInSeconds` 0), where the caps are inconsistent (`dailyCap < maxOrderNotional`, `maxPerTransfer > dailyCap`), or where a receiver is a role address | **Answered.** The M8 run deploys `demo/rules.json` at the pin. Those are the same rules as Sepolia and every local run: confirm 300 < per-order 500 < daily 1200, transfer cap 5, leverage 3, 10 per day, 7 days, receiver `0x1111…1111`. A wrong rules file would show up within the same run: the story checks all 13 decisions (one must be "Needs your OK") and ends DEMO FAILED, the guards hold only cgTEST, and `pause-mainnet` follows. Proposed after M8: a rules consistency check in `parseRules` (and in `setLimits`), with tests. **Update 8 Nov (U16): fixed in the deploy script only** (`DeployGuards.checkRules`, `test_K1_*`); `setLimits` and the constructor are unchanged, gap open in THREAT_MODEL T31 / U17. Awaiting review on T. **Update 21 Nov (U17):** `setLimits` and the constructor now refuse the limit cases on-chain too (C23); the confirm threshold and the cross-rule checks (transfer cap, market size, receivers) stay deploy-time only |
| K2 | Low | `HeldByFormerAgent` compares the held order's agent with the current agent address. After `setAgent(B)` and then `setAgent(A)`, agent A's old held orders can be approved again, although R4 means a replaced key's orders as reject-only | **Answered for M8; fix proposed.** Reproduced from the code (`ClawGuard.sol:177`). The M8 run never calls `setAgent` (none of the `demo-mainnet`, `pause-mainnet` or `verify-mainnet` code does), so the path needs the owner to swap the agent away and back by hand. Even then, the approve re-checks every rule as of now. Proposed after M8, together with the U16 contract work: an agent epoch stored in `Pending`, with a test for the swap-back case |
| K3 | Info | A former agent's held orders keep their slots (`heldCount`), so a new agent's above-threshold orders can hit `TooManyHeld` until the owner rejects the old ones | **Answered.** This is how U12/R3/R4 were built: the owner clears the old orders with reject, which never calls out. The M8 run uses one agent key |
| K4 | Info | `_validPair` accepts any blocked reason for either kind, so an engine that doesn't follow the interface could word a receipt with the other kind's reason (e.g. a transfer blocked as `MARKET_NOT_LISTED`) | **Answered.** Only the wording is wrong: the result is still Blocked and nothing moves. `PolicyEngineSol` gives each kind its own reasons (C15, 251 shared vectors). Proposed after M8, with U16: limit the reasons per kind in the guard |
| K5 | Info | `rejectPending` writes Blocked + `NEEDS_OWNER_OK`, a pair `_validPair` would refuse from an engine | **Answered.** On purpose (Q18): this is how "rejected by you" is recorded, and `decode.ts` turns it into "Blocked by your rule: …". The extra `PendingRejected` event marks it. One line added to the receipt docs after M8 |
| K6 | Info | `inCi` in `Deploy.s.sol` is only "`CI` is not empty", and forge loads `contracts/.env` by itself | **Answered.** Covered by MR1: `make demo-mainnet` and the CLI refuse while `contracts/.env` exists, and the Makefile and CLI also refuse when `CI` is set, so three layers check CI. GitHub Actions always sets `CI`. Adding `GITHUB_ACTIONS` can come with the next script change |
| K7 | Info | `setEngine` and `setVenue` take effect at once, with no delay | **Answered.** Owner-only (T30, N1, N6). The M8 run calls neither, and the checklist says so (N1 / U16) |
| K8 | Info | Two comments are out of date: `_decimals` in `ClawGuard.sol` (N7) and the `foundry.toml` header ("Arbitrum Sepolia and local anvil only") | **Answered.** Both are fixed after M8. A comment change in `contracts/src` changes the bytecode metadata, and `foundry.toml` sits in `contracts/`. Neither changes behaviour. **Correction (24 Nov, review Z):** with `bytecode_hash = "none"` and `cbor_metadata = false` a comment changes no bytecode; it changes the verified source, so it still moves the pin. Both comments were still open at the freeze `9c0e1b4`; **fixed in U25** (the `_decimals` comment now states the N7 behaviour; the `foundry.toml` header names the real deploy chains) |

Areas the reviewer checked and found sound:
- access control and the two-step ownership;
- the daily cap and count, plus the cast and overflow bounds;
- the day rollover (R10);
- held-order accounting and approve after pause or expiry (N4);
- pause bypass;
- reentrancy and checks-effects-interactions with the transient lock, and the STATICCALL engine;
- engine-answer decoding;
- TransferLib;
- no ETH;
- the held-order cap;
- the venue's guard-only check;
- the deploy guards: `run()` is the only entry, real `block.chainid`, the chain allowlist, roles, `TEAM_WALLET`, cgTEST and the token-name check, and `fs_permissions`;
- CI only checks the mainnet refusal.

### Step 4: tools on bcf9ee0

Locally, on `bcf9ee0`:

| Tool | Result |
|---|---|
| `forge build --deny warnings`, `forge fmt --check`, `forge lint` | OK, 0 warnings |
| `forge test` | 145 passed, 0 failed (122 unit, 12 fuzz × 10,000 runs, 11 invariants × 256 runs) |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines (228/228), 97.33% branches (73/75); CI gate 90/90 |
| slither 0.11.6 (`slither.config.json`) | 0 findings (66 contracts, 102 detectors) |
| `gen-abi --check`, copy-lint | OK |

CI: run [41689329992](https://github.com/metafrogmeme-droid/ARB/actions/runs/41689329992) (ci #196)
on `bcf9ee0`, push to `main`: **success**, every job.

## M8 re-run on 5854d11 (first pin)

Pinned commit **`5854d11798f55937cfc849c272b7d8902dd8de7e`** (`main`, merge of #64). Its
contract code is the U12 code: `git diff 8dbd140 5854d11 -- contracts/src contracts/script` is
empty. What changed in `contracts/` since the first pass (811ed39) is U11 (#45) and U12 (#48).

### Step 2: self-review checklist, re-checked on 5854d11

Done on 3 Nov 2026 by the author, on a checkout of `5854d11`.

- **Every test cited as evidence still exists.** All 59 test names cited in rows C1–C22 exist in
  `contracts/test` at the pin, and the `test_R3_*`, `test_R4_*` and `test_R9_*` groups match 3, 3
  and 2 tests. C8's six TransferLib cases are there under `test_TransferLib_*` (2) and
  `test_RevertWhen_TransferLib_*` (4).
- **C1–C22 all hold as written**, with one evidence note on C8 (the test names above).
- **C6:** `grep` for `tx.origin`, `delegatecall`, `selfdestruct` and `assembly` in `contracts/src`
  finds one hit, the ClawGuard doc comment that says there is no `delegatecall`.
- **C7:** `grep` for `receive()`, `fallback(` and `payable` finds none.
- **C21:** the counts hold: 144 tests, of which 121 unit, 12 fuzz at 10,000 runs and 11 invariants
  at 256 runs. Coverage of `contracts/src` is 100% lines and 97.33% branches.
- **C22 and the Arbitrum One deploy path:** 21 deploy-script tests at the pin cover it:
  - refusal of 42161 without `MAINNET_GO=yes`, in CI, and when the config chain is not the real chain;
  - a fuzzed unknown chain;
  - a USDC-named token on 42161, fuzzed over letter case;
  - duplicate or zero roles;
  - `TEAM_WALLET` unset or a demo key;
  - cgTEST, plus `transferOwnership(TEAM_WALLET)` on 42161 (`test_ArbitrumOneDeploysCgTestAndStartsTheOwnershipMove`).
  
  The off-chain side refuses before forge runs: CI, `MAINNET_GO` from the shell only, no
  `contracts/.env`, and the rest of the `demo-mainnet` checks (U14, U15).
- **S-1 to S-5 and O, W and P rows:** no code they cite changed in a way that breaks them. The
  Stylus engine is not deployed on Arbitrum One (U13); `USE_STYLUS_ENGINE` stays false.
- **P4:** still holds. CI refuses `demo-mainnet`, `verify-mainnet` and `pause-mainnet` (green in
  the step 4 run).

### Step 3: second-opinion pass on 5854d11

A fresh reviewer, a separate session that did not write the code, reviewed `contracts/src` and
`contracts/script` at `5854d11` read-only on 3 Nov 2026, on its own checkout. It changed no file and
sent no transaction. It ran the 144 tests, and it reproduced N1 and N4 with its own tests in a
scratch copy.

**Result:** no Critical or High finding. Under the shipped engine, nobody but the owner can change
rules, move vault funds, approve, unpause or gain a role, and the daily cap and daily count hold
whatever the engine answers. Every finding below is **fixed (with PR)** or **answered (with
reason)**. N1 is a design question and waits for the owner's call.

| # | Sev. | Finding | Status |
|---|---|---|---|
| N1 | Medium (Low with PolicyEngineSol only) | The guard itself enforces pause, expiry, valid (outcome, reason) pairs, its own order value, and the daily cap and count. The receiver and token lists, per-transfer cap, market list, max size, per-order cap, leverage, `confirmAbove` and the agent's `ownerOkRequested` flag come from the engine alone. Reproduced with a permissive engine: a transfer to an unlisted receiver above the cap, and a flagged 50x DOGE order, both Allowed. Loss is bounded by the daily cap | **Owner decides (U16).** Proposed answer for M8: the M8 guards use only the `PolicyEngineSol` that `Deploy.s.sol` deploys next to them; no `setEngine` is in the M8 run, and the Stylus engine is not on Arbitrum One (U13). With PolicyEngineSol every one of these rules is enforced (C15, 251 shared vectors, unit, fuzz and invariant tests). This is C18 "by design" (U11). Alternative: re-check these rules in the guard too. That is a contract change, so it needs a new pin, steps 2–4 again and a Sepolia redeploy before M8. **Update 8 Nov: the owner chose the alternative (U16): fixed by reverting `EngineFault`** (`_orderFloor`, `_transferFloor`; `EngineDefence.t.sol` `test_N1_*`, `LyingEngine.invariant.t.sol`). Awaiting review on T |
| N2 | Low–Medium | `Deploy.s.sol` `deploy(Config, DemoRules)` was public and trusted the `mainnetGo` / `inCi` given to it, so `forge script --sig "deploy(...)"` with a hand-made Config could skip `run()`'s `MAINNET_GO` / CI checks on 42161 | **Fixed in #66:** `deploy` is internal, `run()` is the only entry point, and tests use a test-only harness. `test_TheScriptExposesNoDeployWithAConfig` sends the old selector `0x92bfeeea` with a complete valid call and it is refused; the same test fails on `5854d11`. `contracts/src` is unchanged. The pin moves to the merge commit (step 1) |
| N3 | Low | On 42161 only step 1 of the ownership move runs. The `.env` owner key stays owner until `TEAM_WALLET` accepts, and stays the cgTEST `minter` for good | **Answered.** Accepting is a hard step in the runbook: `docs/M8_CHECKLIST.md` §4 step 4 and the `VERIFY.md` M8 record rows "acceptOwnership on A and B" and "owner() reads TEAM_WALLET". cgTEST has no value by design (Q14), so extra minting loosens no cap: the guard's caps limit what the agent can move, not what exists. The owner key is a low-value demo key kept in a mode-600 `.env` (MR6) |
| N4 | Low (design) | `approvePending` uses up the held order before the re-check, so an approve while paused, expired or past the daily limits ends as a final Blocked receipt | **Answered.** This is the decided behaviour (Q19: approval re-checks every rule at approval time, and the result is final, with a second receipt). Known as R5: the web UI turns Approve off while paused or expired, with the reason (`writeGate.ts`), and the docs say an approve can end Blocked (C13). Reject is always possible |
| N5 | Info | The agent can fill the 10 held slots with flagged orders; later above-threshold orders then revert `TooManyHeld` with no receipt | **Answered.** This is U12/R3 as built: the cap bounds the Pending page, and a full queue reverts rather than writing a misleading receipt (reason in AUDIT C9). The owner rejects to free slots; reject never calls the engine or venue, so the queue can always be cleared |
| N6 | Info | `setVenue` does not check that the venue's `guard()` is this guard | **Answered.** Owner-only misconfiguration with no loss: a wrong venue makes every allowed order revert `NotGuard`, so nothing is sent, until the owner sets the right one. `Deploy.s.sol` creates each venue for its own guard, and `MockPerpVenue` is a demo contract (C19) |
| N7 | Info | The `_decimals` comment says any non-answer gives `type(uint256).max`. In fact, return data that does not decode as `uint8` reverts outside the `catch` | **Answered.** The listing is still refused either way (a revert instead of `TokenNotSixDecimals`), so the rule holds. The comment is corrected after M8, not now: a comment change in `contracts/src` changes the bytecode metadata, and so the audited code. **Correction (24 Nov, review Z):** metadata is off, so the bytecode would not change; only the verified source would. Still open at the freeze `9c0e1b4`; **fixed in U25** |
| N8 | Info | `Deploy.s.sol` writes the deployment JSON during forge's simulation too, so a dry run without `--broadcast` writes addresses that do not exist on chain | **Answered.** Our tooling never dry-runs `Deploy.s.sol`: `forgeDeploy` always passes `--broadcast`. A stray dry run on 42161 leaves `deployments/42161-*.json` behind, and `demo-mainnet --run` then refuses to start until they are moved away (U15), so the failure is loud, not silent |

Areas the reviewer checked and found sound:
- access control on every function;
- two-step ownership, renounce;
- the daily cap and count against the guard's own counter;
- the guard's own order value (rounding up, no overflow);
- engine-answer pair checks; STATICCALL engine;
- pause and expiry after the engine;
- held-order accounting (`heldCount`, ids, former agent);
- checks-effects-interactions and the transient-storage lock;
- TransferLib;
- no ETH, no `delegatecall`, no `tx.origin`, no proxy;
- the venue only takes orders from its guard;
- `DeployGuards` (chain allowlist, roles, team wallet, token name);
- `run()` checking everything before `startBroadcast`.

### Step 4: tools on 5854d11

Locally, on a checkout of `5854d11`:

| Tool | Result |
|---|---|
| `forge build --force --deny warnings` | OK |
| `forge fmt --check` | OK |
| `forge lint` | 0 warnings |
| `forge test` | 144 passed, 0 failed (121 unit, 12 fuzz × 10,000 runs, 11 invariants × 256 runs) |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines (228/228), 97.33% branches (73/75); CI gate 90/90 |
| slither 0.11.6 (`slither.config.json`) | 0 findings (65 contracts, 102 detectors) |
| `gen-abi --check` | the SDK ABIs match the build |

CI: run [41671164942](https://github.com/metafrogmeme-droid/ARB/actions/runs/41671164942) (ci #191)
on `5854d11`, push to `main`: **success**, every job.

## Fix for review findings F1 and F2 on `bffd576` (merged in #72; reviewed on T2 below)

Owner decision U18 (8 Nov 2026): fix F1 and F2 before M8; the merge commit of `bffd576` (T) stays
**not pinnable**. This fix changes `contracts/src` and `contracts/script`, so T's review and test
evidence does not cover it. Its own merge commit needs a fresh independent review and every check
(steps 2–4 above), recorded here in a later docs PR.

- **F1** (`contracts/script/Deploy.s.sol`, `DeployGuards.sol`): right after `plan()` (which has no
  side effects) and before the rules file is read or anything is broadcast, `run()` reads the RPC's own chain id
  (`vm.rpc("eth_chainId", "[]")`, `DeployGuards.decodeChainId`) and refuses any difference from
  `block.chainid` (`RpcChainMismatch`). Unit tests: `test_F1_*`, `testFuzz_F1_RevertWhen_ChainIdsDiffer`.
  Checked once by hand against a local anvil started with `--chain-id 42161`, simulation only, no key
  and no broadcast: plain `--rpc-url` passes; with `--chain 421614` the check reverts
  `RpcChainMismatch(42161, 421614)`. CI has no RPC, so `run()` itself is not run against one in CI.
- **F2** (`contracts/src/ClawGuard.sol`): on an answer that lets a proposal through, the guard also
  refuses a zero size, limit price or leverage (`_orderFloor`) and a zero transfer amount
  (`_transferFloor`), with `EngineFault`; a zero receiver was already refused (it can never be
  listed). Tests: `test_F2_*` (boundaries 0 refused, 1 passes; no state change and no log on each
  refusal), the order and transfer fuzz tests and the lying-engine invariants now include zero values.

### Review and checks on T2 (8 Nov 2026)

**T2 = `972f8b6a1e1352926784c3eb5919994cd45de20e`**, the merge commit of #72 on `main`. Its first parent is the merge of #71 (docs only,
the record for T); `contracts/` at T2 is byte-identical to #72's head `c7b7fec`.

**Tools on T2**, local checkout of T2:

| Tool | Result |
|---|---|
| `forge build --force --sizes --deny warnings`, `forge fmt --check`, `forge lint` | OK, 0 warnings; `ClawGuard` runtime 12,988 B |
| `forge test` | 192 passed (164 unit, 15 fuzz × 10,000 runs, 13 invariants × 256 runs × 128 calls) |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines (242/242), 97.56% branches (80/82); `coverage-gate` 90/90 passes |
| slither 0.11.6 (`slither.config.json`) | 0 findings |
| `gen-abi --check`, copy-lint, gitleaks (full history) | OK |
| `make demo` (anvil; runs the real `Deploy.s.sol` `run()` with the RPC chain-id check) | `DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)` |

**CI on T2:** run [42460251958](https://github.com/metafrogmeme-droid/ARB/actions/runs/42460251958) (ci #211), push to `main`: **success**, every job.

**Second-opinion pass on T2.** A new separate review session, not the author and not the reviewer of
T, reviewed `contracts/src` and `contracts/script` at T2 read-only on its own detached checkout (it
confirmed `git rev-parse HEAD` = T2 and an unchanged checkout). Probes only in a scratch copy; a local
anvil in simulation only, no key, no broadcast. It could see the repo docs and was told to treat them
as claims to verify. The author re-ran its 3 probe tests against code identical to T2: all pass.
**Result: no Critical, High or Medium finding.** A 10,000-run fuzz probe with an engine that always
lets proposals through found no order at the venue that broke pause, expiry, the market list, max
size, leverage, the per-order cap, the non-zero checks or the daily cap. It ran the real
`vm.rpc("eth_chainId")` against anvil and confirmed the decoding for 421614, 42161, 31337, 1 and 10.

| # | Sev. | Finding | Status |
|---|---|---|---|
| G1 | Low | `forge script --resume` re-sends the unsent transactions of an interrupted broadcast without running `run()` again (forge's own help: "Resumes submitting transactions that failed or timed-out previously"), so the `MAINNET_GO`, CI and RPC chain-id checks would not run for them. Needs a manual `--resume` with a key on the command line; our tooling never passes it. The transactions themselves were built after the checks passed. `contracts/broadcast/*/42161/` is not in `.gitignore`. Not reproduced end to end (needs a real broadcast) | **Answered by a runbook rule (owner, 8 Nov, G1(a)):** never `forge script` by hand on 42161, never `--resume`; an interrupted run is paused, its files moved aside, and deployed fresh after a new go (`docs/M8_CHECKLIST.md` §4, `docs/M8_RUN_SHEET.md` §9, `docs/VERIFY.md` "Arbitrum One (M8)"). **Follow-up G1(b), separate PR with its own review and checks:** `.gitignore` the 42161 broadcast folder and have `demo-mainnet` refuse while an earlier 42161 broadcast file exists |
| G2 | Info | The engine is called read-only (the interface is `pure`, so STATICCALL); an engine that tries to write state halts and burns all the gas of the proposal. Denial of service by an engine the owner chose; nothing moves | **Answered:** documented in THREAT_MODEL T30; the M8 guards keep `PolicyEngineSol` and the run calls no `setEngine` |
| G3 | Info | The RPC chain-id check runs right after `plan()`, not literally first; still before the rules are read and before any broadcast, and `plan()` has no side effects | **Answered:** wording corrected here and in THREAT_MODEL T9 ("before any broadcast") |
| G4 | Info | The `eth_chainId` decoding is correct against a real node | **Verified**, not a defect |

**Verdict:** T2 has passed steps 2–4. No code change is needed before M8; G1 is closed for M8 by the
runbook rule above. The record of D (the merge of this docs PR) and its CI goes in that PR's
description, not here.


## Follow-up G1(b) (merged in #74) and review of T3 (8 Nov 2026)

**T3 = `50b91fbd64c706dc9bfa710a9270c08a32f596ee`**, the merge commit of #74 on `main` (G1(b): `.gitignore` the 42161 broadcast
folder; `demo-mainnet --run` refuses while it exists). `contracts/` at T3 is identical to T2.

**Tools on T3**, local checkout: `forge test` 192 passed; off-chain vitest 281 passed; web vitest 638 passed; slither 0
findings; `make demo` DEMO OK; copy-lint, gitleaks OK.

**CI on T3:** run [42466774024](https://github.com/metafrogmeme-droid/ARB/actions/runs/42466774024) (ci #215): **success**, all 10 jobs, on attempt 3.
Attempts 1 and 2 failed only at "Install Foundry v1.7.1" (GitHub release downloads answered 502, 503 or 504; curl 56)
during a GitHub outage, before any check ran. The one re-run of the failed jobs (owner's authorization, 8 Nov) was
started only after both Foundry download URLs answered 200 on 4 of 4 tries. No installer or source workaround was used.

**Second-opinion pass on T3.** A fresh separate review session, read-only on its own detached checkout of T3.
**Result: no Critical, High or Medium finding.**

| # | Sev. | Finding | Status |
|---|---|---|---|
| H1 | Low | A `FOUNDRY_*` variable in the operator's shell (e.g. `FOUNDRY_BROADCAST`) passes through to forge and can move its broadcast folder out of sight of the G1(b) refusal | **Fixed in #75** (owner, 8 Nov): `demo-mainnet` refuses while any `FOUNDRY_*` or `ETH_*` variable is set (names only, never values), before any file or network read; on Arbitrum One `forgeEnv` also drops them. Leftover gap: J1 below |
| H2 | Low | The RPC URL can carry a provider key: viem error messages keep path-style keys, the URL was not redacted, and it went on forge's command line (visible in `ps`) | **Fixed in #75**: `registerUrlSecrets` redacts the URL and its key-carrying parts in demo-, pause- and verify-mainnet; forge gets the RPC through `FOUNDRY_ETH_RPC_URL`, never `--rpc-url`; `ETH_RPC_URL` is always removed from forge's environment (forge would prefer it). Leftover gap: J3 below |
| H3 | Low/Info | Two `--run`s started at the same moment can both pass the record check | **Fixed in #75** (owner, 8 Nov): atomic run lock, see below |
| H4 | Info | The checks-only mode says "every check passed" when a leftover record means `--run` will refuse | **Fixed in #75**: the record check runs in both modes |
| H5 | Info | A run that dies after deploying does not print the `pause-mainnet` command for the guards already deployed | **Fixed in #75**: prints it for every guard deployed so far, then rethrows. Leftover gap: J2 below |
| H6 | Info | No test for an empty or dry-run-only broadcast folder; the `--resume` hint matched forward slashes only (missing on Windows; the refusal itself worked) | **Fixed in #75** (owner, 8 Nov): tests added; separator-independent `isMainnetBroadcastDir` |
| H7 | Info | Known contract behaviour: the 10-slot hold queue, approving while paused, the engine choosing the block reason | **By design**, see "H7" below |

T3 is not the pin: #75 changes code after it.

## Fix for H1–H6 (merged in #75) and review and checks on T4 (8 Nov 2026)

**T4 = `e6e664f10a706ea3d5eac2cc2ffd0765af0a1928`**, the merge commit of #75 on `main`. Its tree is identical to #75's head
`32bc86e`. 13 files changed against T3, none under `contracts/`, so `contracts/` (and the bytecode) is identical to T2 and T3.

### What #75 changes (off-chain only)
- **H1, H2, H4, H5** (`40c4f0a`): see the table above. `offchain/src/mainnet_preflight.ts` (`refuseForgeOverrides`),
  `src/log.ts` (`registerUrlSecrets`), `src/cli/story.ts` (`forgeEnv`, `FORGE_DEPLOY_ARGS` without `--rpc-url`),
  `src/cli/demo_mainnet.ts`, `pause_mainnet.ts`, `verify_mainnet.ts`, `src/sepolia_record.ts`.
- **H3, H6** (`32bc86e`), `offchain/src/cli/demo_mainnet.ts`:
  - **Run lock.** `--run` creates `deployments/42161-run.lock` with `open(..., "wx", 0o600)` (`O_CREAT | O_EXCL`:
    exactly one process can create it, and an existing file or symlink is refused). It holds the process id and start
    time, never a key, and is git-ignored. It is taken **after** the offline key check and **before** the record check,
    so the record check only runs while this process holds the lock: a second `--run` cannot pass it during or after
    the first one. A checks-only run takes no lock, but refuses while one exists.
  - **Released** when a `--run` is refused before anything is sent (record found, bad rules file, wrong chain, short
    of funds, near midnight), and after a finished run (the record files then refuse a second run). **Kept** when the
    run throws part-way: something may have been sent, so no new `--run` starts until the operator has paused the guards,
    moved the files aside and has a new go (the G1(a) procedure, `docs/M8_RUN_SHEET.md` §9). A process never removes a
    lock it did not create.
  - **`isMainnetBroadcastDir`** matches forge's `broadcast/Deploy.s.sol/42161` folder with either separator and a
    trailing one, so the `--resume` warning also shows on Windows.
- Every earlier refusal and its order is unchanged: CI → `FOUNDRY_*`/`ETH_*` (new) → arguments → `contracts/.env` →
  `.env` exists and is mode 600 → preflight (`MAINNET_GO`, roles, team wallet) → keys (`--run`) → lock (new, `--run`) →
  record check (now both modes) → rules → RPC chain id → funding → near-midnight check → run.

### Tests (all offline)
Fetch is stubbed (it answers reads and throws on any send), forge is never started, and the run itself is a stub.
No existing test was changed or skipped.
- `offchain/test/mainnet_hardening.test.ts` (13): H1 refusal before any file or network read with values never printed,
  and the `forgeEnv` filter on Arbitrum One and test networks; H2 redaction of keys in path, query and user info, an
  unreachable RPC with a key in demo- and pause-mainnet never printing it, verify-mainnet with no `--rpc-url` and no stray
  `ETH_RPC_URL`, deploy arguments without the RPC; H4 checks-only refusal before the network; H5 the pause command for
  the guards deployed so far, the same error rethrown, nothing printed without a deploy.
- `offchain/test/mainnet_run_lock.test.ts` (12): H3 two `--run`s started together (one reaches the run, the other
  refuses with no RPC request of its own; lock held during the run, released after); lock checked before the record;
  checks-only refuses while a lock exists, before the network, and leaves it untouched; two checks-only runs side by side;
  early refusals release the lock; a part-way failure keeps it and the next `--run` refuses; lock mode 600, pid and
  time only, cannot be created twice, free again after release; git-ignored. H6 empty and dry-run-only broadcast folders
  refused with the `--resume` warning; a backslash path refused with it; `isMainnetBroadcastDir` matches either separator
  and nothing else.
- **Mutation checks.** The author undid each fix on its own and the tests failed every time (#75 description). The T4
  reviewer repeated this independently on a scratch copy, 9 mutations, each caught: redaction off (4 tests fail), no lock
  (3), lock released before the record check (2), record check in `--run` mode only (1), override refusal off (4),
  `forgeEnv` not filtering (1), forward-slash-only match (1), lock released after a part-way failure (1), empty pause hint (1).

### Tools on T4
Local checkout of T4:

| Tool | Result |
|---|---|
| `forge build --force --sizes --deny warnings`, `forge fmt --check`, `forge lint` | OK, 0 warnings; `ClawGuard` runtime 12,988 B (unchanged) |
| `forge test` | 192 passed, 0 failed, 0 skipped |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines, 97.56% branches; `coverage-gate` 90/90 passes |
| slither 0.11.6 (`slither.config.json`) | 0 findings |
| Off-chain eslint, tsc, vitest, `gen-vectors --check` | OK; **306 passed** (281 + 13 + 12) |
| Web vitest | 638 passed |
| `gen-abi --check`, copy-lint, gitleaks (full history) | OK |
| `make demo` (anvil; real `Deploy.s.sol` through `FOUNDRY_ETH_RPC_URL`, with the RPC chain-id check) | DEMO OK; also DEMO OK with a deliberately wrong `ETH_RPC_URL=http://127.0.0.1:1` in the shell |

**CI on T4:** run [42492093040](https://github.com/metafrogmeme-droid/ARB/actions/runs/42492093040) (ci #218), push to `main`: **success**, all 10 jobs on
attempt 1 (contracts, slither, demo, offchain, web, web-e2e, stylus with the 251-vector differential test, copy-lint,
gitleaks, audit).

### Second-opinion pass on T4
A fresh separate review session, not the author, read-only on its own detached checkout (it confirmed
`git rev-parse HEAD` = T4). Probes only in a scratch copy: `forge config` in an empty project, a redaction probe with
made-up URLs. No key, no RPC, nothing sent. **Result: no Critical, High or Medium finding.** H3, H4 and H6 closed; H1,
H2 and H5 closed for what they reported, with the gaps below. No safeguard removed or reordered.

| # | Sev. | Touches | Finding | Status |
|---|---|---|---|---|
| J1 | Low | record check | forge also reads `DAPP_*` variables (dapptools compatibility) and a global `~/.foundry/foundry.toml`; both can move `broadcast` (confirmed with `forge config` on 1.7.1) and are not refused or filtered. Impact is small: the lock is kept on failure and `deployments/42161-*.json` still blocks a second run | **Open**, proposed fix: refuse `DAPP_*` too; pin `broadcast = "broadcast"` in `contracts/foundry.toml` (the project file wins over the global one). Until then, the run sheet tells the operator to check both (§2) |
| J2 | Low | **pause** | The H5 hint names only guards recorded after `forgeDeploy` returns and the broadcast file parses. A guard that reached the chain before forge exits non-zero (receipt timeout, ownership step failing) is live and unpaused but missing from the printed command. No test checks that the real run is wrapped in `withPauseHint` | **Closed** (owner decision U20, option (a)): fixed in #77, merged 9 Nov as `486cd58`, before M8, and closed at T8 (table "Findings fixed between T4 and T8"). It was open at T4: it touches pause, so the owner's rule put its fix before M8. Fix as proposed: record the guard address as soon as forge writes it, point the hint at `deployments/42161-<label>.json` and the broadcast folder, plus a wiring test |
| J3 | Low | keys (RPC provider key) | A key in the RPC **hostname** is redacted only inside the full URL; an error naming just the host prints it. A malformed `%` in the URL fails closed with "URI malformed". Raw percent-encoded query values are not registered on their own | **Open**, proposed fix: register the hostname and its long labels, catch the decode error with a clear message, register raw query values. Until then: use an RPC whose key is in the path or query, not the hostname |
| J4 | Info | other | `verify-mainnet` does not refuse or filter `FOUNDRY_*`/`DAPP_*`; only where source is published is affected | **Open**, proposed: filter as `forgeEnv` does |
| J5 | Info | docs | A code comment and a test name still say forge reads `ETH_RPC_URL`; the run sheet and VERIFY.md did not list the new refusals | **Docs part fixed in this PR** (run sheet §9, VERIFY "Arbitrum One (M8)"); the comment and test name go with the J1–J4 fix |
| J6 | Info | other | Ctrl+C during a `--run`'s read-only checks leaves a stale lock (fails closed); the lock is per checkout, as the record check was before | **Answered**: intended, fails closed; recovery is the part-way row in run sheet §9 |

### H7: intentional contract behaviour and its remaining limits
All three are owner decisions; changing any of them changes `contracts/` and the pin.
1. **At most 10 held orders** (`MAX_HELD_ORDERS`, R3, U12). The next order that needs the owner's OK reverts with
   `TooManyHeld`, so an agent cannot fill the Pending page without limit. Remaining: the agent can fill the 10 slots
   with flagged orders, and later orders that need the owner's OK revert until the owner rejects some (F5); a replaced
   agent's held orders keep their slots (K3). The agent pays the gas, reject never calls out, and the M8 run uses one
   agent key. A "reject all" is a later option.
2. **Approving while paused or expired uses up the order** (Q19, N4, F7). `approvePending` re-checks every rule at
   approval time and the result is final, with a second receipt, so approval never skips a rule that applies now.
   Remaining: an approve at the wrong moment (paused, expired, past a daily limit) ends as a final Blocked receipt and
   the agent must propose again. The web UI turns Approve off while paused or expired (R5), not for a daily limit,
   which it cannot know for certain ahead of time.
3. **The engine picks the Blocked reason** (K4). `_validPair` accepts any blocked reason for either kind, so a
   non-conforming engine could word a transfer receipt as `MARKET_NOT_LISTED`. Only the wording is wrong: the result is
   still Blocked and nothing moves. `PolicyEngineSol` gives each kind its own reasons (C15, 251 shared vectors with the
   Stylus engine), and every answer that lets a proposal through is re-checked by the guard itself (N1, F2).

### Verdict on T4
T4 has passed steps 2–4 for what it changes: fresh review with no Critical, High or Medium finding, every check green
locally and in CI. **T4 is not pinnable yet:** J2 touches pause, and the owner's rule fixes anything touching funds,
ownership, limits or pause before M8. A J1–J4 fix PR needs the owner's scope approval; its merge commit then needs its own
fresh review and every check. (Later: the owner approved it as U20; J1–J4 were fixed in #77 and closed at T8.) The record of D (the merge of this docs PR) and its CI goes in that PR's description,
not here.

### Live validation still needed before an Arbitrum One run
Everything above is offline or on a local anvil node. None of it has run against a live chain. Each item below needs
the owner's separate approval, and none is authorized now.
1. **The current contracts on a live chain.** The Arbitrum Sepolia guards A, B and C run bytecode built from
   `6e78457`, before the U16, F1 and F2 changes. Their runs are evidence for that bytecode only. A Sepolia run of current
   `main` (`make demo-sepolia`) would be the first live run of the bytecode M8 would deploy.
2. **The new forge path against a real RPC.** `FOUNDRY_ETH_RPC_URL` (instead of `--rpc-url`), the F1 `vm.rpc`
   chain-id check against a live node, and `forge verify-contract` through the same variable were checked only on
   anvil, with `forge config`, or with stubs. A Sepolia `demo-sepolia` plus `verify-sepolia` run covers the same code
   path (`forgeEnv`, `FORGE_DEPLOY_ARGS`).
3. **The operator's own computer.** The checks-only `make demo-mainnet` (read-only: chain id, balances, gas price,
   block time; nothing sent) from the operator computer, with the real `.env` and the real RPC: it shows that no
   `FOUNDRY_*`/`ETH_*`/`DAPP_*` variable or global `~/.foundry/foundry.toml` interferes (J1), that the lock folder is
   writable, and on Windows or macOS that the path checks hold.
4. **The provider URL format** (J3): confirm the chosen RPC carries its key in the path or query, not the hostname,
   or wait for the J3 fix.
5. **`pause-mainnet` on a real guard.** It refuses any chain but 42161, so it has run only against stubs. The
   guardian `pause()` it sends is the same call the demo's `pause` scenario makes, which has run on Sepolia (old
   bytecode, item 1). The first live use of `pause-mainnet` would be the M8 run itself (run sheet §6).
6. **A part-way failure (J2, H5)** cannot be tested live without risk; it stays covered by unit tests and the
   runbook procedure, and by the J2 fix (#77, U20).

## M8 pre-run audit on `233b527` (9 Nov 2026)

Owner's go for this re-run (9 Nov): "re-run both audits (the full code/security review and the tooling review) on
233b527, offline only: no RPC sends, no keys, no deploys, no paid calls. Record the verdict, plus whether 233b527 is
pinnable, in docs/AUDIT.md in a small draft PR, and list any blocking findings."

**Candidate T8 = `233b527807624c30ac65b9ec3e9febf9abfd9326`**, the merge of #80 on `main`.
- `git diff 972f8b6 233b527 -- contracts/` is **empty**: the contracts and deploy script are byte-identical to T2.
- Since T2, 23 files changed, all off-chain mainnet tooling and docs: 8 files under `offchain/src`, 9 under
  `offchain/test`, `.gitignore` and Markdown under `docs/`. These are PRs #74–#80. Per `docs/M8_CHECKLIST.md` §1
  this moves the pin and needs both audits again.

### Findings fixed between T4 and T8 (#77–#80)
Each fix PR's merge commit had its own fresh read-only review and every check. All are closed at T8.

| From the review of | Findings | Fixed in | Status at T8 |
|---|---|---|---|
| T4 `e6e664f` | J1 (`DAPP_*`, global `foundry.toml`), J2 (pause hint after a part-way deploy), J3 (key in the RPC host name), J4 (verify-mainnet env) | #77 | Closed |
| T5 `486cd58` | L1 (`VERIFIER_*`, `CHAIN`), L2 (test home), L3 (home lookup before CI), L6 (unreadable deploy file) | #78 | Closed |
| T6 `7e44d03` | P1 (forge variables in any case), P3 (test temp folders), P5 (deploy file without a guard), P2 (`CHAIN` wording) | #79 | Closed |
| T7 `e975692` | Q1 (MESC could redirect forge's RPC) | #80: forge runs in a clean, allow-listed environment; `MESC_MODE=DISABLED`; `MESC_*` and proxy/CA variables refused | Closed (reproduced both ways offline) |

### Step 2: self-review checklist, re-checked on T8
- **C1–C22 and S1–S4:** unchanged. They rest on `contracts/src`, `contracts/script` and their tests, all byte-identical
  to T2. Re-run and re-checked on T8:
  - the full Foundry suite;
  - C6: no `tx.origin`, `delegatecall`, `selfdestruct`, inline assembly, `receive` or `fallback` in `contracts/src`;
  - C7: nothing `payable`.
- **C22**, one note: on the operator path forge now runs in a clean environment without `CI`, so the active CI layer
  there is the off-chain `refuseInCi`, which runs first. `Deploy.s.sol`'s own check still covers a hand-run
  `forge script`, which the runbook forbids (review S2; T9 wording fixed in #81).
- **P1–P5:** unchanged.
  - P1: gitleaks clean over the full history.
  - P2: slither 0.
  - P3: lockfiles committed; all 28 `uses:` lines in CI pinned by SHA.
  - P4: CI holds no keys; the mainnet tools refuse CI.
  - P5 stays open: not audited by a third party.

### Step 3: second-opinion pass on T8
Two fresh read-only review sessions, neither the author, each on its own detached checkout (`git rev-parse HEAD` = T8
confirmed). Offline only: no RPC, no transaction, nothing sent.
- **The T8 tooling review** (after #80 merged), findings S1–S5 below.
  - It reproduced the MESC redirect both ways.
  - Its end-to-end simulation used anvil's **public** development key against a local anvil (chain 42161), with no
    `--broadcast`. It was not a real key and nothing was sent; recorded here for completeness.
- **The M8 pre-run review** (this re-run), covering both parts the owner asked for:
  - the full code/security review of `contracts/src` and `contracts/script`;
  - the end-to-end tooling review of demo-mainnet, pause-mainnet and verify-mainnet.
  - Its brief ruled out any key, including public development keys.

**Result: no Critical, High or Medium finding.** No path in `contracts/src` or `contracts/script` moves funds, changes
ownership, gets past a limit or defeats pause.
- **Engine answers** are re-checked by the guard: the STATICCALL engine, `_validPair`, the notional match, the
  `_orderFloor`/`_transferFloor` floor checks, the daily count and cap in `_record`, and the re-check on approve.
- **Reentrancy:** a transient lock covers propose, approve and withdraw, with state and events written first.
- **Deploy script:** gating is as documented (`MAINNET_GO`, CI, the RPC chain-id check, rules checked before the
  broadcast, two-step ownership to `TEAM_WALLET`).
- **Known decisions:** H7, T31/U17 and T4/F3 behave as documented; no new consequence.

| # | Sev. | Touches | Finding | Status |
|---|---|---|---|---|
| S1 | Low | keys (explorer key) | `verify-mainnet` does not refuse `contracts/.env`, which forge loads by itself, so an entry there such as `FOUNDRY_ETHERSCAN` or `VERIFIER_URL` can send the Arbiscan key elsewhere. demo-mainnet and pause-mainnet already refuse it. Re-confirmed by the second reviewer | **Open at T8**; fix in draft #81 (CI green) |
| S2 | Info | other | The clean environment drops `CI`, so `Deploy.s.sol`'s own CI check never sees it on the operator path; the off-chain `refuseInCi` is the active layer | Open at T8 (docs); fix in #81 |
| S3 | Info | other | verify-sepolia (test network) did not set `MESC_MODE=DISABLED` | Open at T8; fix in #81 |
| S4 | Info | other | On Windows, Node adds a few harmless system variables to forge's environment | Open at T8 (docs); fix in #81 |
| S5 | Info | other | An operator who sets `XDG_DATA_HOME` may see forge download solc 0.8.37 again (same bytecode) | Open at T8 (docs); fix in #81 |
| V1 | Low | other: whether the deployed bytecode is the reviewed code (so indirectly funds and limits) | Nothing ties what forge compiles to the pinned commit. The run-sheet check `git diff --stat <pin> HEAD -- contracts/` compares two commits, so right after `git checkout <pin>` it always prints nothing. It misses uncommitted edits, untracked files and submodule drift. **Shown offline:** an untracked `contracts/remappings.txt` (not git-ignored) beat the remappings in `foundry.toml` and changed a contract's bytecode. A later non-`--force` build kept the changed artifact from forge's cache. Needs a dirty operator checkout; there is no remote path | **Open, blocking** (see verdict) |
| V2 | Info | other | Node's own `NODE_EXTRA_CA_CERTS`, `NODE_USE_ENV_PROXY` and `NODE_OPTIONS` aren't refused, and pause-mainnet refuses no proxy variables, so the viem reads could take a different route from forge. Limited by EIP-155 chain id 42161 on every signed transaction, the script's own `eth_chainId` check, and the run sheet's Arbiscan check of `paused()` | **Fixed** (post-M8 PR B): `NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS` and `NODE_USE_ENV_PROXY` are refused in any case by demo-mainnet, verify-mainnet and verify-sepolia; pause-mainnet refuses the proxy, CA and Node variables. Offline check first: npm 10.9.9 and tsx 4.23.15 on Node 22 set none of them (tsx passes its loader as `--require`/`--import` arguments). Limit: Node reads `NODE_OPTIONS` before our code runs, so the refusal stops the run but cannot undo what already loaded |
| V3 | Info | other | The checks-only run doesn't load the rules file (only `--run` does), so it can say "every check passed" for rules `--run` then refuses. `--run` still refuses before anything is sent | **Fixed** (post-M8 PR B): both modes load the rules file before any RPC read |
| V4 | Info | pause (operator hint only) | If writing `42161-demo.json` fails after both guards are live, no pause command is printed; the addresses are still in `42161-A.json` and `42161-B.json` | **Fixed** (post-M8 PR B): the pause command for both guards prints before the record write, and again with the A/B file names if the write fails |

### Step 4: tools on T8
Local checkout of T8, re-run for this audit:

| Tool | Result |
|---|---|
| `forge build --force --sizes --deny warnings`, `forge fmt --check`, `forge lint` | OK; `ClawGuard` runtime 12,988 B (unchanged since T2) |
| `forge test` | 192 passed, 0 failed, 0 skipped |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines, 97.56% branches; `coverage-gate` 90/90 passes |
| slither 0.11.6 | 0 findings |
| Off-chain eslint, tsc, vitest, `gen-vectors --check` | OK; 385 passed |
| Web vitest | 638 passed |
| `gen-abi --check`, copy-lint, gitleaks (full history) | OK |
| `make demo` (anvil) | DEMO OK |

**CI on T8:** run [42651946939](https://github.com/metafrogmeme-droid/ARB/actions/runs/42651946939) (ci #228), push to `main`: **success**, all 10 jobs.
- Attempt 1 failed only in `contracts` at "forge build", on a network reset while downloading solc
  ("error decoding response body … connection reset"), before anything compiled.
- One re-run of that job (attempt 2) passed every step: build, lint, ABI, 192 tests, the coverage gate and the gas
  snapshot. The other 9 jobs passed on attempt 1.

**Owner-reported, not checked by the agent:** a checks-only `make demo-mainnet` dry run on T8 passed on 9 Nov at
18:56 CET with 0 transactions sent.

### Verdict on T8
T8 passed steps 2–4: no Critical, High or Medium finding, every check green locally and in CI. **T8 is not pinnable
as it stands. One blocking finding:**

- **V1 (blocking under the owner's rule).** It concerns whether the bytecode deployed on Arbitrum One is the reviewed
  code, so it reaches funds and limits indirectly. The minimum fix is **docs only** (`docs/M8_RUN_SHEET.md`,
  `docs/M8_CHECKLIST.md`). Before `--run`, the checkout must pass four checks:
  - `git status --porcelain` prints nothing;
  - `git diff --stat 233b527 -- contracts/` (working tree, no `HEAD`) prints nothing;
  - `git submodule status` shows no `+` or `-`;
  - then `forge clean`.

  A tooling check (refuse `--run` unless the checkout is clean at the pin, and build with `--force`) would be a code
  change and would move the pin again.

**Not blocking under the owner's rule, but open:**
- **S1** (Low, keys): only the explorer key during verification after the deploy; no funds or transactions. The fix
  is ready in #81 (CI green). If #81 is not merged before M8, `contracts/.env` must stay absent **until
  `verify-mainnet` has finished**, not only at deploy time.
- **V2–V4** (Info): post-M8 candidates.

**Paths to a pin:**
- **(a)** Merge a docs-only V1 runbook fix on top of T8. Its merge commit D passes the T-to-D check (Markdown under
  `docs/` only), so T8's review and test evidence stays valid. Then rerun every check on D and record D and its CI
  outside this file. #81 waits until after M8, and the S1 condition above applies.
- **(b)** Merge #81 (and optionally the V1 tooling check). The new merge commit then needs its own fresh review and
  every check. Its `contracts/` diff to T2 stays empty.

Either way, `--run` still needs the owner's separate go (`docs/M8_RUN_SHEET.md` §0) and the live validation listed
under "Live validation still needed before an Arbitrum One run" above.

## M8 re-pin review on `da0a652` (9 Nov 2026)

Owner decision (9 Nov): "re-pin M8 to da0a652. Please do an offline, independent review of #81's three files at
da0a652 (plus a check that nothing else outside docs changed since 233b527), and record the verdict and whether
da0a652 is pinnable in docs/AUDIT.md in a small docs-only draft PR."

**Candidate T9 = `da0a65253298ded27e3e103ef6d162edc87ac00b`**, the merge of #83 on `main` (after #81 and #82).
#81 is a code change, so the T8 → T9 check fails and T8's path (a) no longer holds. T9 needs its own review.

### What changed since T8
`git diff --name-status 233b527 da0a652`, which shows no renames, deletions or mode changes:

| File | Change | From |
|---|---|---|
| `offchain/src/cli/verify_mainnet.ts` | +6/−1: `refuseForgeDotenv(forgeDotenv)` after the global `foundry.toml` check, before any argument or file is read; new last parameter `forgeDotenv = FORGE_DOTENV` | #81 (S1) |
| `offchain/src/cli/verify_sepolia.ts` | +14/−3: the child environment moved into `verifySepoliaEnv(shell, key)`, which adds `withForgeFixed` (`MESC_MODE=DISABLED`); otherwise unchanged | #81 (S3) |
| `offchain/test/mainnet_s_fixes.test.ts` | new, 5 offline tests | #81 |
| `docs/AUDIT.md`, `docs/M8_CHECKLIST.md`, `docs/M8_RUN_SHEET.md`, `docs/THREAT_MODEL.md`, `docs/VERIFY.md` | Markdown only | #81, #82, #83 |

Nothing else changed outside Markdown under `docs/`. In particular:
- `git diff 233b527 da0a652 -- contracts/` is **empty**, so `contracts/` is still byte-identical to T2 (`972f8b6`).
- `demo_mainnet.ts`, `pause_mainnet.ts`, `story.ts`, `forge_env.ts`, `mainnet_preflight.ts`, `web/`, `stylus/`, the
  Makefile and CI are unchanged.

So the T8 evidence for everything except the two changed tools still applies. Section 2 below (C1–C22, S1–S4, P1–P5)
is unchanged, because it rests on files that did not change.

### Independent review of #81's three files on T9
This was a fresh read-only review session, not the author. It ran on a detached checkout of T9 and was given the
code, not the author's conclusion. Offline only: no RPC, no transaction, no key of any kind (public development
keys included), and nothing sent.

**Result: no Critical, High or Medium finding. Nothing touches funds, ownership, limits or pause.**
- **Refusal order** in verify-mainnet is CI, then shell overrides, then global `foundry.toml`, then `contracts/.env`.
  All four run before `parseArgs`, the deployment files, the `.env` read, the RPC call and the key. This matches
  demo-mainnet.
- **Which file forge reads:** `FORGE_DOTENV` is `contracts/.env`, and forge runs with `cwd` set to `contracts/`. That
  folder is also its project root (the nearest `foundry.toml`), so the check covers the file forge v1.7.1 actually
  loads.
- **Secrets:** the explorer key is a `Secret`, the RPC URL is registered, and forge's output goes through `log`.
  Without a key, the verifier is Sourcify and no `ETHERSCAN_API_KEY` reaches forge.
- **Tests:** removing the dotenv refusal fails S1#1 and the order test. Moving it after the deployment read or the
  RPC call, or reordering the four refusals, is caught. Removing `withForgeFixed` from verify-sepolia fails S3, and
  lower-case `mesc_mode` is covered. (These results were reasoned from the code, not run as mutations.)

| # | Sev. | Touches | Finding | Status |
|---|---|---|---|---|
| W1 | Low | keys (explorer key) | verify-sepolia (test network) still passes the whole shell to forge and does not refuse `contracts/.env`. So `FOUNDRY_ETHERSCAN`, `VERIFIER_URL`, a lower-case `etherscan_api_key` or a planted `contracts/.env` can send the key elsewhere. That is acceptable for a test network on its own. However, `ARBISCAN_API_KEY` is one Etherscan v2 key for every explorer, read from the same root `.env` as verify-mainnet, so a redirect there would expose the key used for Arbitrum One verification. It is not a signing key: no funds, no transactions. Pre-existing, not introduced by #81 | **Fixed** (post-M8 PR A): verify-sepolia refuses the same shell variables, global `foundry.toml` and `contracts/.env` as verify-mainnet, in the same order, and drops the explorer key in any case. No separate Sepolia key (owner decision) |
| W2 | Low | other | `refuseForgeDotenv` uses `existsSync`, which returns false on any stat error, not only on a missing file. A folder that cannot be read (EACCES) would pass the check. Pre-existing; demo-mainnet and pause-mainnet share it. `refuseGlobalForgeConfig` already fails closed on anything but ENOENT | **Fixed** (post-M8 PR A): `lstat`; only ENOENT passes, anything else refuses ("could not be checked") |
| W3 | Info | other | Time gap between the dotenv check and forge starting (one RPC round-trip). Exploiting it needs local write access to the repo, which is outside the threat model | Accepted (THREAT_MODEL T33 says so) |
| W4 | Info | other | No test pins that the dotenv refusal comes before `parseArgs`: argv is empty, so parsing never throws. No test ties the default `FORGE_DOTENV` to forge's `cwd`, because every test passes the path explicitly | **Fixed** (post-M8 PR A): tests pin the refusal before `parseArgs` in both verify tools, and `FORGE_DOTENV` inside `FORGE_CWD`, the folder that holds `foundry.toml` |
| W5 | Info | other | The refusal text names `MAINNET_GO` and `Deploy.s.sol`, which fits demo-mainnet. In verify-mainnet the risk is the explorer key. Wording only | **Fixed** (post-M8 PR A): the message names each tool's risk (deploy: `MAINNET_GO`; verify: the explorer key) |

### Findings carried from T8
- **S1–S5:** closed at T9 (#81 merged).
- **V1:** closed by the runbook checks merged in #83. The pin they name is updated to T9 in this PR.
- **V2–V4:** still open, Info, post-M8 candidates.

### Tools on T9
Local checkout of T9, re-run for this review:

| Tool | Result |
|---|---|
| `forge build --force --sizes --deny warnings`, `forge fmt --check`, `forge lint` | OK; `ClawGuard` runtime 12,988 B (unchanged since T2) |
| `forge test` | 192 passed, 0 failed, 0 skipped |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines, 97.56% branches; `coverage-gate` 90/90 passes |
| slither 0.11.6 | 0 findings |
| Off-chain eslint, tsc, vitest, `gen-vectors --check` | OK; 390 passed (385 at T8 plus the 5 in `mainnet_s_fixes`) |
| Web tsc, vitest | OK; 638 passed |
| `gen-abi --check`, copy-lint, gitleaks (full history and self-test) | OK |
| `make demo` (anvil) | not re-run: it signs with anvil's public development keys, and this review uses no key of any kind. Its inputs (`contracts/`, the demo and SDK code) are unchanged since T8, where it passed locally and in CI |

**CI on T9:** run [42677150715](https://github.com/metafrogmeme-droid/ARB/actions/runs/42677150715) (ci, manual
`workflow_dispatch` on `main` at `da0a652`, 9 Nov 18:47 UTC): **success, all 10 jobs created and green**.
- The earlier push run [42673522065](https://github.com/metafrogmeme-droid/ARB/actions/runs/42673522065) (18:22 UTC)
  shows failure, but no job failed. GitHub created only 5 of the 10 jobs, and all 5 passed.
- That fell inside a GitHub job-start problem on ARB from about 18:07 to 18:24 UTC: runs got 0, 1 or 5 of their 10 jobs.
- The workflow has no cause for it. It holds 10 independent jobs with no job conditions, `needs`, path filters or
  matrix, and `.github/` is unchanged since 3 Nov. The same file created all 10 jobs at 17:38 and 18:37 UTC.

**Owner-reported, not checked by the agent:** the V1 clean-checkout checks and a checks-only `make demo-mainnet` dry
run on T9 passed on 9 Nov at 19:24 CET, with 0 transactions sent.

### Verdict on T9
**T9 = `da0a652` is pinnable.** It has no blocking finding: no Critical, High or Medium, and nothing that touches
funds, ownership, limits or pause. `contracts/` is byte-identical to T2. Every local check is green, and CI run
42677150715 on T9 itself has all 10 jobs green.

A docs-only merge commit D that records this section carries the pin once D passes the T9-to-D check (Markdown
under `docs/` only) and every check runs again on it. Record D's SHA and CI outside this file.

**Run conditions (not blocking):**
- **W1:** do not run `make verify-sepolia` between now and the end of M8 with the shared `ARBISCAN_API_KEY`. If it
  must run, use a clean shell (no `FOUNDRY_*`, `ETH_*`, `DAPP_*` or `VERIFIER_*` variables, in any case) and keep
  `contracts/.env` absent.
- **`contracts/.env` stays absent** for the whole run. verify-mainnet now refuses it too (#81).
- **W2–W5, V2–V4:** post-M8 candidates.

`--run` still needs the owner's separate go (`docs/M8_RUN_SHEET.md` §0) and the live validation listed under "Live
validation still needed before an Arbitrum One run" above.
