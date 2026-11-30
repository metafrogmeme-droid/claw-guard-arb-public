# Post-M8 fix plan: W1–W5 and V2–V4 (plan only)

Status: **done.** The owner approved the plan on 10 Nov 2026 (#86). PR A (W1, W2, W4, W5) merged as #87 and
PR B (V2, V3, V4) as #88, both on 10 Nov; W3 stays accepted. Owner decisions: W1 refuses only, with no separate
Sepolia key; V2 refuses `NODE_OPTIONS` after the offline check showed npm and tsx set none of the `NODE_*`
variables; V4 prints the pause command before the record write and again if it fails. The plan below is kept as
written. Prototype. Not audited.

These are the open findings from `docs/AUDIT.md`:
- W1–W5: "M8 re-pin review on `da0a652`".
- V2–V4: "M8 pre-run audit on `233b527`".

None of them blocked M8, and none touches `contracts/`, the deployed guards or any key. All of the work is off-chain
tooling and its tests. Guards A and B on Arbitrum One are paused and owned by the team wallet; nothing here changes
them.

Any code change below moves future mainnet tooling away from the M8 pin `c653141`. A future Arbitrum One run would
need a fresh review and every check again (`docs/M8_CHECKLIST.md` §1). Each PR is offline only: no RPC, no
transactions, no keys.

## Proposed PRs

| PR | Items | Files (estimate) | Size (estimate) |
|---|---|---|---|
| A: verify tools and the dotenv check | W1, W2, W4, W5 | `offchain/src/mainnet_preflight.ts`, `offchain/src/cli/verify_sepolia.ts`, `offchain/src/cli/verify_mainnet.ts` (W5 wording only), new `offchain/test/post_m8_w_fixes.test.ts`, `docs/THREAT_MODEL.md`, `docs/AUDIT.md` | about +150/−15 |
| B: demo-mainnet and pause-mainnet | V2, V3, V4 | `offchain/src/mainnet_preflight.ts`, `offchain/src/cli/demo_mainnet.ts`, `offchain/src/cli/pause_mainnet.ts`, new `offchain/test/post_m8_v_fixes.test.ts`, `docs/M8_RUN_SHEET.md` (refusal table), `docs/AUDIT.md` | about +170/−10 |
| none | W3 | `docs/THREAT_MODEL.md` note in PR A | docs only |

## Items

### W1 (Low, explorer key): verify-sepolia lets the shell and `contracts/.env` steer forge
- **Problem.** verify-sepolia passes the whole shell to forge, does not refuse `contracts/.env`, and drops only the
  upper-case `ETHERSCAN_API_KEY`. `FOUNDRY_ETHERSCAN`, `VERIFIER_URL`, a lower-case `etherscan_api_key` or a planted
  `contracts/.env` can send `ARBISCAN_API_KEY` elsewhere. verify-mainnet reads the same key.
- **Scope.** verify-sepolia calls the same refusals as verify-mainnet, in the same order, before any argument or file
  is read:
  1. `refuseSepoliaInCi`;
  2. `refuseForgeOverrides`;
  3. `refuseGlobalForgeConfig`;
  4. `refuseForgeDotenv`.

  `verifySepoliaEnv` also drops the explorer key in any case (`isExplorerKey`).
- **Option for the owner.** Also read a separate `ARBISCAN_SEPOLIA_API_KEY`, falling back to Sourcify, so a test
  network never holds the mainnet explorer key. Not in scope unless you choose it.
- **Tests:**
  - refuses `contracts/.env`;
  - refuses `FOUNDRY_ETHERSCAN`, `VERIFIER_URL` and `foundry_profile` (mixed case);
  - refuses a global `foundry.toml`;
  - the order test: CI, then overrides, then global config, then dotenv, all before parsing;
  - a lower-case `etherscan_api_key` never reaches forge's environment;
  - a clean shell still builds the same forge commands as today.
- **Risk.** A test-network workflow that sets `FOUNDRY_*` in the shell is now refused (intended). `make demo-sepolia`
  and `redeploy-sepolia` are unchanged. Low.

### W2 (Low): the `contracts/.env` check fails open on stat errors
- **Problem.** `refuseForgeDotenv` uses `existsSync`, which reports "not there" on any error, such as EACCES on the
  folder.
- **Scope.** Use `lstatSync`, as `refuseGlobalForgeConfig` does. Only ENOENT passes. Anything else refuses, with
  "could not be checked". This includes a broken symlink and a permission error. It applies to every caller:
  demo-mainnet, pause-mainnet, verify-mainnet, and verify-sepolia after W1. The test hook changes from
  `exists(path)` to a `stat(path)` function.
- **Tests:** a missing file passes; a file refuses; a broken symlink refuses; an injected EACCES refuses with nothing
  read or sent. Existing callers' tests are adjusted only for the hook's new name.
- **Risk.** Low. Behaviour changes only where the check could not be done before.

### W3 (Info): time gap between the dotenv check and forge starting
- **Scope.** No code. It needs local write access to the repo, which is outside the threat model. PR A adds one
  sentence to `docs/THREAT_MODEL.md` (T33) saying this is accepted.
- **Tests:** none. **Risk:** none.

### W4 (Info): tests don't pin two orderings
- **Scope.** Tests only, plus one tiny export if needed: forge's `cwd` for verify-mainnet becomes a named constant.
- **Tests:**
  - with `contracts/.env` present and a bad flag (`--bogus`), verify-mainnet and verify-sepolia fail with
    `ERR_ENV_FILE`, not `ERR_USAGE`. This proves the dotenv refusal comes before parsing.
  - the default `FORGE_DOTENV` is `<repo>/contracts/.env` and sits in forge's `cwd` for every tool that runs forge.
- **Risk.** None to behaviour.

### W5 (Info): refusal wording
- **Problem.** The `contracts/.env` refusal always names `MAINNET_GO` and `Deploy.s.sol`. In verify-mainnet and
  verify-sepolia the risk is the explorer key.
- **Scope.** `refuseForgeDotenv` takes a short reason per tool:
  - deploy: a `MAINNET_GO` line would count as a go;
  - verify: forge would read variables that redirect verification and the explorer key.

  The code and the "move it, then delete it" advice stay the same.
- **Tests:** each tool's message names its own reason, and none prints a value.
- **Risk.** Low. Existing tests that match the old text get the stricter per-tool match (flagged in the PR).

### V2 (Info): Node's own routing variables aren't refused, and pause-mainnet refuses no proxy variables
- **Problem.** `NODE_EXTRA_CA_CERTS`, `NODE_USE_ENV_PROXY` and `NODE_OPTIONS` can change how the viem reads and sends
  travel. pause-mainnet also refuses none of the proxy and CA variables that demo-mainnet and verify-mainnet refuse.
- **Scope:**
  - add `NODE_EXTRA_CA_CERTS`, `NODE_USE_ENV_PROXY` and `NODE_OPTIONS` (any case) to the shell refusals of demo-mainnet
    and verify-mainnet;
  - give pause-mainnet a refusal for the network-route subset (the proxy and CA names plus these three). It runs no
    forge, so the forge prefixes don't apply.
- **Limit, stated plainly.** Node reads `NODE_OPTIONS` at start-up, before our code runs. The refusal stops the run and
  tells the operator, but it cannot undo a `--require` that already ran.
- **To check before implementing, offline:** whether `npm run` or `tsx` set `NODE_OPTIONS` themselves on the
  operator's Node version. If one does, refuse only values we did not set, or document the exact allowed value.
- **Tests:**
  - each variable, any case, refused by all three tools with nothing read or sent;
  - pause-mainnet refuses `HTTPS_PROXY` and `SSL_CERT_FILE`;
  - an empty value is not refused, as today.
- **Risk.** Medium for false refusals, if the toolchain sets `NODE_OPTIONS`; hence the offline check first. No risk
  to funds.

### V3 (Info): a checks-only run does not load the rules file
- **Problem.** Only `--run` calls `loadRules`. A checks-only run can say "every check passed" for a rules file that
  `--run` then refuses. `--run` still refuses before anything is sent.
- **Scope.** Call `loadRules(rulesFile)` in both modes, before the RPC reads.
- **Tests:** a bad rules file makes the checks-only run refuse with the same error as `--run`, with no RPC read; a
  good file passes as today.
- **Risk.** Low. A checks-only run with a bad rules file now refuses, which is intended.

### V4 (Info, pause hint): no pause command if writing `42161-demo.json` fails
- **Problem.** The record write happens after both guards are live. If it throws (disk full, permissions), the "Next:
  pause" lines never print.
- **Scope.** Wrap the write. On failure, log the pause command for both guards (`pauseCommand([a, b])`) and the
  `42161-A.json` and `42161-B.json` paths, then rethrow. Optionally, print the pause command before the write as well.
- **Tests:** with `outFile("demo")` pointing at a path that cannot be written (a directory):
  - the run throws;
  - the log holds one pause command with both guard addresses;
  - nothing is printed that isn't an address or path.
- **Risk.** Low. It changes only what is printed on a failure path.

## Order and checks
1. PR A, then PR B, each as a small draft PR after your approval of this plan.
2. In each PR:
   - new tests first;
   - mutation checks in a scratch worktree, never in the working files;
   - the full local suite (Foundry, off-chain, web, copy-lint, gitleaks);
   - CI green on all 10 jobs.
3. A fresh read-only review of each merge commit, as for #77–#81.

## Decisions for the owner
1. Approve PR A and PR B as scoped, or trim them.
2. W1: refuse only (recommended), or also add a separate `ARBISCAN_SEPOLIA_API_KEY`.
3. V2: refuse `NODE_OPTIONS` outright, or only after the offline check shows what the toolchain sets.
4. V4: catch-and-print only, or also print the pause command before the write.
