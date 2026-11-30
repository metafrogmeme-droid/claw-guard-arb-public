// SPDX-License-Identifier: MIT
import { receiptsFromLogs, type Receipt } from "@sdk/receipts";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Hex, Log } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MISMATCH, pendingItems, type Order } from "../src/core/pending";
import type { GuardCall } from "../src/ui/useGuardWrite";
import { PendingView } from "../src/ui/PendingView";
import fixture from "./fixtures/demo-decision-logs.json";

afterEach(cleanup);

const HELD: Order = { market: `0x425443${"00".repeat(29)}`, isBuy: true, size: 800_000n, limitPrice: 50_000_000_000n, leverage: 1, ownerOkRequested: false };
const base = receiptsFromLogs(
  fixture.guards.B.logs.map((x) => ({ ...x, blockNumber: BigInt(x.blockNumber), logIndex: Number(x.logIndex), transactionIndex: Number(x.transactionIndex) })) as unknown as Log[],
)[0] as Receipt;
const HASH: Hex = `0x${"bb".repeat(32)}`;
const OK = { ok: true } as const;
const NOT_OWNER = { ok: false, reason: "Only the owner of this guard can do this. Your wallet is not the owner." } as const;

function spy() {
  const write = vi.fn<(req: unknown) => Promise<Hex>>(() => Promise.resolve(HASH));
  const stepsFor = (call: GuardCall) => ({ simulate: () => Promise.resolve(call), write, wait: () => Promise.resolve({ status: "success" as const }), refresh: () => Promise.resolve() });
  return { write, stepsFor };
}

const held = (order: Order) => pendingItems([{ ...base, id: 4n }], new Map([[4n, order]]));
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

describe("PendingView", () => {
  it("owner approves a held order that matches its receipt: approvePending(id) is signed", async () => {
    const s = spy();
    const { held: h, resolved } = held(HELD);
    render(<PendingView held={h} resolved={resolved} gates={{ approve: OK, reject: OK }} stepsFor={s.stepsFor} />);
    const card = screen.getByRole("article", { name: "Held order 4" });
    expect(within(card).getByText("Needs your OK: this order is above your confirm threshold")).toBeTruthy();
    expect(within(card).getByText(/buy 0\.008 BTC, limit price 50000/)).toBeTruthy();
    fireEvent.click(button("Approve #4"));
    expect(await screen.findByText(/The guard checks every other rule again now/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in your wallet" }));
    await screen.findByText(/^Done\./);
    expect(s.write).toHaveBeenCalledWith({ functionName: "approvePending", args: [4n] });
  });

  it("a mismatched payload hash disables approve, says why, and still allows reject", () => {
    const { held: h } = held({ ...HELD, size: 900_000n });
    render(<PendingView held={h} resolved={[]} gates={{ approve: OK, reject: OK }} stepsFor={spy().stepsFor} />);
    expect(screen.getByRole("alert").textContent).toBe(MISMATCH);
    expect(button("Approve #4").disabled).toBe(true);
    expect(button("Reject #4").disabled).toBe(false);
  });

  it("a non-owner wallet gets neither button", () => {
    const { held: h } = held(HELD);
    render(<PendingView held={h} resolved={[]} gates={{ approve: NOT_OWNER, reject: NOT_OWNER }} stepsFor={spy().stepsFor} />);
    expect(button("Approve #4").disabled).toBe(true);
    expect(button("Reject #4").disabled).toBe(true);
  });

  it("decided held orders show their second receipt: rejected, approved, or blocked at approval time", () => {
    const receipts: Receipt[] = [
      { ...base, id: 1n }, { ...base, id: 1n, outcome: 1, reason: 11 },
      { ...base, id: 2n }, { ...base, id: 2n, outcome: 0, reason: 0 },
      { ...base, id: 3n }, { ...base, id: 3n, outcome: 1, reason: 3 },
    ];
    const { held: h, resolved } = pendingItems(receipts, new Map());
    render(<PendingView held={h} resolved={resolved} gates={{ approve: OK, reject: OK }} stepsFor={spy().stepsFor} />);
    expect(screen.getByText("No order is waiting for your OK.")).toBeTruthy();
    const items = within(screen.getByRole("list", { name: "Decided held orders" })).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual([
      "#3 Needs your OK: this order is above your confirm threshold → Blocked by your rule: this would go over your daily cap Arbiscan",
      "#2 Needs your OK: this order is above your confirm threshold → Allowed: within your limits Arbiscan",
      "#1 Needs your OK: this order is above your confirm threshold → Blocked by your rule: you did not give your OK Arbiscan",
    ]);
  });
});
