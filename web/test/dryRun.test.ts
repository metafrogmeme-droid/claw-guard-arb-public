// SPDX-License-Identifier: MIT
import { Outcome, ReasonCode } from "@sdk/enums";
import { describe, expect, it, vi } from "vitest";
import { DryRunError, EMPTY_TRY_ORDER, dryRunOrder, parseTryOrder, previewValue, type DryRunClient, type ParsedTry, type TryOrderForm } from "../src/core/dryRun";

const GUARD = "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC" as const;
const ENGINE = "0xA141390aB4B7bC16ae3ba2084Ffa2B8512364D29" as const;
const BTC = `0x425443${"00".repeat(29)}` as const;
const DOGE = `0x444f4745${"00".repeat(28)}` as const;
const limits = { maxOrderNotional: 500_000_000n, dailyCap: 1_200_000_000n, maxOrdersPerDay: 10, maxLeverage: 3, expiresAt: 1_800_000_000n, confirmAbove: 300_000_000n };
const today = { spent: 200_000_000n, count: 2 };
const form = (over: Partial<TryOrderForm> = {}): TryOrderForm => ({ ...EMPTY_TRY_ORDER, size: "0.005", limitPrice: "50000", ...over });

function parsed(over: Partial<TryOrderForm> = {}): ParsedTry {
  const p = parseTryOrder(form(over));
  if (!p.ok) throw new Error(p.reason);
  return p.value;
}

function fakeClient(answer: readonly [number, number, bigint] | Error, paused = false) {
  const readContract = vi.fn((req: { address: string; functionName: string; args?: readonly unknown[]; blockNumber?: bigint }) => {
    switch (req.functionName) {
      case "engine":
        return Promise.resolve(ENGINE);
      case "paused":
        return Promise.resolve(paused);
      case "limits":
        return Promise.resolve(limits);
      case "today":
        return Promise.resolve(today);
      case "market":
        return Promise.resolve(req.args?.[0] === BTC ? { listed: true, maxSize: 1_000_000n } : { listed: false, maxSize: 0n });
      case "checkOrder":
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      default:
        return Promise.reject(new Error(`unexpected ${req.functionName}`));
    }
  });
  const getBlock = vi.fn(() => Promise.resolve({ number: 4242n, timestamp: 1_790_000_000n }));
  return { client: { readContract, getBlock } as unknown as DryRunClient, readContract, getBlock };
}

describe("parseTryOrder", () => {
  it("turns the form into the guard's Order (sizes 8 dp, prices 6 dp)", () => {
    expect(parseTryOrder(form({ side: "sell", leverage: "2", askOwner: true }))).toEqual({
      ok: true,
      value: { order: { market: BTC, isBuy: false, size: 500_000n, limitPrice: 50_000_000_000n, leverage: 2, ownerOkRequested: true }, marketName: "BTC" },
    });
    expect(parsed({ market: " DOGE " }).order.market).toBe(DOGE);
    expect(parsed({ market: " DOGE " }).marketName).toBe("DOGE");
  });

  it.each([
    [{ market: "" }, "Enter a market name, like BTC."],
    [{ market: "BTC-PERP" }, "Use 1 to 16 letters or digits, like BTC."],
    [{ size: "" }, "Enter the size."],
    [{ size: "0" }, "The size must be more than 0."],
    [{ size: "0.000000001" }, "The size has more than 8 decimals."],
    [{ size: "-1" }, "The size must be a plain number like 0.01 (no sign, no commas, no exponent)."],
    [{ limitPrice: "0" }, "The limit price must be more than 0."],
    [{ limitPrice: "1.0000001" }, "The limit price has more than 6 decimals."],
    [{ leverage: "0" }, "The leverage must be from 1 to 255."],
    [{ leverage: "256" }, "The leverage must be from 1 to 255."],
    [{ leverage: "1.5" }, "The leverage must be a whole number."],
  ] as const)("refuses %j with a plain reason", (over, reason) => {
    expect(parseTryOrder(form(over))).toEqual({ ok: false, reason });
  });

  it("previews the order value as the guard counts it, rounded up", () => {
    expect(previewValue(parsed().order)).toBe(250_000_000n);
    expect(previewValue(parsed({ size: "0.00000001", limitPrice: "0.000001" }).order)).toBe(1n);
  });
});

describe("dryRunOrder", () => {
  it("reads everything at one block and gives the engine the Context the guard would build", async () => {
    const f = fakeClient([Outcome.Allowed, ReasonCode.OK, 250_000_000n], true);
    const t = parsed();
    const r = await dryRunOrder(f.client, GUARD, t);
    expect(r).toEqual({ verdict: "Allowed: within your limits", outcome: 0, reason: 0, notional: 250_000_000n, engine: ENGINE, blockNumber: 4242n });
    expect(f.getBlock).toHaveBeenCalledWith({ blockTag: "latest" });
    for (const [req] of f.readContract.mock.calls) expect(req.blockNumber).toBe(4242n);
    const guardReads = f.readContract.mock.calls.filter(([req]) => req.address === GUARD).map(([req]) => req.functionName);
    expect(guardReads.sort()).toEqual(["engine", "limits", "market", "paused", "today"]);
    const call = f.readContract.mock.calls.find(([req]) => req.functionName === "checkOrder")?.[0];
    expect(call?.address).toBe(ENGINE);
    expect(call?.args).toEqual([t.order, { listed: true, maxSize: 1_000_000n }, limits, { paused: true, timestamp: 1_790_000_000n, today }]);
  });

  it("words a blocked answer with the typed market and the leverage limit", async () => {
    const doge = await dryRunOrder(fakeClient([Outcome.Blocked, ReasonCode.MARKET_NOT_LISTED, 250_000_000n]).client, GUARD, parsed({ market: "DOGE" }));
    expect(doge.verdict).toBe("Blocked by your rule: market DOGE is not on your list");
    const lev = await dryRunOrder(fakeClient([Outcome.Blocked, ReasonCode.LEVERAGE_ABOVE_LIMIT, 250_000_000n]).client, GUARD, parsed({ leverage: "50" }));
    expect(lev.verdict).toBe("Blocked by your rule: leverage 50x is above your limit of 3x");
  });

  it("says Needs your OK when the engine holds the order for the owner", async () => {
    const r = await dryRunOrder(fakeClient([Outcome.NeedsOwnerOk, ReasonCode.NEEDS_OWNER_OK, 350_000_000n]).client, GUARD, parsed({ size: "0.007" }));
    expect(r.verdict).toMatch(/^Needs your OK: /);
  });

  it("never invents a fourth string: a pair the guard cannot emit reads 'not yet available'", async () => {
    const r = await dryRunOrder(fakeClient([Outcome.Allowed, ReasonCode.ABOVE_DAILY_CAP, 1n]).client, GUARD, parsed());
    expect(r.verdict).toBe("not yet available");
  });

  it("an engine that reverts is a plain error, not a verdict", async () => {
    await expect(dryRunOrder(fakeClient(new Error("execution reverted")).client, GUARD, parsed())).rejects.toThrow(DryRunError);
    await expect(dryRunOrder(fakeClient(new Error("execution reverted")).client, GUARD, parsed())).rejects.toThrow("The guard's engine did not answer this order.");
  });
});
