// SPDX-License-Identifier: MIT
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Hex } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pauseSummary } from "../src/core/guardChanges";
import type { GuardState } from "../src/core/reads";
import { canWrite, type GateInput } from "../src/core/writeGate";
import { GuardControlsView } from "../src/ui/GuardControls";

afterEach(cleanup);

const OWNER = "0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a" as const;
const GUARDIAN = "0x2Bb99e29589Cae19fb3B0a45ae164f06143edd3d" as const;
const AGENT = "0xC3340d76E30566BE56dEEdFd1CDea4B9146bc54c" as const;
const ZERO = "0x0000000000000000000000000000000000000000" as const;
const HASH: Hex = `0x${"ef".repeat(32)}`;

const state = (paused: boolean): GuardState => ({
  owner: OWNER, pendingOwner: ZERO, agent: AGENT, guardian: GUARDIAN, engine: AGENT, venue: AGENT, paused, nextId: 3n, today: { spent: 0n, count: 0 },
});

function gatesFor(account: `0x${string}` | undefined, paused: boolean, chainId = 421614) {
  const input: GateInput = { account, chainId, guardChainId: 421614, enableMainnet: false, guard: state(paused) };
  return { pause: canWrite("pause", input), unpause: canWrite("unpause", input) };
}

const steps = () => ({
  simulate: vi.fn(() => Promise.resolve("req")),
  write: vi.fn(() => Promise.resolve(HASH)),
  wait: vi.fn(() => Promise.resolve({ status: "success" as const })),
  refresh: vi.fn(() => Promise.resolve()),
});

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const reasonNextTo = (name: string) => within(button(name).parentElement as HTMLElement).queryByRole("note")?.textContent.trim();

describe("pauseSummary", () => {
  it("states the change before -> after in plain words", () => {
    expect(pauseSummary("pause", false)).toBe(
      'Pause the guard. Now: running. After: paused. While paused, every proposal from the agent gets "Blocked by your rule: agent is paused". Only the owner can unpause.',
    );
    expect(pauseSummary("unpause", true)).toBe("Unpause the guard. Now: paused. After: running. The agent's proposals are checked against your rules again.");
  });
});

describe("GuardControlsView", () => {
  it("owner, running guard: pause enabled, unpause disabled with the reason", () => {
    render(<GuardControlsView state={state(false)} gates={gatesFor(OWNER, false)} steps={{ pause: steps(), unpause: steps() }} />);
    expect(button("Pause the guard").disabled).toBe(false);
    expect(button("Unpause the guard").disabled).toBe(true);
    expect(reasonNextTo("Unpause the guard")).toBe("The guard is not paused.");
  });

  it("guardian, running guard: may pause, may not unpause", () => {
    render(<GuardControlsView state={state(false)} gates={gatesFor(GUARDIAN, false)} steps={{ pause: steps(), unpause: steps() }} />);
    expect(button("Pause the guard").disabled).toBe(false);
    expect(reasonNextTo("Unpause the guard")).toBe("Only the owner of this guard can do this. Your wallet is not the owner.");
  });

  it("guardian, paused guard: both disabled (already paused; only the owner unpauses)", () => {
    render(<GuardControlsView state={state(true)} gates={gatesFor(GUARDIAN, true)} steps={{ pause: steps(), unpause: steps() }} />);
    expect(reasonNextTo("Pause the guard")).toBe("The guard is already paused.");
    expect(button("Unpause the guard").disabled).toBe(true);
  });

  it.each([
    ["the agent key", AGENT, 421614],
    ["the owner on the wrong chain", OWNER, 1],
  ])("%s never gets an enabled button", (_n, account, chainId) => {
    render(<GuardControlsView state={state(false)} gates={gatesFor(account, false, chainId)} steps={{ pause: steps(), unpause: steps() }} />);
    expect(button("Pause the guard").disabled).toBe(true);
    expect(button("Unpause the guard").disabled).toBe(true);
  });

  it("owner pauses: before -> after summary, sign, done; unpause steps untouched", async () => {
    const pause = steps();
    const unpause = steps();
    render(<GuardControlsView state={state(false)} gates={gatesFor(OWNER, false)} steps={{ pause, unpause }} />);
    fireEvent.click(button("Pause the guard"));
    expect(await screen.findByText(/Now: running\. After: paused\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in your wallet" }));
    expect(await screen.findByText(/^Done\./)).toBeTruthy();
    expect(pause.write).toHaveBeenCalledTimes(1);
    expect(pause.refresh).toHaveBeenCalledTimes(1);
    expect(unpause.simulate).not.toHaveBeenCalled();
  });
});
