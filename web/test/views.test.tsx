// SPDX-License-Identifier: MIT
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { GuardState, RulesState } from "../src/core/reads";
import { GuardView } from "../src/ui/GuardView";
import { RulesView } from "../src/ui/RulesView";

afterEach(cleanup);

const GUARD = "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC" as const;
const OWNER = "0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a" as const;
const ZERO = "0x0000000000000000000000000000000000000000" as const;
const R1 = "0x1111111111111111111111111111111111111111" as const;
const TOKEN = "0x15346167db7995373830Df3A762edC4D0F9F2F15" as const;
const BTC = `0x425443${"00".repeat(29)}` as const;

const state: GuardState = {
  owner: OWNER, pendingOwner: ZERO, agent: R1, guardian: R1, engine: R1, venue: R1, paused: false, nextId: 12n,
  today: { spent: 1_000_000_000n, count: 7 },
};

describe("GuardView", () => {
  it("shows every role as a full address with an Arbiscan link, and no pending owner as none", () => {
    render(<GuardView address={GUARD} state={state} />);
    const owner = screen.getByRole("row", { name: /^Owner/ });
    expect(within(owner).getByText(OWNER)).toBeTruthy();
    expect(within(owner).getByRole("link", { name: "Arbiscan" }).getAttribute("href")).toBe(`https://sepolia.arbiscan.io/address/${OWNER}`);
    expect(within(screen.getByRole("row", { name: /Pending owner/ })).getByText("none")).toBeTruthy();
    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.getByText("1000 quote units in 7 decisions")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
  });

  it("says when the guard is paused", () => {
    render(<GuardView address={GUARD} state={{ ...state, paused: true }} />);
    expect(screen.getByText(/^Paused:/)).toBeTruthy();
  });
});

const limits = { maxOrderNotional: 500_000_000n, dailyCap: 1_200_000_000n, maxOrdersPerDay: 10, maxLeverage: 3, expiresAt: 1_800_604_800n, confirmAbove: 300_000_000n };

describe("RulesView", () => {
  it("shows the limits in quote units and the lists re-read from the contract", () => {
    const rules: RulesState = {
      limits,
      lists: { markets: [{ id: BTC, listed: true, maxSize: 1_000_000n }], tokens: [{ address: TOKEN, listed: true, maxPerTransfer: 5_000_000n, decimals: 6 }], receivers: [R1], scannedTo: 999n },
    };
    render(<RulesView rules={rules} nowSeconds={1_800_000_000} />);
    expect(screen.getByRole("row", { name: /Per-order cap/ }).textContent).toContain("500 quote units");
    expect(screen.getByRole("row", { name: /Daily cap/ }).textContent).toContain("1200 quote units");
    expect(screen.getByRole("row", { name: /Max leverage/ }).textContent).toContain("3x");
    expect(screen.getByRole("row", { name: /Needs your OK above/ }).textContent).toContain("300 quote units");
    expect(screen.getByRole("row", { name: /Rules expire/ }).textContent).toContain("(in 7 days)");
    expect(screen.getByText("BTC").parentElement?.textContent).toBe("BTC: max size 0.01");
    expect(screen.getByText(TOKEN).closest("li")?.textContent).toContain("max per transfer 5");
    expect(screen.getByText(R1)).toBeTruthy();
    expect(screen.getByText("Logs read up to block 999.")).toBeTruthy();
  });

  it("never shows a missing value as zero: unknown token decimals and unknown lists read 'not yet available'", () => {
    const { unmount } = render(
      <RulesView rules={{ limits, lists: { markets: [], tokens: [{ address: TOKEN, listed: true, maxPerTransfer: 5n, decimals: undefined }], receivers: [], scannedTo: 1n } }} nowSeconds={0} />,
    );
    expect(screen.getByText(TOKEN).closest("li")?.textContent).toContain("not yet available");
    expect(screen.getByText("No market is listed.")).toBeTruthy();
    expect(screen.getByText("No receiver is listed.")).toBeTruthy();
    unmount();
    render(<RulesView rules={{ limits, lists: undefined }} nowSeconds={0} />);
    expect(screen.getByText(/Markets, tokens and receivers: not yet available/)).toBeTruthy();
  });

  it("renders a hostile market name as hex text, never as markup (T26)", () => {
    const evil = `0x3c696d67${"00".repeat(28)}` as const; // "<img"
    render(<RulesView rules={{ limits, lists: { markets: [{ id: evil, listed: true, maxSize: 1n }], tokens: [], receivers: [], scannedTo: 1n } }} nowSeconds={0} />);
    expect(screen.getByText(evil)).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });
});
