// SPDX-License-Identifier: MIT
import { receiptsFromLogs, type Receipt } from "@sdk/receipts";
import type { Hex, Log } from "viem";
import { describe, expect, it, vi } from "vitest";
import { FORMER_AGENT, MISMATCH, approveSummary, describeOrder, heldCandidateIds, orderPayloadHash, pendingItems, rejectSummary, type Order } from "../src/core/pending";
import { readHeldOrders, type ReadClient } from "../src/core/reads";
import fixture from "./fixtures/demo-decision-logs.json";

// Real vectors captured from `make demo` on anvil: the order from the agent's proposeOrder input
// and the payloadHash the guard wrote into its Decision receipt.
const HELD: Order = { market: `0x425443${"00".repeat(29)}`, isBuy: true, size: 800_000n, limitPrice: 50_000_000_000n, leverage: 1, ownerOkRequested: false };
const HELD_HASH: Hex = "0xca1f5dd5cc133a81e6f3f778fb80e2959be18ad03edc49089f70a71d551cd5f0";
const ALLOWED: Order = { market: `0x425443${"00".repeat(29)}`, isBuy: true, size: 100_000n, limitPrice: 50_000_000_000n, leverage: 2, ownerOkRequested: false };
const ALLOWED_HASH: Hex = "0x2ff10e86f19c03602da558d46261835d865693a6e6199564de62b148a72ba3ac";

const receiptsB = receiptsFromLogs(
  fixture.guards.B.logs.map((x) => ({ ...x, blockNumber: BigInt(x.blockNumber), logIndex: Number(x.logIndex), transactionIndex: Number(x.transactionIndex) })) as unknown as Log[],
);
const base = receiptsB[0] as Receipt; // #0 Needs your OK (guard B), payloadHash = HELD_HASH
const rec = (over: Partial<Receipt>): Receipt => ({ ...base, ...over });

describe("orderPayloadHash = keccak256(abi.encode(order)) as the guard computes it", () => {
  it("matches the guard's receipts for two real orders", () => {
    expect(orderPayloadHash(HELD)).toBe(HELD_HASH);
    expect(orderPayloadHash(ALLOWED)).toBe(ALLOWED_HASH);
    expect(base.payloadHash).toBe(HELD_HASH);
  });

  it("changes when any field changes", () => {
    for (const o of [{ ...HELD, size: 800_001n }, { ...HELD, isBuy: false }, { ...HELD, leverage: 2 }, { ...HELD, ownerOkRequested: true }, { ...HELD, limitPrice: 1n }]) {
      expect(orderPayloadHash(o)).not.toBe(HELD_HASH);
    }
  });
});

describe("pendingItems", () => {
  const held = rec({ id: 4n, outcome: 2, reason: 11 });

  it("a held order that matches its receipt can be approved", () => {
    const { held: items, resolved } = pendingItems([held], new Map([[4n, HELD]]));
    expect(resolved).toEqual([]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 4n, verdict: "Needs your OK: this order is above your confirm threshold", mismatch: undefined });
    expect(items[0]?.description).toBe("buy 0.008 BTC, limit price 50000, 1x leverage (order value 400 quote units)");
  });

  it("a mismatched payload hash turns approve off (T23)", () => {
    const { held: items } = pendingItems([held], new Map([[4n, { ...HELD, size: 900_000n }]]));
    expect(items[0]?.mismatch).toBe(MISMATCH);
  });

  it("a held order from a replaced agent key can only be rejected (U12, R4)", () => {
    const other = "0x00000000000000000000000000000000000000aa";
    expect(pendingItems([held], new Map([[4n, HELD]]), other).held[0]?.mismatch).toBe(FORMER_AGENT);
    expect(pendingItems([held], new Map([[4n, HELD]]), base.agent.toLowerCase() as `0x${string}`).held[0]?.mismatch).toBeUndefined();
    // a payload mismatch is reported first
    expect(pendingItems([held], new Map([[4n, { ...HELD, size: 1n }]]), other).held[0]?.mismatch).toBe(MISMATCH);
  });

  it("the agent's own request for an OK is named", () => {
    const asked = { ...HELD, ownerOkRequested: true };
    const { held: items } = pendingItems([rec({ id: 4n, outcome: 2, reason: 11, payloadHash: orderPayloadHash(asked) })], new Map([[4n, asked]]));
    expect(items[0]?.verdict).toBe("Needs your OK: the agent asked for your OK");
    expect(items[0]?.mismatch).toBeUndefined();
  });

  it("a rejected order shows its second receipt: Blocked by your rule (NEEDS_OWNER_OK)", () => {
    const { held: items, resolved } = pendingItems([held, rec({ id: 4n, outcome: 1, reason: 11 })], new Map());
    expect(items).toEqual([]);
    expect(resolved).toEqual([{ id: 4n, held: "Needs your OK: this order is above your confirm threshold", outcome: "Blocked by your rule: you did not give your OK", txHash: base.txHash }]);
  });

  it("an approved order re-checked at approval time can come back blocked (Q19), and that is shown", () => {
    const { resolved } = pendingItems([held, rec({ id: 4n, outcome: 1, reason: 3 })], new Map());
    expect(resolved[0]?.outcome).toBe("Blocked by your rule: this would go over your daily cap");
  });

  it("the demo's guard B: #0 needed your OK, then was allowed", () => {
    const { held: items, resolved } = pendingItems(receiptsB, new Map());
    expect(items).toEqual([]);
    expect(resolved.map((r) => [r.id, r.held, r.outcome])).toEqual([[0n, "Needs your OK: this order is above your confirm threshold", "Allowed: within your limits"]]);
  });

  it("a hold the chain no longer has is not offered", () => {
    expect(pendingItems([held], new Map()).held).toEqual([]);
  });

  it("candidates are ids whose latest receipt is Needs your OK", () => {
    expect(heldCandidateIds([held, rec({ id: 5n, outcome: 0, reason: 0 }), rec({ id: 6n, outcome: 2, reason: 11 })])).toEqual([4n, 6n]);
    expect(heldCandidateIds(receiptsB)).toEqual([]);
  });
});

describe("summaries and description", () => {
  it("say what approve and reject do", () => {
    const item = pendingItems([rec({ id: 4n, outcome: 2, reason: 11 })], new Map([[4n, HELD]])).held[0];
    if (item === undefined) throw new Error("no item");
    expect(approveSummary(item)).toMatch(/^Approve held order #4: buy 0\.008 BTC.*\nThe guard checks every other rule again now\./);
    expect(rejectSummary(item)).toMatch(/Its second receipt will say: Blocked by your rule: you did not give your OK\.$/);
    expect(describeOrder({ ...ALLOWED, isBuy: false, ownerOkRequested: true })).toBe(
      "sell 0.001 BTC, limit price 50000, 2x leverage (order value 50 quote units); the agent asked for your OK",
    );
  });
});

describe("readHeldOrders", () => {
  it("reads pendingOrder only for ids the guard still holds", async () => {
    const readContract = vi.fn(({ functionName, args }: { functionName: string; args: readonly [bigint] }) =>
      Promise.resolve(functionName === "isPending" ? args[0] === 4n : HELD),
    );
    const held = await readHeldOrders({ readContract } as unknown as ReadClient, "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC", [4n, 6n]);
    expect([...held.entries()]).toEqual([[4n, HELD]]);
    expect(readContract.mock.calls.filter(([c]) => c.functionName === "pendingOrder")).toHaveLength(1);
  });
});
