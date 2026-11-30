// SPDX-License-Identifier: MIT
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KNOWN_GUARDS } from "../src/core/deployments";
import { selectKnown, type GuardProbe } from "../src/core/guardRef";
import { GuardPicker } from "../src/ui/GuardPicker";
import { expectedGuard } from "./committedGuards";

afterEach(cleanup);

const OTHER = "0x1111111111111111111111111111111111111111";
const OWNER = "0x2222222222222222222222222222222222222222";
const [A, B] = KNOWN_GUARDS as [(typeof KNOWN_GUARDS)[0], (typeof KNOWN_GUARDS)[0]];

function setup(probe: GuardProbe) {
  const onSelect = vi.fn();
  render(<GuardPicker known={KNOWN_GUARDS} probe={probe} selected={selectKnown(A)} onSelect={onSelect} />);
  const paste = (v: string) => {
    fireEvent.change(screen.getByPlaceholderText("0x…"), { target: { value: v } });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
  };
  return { onSelect, paste };
}

const good: GuardProbe = { getCode: () => Promise.resolve("0x60"), readOwner: () => Promise.resolve(OWNER) };

describe("GuardPicker", () => {
  it("switches between the committed guards with their deploy blocks", () => {
    const { onSelect } = setup(good);
    expect(screen.getByRole("button", { name: "A" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "B" }));
    const expectedB = expectedGuard("B");
    expect(onSelect).toHaveBeenCalledWith({ address: expectedB.guard, label: "B", deployBlock: expectedB.deployBlock });
  });

  it("opens a pasted contract that answers owner(), without a deploy block", async () => {
    const { onSelect, paste } = setup(good);
    paste(OTHER);
    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith({ address: OTHER, label: null, deployBlock: undefined, owner: OWNER });
    });
  });

  it("refuses a pasted address with no code, and garbage, with a plain reason", async () => {
    const { onSelect, paste } = setup({ ...good, getCode: () => Promise.resolve(undefined) });
    paste(OTHER);
    expect(await screen.findByText("No contract at this address on this network.")).toBeTruthy();
    paste("hello");
    expect(await screen.findByText("Enter A, B, C or a 0x… contract address.")).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("maps a pasted committed address to that guard without an RPC call", () => {
    const getCode = vi.fn(good.getCode);
    const { onSelect, paste } = setup({ ...good, getCode });
    paste(B.guard.toLowerCase());
    expect(onSelect).toHaveBeenCalledWith(selectKnown(B));
    expect(getCode).not.toHaveBeenCalled();
  });
});
