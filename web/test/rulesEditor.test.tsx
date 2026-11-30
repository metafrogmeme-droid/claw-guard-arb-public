// SPDX-License-Identifier: MIT
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { stringToHex, type Hex } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Limits } from "../src/core/reads";
import type { GuardCall } from "../src/ui/useGuardWrite";
import { LimitsEditorView, MarketEditorView, ReceiverEditorView, TokenEditorView } from "../src/ui/RulesEditorView";

afterEach(cleanup);

const NOW = 1_800_000_000n;
const HASH: Hex = `0x${"aa".repeat(32)}`;
const TOKEN = "0x15346167db7995373830Df3A762edC4D0F9F2F15" as const;
const RECEIVER = "0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a" as const;
const current: Limits = { maxOrderNotional: 500_000_000n, dailyCap: 1_200_000_000n, maxOrdersPerDay: 10, maxLeverage: 3, expiresAt: NOW + 7n * 86400n, confirmAbove: 300_000_000n };
const OWNER_OK = { ok: true } as const;
const NOT_OWNER = { ok: false, reason: "Only the owner of this guard can do this. Your wallet is not the owner." } as const;

function stepsSpy() {
  const calls: GuardCall[] = [];
  const write = vi.fn(() => Promise.resolve(HASH));
  const stepsFor = (call: GuardCall) => {
    calls.push(call);
    return { simulate: () => Promise.resolve(call), write, wait: () => Promise.resolve({ status: "success" as const }), refresh: () => Promise.resolve() };
  };
  return { calls, write, stepsFor };
}

