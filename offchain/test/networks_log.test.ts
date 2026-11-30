// Network guards and redaction.
import { inspect } from "node:util";
import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { ERR_MAINNET_REFUSED, MainnetRefusedError } from "../src/errors.js";
import { REDACTED, Secret, redact } from "../src/log.js";
import { assertTestChainId, resolveNetwork } from "../src/networks.js";

describe("networks", () => {
  it("accepts Arbitrum Sepolia and anvil by name or chain id", () => {
    expect(resolveNetwork("arbitrum-sepolia").chainId).toBe(421614);
    expect(resolveNetwork("421614").name).toBe("arbitrum-sepolia");
    expect(resolveNetwork(" ANVIL ").chainId).toBe(31337);
  });

  it("refuses Arbitrum One by chain id from an RPC answer", () => {
    expect(() => assertTestChainId(42161)).toThrow(MainnetRefusedError);
    expect(() => assertTestChainId(42161)).toThrow(new RegExp(`^${ERR_MAINNET_REFUSED}: `));
    expect(() => assertTestChainId(8453)).toThrow(MainnetRefusedError); // any other chain: fail closed
    expect(assertTestChainId(421614).name).toBe("arbitrum-sepolia");
  });
});

describe("redaction", () => {
  it("hides a Secret in String(), JSON and inspect, and redacts it (with or without 0x) from text", () => {
    const value = generatePrivateKey();
    const s = new Secret(value);
    expect(String(s)).toBe(REDACTED);
    expect(JSON.stringify({ s })).toBe(`{"s":"${REDACTED}"}`);
    expect(inspect({ s })).not.toContain(value);
    expect(redact(`k=${value} bare=${value.slice(2).toUpperCase()}`)).toBe(`k=${REDACTED} bare=${REDACTED}`);
  });
});
