# Proposals

Ideas beyond the spec, per "How we build" in CLAUDE.md. **None of these is
scope until the owner approves it in their own words.** None changes a hard rule. Approved items
move into a milestone with the owner's answer and the date.

Cost is in agent-days; "fit" names the judging criterion it serves.

## Proposed

### P1 Rules version in every receipt
Add `rulesVersion` (a counter bumped by every rule change) and `rulesHash` (keccak of the active
rules) to `Decision`. Anyone can then prove which rules decided each proposal, also across rule edits.
- Fit: smart contract quality, real problem solving (audit trail).
- Tradeoffs: changes the event shape in §3 of the brief; about 2 extra words of log data per decision.
- Cost: 0.5 day in M2.

### P2 Tighten now, loosen later
A rule change that tightens (lower cap, remove market) applies at once. One that loosens waits
`loosenDelay` (owner-set; short on the demo), and the guardian can cancel it meanwhile. The NEAR
version already has this. It narrows T8: a stolen owner session cannot open the limits instantly.
- Fit: innovation, real problem solving.
- Tradeoffs: more state and one more owner call (`confirmRules`); the demo needs a short delay.
- Cost: 1 day in M2.

### P3 Free dry run: `previewOrder` / `previewTransfer`
`view` functions that return `(outcome, reasonCode)` without writing a receipt. The agent learns the
answer before spending gas, and the UI shows "what would this rule edit block?" before the owner signs.
- Fit: product fit, presentation.
- Tradeoffs: none new for privacy (rules are public on chain); the receipt is still written only on a real proposal.
- Cost: 0.25 day in M2.
- Status: the UI-side version shipped in M5 (5.9, owner decision U6), with no contract change: the
  "Try an order" page reads the guard's rules and counters at one block and calls the guard's own
  engine (`checkOrder`) with `eth_call` at that block. The contract-side `previewOrder` stays a proposal.

### P4 Explainable decisions within the three strings
Add two numbers to `Decision`: the limit and the value that hit it. The decoder prints
"Blocked by your rule: leverage 50x is above your 3x" instead of a bare code.
- Fit: presentation, product fit.
- Tradeoffs: larger event; the decoder needs per-reason templates (copy-lint checks them).
- Cost: 0.5 day across M2/M3.

### P5 One-click guard: `ClawGuardFactory`
A CREATE2 factory deploys one guard per owner at a predictable address. The web UI can then offer
"create your guard" from the owner's wallet, and the agent can derive the guard address.
- Fit: product fit, traction (onboarding).
- Tradeoffs: one more contract to review; a factory is not a proxy, so there is still no upgradeability.
- Cost: 0.5 day in M4/M5.

### P6 Symbolic checks of the policy engine
Run Halmos (or a similar symbolic tool) on `PolicyEngineSol`. It proves properties for all inputs,
for example "Allowed implies notional ≤ per-order cap", where fuzzing only samples them.
- Fit: smart contract quality ("top dev").
- Tradeoffs: CI time; another tool version to pin.
- Cost: 1 day in M2 or M7.

### P7 Gas on screen: Solidity vs Stylus
In M6, the demo prints the gas of each decision with both engines side by side. That is concrete
evidence for "why Arbitrum", not just a claim.
- Fit: use of Arbitrum technology, novelty.
- Tradeoffs: depends on M6.
- Cost: 0.25 day in M6.
- Status: M6 6.5 measures it on a local Nitro dev node (`scripts/engine-gas.sh`, table in the README).
  Uncached, the Stylus engine costs more per call (a fixed start-up cost; the rules are tiny). Owner
  decision U9: pitch Stylus as a second independent implementation; the cached Sepolia number (6.6)
  is a bonus.

### P8 Smart-account module (roadmap)
Package the guard as an ERC-7579 hook / validator module, so any ERC-4337 smart account can install
the same rules. It would also remove the separate vault (C4). For the buildathon: keep the engine pure
behind `IPolicyEngine` so this stays a small step later; show it in ROADMAP as a grant milestone.
- Fit: product fit, traction, grant milestones.
- Tradeoffs: real scope; not for the buildathon build itself.
- Cost: none now.

### P9 Mutation testing of the engine
Run a mutation tool (for example Gambit) on `PolicyEngineSol` and report the score in the README,
to show the tests actually catch broken rules.
- Fit: smart contract quality.
- Tradeoffs: slow; run on demand or weekly, not on every push.
- Cost: 0.5 day in M7.

### P10 Per-market "always ask me" flags (owner note on Q15, later)
A `requireOwnerOk` flag in `MarketRule`: every order on that market is held for the owner's OK,
whatever its size (for example, a new or volatile market). The engine already has the
`NEEDS_OWNER_OK` path; this adds one owner-set condition to it.
- Fit: product fit (owners can phase in new markets).
- Tradeoffs: one more field in the rule struct and in the Stylus port (M6).
- Cost: 0.25 day.

### P11 A receipt for a transfer the vault cannot pay (owner note on Q20, later)
Today such a transfer reverts and leaves no trace on chain (THREAT_MODEL T17). Option: check the
vault balance before the token call and, when it is short, write a receipt with a new reason code
`VAULT_INSUFFICIENT` (appended to the enum) and send nothing.
- Fit: real problem solving (the owner sees failed tries, not just successful ones).
- Tradeoffs: the owner suggested the receipt text "Failed: VAULT_INSUFFICIENT". Hard rule 5 allows
  only the three check strings in user-facing text, so the decoder would have to show it as
  "Blocked by your rule: …" (it is not a rule) unless rule 5 is amended. Needs an owner decision on
  the wording, plus a balance read per transfer (small gas cost).
- Cost: 0.5 day.

## Challenges to the brief

### C1 Order notional comes from the agent's limit price
With no oracle, notional = size × the agent's own limit price. For a buy, that is an upper bound. For
a sell, a hijacked agent can set a very low limit price and pass the caps. Options:
(a) accept and document it (current plan);
(b) the owner sets a per-market price band, with no oracle, and orders outside it are blocked;
(c) cap sells by size only.
Recommendation: (b), with (c) as the fallback.

### C2 Bound the number of held orders
`NeedsOwnerOk` orders take storage. Cap them (for example 20 at a time) so a hijacked agent cannot
fill storage with orders that need the owner's OK.

### C3 Re-check at approval time
`approvePending` re-runs the daily cap, expiry and pause checks, so an approval cannot exceed the cap.

### C4 The vault concentrates funds in the guard
That is fine for the demo. For real use the guard should guard the user's own account instead of
holding funds (see P8).

### C5 Confirm threshold vs the 7 / 5 demo counts
If the 300 threshold applies in the `normal` scenario, allowed orders above 300 become held and the
counts break. Keep the threshold to the `confirm` scenario, or keep `normal` orders at 300 or below
(checked in M3).
