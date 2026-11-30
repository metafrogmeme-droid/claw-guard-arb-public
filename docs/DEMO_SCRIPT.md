# Demo script

The walkthrough for the demo video (aim: 2:30 to 3:00). Prototype. Not audited. Test networks only.
Never show `.env`, a key or a seed on screen. Addresses and test-token amounts are fine; leave the
limit price out (owner decision Q8): crop or blur the limit price in the Pending card and in the
terminal lines that print it ("at 50000").

## Before recording

```bash
make install
npm --prefix web ci
npm --prefix web run dev:anvil     # local anvil, the scripted demo, the app at http://localhost:5173
```

`dev:anvil` deploys guards A and B on a local anvil node and writes the demo's receipts, then serves
the app in anvil mode. For the Sepolia version of the same walk, use `npm --prefix web run dev` and
the guard from [VERIFY.md](VERIFY.md#web-ui-on-arbitrum-sepolia-m5-acceptance).

To regenerate the screenshots below from the same local demo:
`SCREENSHOTS=1 npm --prefix web run e2e -- screenshots.spec.ts`.

## 1. The problem (0:00 to 0:20)

An AI trading agent holds a key. One poisoned message and it trades a market you never listed, at
50x leverage, or sends your test tokens to a "recovery wallet". Claw Guard puts an on-chain gate
between the agent and the money: the agent only proposes, your rules decide, and every decision is
a receipt on Arbitrum.

## 2. The agent runs, the guard decides (0:20 to 1:00)

Terminal: `make demo` (or show the Sepolia run in [VERIFY.md](VERIFY.md)).

- Normal orders and a transfer to your listed receiver: `Allowed: within your limits`.
- The poisoned message: `Blocked by your rule: market DOGE is not on your list`,
  `Blocked by your rule: leverage 50x is above your limit of 3x`,
  `Blocked by your rule: receiver 0xbad0…0bad is not on your list`.
- The daily cap stops the last order: `Blocked by your rule: this would go over your daily cap`.
- Last line: `DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)`.

## 3. The owner's view: Receipts (1:00 to 1:20)

Open the app, guard A, **Receipts**. The tally reads "12 receipts: 7 allowed, 5 blocked, 0 needed
your OK." Every row is one of the three strings, with links to the transaction and the agent on
Arbiscan. Nothing here comes from a server: the page reads the guard's logs.

![Receipts](screenshots/receipts.png)

## 4. Change a rule in your own wallet (1:20 to 1:50)

**Rules** page. Lower the per-order cap from 500 to 400 and raise max leverage from 3x to 5x. Before
anything is signed, the editor shows the diff: "Per-order cap: 500 → 400 quote units (tighter)",
"Max leverage: 3x → 5x (looser)". Save: the guard checks the change first, the wallet signs, and the
page re-reads the chain and shows the new limits.

![Rules editor](screenshots/rules-editor.png)

## 5. Needs your OK (1:50 to 2:20)

Switch to guard B. The agent proposes 0.007 BTC (order value 350 quote units, above the 300
threshold): **Pending** shows "Needs your OK: this order is above your confirm threshold"
with the order in plain words. Approve is enabled only because the order the guard holds matches
its receipt. Approve: the guard checks every other rule again, and the Decided list shows the
second receipt, "Allowed: within your limits".

## 6. Pause and the locked agent key (2:20 to 2:50)

**Guard** page: "Pause the guard" (owner or guardian). The next proposal is "Blocked by your rule:
agent is paused". Unpause (owner only). Then connect any account that is not the owner: every
write button is disabled and says why. The demo's last step shows the same on chain: the agent key
cannot change rules, unpause or move vault funds.

![Guard](screenshots/guard.png)

## 7. Close (2:50 to 3:00)

Why Arbitrum: cheap, fast receipts for every single decision, one policy contract per owner, and
the same rules written twice, in Solidity and as a Stylus (Rust) engine: 251 identical test answers,
and the owner can switch any guard between them. Prototype. Not audited.
