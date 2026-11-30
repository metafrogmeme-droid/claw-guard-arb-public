// SPDX-License-Identifier: MIT
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Hex } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canWrite, type GateInput } from "../src/core/writeGate";
import { NetworkPrompt } from "../src/ui/NetworkPrompt";
import { WriteButton } from "../src/ui/WriteButton";

afterEach(cleanup);

const OWNER = "0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a" as const;
const OTHER = "0x1111111111111111111111111111111111111111" as const;
const HASH: Hex = `0x${"cd".repeat(32)}`;
const GUARDIAN = "0x2222222222222222222222222222222222222222";
const base: GateInput = { account: OWNER, chainId: 421614, guardChainId: 421614, enableMainnet: false, guard: { owner: OWNER, guardian: GUARDIAN, paused: false } };

const steps = () => ({
  simulate: vi.fn(() => Promise.resolve("req")),
  write: vi.fn(() => Promise.resolve(HASH)),
  wait: vi.fn(() => Promise.resolve({ status: "success" as const })),
  refresh: vi.fn(() => Promise.resolve()),
});

describe("WriteButton", () => {
  it.each([
    ["a wallet on the wrong chain", { ...base, chainId: 1 }],
    ["a non-owner account", { ...base, account: OTHER }],
    ["no wallet", { ...base, account: undefined, chainId: undefined }],
  ])("is never enabled for %s, shows why, and never simulates", (_name, input) => {
    const s = steps();
    render(<WriteButton label="Pause" gate={canWrite("pause", input)} summary="Pause the guard." steps={s} />);
    const button = screen.getByRole("button", { name: "Pause" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("note").textContent.trim().length).toBeGreaterThan(10);
    fireEvent.click(button);
    expect(s.simulate).not.toHaveBeenCalled();
  });

  it("owner on the right chain: simulate, show the summary, sign, done with an Arbiscan link", async () => {
    const s = steps();
    render(<WriteButton label="Pause" gate={canWrite("pause", base)} summary="Pause the guard: every proposal is held back." steps={s} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(await screen.findByText("Pause the guard: every proposal is held back.")).toBeTruthy();
    expect(s.write).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign in your wallet" }));
    expect(await screen.findByText(/^Done\./)).toBeTruthy();
    expect(s.write).toHaveBeenCalledWith("req");
    expect(screen.getByRole("link", { name: "View on Arbiscan" }).getAttribute("href")).toBe(`https://sepolia.arbiscan.io/tx/${HASH}`);
  });

  it("cancel after the summary sends nothing", async () => {
    const s = steps();
    render(<WriteButton label="Pause" gate={{ ok: true }} summary="Pause the guard." steps={s} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(s.write).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a failed check in plain words", async () => {
    const s = { ...steps(), simulate: vi.fn(() => Promise.reject(new Error("raw rpc text"))) };
    render(<WriteButton label="Pause" gate={{ ok: true }} summary="Pause the guard." steps={s} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The guard did not accept this change. Nothing was changed.");
  });
});

describe("NetworkPrompt", () => {
  it("offers a switch only when the wallet is on another chain", () => {
    const onSwitch = vi.fn();
    const { rerender } = render(<NetworkPrompt chainId={1} guardChainId={421614} guardChainName="Arbitrum Sepolia" onSwitch={onSwitch} />);
    fireEvent.click(screen.getByRole("button", { name: "Switch to Arbitrum Sepolia" }));
    expect(onSwitch).toHaveBeenCalledTimes(1);
    rerender(<NetworkPrompt chainId={421614} guardChainId={421614} guardChainName="Arbitrum Sepolia" onSwitch={onSwitch} />);
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(<NetworkPrompt chainId={undefined} guardChainId={421614} guardChainName="Arbitrum Sepolia" onSwitch={onSwitch} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("WriteButton when the page changes under it", () => {
  it("a confirm step becomes stale when the summary changes: nothing old can be signed", async () => {
    const s = steps();
    const { rerender } = render(<WriteButton label="Save" gate={{ ok: true }} summary="A -> B" steps={s} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("A -> B")).toBeTruthy();
    rerender(<WriteButton label="Save" gate={{ ok: true }} summary="A -> C" steps={s} />);
    expect(screen.queryByRole("button", { name: "Sign in your wallet" })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false);
    expect(s.write).not.toHaveBeenCalled();
  });

  it("'Done' stays visible after the page re-reads and the summary changes", async () => {
    const s = steps();
    const { rerender } = render(<WriteButton label="Save" gate={{ ok: true }} summary="A -> B" steps={s} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign in your wallet" }));
    expect(await screen.findByText(/^Done\./)).toBeTruthy();
    rerender(<WriteButton label="Save" gate={{ ok: false, reason: "Nothing changes yet." }} summary="Nothing changes." steps={s} />);
    expect(screen.getByText(/^Done\./)).toBeTruthy();
  });
});
