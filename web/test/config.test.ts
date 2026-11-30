// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "../src/core/config";

const ok = { VITE_SEPOLIA_RPC_URL: "https://sepolia-rollup.arbitrum.io/rpc", VITE_DEFAULT_GUARD: "A", VITE_ENABLE_MAINNET: "false" };

describe("parseConfig", () => {
  it("reads the public defaults from .env.example", () => {
    expect(parseConfig(ok)).toEqual({ chain: "sepolia", rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc", anvilRpcUrl: "http://127.0.0.1:8545", localGuards: undefined, defaultGuard: "A", enableMainnet: false });
  });

  it("falls back to the public RPC and guard A when nothing is set", () => {
    expect(parseConfig({})).toEqual({ chain: "sepolia", rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc", anvilRpcUrl: "http://127.0.0.1:8545", localGuards: undefined, defaultGuard: "A", enableMainnet: false });
  });

  it("turns the mainnet flag on only for the exact string true", () => {
    expect(parseConfig({ ...ok, VITE_ENABLE_MAINNET: "true" }).enableMainnet).toBe(true);
    for (const v of ["TRUE", "1", "yes", " true", ""]) expect(parseConfig({ ...ok, VITE_ENABLE_MAINNET: v }).enableMainnet).toBe(false);
  });

  it.each([
    // Fake keys, built at runtime so the repo's gitleaks rule for keyed RPC URLs stays strict.
    `https://arb-sepolia.g.alchemy.com/v2/${"abcdefgh".repeat(4)}`,
    `https://arbitrum-sepolia.infura.io/v3/${"0123456789abcdef".repeat(2)}`,
    "https://rpc.example.org/?apikey=secretsecretsecret",
    "https://user:pass@rpc.example.org/",
  ])("refuses an RPC URL that carries a key or credentials (T20): %s", (url) => {
    expect(() => parseConfig({ ...ok, VITE_SEPOLIA_RPC_URL: url })).toThrow(ConfigError);
  });

  it("refuses plain http except for a local node, and garbage", () => {
    expect(() => parseConfig({ ...ok, VITE_SEPOLIA_RPC_URL: "http://rpc.example.org" })).toThrow(/https/);
    expect(parseConfig({ ...ok, VITE_SEPOLIA_RPC_URL: "http://127.0.0.1:8545" }).rpcUrl).toBe("http://127.0.0.1:8545");
    expect(() => parseConfig({ ...ok, VITE_SEPOLIA_RPC_URL: "not a url" })).toThrow(ConfigError);
  });

  it("refuses an unknown default guard", () => {
    expect(parseConfig({ ...ok, VITE_DEFAULT_GUARD: "b" }).defaultGuard).toBe("B");
    expect(parseConfig({ ...ok, VITE_DEFAULT_GUARD: " c " }).defaultGuard).toBe("C");
    expect(() => parseConfig({ ...ok, VITE_DEFAULT_GUARD: "D" })).toThrow(/A, B or C/);
  });
});

describe("anvil mode (local development and Playwright)", () => {
  const local = JSON.stringify({ A: { chainId: 31337, owner: "0xCFF82E84f1F66d8c446F38BE1e4dD6e26e09D191", engine: "0x4436563fE0Ac40a285c9e0C06D52B9320cD4cd85", guard: "0xC718e6F3FD77DA3652bfBa00e4Db05A4b2B1FD7E", venue: "0x6C787d8F5FdBfbB1a1F272b84cF03BfcBc1748f1", token: "0xFc3604283ECd00E3FD127c2Df76CA704c1412d2d" } });

  it("defaults to Sepolia with no local guards", () => {
    expect(parseConfig(ok)).toMatchObject({ chain: "sepolia", anvilRpcUrl: "http://127.0.0.1:8545", localGuards: undefined });
  });

  it("anvil needs local guards and a local RPC", () => {
    expect(parseConfig({ ...ok, VITE_CHAIN: "anvil", VITE_LOCAL_GUARDS: local })).toMatchObject({ chain: "anvil", localGuards: local });
    expect(() => parseConfig({ ...ok, VITE_CHAIN: "anvil" })).toThrow(/VITE_LOCAL_GUARDS/);
    expect(() => parseConfig({ ...ok, VITE_CHAIN: "anvil", VITE_LOCAL_GUARDS: local, VITE_ANVIL_RPC_URL: "https://rpc.example.org" })).toThrow(/local node/);
    expect(() => parseConfig({ ...ok, VITE_CHAIN: "mainnet" })).toThrow(/sepolia or anvil/);
  });
});
