// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { WRITE_ACTIONS, canWrite, type GateInput, type WriteAction } from "../src/core/writeGate";

const OWNER = "0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a" as const;
const GUARDIAN = "0x2Bb99e29589Cae19fb3B0a45ae164f06143edd3d" as const;
const AGENT = "0xC3340d76E30566BE56dEEdFd1CDea4B9146bc54c" as const;
const STRANGER = "0x1111111111111111111111111111111111111111" as const;

const ROLES = { owner: OWNER, guardian: GUARDIAN, agent: AGENT, stranger: STRANGER, disconnected: undefined } as const;
const CHAINS = [421614, 31337, 42161, 1, undefined] as const;

function input(role: keyof typeof ROLES, chainId: number | undefined, paused: boolean, enableMainnet = false): GateInput {
  return { account: ROLES[role], chainId, guardChainId: 421614, enableMainnet, guard: { owner: OWNER, guardian: GUARDIAN, paused } };
}

/** Expected result for the guard on Arbitrum Sepolia, from the contract's own rules. */
function expected(action: WriteAction, role: keyof typeof ROLES, chainId: number | undefined, paused: boolean): boolean {
  if (role === "disconnected" || chainId !== 421614) return false;
  if (action === "pause") return (role === "owner" || role === "guardian") && !paused;
  if (action === "unpause") return role === "owner" && paused;
  if (action === "approvePending") return role === "owner" && !paused; // R5: approving while paused would use the order up
  return role === "owner";
}

describe("canWrite: every action x role x chain x paused", () => {
  const rows = WRITE_ACTIONS.flatMap((a) => Object.keys(ROLES).flatMap((r) => CHAINS.flatMap((c) => [true, false].map((p) => [a, r, c, p] as const))));

  it("has the full table (8 actions x 5 roles x 5 chains x 2 pause states)", () => {
    expect(rows).toHaveLength(400);
  });

  it.each(rows)("%s as %s on chain %s, paused=%s", (action, role, chainId, paused) => {
    const res = canWrite(action, input(role as keyof typeof ROLES, chainId, paused));
    expect(res.ok).toBe(expected(action, role as keyof typeof ROLES, chainId, paused));
    if (!res.ok) expect(res.reason.length).toBeGreaterThan(10);
  });
});

describe("canWrite reasons", () => {
  it("asks to connect, then to switch network, before anything about roles", () => {
    expect(canWrite("setLimits", input("disconnected", undefined, false))).toEqual({ ok: false, reason: "Connect your wallet to make changes." });
    expect(canWrite("setLimits", input("owner", 1, false))).toEqual({ ok: false, reason: "Your wallet is on chain 1. Switch it to Arbitrum Sepolia, where this guard lives." });
  });

  it("names who may do it", () => {
    expect(canWrite("setLimits", input("guardian", 421614, false))).toEqual({ ok: false, reason: "Only the owner of this guard can do this. Your wallet is not the owner." });
    expect(canWrite("pause", input("agent", 421614, false))).toEqual({ ok: false, reason: "Only the owner or the guardian can pause. Your wallet is neither." });
  });

  it("does not offer a change that would do nothing", () => {
    expect(canWrite("pause", input("owner", 421614, true))).toEqual({ ok: false, reason: "The guard is already paused." });
    expect(canWrite("unpause", input("owner", 421614, false))).toEqual({ ok: false, reason: "The guard is not paused." });
  });

  it("keeps a held order instead of using it up: no approve while paused or after the rules expired (review R5)", () => {
    expect(canWrite("approvePending", input("owner", 421614, true))).toEqual({
      ok: false,
      reason: "The guard is paused. Approving now would block this order and use it up; unpause first.",
    });
    expect(canWrite("approvePending", { ...input("owner", 421614, false), rulesExpired: true })).toEqual({
      ok: false,
      reason: "Your rules have expired. Approving now would block this order and use it up; renew the rules first.",
    });
    expect(canWrite("approvePending", { ...input("owner", 421614, false), rulesExpired: false }).ok).toBe(true);
    expect(canWrite("approvePending", input("owner", 421614, false)).ok).toBe(true); // expiry not read yet: the guard re-checks anyway
    expect(canWrite("rejectPending", input("owner", 421614, true)).ok).toBe(true); // rejecting is always possible
  });

  it("matches addresses in any letter case", () => {
    const i = input("owner", 421614, false);
    expect(canWrite("setLimits", { ...i, account: OWNER.toLowerCase() as `0x${string}` }).ok).toBe(true);
  });

  it("keeps mainnet out while the flag is off, even for a mainnet guard", () => {
    const i = { ...input("owner", 42161, false), guardChainId: 42161 };
    expect(canWrite("setLimits", i)).toEqual({ ok: false, reason: "Arbitrum One is turned off in this build. Use Arbitrum Sepolia." });
    expect(canWrite("setLimits", { ...i, enableMainnet: true }).ok).toBe(true);
  });

  it("needs the guard's roles before it enables anything", () => {
    expect(canWrite("setLimits", { ...input("owner", 421614, false), guard: undefined })).toEqual({ ok: false, reason: "The guard's roles are not yet available." });
  });
});
