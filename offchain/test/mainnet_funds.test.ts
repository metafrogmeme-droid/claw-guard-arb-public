// SPDX-License-Identifier: MIT
// Runbook review MR7, MR8: the read-only checks demo-mainnet runs before anything is sent.
import { describe, expect, it } from "vitest";
import { MAINNET_GAS_UNITS, MARGIN, assertArbitrumOne, assertFunded, neededWei } from "../src/mainnet_funds.js";

describe("assertArbitrumOne (MR8)", () => {
  it("accepts chain 42161 only", () => {
    expect(() => assertArbitrumOne(42161)).not.toThrow();
  });

  it.each([
    [421614, /Arbitrum Sepolia: use `make demo-sepolia`/],
    [31337, /local anvil node: use `make demo`/],
    [1, /got chain 1\. Nothing was sent/],
    [42170, /got chain 42170\. Nothing was sent/],
  ])("refuses chain %i", (chainId, hint) => {
    expect(() => assertArbitrumOne(chainId)).toThrow(/^ERR_USAGE: demo-mainnet needs an Arbitrum One RPC \(chain 42161\)/);
    expect(() => assertArbitrumOne(chainId)).toThrow(hint);
  });
});

describe("funding (MR7)", () => {
  const gwei = 1_000_000_000n;

  it("needs gas units × gas price × margin per role", () => {
    const need = neededWei(gwei / 100n); // 0.01 gwei
    expect(need.owner).toBe(MAINNET_GAS_UNITS.owner * (gwei / 100n) * MARGIN);
    expect(need.agent).toBe(MAINNET_GAS_UNITS.agent * (gwei / 100n) * MARGIN);
    expect(need.guardian).toBe(MAINNET_GAS_UNITS.guardian * (gwei / 100n) * MARGIN);
    expect(need.owner).toBe(480_000_000_000_000n); // 0.00048 ETH at 0.01 gwei
  });

  it("refuses a zero gas price", () => {
    expect(() => neededWei(0n)).toThrow(/^ERR_USAGE: the RPC reported a gas price of 0/);
  });

  it("passes when every role holds enough, exactly at the line too", () => {
    const need = neededWei(gwei);
    expect(assertFunded({ ...need }, gwei)).toEqual(need);
  });

  it("names every role that is short, and only those", () => {
    const need = neededWei(gwei);
    let msg = "";
    try {
      assertFunded({ owner: need.owner - 1n, agent: need.agent, guardian: 0n }, gwei);
    } catch (e) {
      msg = String(e);
    }
    expect(msg).toMatch(/ERR_NEEDS_FUNDS: OWNER_ADDRESS holds .* needs about 0\.048 ETH; GUARDIAN_ADDRESS holds 0 ETH, needs about 0\.0009 ETH/);
    expect(msg).not.toMatch(/AGENT_ADDRESS/);
    expect(msg).toMatch(/Nothing was sent/);
  });
});