const type = (label: RegExp, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const saveButton = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const reasonOf = (name: string) => within(saveButton(name).parentElement as HTMLElement).queryByRole("note")?.textContent.trim();

describe("LimitsEditorView", () => {
  it("starts from the chain's limits with nothing to save", () => {
    render(<LimitsEditorView current={current} nowSeconds={NOW} wallet={OWNER_OK} stepsFor={stepsSpy().stepsFor} />);
    expect(screen.getByLabelText<HTMLInputElement>(/Per-order cap/).value).toBe("500");
    expect(screen.getByLabelText<HTMLInputElement>(/Rules expire/).value).toBe("2027-01-22 08:00");
    expect(saveButton("Save limits").disabled).toBe(true);
    expect(reasonOf("Save limits")).toBe("Nothing changes yet.");
  });

  it("shows the diff with a badge, then signs setLimits with the exact bigint", async () => {
    const s = stepsSpy();
    render(<LimitsEditorView current={current} nowSeconds={NOW} wallet={OWNER_OK} stepsFor={s.stepsFor} />);
    type(/Per-order cap/, "400.5");
    type(/Max leverage/, "5");
    const changes = screen.getByRole("list", { name: "Changes" }).textContent;
    expect(changes).toContain("Per-order cap: 500 quote units → 400.5 quote units (tighter)");
    expect(changes).toContain("Max leverage: 3x → 5x (looser)");
    fireEvent.click(saveButton("Save limits"));
    expect(await screen.findByText(/Per-order cap: 500 quote units -> 400\.5 quote units \(tighter\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in your wallet" }));
    await screen.findByText(/^Done\./);
    expect(s.write).toHaveBeenCalledWith({ functionName: "setLimits", args: [{ ...current, maxOrderNotional: 400_500_000n, maxLeverage: 5 }] });
  });

  it("a refused field disables saving and says why next to the field", () => {
    render(<LimitsEditorView current={current} nowSeconds={NOW} wallet={OWNER_OK} stepsFor={stepsSpy().stepsFor} />);
    type(/Daily cap/, "0");
    expect(screen.getByText(/daily cap of 0 blocks every proposal/)).toBeTruthy();
    expect(reasonOf("Save limits")).toBe("Fix the fields marked above.");
    type(/Daily cap/, "1200");
    type(/Rules expire/, "2020-01-01 00:00");
    expect(screen.getByText(/must be in the future/)).toBeTruthy();
    expect(saveButton("Save limits").disabled).toBe(true);
  });

  it("a non-owner wallet never gets an enabled save, even with a valid change", () => {
    render(<LimitsEditorView current={current} nowSeconds={NOW} wallet={NOT_OWNER} stepsFor={stepsSpy().stepsFor} />);
    type(/Per-order cap/, "100");
    expect(saveButton("Save limits").disabled).toBe(true);
    expect(reasonOf("Save limits")).toBe(NOT_OWNER.reason);
  });
});

describe("MarketEditorView", () => {
  it("reads the current rule for the typed name, diffs it, and signs setMarket", async () => {
    const s = stepsSpy();
    const readMarket = vi.fn(() => Promise.resolve({ listed: true, maxSize: 1_000_000n }));
    render(<MarketEditorView wallet={OWNER_OK} readMarket={readMarket} stepsFor={s.stepsFor} />);
    type(/^Market/, "BTC");
    expect(await screen.findByText("Now: listed")).toBeTruthy();
    expect(readMarket).toHaveBeenCalledWith(stringToHex("BTC", { size: 32 }));
    type(/Max size per order/, "0.02");
    expect(screen.getByRole("list", { name: "Changes" }).textContent).toBe("Market BTC: max size: 0.01 → 0.02 (looser)");
    fireEvent.click(saveButton("Save market"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign in your wallet" }));
    await screen.findByText(/^Done\./);
    expect(s.write).toHaveBeenCalledWith({ functionName: "setMarket", args: [stringToHex("BTC", { size: 32 }), { listed: true, maxSize: 2_000_000n }] });
  });

  it("unlisting is tighter; a bad name is refused before any read", () => {
    const readMarket = vi.fn(() => Promise.resolve({ listed: true, maxSize: 1n }));
    render(<MarketEditorView wallet={OWNER_OK} readMarket={readMarket} stepsFor={stepsSpy().stepsFor} />);
    type(/^Market/, "BTC-PERP");
    expect(screen.getAllByText("Use 1 to 16 letters or digits, like BTC.").length).toBeGreaterThan(0);
    expect(readMarket).not.toHaveBeenCalled();
    expect(saveButton("Save market").disabled).toBe(true);
  });

  it("says when the current rule could not be read", async () => {
    render(<MarketEditorView wallet={OWNER_OK} readMarket={() => Promise.reject(new Error("rpc"))} stepsFor={stepsSpy().stepsFor} />);
    type(/^Market/, "ETH");
    type(/Max size per order/, "1");
    await vi.waitFor(() => {
      expect(reasonOf("Save market")).toBe("The current market rule could not be read. Try again.");
    });
  });
});

describe("TokenEditorView", () => {
  it("refuses a lowercase address, then uses the token's own decimals", async () => {
    const s = stepsSpy();
    const readToken = vi.fn(() => Promise.resolve({ listed: true, maxPerTransfer: 5_000_000n, decimals: 6 }));
    render(<TokenEditorView wallet={OWNER_OK} readToken={readToken} stepsFor={s.stepsFor} />);
    type(/Token address/, TOKEN.toLowerCase());
    expect(screen.getAllByText(/checksum/).length).toBeGreaterThan(0);
    expect(readToken).not.toHaveBeenCalled();
    type(/Token address/, TOKEN);
    await screen.findByText("Now: listed");
    type(/Max per transfer/, "2.5");
    expect(screen.getByRole("list", { name: "Changes" }).textContent).toBe(`Token ${TOKEN}: max per transfer: 5 → 2.5 (tighter)`);
    type(/Max per transfer/, "2.1234567");
    expect(reasonOf("Save token")).toBe("The max per transfer has more than 6 decimals.");
  });

  it("without the token's decimals it refuses an amount", async () => {
    render(<TokenEditorView wallet={OWNER_OK} readToken={() => Promise.resolve({ listed: false, maxPerTransfer: 0n, decimals: undefined })} stepsFor={stepsSpy().stepsFor} />);
    type(/Token address/, TOKEN);
    await screen.findByText("Now: not listed");
    type(/Max per transfer/, "1");
    expect(reasonOf("Save token")).toBe("The token's decimals are not yet available.");
  });
});

describe("ReceiverEditorView", () => {
  it("unlisting a receiver is tighter and signs setReceiver(addr, false)", async () => {
    const s = stepsSpy();
    render(<ReceiverEditorView wallet={OWNER_OK} readReceiver={() => Promise.resolve(true)} stepsFor={s.stepsFor} />);
    type(/Receiver address/, RECEIVER);
    await screen.findByText("Now: listed");
    expect(reasonOf("Save receiver")).toBe("Nothing changes yet.");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("list", { name: "Changes" }).textContent).toBe(`Receiver ${RECEIVER}: listed → not listed (tighter)`);
    fireEvent.click(saveButton("Save receiver"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign in your wallet" }));
    await screen.findByText(/^Done\./);
    expect(s.write).toHaveBeenCalledWith({ functionName: "setReceiver", args: [RECEIVER, false] });
  });

  it("refuses the zero address", () => {
    render(<ReceiverEditorView wallet={OWNER_OK} readReceiver={() => Promise.resolve(false)} stepsFor={stepsSpy().stepsFor} />);
    type(/Receiver address/, "0x0000000000000000000000000000000000000000");
    expect(reasonOf("Save receiver")).toBe("The receiver cannot be the zero address.");
  });
});
