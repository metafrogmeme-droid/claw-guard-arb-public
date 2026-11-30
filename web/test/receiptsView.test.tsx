// SPDX-License-Identifier: MIT
import { ALLOWED, BLOCKED_PREFIX, NEEDS_OK_PREFIX } from "@sdk/decode";
import { receiptsFromLogs, type Receipt } from "@sdk/receipts";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { Log } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { ReceiptsView } from "../src/ui/ReceiptsView";
import fixture from "./fixtures/demo-decision-logs.json";

afterEach(cleanup);

const receiptsB = receiptsFromLogs(
  fixture.guards.B.logs.map((x) => ({ ...x, blockNumber: BigInt(x.blockNumber), logIndex: Number(x.logIndex), transactionIndex: Number(x.transactionIndex) })) as unknown as Log[],
);

describe("ReceiptsView", () => {
  it("shows the tally line and every receipt newest first, with Arbiscan links for tx and agent", () => {
    render(<ReceiptsView receipts={receiptsB} scannedTo={42n} />);
    expect(screen.getByTestId("tally").textContent).toBe("4 receipts: 2 allowed, 1 blocked, 1 needed your OK.");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getAllByRole("cell")[0]?.textContent)).toEqual(["2", "1", "0", "0"]);
    const decisions = rows.map((r) => within(r).getAllByRole("cell")[2]?.textContent ?? "");
    expect(decisions).toEqual([ALLOWED, `${BLOCKED_PREFIX}agent is paused`, ALLOWED, `${NEEDS_OK_PREFIX}this order is above your confirm threshold`]);
    const first = rows[0];
    if (first === undefined) throw new Error("no rows");
    const links = within(first).getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toContain(`https://sepolia.arbiscan.io/tx/${receiptsB[3]?.txHash ?? ""}`);
    expect(links).toContain(`https://sepolia.arbiscan.io/address/${receiptsB[3]?.agent ?? ""}`);
    expect(screen.getByText(/Logs read up to block 42\./)).toBeTruthy();
  });

  it("renders an unknown code as 'not yet available', never a fourth string", () => {
    const base = receiptsB[0] as Receipt;
    render(<ReceiptsView receipts={[{ ...base, outcome: 9, reason: 0, kind: 5 }]} scannedTo={1n} />);
    const cells = within(screen.getAllByRole("row")[1] as HTMLElement).getAllByRole("cell");
    expect(cells[1]?.textContent).toBe("not yet available");
    expect(cells[2]?.textContent).toBe("not yet available");
    expect(screen.getByTestId("tally").textContent).toBe("1 receipt: 0 allowed, 0 blocked, 0 needed your OK.");
  });

  it("says when there is no receipt yet", () => {
    render(<ReceiptsView receipts={[]} scannedTo={1n} />);
    expect(screen.getByText("No receipt yet.")).toBeTruthy();
  });
});
