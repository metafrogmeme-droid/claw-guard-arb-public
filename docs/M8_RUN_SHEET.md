# M8 run sheet: Arbitrum One, weekend 7–8 Nov 2026

Step by step for the owner, on his operator computer (the box), from the repo root. Prepared on
4 Nov 2026 at `main` 32ec9f3. **Status (10 Nov 2026): run once, on 9 Nov 2026, on pin
`c653141`; see Results at the end.** Do not run it again: the run refuses while
`deployments/42161-*.json` exist, and a new run needs a new go from the owner in his own words (section 0).
CI never runs mainnet, and the coding agent never does.

**Pin:** `c653141` (T9 = `da0a652` plus docs), named in `docs/M8_CHECKLIST.md` section 1. Earlier pins
(`233b527`, `972f8b6`, `bcf9ee0`, `bffd576`) are superseded.

Background and the reasons for each step: `docs/M8_CHECKLIST.md`, `docs/VERIFY.md`
"Arbitrum One (M8)", `docs/AUDIT.md` "Before Arbitrum One (M8)", `docs/MAINNET_RUNBOOK_REVIEW.md`.

Prototype. Not audited.

## 0. Owner go (quote)

The owner's own words, pasted here and in the M8 PR before step 4. Nothing below step 3 runs
without it.

Go given by the owner on 9 Nov 2026 at 20:07 CET, on pin `c653141`. His exact words, as quoted in the M8 PR:

> Go --run once on c653141

(Patrick, 9 Nov 2026, 20:07 CET)

## 1. Pre-checks

```bash
git fetch
git checkout <pin>                              # the pin (docs/M8_CHECKLIST.md section 1); bcf9ee0 is superseded
make install                                    # also checks out the submodules at their pinned commits
# Clean checkout at the pin (review V1). Each of these must pass before step 4, and again before step 5:
git rev-parse HEAD                              # prints exactly the pin
git status --porcelain                          # must print nothing (no edited, staged or untracked file)
git diff --stat <pin> -- contracts/             # must print nothing (working tree, not HEAD)
git submodule status                            # no line may start with + or - (or U)
(cd contracts && forge clean)                   # no build output or cache left from earlier builds
```

- Why (review V1): `git diff --stat <pin> HEAD` compares two commits, so right after `git checkout <pin>` it
  always prints nothing. It cannot see an edited or untracked file, such as a stray `contracts/remappings.txt`,
  which forge would use and which changed a contract's bytecode in an offline test. forge's cache can also
  keep an artifact from such a build, hence `forge clean`.
- If any check prints something, stop. Do not delete or edit files to get past it: find out where they came
  from first. A change in `contracts/` means the audits run again (`docs/M8_CHECKLIST.md` section 1).
