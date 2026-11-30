# Technical decisions

A log of technical decisions (TD) that change the toolchain, the build or the contract code. Each entry says
what was decided, why, what evidence backs it, and how to reproduce that evidence. Owner decisions on product
and rules are kept in the private build notes; each TD names its owner decision. Prototype. Not audited.

| # | Date | Decision | Owner decision |
|---|---|---|---|
| TD-1 | 21 Nov 2026 | Pin solc 0.8.39 instead of 0.8.37 | U22 |

## TD-1: pin solc 0.8.39 (21 Nov 2026)

**Decision.** Every Solidity file in `contracts/src`, `contracts/script` and `contracts/test` pins
`pragma solidity 0.8.39;` (still an exact pin, never a range), and `contracts/foundry.toml` sets
`solc_version = "0.8.39"`. Every other compiler setting stays as it was: optimizer on with 200 runs, EVM target
`cancun`, the legacy (evmasm) pipeline (no via-IR), `bytecode_hash = "none"` and `cbor_metadata = false`.

**Why.** The official Solidity bug list (`docs/bugs.json` and `docs/bugs_by_version.json` in the
`ethereum/solidity` repository, read on 21 Nov 2026) lists these known bugs per version:

| Version | Released | Known bugs |
|---|---|---|
| 0.8.37 | 10 Sep 2026 | `OverlappingRecursiveStorageStructCopyCorruption`, `OverlappingRecursiveStorageStructCopyCorruptionViaIR`, `YulOptimizerKnowledgeBaseStaleBookkeeping` |
| 0.8.38 | 22 Oct 2026 | `OverlappingRecursiveStorageStructCopyCorruption`, `OverlappingRecursiveStorageStructCopyCorruptionViaIR` |
| 0.8.39 | 19 Nov 2026 | none |

0.8.38 still has the recursive-struct bug, so the pin skips it and goes straight to 0.8.39.

**Our exposure under 0.8.37** (why the deployed guards are not affected, and why we still move):

| Bug (id, severity) | When it can trigger | This code |
|---|---|---|
| `YulOptimizerKnowledgeBaseStaleBookkeeping` (SOL-2026-7, low; introduced 0.8.19, fixed 0.8.38) | The Yul optimizer can keep a stale memory or storage value when an address base variable is reassigned. In optimized evmasm builds (ours), only inline assembly that refers to no Solidity variable and compiler-generated Yul utility functions are in reach. | `contracts/src` has no inline assembly (AUDIT C6). Only the compiler's own Yul helpers (ABI encoding and decoding) were in reach. The bytecode comparison below shows 0.8.39 produces the same bytes, so the deployed code does not depend on the fix. |
| `OverlappingRecursiveStorageStructCopyCorruption` (SOL-2026-8, medium; introduced 0.4.9, fixed 0.8.39; legacy pipeline) | A storage-to-storage copy of a recursive struct (one that holds a dynamic array of its own type) into a struct that contains the source. | No recursive struct exists: `Order`, `Transfer`, `MarketRule`, `TokenRule`, `Limits`, `DayState`, `Context`, `DayCounter` and `Pending` hold only value types or flat structs. Not reachable. |
| `OverlappingRecursiveStorageStructCopyCorruptionViaIR` (SOL-2026-8, medium; via-IR only) | The same as above, in the IR pipeline. | We do not build via IR. Not reachable. |

**Bytecode comparison.** Because metadata is off (`bytecode_hash = "none"`, `cbor_metadata = false`), the
bytes depend only on the source and the compiler, so a direct comparison is meaningful. `main` at `1725182`
was built with 0.8.37 and the TD-1 branch with 0.8.39, both with `forge build --force`:

| Contract | Creation (bytes) | Runtime (bytes) | keccak256 of the runtime bytecode | 0.8.37 = 0.8.39 |
|---|---|---|---|---|
| `ClawGuard` | 14,223 | 12,988 | `0xcab4401c4ef26e9c0b9fded22a6bd772015b504a6659b7fba000462b33648417` | identical (creation and runtime) |
| `PolicyEngineSol` | 2,368 | 2,340 | `0x30f8481243b11d40b9f129569b59ac55c70adec35e8187a652ef26b08749ec6c` | identical (creation and runtime) |
| `MockPerpVenue` | 805 | 636 | `0x8912849ee28f2c9eb4d5f16273dd948af218735beb020b6ef18576a817b7f3e1` | identical (creation and runtime) |
| `TestToken` | 2,743 | 1,955 | `0xea22d4b845886e9749861b84805ec1fdf37e18ec816858da360e47e4d02a012c` | identical (creation and runtime) |

The `forge inspect <contract> assembly` output is identical too, line for line. Because the bytes are the same,
the gas figures are the same: `.gas-snapshot` is unchanged and `forge snapshot --check` passes.

**What did not change.**
- No logic change: the diff touches only the 24 `pragma` lines, `foundry.toml`'s `solc_version` and one README
  line. The U16 checks `_orderFloor` and `_transferFloor` (and the F2 zero checks inside them) are kept as they
  are, and their tests (`EngineDefence.t.sol` `test_N1_*` and `test_F2_*`, `LyingEngine.invariant.t.sol`) pass on
  0.8.39.
- The deployed guards (Arbitrum Sepolia A, B, C and Arbitrum One A, B) were built and verified with 0.8.37.
  Their records in `docs/VERIFY.md` and `deployments/` stay as they are. For `contracts/src` at `1725182`, the
  0.8.39 build gives the same bytes as the 0.8.37 build.

**Checks on 0.8.39** (local, at the TD-1 branch tip):

| Tool | Result |
|---|---|
| `forge fmt --check`, `forge build --force --sizes --deny warnings`, `forge lint` | OK, 0 warnings |
| `forge test` | 192 passed (164 unit, 15 fuzz × 10,000 runs, 13 invariants) |
| `forge snapshot --check` (unit tests) | matches `.gas-snapshot` |
| `forge coverage`, `contracts/src` | 100% lines (242/242), 97.56% branches (80/82), unchanged; `coverage-gate` 90/90 passes |
| slither 0.11.6 | 0 findings |
| `gen-abi --check` | the SDK ABIs match the build |

**Reproduce.**
1. Get both compilers and check them against the published list:
   `ethereum/solc-bin` `linux-amd64/list.json` gives sha256
   `5de843c2c93563cc66425c99a4fb13fdbf32b4c4ae07469480faaf126e14404a` for `v0.8.37+commit.f401782d` and
   `b8b0642d46838575d3177628b685564b52f51f2aee546cb4dce781951d23c666` for `v0.8.39+commit.ce47f2c8`. forge
   downloads and checks them by itself when `binaries.soliditylang.org` is reachable.
2. Build each side and print the hashes:

   ```bash
   git checkout 1725182 && (cd contracts && forge build --force)
   for c in ClawGuard PolicyEngineSol MockPerpVenue TestToken; do cast keccak "$(jq -r .deployedBytecode.object contracts/out/$c.sol/$c.json)"; done
   ```

   Then check out the TD-1 commit and run the same two lines. Each pair of hashes must match, and so must
   `jq -r .bytecode.object` (creation code) and `forge inspect <contract> assembly`.
