# Pitch deck outline (M7 7.4)

Ten slides at most, exported to PDF. This is the outline; the owner builds and approves the final
deck. No project token, no price talk. Test-token amounts may appear; the limit price stays out of
every screenshot (owner decision Q8). Prototype. Not audited.

| # | Slide | Content | Source |
|---|---|---|---|
| 1 | Title | Claw Guard on Arbitrum: a signing gate for AI trading agents. "Your agent proposes, your on-chain rules decide." | README intro |
| 2 | The problem | An AI agent that holds a trading key does whatever its last message says. One poisoned message: an unlisted market, 50x leverage, a transfer to a "recovery wallet". Today the only gate is the key itself. | DEMO_SCRIPT §1, `demo/poisoned_message.txt` |
| 3 | The idea | The agent only proposes. A policy contract the owner controls decides: Allowed, Blocked, or held for the owner's OK. Every decision is a receipt on Arbitrum. | ARCHITECTURE |
| 4 | Live demo | The scripted agent on Arbitrum Sepolia: 12 proposals, 7 allowed, 5 blocked; one held order approved in the owner's own wallet; pause; the agent key cannot change rules. Arbiscan links. | VERIFY "Arbitrum Sepolia", DEMO_SCRIPT §2–§6 |
| 5 | How it works | One diagram: agent → `proposeOrder` → guard → engine `checkOrder` → receipt → venue or vault; owner wallet → web app (rules, pending, receipts, try an order); guardian → pause. | ARCHITECTURE |
| 6 | Why Arbitrum | A receipt for every single decision is cheap enough here. The same rules written twice, in Solidity and as a Stylus (Rust) engine: 251 identical test answers, switchable per guard. Deployed and verified on Arbitrum Sepolia. Cached Stylus gas as a bonus figure once measured. | README "Why a Stylus engine", VERIFY |
| 7 | Built carefully | 115 Foundry tests (fuzz at 10,000 runs, 6 invariants), 100% line coverage of the contracts, slither clean, 3-layer engine equivalence, 7 browser smokes, self-review checklist plus an independent review, keys never in the repo or the browser. | README "Tests", AUDIT |
| 8 | What the owner sees | Screenshots: Receipts tally, the rules editor's tighter/looser diff, "Needs your OK" card, Try an order. Limit price cropped. | `docs/screenshots/` |
| 9 | Roadmap | Smart-account module (any ERC-4337 account installs the same rules), guard factory, receipt anchoring, mainnet after audits. Grant milestones. | ROADMAP |
| 10 | Team and close | Team (owner fills in). Repo link and demo video in the first reply / submission form. "Prototype. Not audited." | — |

Numbers on slides 4, 6 and 7 come from the README and docs/VERIFY.md at the time of export; check
them against CI before exporting.