- CI is green on the commit you checked out (GitHub, Actions). On 4 Nov: `main` 32ec9f3, all checks green.
- `contracts/.env` does not exist: `test ! -e contracts/.env && echo ok`. It stays absent **until `make
  verify-mainnet` (step 7) has finished**, not only at deploy time: forge would load it by itself. At the pin
  (T9 = `da0a652`), verify-mainnet refuses it too (review S1, #81).
- No `make verify-sepolia` until M8 has finished while it would use the shared `ARBISCAN_API_KEY` (review W1).
- If you rehearsed on a local anvil node, `deployments/42161-*.json` and the broadcast folder from
  it are gone (same file names; the run refuses while they exist).

## 2. Keys and team wallet (VERIFY "Arbitrum One (M8)", steps 1–2)

```bash
cp .env.example .env    # only if there is no repo root .env yet
cast wallet new         # owner
cast wallet new         # agent
cast wallet new         # guardian
chmod 600 .env
```

- Put each key and address into the **repo root** `.env` only: `OWNER_PRIVATE_KEY` / `OWNER_ADDRESS`,
  `AGENT_PRIVATE_KEY` / `AGENT_ADDRESS`, `GUARDIAN_PRIVATE_KEY` / `GUARDIAN_ADDRESS`.
- Never create `contracts/.env`. Never put a `MAINNET_GO` line in any `.env`.
- Never print or paste a private key (chat, PR, issue, log, screen recording). Clear the terminal
  after copying, and keep `.env` off screen.
- `TEAM_WALLET=0x…` in `.env`: a fresh MetaMask account. Not one of the three
  demo keys. Address only, never its key.
- Optional in `.env`: `ARBISCAN_API_KEY` (else Sourcify), `ARBITRUM_ONE_RPC_URL` (else
  `https://arb1.arbitrum.io/rpc`). A provider key in the RPC URL, in its path, query or host name, never
  prints (review H2, J3).
- In the shell you run from: no `FOUNDRY_*`, `ETH_*`, `DAPP_*`, `VERIFIER_*` or `MESC_*` variable, no
  `CHAIN`, and no proxy or CA variable (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`,
  `SSL_CERT_FILE`, `SSL_CERT_DIR`), **in any case** (forge also reads `foundry_profile`, `Foundry_Src`
  and the like), and no global `~/.foundry/foundry.toml` (move it aside for the run). `demo-mainnet` and
  `verify-mainnet` refuse all of them before reading anything (review H1, J1, J4, L1, P1, Q1); check up
  front with `env | grep -iE '^((FOUNDRY|ETH|DAPP|VERIFIER|MESC)_|CHAIN=|(HTTPS?|ALL|NO)_PROXY=|SSL_CERT_(FILE|DIR)=)'`
  (prints nothing) and `ls ~/.foundry/foundry.toml` (not found). A run behind a proxy is not supported:
  forge and the read-only checks must reach the RPC the same direct way.
- Forge itself runs in a **clean environment** on the Arbitrum One path and in `verify-mainnet`: it gets
  only `PATH`, `HOME`, temp, locale and (on Windows) the system variables from your shell, plus the
  values the tool sets, and MESC (forge's separate RPC endpoint config) is switched off (review Q1).
  If you normally set `XDG_DATA_HOME`, forge may download solc 0.8.37 once more into
  `~/.local/share/svm`; the version is pinned, so the bytecode is the same (review S5).

## 3. Funding on Arbitrum One (gas only)

| Address | Role | Send |
|---|---|---|
| `OWNER_ADDRESS` | deploys guards A and B, confirms the held order, unpauses in the demo | **0.003 ETH** |
| `AGENT_ADDRESS` | the 13 demo proposals | **0.001 ETH** |
| `GUARDIAN_ADDRESS` | pauses in the demo, then A and B right after it | **0.0005 ETH** |
| `TEAM_WALLET` (MetaMask) | `acceptOwnership()` on A and B | **0.0005 ETH** |

Total about 0.005 ETH. The script checks the three demo keys against gas units × the gas price ×3
and refuses below it (`ERR_NEEDS_FUNDS`). It does not check `TEAM_WALLET`.

## 4. Checks only (sends nothing)

```bash
MAINNET_GO=yes make demo-mainnet
```

Expected end: `ERR_NOT_READY` "every check passed … Nothing was sent." Any other error: see section 9.

## 5. The run (after the owner's go in section 0)

```bash
MAINNET_GO=yes make demo-mainnet ARGS='--run'
```

Deploys guards A and B, runs the demo story, ends with `DEMO OK (7 allowed, 5 blocked, 1 needed
your OK, pause works, agent key locked)`, writes `deployments/42161-{A,B,demo}.json` and prints the
next three commands with the guard addresses filled in.

## 6. Pause right after (MR5)

```bash
MAINNET_GO=yes make pause-mainnet ARGS='--guard <guard A> --guard <guard B>'   # addresses from deployments/42161-{A,B}.json
```

Do this straight after step 5, also if the run ended `DEMO FAILED`. A guard that is already paused
is left as it is.

## 7. Publish the sources (MR4, no transaction)

```bash
test ! -e contracts/.env && echo ok             # must print ok (review S1): still absent
make verify-mainnet
```

Each contract ends with its `https://arbiscan.io/address/…#code` link.

## 8. acceptOwnership from MetaMask

In MetaMask, select the `TEAM_WALLET` account, network Arbitrum One. On https://arbiscan.io, for
guard A and then guard B (the `ClawGuard` address): Contract, Write Contract, Connect to Web3,
`acceptOwnership()`. Then Read Contract: `owner()` is `TEAM_WALLET` and `paused()` is `true`.
The web UI has no accept button.

## 9. When it refuses

Nothing is sent before every check passes. Fix the cause, then run step 4 again.

| Refusal | What to do |
|---|---|
| `ERR_NOT_READY` | Expected from step 4: every check passed. Go on to step 5 once the go is in section 0 |
| `ERR_NEEDS_FUNDS` | It names each short key, what it holds and about what it needs. Top up that address, run step 4 again |
| `ERR_DAY_END` | Within 20 minutes of 00:00 UTC (00:40–01:00 Amsterdam time, CET). Wait until after 00:00 UTC; better, run in daytime |
| `ERR_ENV_FILE` | `contracts/.env` exists or could not be checked (demo-mainnet, pause-mainnet, verify-mainnet and verify-sepolia all refuse it, review MR1, S1, W1, W2: forge loads it by itself; move its lines into the repo root `.env`), `.env` is not mode 600 (`chmod 600 .env`), or a private key is not valid or does not belong to the address next to it |
| `ERR_TEAM_WALLET` | `TEAM_WALLET` unset or equal to a demo address. Set the fresh MetaMask address |
| `ERR_ROLES_NOT_DISTINCT` | Two role addresses are the same. Make a new key for one of them |
| `ERR_USAGE` naming `FOUNDRY_*`, `ETH_*`, `DAPP_*`, `VERIFIER_*`, `MESC_*`, `CHAIN`, proxy/CA variables or `NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS`, `NODE_USE_ENV_PROXY`, in any case (pause-mainnet: the proxy, CA and Node ones, review V2) | One of them is set in this shell (review H1, J1, L1, P1, Q1; `MESC_PATH` could map the checked RPC to another endpoint, and a proxy would send forge to the RPC by a different route than the checks; for example `VERIFIER_URL` or `foundry_etherscan` would send verification, with the explorer key, somewhere else, and `foundry_profile` would change the build; `CHAIN` is refused to fail closed, review P2). Forge would read it. Open a fresh shell without them (`unset` each one named); never pass the RPC that way, use `ARGS='--rpc URL'` or `.env` |
| `ERR_USAGE` naming a global `foundry.toml` | Something is at `~/.foundry/foundry.toml`, or that path could not be checked (review J1). It can move the broadcast folder or change the build, so it is refused whatever it holds. Move it aside (`mv ~/.foundry/foundry.toml ~/.foundry/foundry.toml.off`) for the run; never delete what you do not know |
| `ERR_USAGE` | RPC not chain 42161, or `deployments/42161-*.json` or `contracts/broadcast/Deploy.s.sol/42161/` already there. Checked in step 4 too (review H4). Read the message; do not deploy twice |
| `ERR_USAGE` naming `deployments/42161-run.lock` | Another `--run` is going, or an earlier one stopped part-way (review H3). Never start a second run and never delete the lock to get past it. If no run is going, follow the "stops part-way" row below |
| `ERR_MAINNET_REFUSED` | The `CI` variable is set in this shell. Run from a normal shell on the operator computer |
| `DEMO FAILED` | Run step 6 right away, then share the output (no keys) in the PR |
| The run stops part-way (RPC error, timeout, out of gas) | Do not use `forge script --resume` and do not run `forge script` by hand (review G1). Run every pause command it printed: one for the confirmed guards, and one for each guard it lists as **possibly deployed** (review J2: forge's local run of the script wrote that address, then forge failed; `pause-mainnet` refuses with nothing sent if no guard is there, which is why each has its own command). Then check `deployments/42161-A.json`, `42161-B.json`, the broadcast folder's `run-latest.json` and the owner address on arbiscan.io for any guard not listed, and pause it the same way, move `deployments/42161-*.json`, the run lock `deployments/42161-run.lock` and `contracts/broadcast/Deploy.s.sol/42161/` aside (keep them), note the addresses in the PR, and deploy fresh with step 5 only after a new go in section 0 |

## 10. What to record in the PR

- The owner's go (section 0).
- `deployments/42161-A.json`, `42161-B.json`, `42161-demo.json`, committed (addresses and tx hashes, no keys).
- Tx hashes: both deploys with `transferOwnership(TEAM_WALLET)`, the guardian `pause()` on A and B,
  `acceptOwnership()` on A and B.
- The Arbiscan `#code` links from step 7, and `owner()` / `paused()` read back from step 8.
- The `docs/VERIFY.md` "Arbitrum One (M8)" step 7 record table, filled in.

## Results

Run once, on 9 Nov 2026, from the owner's operator computer. Every address and hash is in
`deployments/42161-{A,B,demo}.json` and in `docs/VERIFY.md` "Arbitrum One (M8)", step 7.

| Step | When (CET) | Result |
|---|---|---|
| 0. Owner go | 9 Nov 20:07 | Go on pin `c653141` (T9 = `da0a652` plus docs; `docs/AUDIT.md` "M8 re-pin review on `da0a652`") |
| 5. `demo-mainnet --run` | 9 Nov 20:08–20:10 | 40 transactions (22 deploy and setup, 18 demo steps). `DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)`. Gas about 0.00022 ETH (owner-reported) |
| 6. `pause-mainnet` on A and B | 9 Nov 20:16 | Both guards paused, both txs status success: A [`0xd0138621…`](https://arbiscan.io/tx/0xd01386212c8ef498de8bb3ec64e3783bcf99b329d77215cad55551fa1b378010) (block 522,765,661), B [`0x9adfb1e9…`](https://arbiscan.io/tx/0x9adfb1e9dfeb72310962cc041b4fe35b5f1b1996fce9228721a4cad9882b193d) (block 522,765,668) |
| 7. Publish the sources | 9–10 Nov | Sourcify: exact match on all 8 contracts. Arbiscan: verified on 10 Nov, links in `deployments/README.md` |
| 8. `acceptOwnership()` from the team wallet | A: 9 Nov 20:34; B: 10 Nov 11:30 | A `0x626feb93…` and B `0x7c704bb4…` (full hashes in VERIFY step 7). `owner()` = team wallet `0x020A4366595292aa16184536bAB2E9949d0D925F`, `pendingOwner()` = zero, `paused()` = true on both |

| Guard | ClawGuard | State |
|---|---|---|
| A | [`0x7cc4D70C036266B72470d796310d699c62B9237b`](https://arbiscan.io/address/0x7cc4D70C036266B72470d796310d699c62B9237b) | paused; owned by the team wallet |
| B | [`0xFF6E344E23EdEE33d3D5E03FB3cDE1340D7d2317`](https://arbiscan.io/address/0xFF6E344E23EdEE33d3D5E03FB3cDE1340D7d2317) | paused; owned by the team wallet |

The coding agent sent nothing: it prepared this sheet and recorded the results afterwards from the committed
files and the owner's report.
