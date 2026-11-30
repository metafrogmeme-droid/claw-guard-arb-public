# Roadmap and grant-milestone sketch (M7 7.4)

Prototype. Not audited. Nothing here is scope until the owner approves it (CLAUDE.md, "How we
build"); the ideas behind each item are in [PROPOSALS.md](PROPOSALS.md).

## Where it stands (3 Nov 2026)

- Contracts, scripted agent, owner web app and the Stylus engine are built and tested; guards A, B
  and C run on Arbitrum Sepolia ([VERIFY.md](VERIFY.md)).
- Owner decision U10: new features wait for the submission window (from 16 Nov 2026), so that the
  buildathon work is substantial new work on top of what exists.

## Candidates for the buildathon window (16 Nov – 4 Dec), owner picks

| Candidate | What it adds | Proposal | Size |
|---|---|---|---|
| Receipt anchoring (`ClawSeal`) | A hash of each batch of receipts anchored on chain, so a log can be checked against one value | brief §2 stretch | small |
| Tighten now, loosen later | Loosening a rule waits a delay the guardian can cancel; tightening applies at once | P2 | medium |
| Explainable receipts | The limit and the value that hit it in every `Decision`, shown in the three strings | P4 | small |
| Guard factory | One guard per owner at a predictable address; "create your guard" in the web app | P5 | small |
| Rules version in receipts | Which rules decided each proposal, also across rule edits | P1 | small |
| Symbolic and mutation checks | Halmos properties and a mutation score for the engine | P6, P9 | medium |
| Guardian watcher (alerts only) | Watches a guard and pauses through the guardian when a signal fires | brief §2 stretch, Q10 | medium |

## After the buildathon: grant-milestone sketch

| Milestone | Deliverable | Done when |
|---|---|---|
| G1 Audit-ready | Fixes from the M7 reviews, a third-party audit scope, symbolic checks of the engine | An external auditor accepts the scope |
| G2 Smart-account module | The guard as an ERC-7579 hook/validator for ERC-4337 accounts (P8); no separate vault | One account installs it on Arbitrum Sepolia and the 251 vectors pass through it |
| G3 Arbitrum One | A guarded mainnet deploy after the audit and the owner's go, run from the operator computer (`MAINNET_GO=yes`) | Verified contracts and a public receipt trail on Arbitrum One |
| G4 Agent integrations | A typed SDK package and adapters for common agent frameworks; the agent proposes through the guard by default | Two agent frameworks run their examples through a guard |
