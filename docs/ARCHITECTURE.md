# Architecture

Prototype. Not audited. Grows with each milestone; the design is ported
from the NEAR Claw Guard repo and rewritten for Arbitrum.

## Contracts

```
agent ──proposeOrder / proposeTransfer──▶ ClawGuard (M2b) ──checkOrder / checkTransfer──▶ IPolicyEngine
                                             │  rules, vault, roles, pause,                 ├─ PolicyEngineSol (reference, M2a)
                                             │  day counters, held orders,                  └─ Stylus engine (M6, flag off)
                                             │  Decision receipts
                                             ├──▶ MockPerpVenue (allowed orders, guard only)
                                             └──▶ test token (allowed transfers from the vault)
owner (own wallet) ── setRules / approve / reject / unpause / setEngine ──▶ ClawGuard
guardian ── pause ──▶ ClawGuard
```

### Policy engine (M2a)

- `IPolicyEngine` is pure: `ClawGuard` resolves the owner's rule for the proposal (the market's or
  token's rule, whether the receiver is listed) and today's counters, and passes them in. The
  engine holds no state and makes no calls, so the Solidity and Stylus engines can be compared on
  the same input vectors (M6), and `ClawGuard` can switch engines with an owner-only setter.
- Rule order, first failure wins:
  - orders: `PAUSED`, `RULES_EXPIRED`, `MARKET_NOT_LISTED`, `LEVERAGE_ABOVE_LIMIT`,
    `ABOVE_ORDER_CAP` (market size or notional), `TOO_MANY_ORDERS_TODAY`, `ABOVE_DAILY_CAP`,
    `NEEDS_OWNER_OK` (notional above the confirm threshold, or the agent asked), `OK`;
  - transfers: `PAUSED`, `RULES_EXPIRED`, `TOKEN_NOT_LISTED`, `RECEIVER_NOT_LISTED`,
    `ABOVE_TRANSFER_CAP`, `TOO_MANY_ORDERS_TODAY`, `ABOVE_DAILY_CAP`, `OK`.
- Units: order size 8 decimals; prices, notional, caps 6 decimals (quote units). Notional =
  size × limit price, rounded up. The daily cap and the daily count are shared by orders and
  transfers (as in the NEAR engine).
- Input that is not a proposal at all (zero size, price, leverage, amount or receiver) reverts
  with `InvalidProposal` before any rule: no decision, no receipt.
- The reason codes and outcomes are append-only enums (`ClawGuardTypes.sol`); their numbers are
  part of the receipt format and pinned by `ClawGuardTypesTest`.

### ClawGuard (M2b)

- **Roles.** Owner: two-step transfer (`transferOwnership` names, `acceptOwnership` takes);
  `renounceOwnership` needs `RENOUNCE_CONFIRMATION` and a paused guard (U12). Guardian: `pause()` only. Agent:
  `proposeOrder` / `proposeTransfer` only. The agent can never be the owner, the guardian or the
  named next owner (`AgentIsPrivileged`).
- **Flow per proposal:** read the rule for the proposal → engine (STATICCALL, the interface is
  `pure`) → effects (id, counters or the held order) → `Decision` receipt → interaction (venue or
  token transfer). A transient-storage lock guards every function that calls out.
- **Held orders.** `NeedsOwnerOk` stores the order and the proposing agent. `approvePending` is the
  owner's OK: it re-runs the engine as of now (cap, count, expiry, pause, listing) with the
  agent's own "ask the owner" flag cleared, and writes a second receipt (Allowed or Blocked).
  `rejectPending` writes Blocked, `NEEDS_OWNER_OK` and `PendingRejected`.
- **Daily counters** live in one slot `(day, spent, count)` and read as zero on a new UTC day.
  `_record` refuses (`EngineFault`) if an engine ever allows something over the daily cap, so the
  daily-cap invariant does not depend on which engine is set.
- **Vault.** Anyone can send test tokens to the guard. Funds leave only through an allowed
  `proposeTransfer` or the owner's `withdraw`, both through `TransferLib`. No ETH: no `receive`,
  no `fallback`, nothing `payable`.
- **Not upgradeable.** No proxy, no `delegatecall`. Engine and venue are replaceable by the owner
  (events `EngineSet`, `VenueSet`).
- **TestToken** is one contract for both the test-network "Mock USDC" (mUSDC) and the
  Arbitrum One "Claw Guard Test Token" (cgTEST). The brief's `MockUSDC.sol` is not used, so that
  the mainnet token's verified contract name is not "MockUSDC" (owner decision Q14).

### Invariants (M2c)

`test/invariant/` drives the guard with random sequences of every action: orders (some on the
unlisted DOGE market, oversized or over-levered), transfers to listed and unlisted receivers,
approvals, rejections, rare pauses, unpauses and time moving across UTC days. A handler keeps ghost
totals from its own view of what was allowed. Checked after every call: today's allowed spend never
exceeds the daily cap; the guard's counters equal the ghosts; the daily count stays within its
limit; the venue saw only allowed orders; vault tokens are conserved and never reach an unlisted
receiver; roles never move. Every handler action is valid input, so `fail_on_revert` is on.
The suite lowers the daily cap to 600 so the cap rule fires often (measured: the demo values were
almost never reached in a run).

### Deploy (M1 guards, M3c body)

`script/Deploy.s.sol` is the one deploy path for anvil, Arbitrum Sepolia and (owner-run only)
Arbitrum One. `run()` reads the owner key from `OWNER_PRIVATE_KEY` (`vm.rememberKey`; it is never
printed), the agent and guardian addresses, and the rules file (`RULES_FILE`, default
`demo/rules.json`, base units). `deploy()` re-runs every check in `DeployGuards` (chain,
`MAINNET_GO`, CI, roles, token name, team wallet) and then, as the owner: policy engine, ClawGuard,
MockPerpVenue, test token, markets, token cap, receivers, vault funding; on Arbitrum One also
`transferOwnership(TEAM_WALLET)`. Addresses go to `deployments/<chainId>.json`. The SDK is typed by
ABIs generated from the same build (`scripts/gen-abi.mjs`, checked in CI). See docs/VERIFY.md and
docs/THREAT_MODEL.md (T9-T11).
