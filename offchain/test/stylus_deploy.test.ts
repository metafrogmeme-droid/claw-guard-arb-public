// SPDX-License-Identifier: MIT
// `make stylus-sepolia` (M6 6.4): refusals (CI, mainnet, wrong chain, flag off, guard other than B),
// the cargo-stylus output parser and the record. Keys are made at run time; the only "network" is a
// fake fetch that plays an RPC answering eth_chainId.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main } from "../src/cli/stylus_sepolia.js";
import {
  MAX_CACHE_BID_WEI,
  NITRO_DEVNODE_CHAIN_ID,
  PAUSED_ACTIVATION_GAS,
  assertActivationsOpen,
  assertCacheBid,
  assertDiffClean,
  assertStylusChain,
  assertSwitchAllowed,
  parseCacheBidTx,
  parseGuardFile,
  parseStylusDeploy,
  parseStylusRecord,
  pickAction,
  renderStylusRecord,
  stylusEngineEnabled,
  type StylusRecord,
} from "../src/stylus_deploy.js";

const caught = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    return errorText(e);
  }
  return "no error";
};
const caughtAsync = async (p: Promise<unknown>): Promise<string> => p.then(() => "no error", (e: unknown) => errorText(e));

function envFile(extra = ""): string {
  const keys = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()];
  const [o, a, g] = keys.map((k) => ({ k, a: privateKeyToAddress(k) }));
  const text =
    `OWNER_ADDRESS=${o?.a}\nOWNER_PRIVATE_KEY=${o?.k}\nAGENT_ADDRESS=${a?.a}\nAGENT_PRIVATE_KEY=${a?.k}\nGUARDIAN_ADDRESS=${g?.a}\nGUARDIAN_PRIVATE_KEY=${g?.k}\n` + extra;
  const dir = mkdtempSync(path.join(tmpdir(), "cg-stylus-test-"));
  const file = path.join(dir, ".env");
  writeFileSync(file, text, { mode: 0o600 });
  return file;
}

/** A fake RPC: answers eth_chainId with `chainId` and counts every other method. */
/** A fake RPC: answers eth_chainId with `chainId`; with `activationGas`, answers ArbWasm.activationGas() (0x…71) too. */
function fakeRpc(chainId: number, activationGas?: bigint) {
  const other: string[] = [];
  vi.stubGlobal("fetch", (_url: unknown, init?: { body?: string }) => {
    type Req = { id: number; method: string; params?: { to?: string }[] };
    const req = JSON.parse(init?.body ?? "{}") as Req | Req[];
    const one = (r: Req) => {
      if (r.method === "eth_call" && activationGas !== undefined && r.params?.[0]?.to?.toLowerCase() === "0x0000000000000000000000000000000000000071") {
        other.push("activationGas");
        return { jsonrpc: "2.0", id: r.id, result: `0x${activationGas.toString(16).padStart(64, "0")}` };
      }
      if (r.method !== "eth_chainId") other.push(r.method);
      return { jsonrpc: "2.0", id: r.id, result: r.method === "eth_chainId" ? `0x${chainId.toString(16)}` : "0x" };
    };
    const body = Array.isArray(req) ? req.map(one) : one(req);
    return Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
  });
  return other;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal("fetch", (input: unknown) => {
    throw new Error(`network access is disabled in unit tests (fetch ${String(input)})`);
  });
});

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
const TX = `0x${"ab".repeat(32)}` as const;

describe("stylus-sepolia refusals (before any key or network)", () => {
  it("never runs in CI", async () => {
    expect(await caughtAsync(main(["--deploy"], { CI: "true" }))).toMatch(/^ERR_CI_REFUSED: /);
  });

  it("takes one action at most; none means --check", () => {
    expect(pickAction({})).toBe("check");
    expect(pickAction({ deploy: true })).toBe("deploy");
    expect(caught(() => pickAction({ deploy: true, "set-engine": true }))).toMatch(/^ERR_USAGE: pick one of/);
  });

  it("refuses unknown flags, and the rehearsal's file flags outside --local-nitro", async () => {
    expect(await caughtAsync(main(["--mainnet"], {}))).toMatch(/^ERR_USAGE: /);
    expect(await caughtAsync(main(["--guard-file", "x.json"], {}))).toMatch(/^ERR_USAGE: .*always guard B/);
    expect(await caughtAsync(main(["--local-nitro"], {}))).toMatch(/^ERR_USAGE: --local-nitro needs --guard-file and --record-file/);
  });

  it("--set-engine needs USE_STYLUS_ENGINE=true in .env, checked before any network call", async () => {
    const other = fakeRpc(421614);
    expect(await caughtAsync(main(["--set-engine", "--env-path", envFile()], {}))).toMatch(/^ERR_NOT_READY: USE_STYLUS_ENGINE is not true/);
    expect(await caughtAsync(main(["--set-engine", "--env-path", envFile("USE_STYLUS_ENGINE=false\n")], {}))).toMatch(/^ERR_NOT_READY: USE_STYLUS_ENGINE/);
    expect(other).toEqual([]);
  });
});

describe("stylus-sepolia chain checks", () => {
  it.each(["--check", "--deploy", "--revert-engine", "--cache-bid", "--gas"])("refuses an RPC on chain 42161 for %s, before any other call", async (flag) => {
    const other = fakeRpc(42161);
    expect(await caughtAsync(main([flag, "--env-path", envFile(), "--rpc", "https://rpc.example"], {}))).toMatch(/^ERR_MAINNET_REFUSED: /);
    expect(other).toEqual([]);
  });

  it("refuses chain 42161 for --set-engine too, even with the flag on", async () => {
    const other = fakeRpc(42161);
    expect(await caughtAsync(main(["--set-engine", "--env-path", envFile("USE_STYLUS_ENGINE=true\n"), "--rpc", "https://rpc.example"], {}))).toMatch(/^ERR_MAINNET_REFUSED: /);
    expect(other).toEqual([]);
  });

  it("assertStylusChain: Sepolia only, mainnets refused in every mode, the rehearsal only on a local dev node", () => {
    const sep = { kind: "sepolia" } as const;
    const loc = { kind: "local-nitro" } as const;
    expect(() => assertStylusChain(421614, sep, "https://sepolia-rollup.arbitrum.io/rpc")).not.toThrow();
    for (const id of [42161, 42170, 1]) {
      expect(caught(() => assertStylusChain(id, sep, "https://x"))).toMatch(/^ERR_MAINNET_REFUSED: /);
      expect(caught(() => assertStylusChain(id, loc, "http://127.0.0.1:8547"))).toMatch(/^ERR_MAINNET_REFUSED: /);
    }
    expect(caught(() => assertStylusChain(NITRO_DEVNODE_CHAIN_ID, sep, "http://127.0.0.1:8547"))).toMatch(/^ERR_MAINNET_REFUSED: .*only 421614/);
    expect(caught(() => assertStylusChain(31337, sep, "http://127.0.0.1:8545"))).toMatch(/^ERR_USAGE: stylus-sepolia needs an Arbitrum Sepolia RPC/);
    expect(() => assertStylusChain(NITRO_DEVNODE_CHAIN_ID, loc, "http://127.0.0.1:8547")).not.toThrow();
    expect(caught(() => assertStylusChain(NITRO_DEVNODE_CHAIN_ID, loc, "https://nitro.example"))).toMatch(/^ERR_USAGE: --local-nitro runs against a localhost RPC only/);
    expect(caught(() => assertStylusChain(421614, loc, "http://127.0.0.1:8547"))).toMatch(/^ERR_USAGE: --local-nitro needs the local Nitro dev node/);
  });
});

describe("the owner's OK and the switch", () => {
  it("USE_STYLUS_ENGINE: only the exact string true turns it on; default off", () => {
    expect(stylusEngineEnabled("")).toBe(false);
    expect(stylusEngineEnabled("USE_STYLUS_ENGINE=false\n")).toBe(false);
    expect(stylusEngineEnabled("USE_STYLUS_ENGINE=TRUE\n")).toBe(false);
    expect(stylusEngineEnabled("USE_STYLUS_ENGINE=1\n")).toBe(false);
    expect(stylusEngineEnabled("USE_STYLUS_ENGINE=true\n")).toBe(true);
    expect(() => assertSwitchAllowed("USE_STYLUS_ENGINE=true\n")).not.toThrow();
  });

  it("switches only after a clean differential run", () => {
    expect(() => assertDiffClean({ vectors: 251, identical: 251, different: 0 })).not.toThrow();
    expect(caught(() => assertDiffClean({ vectors: 251, identical: 250, different: 1 }))).toMatch(/^ERR_NOT_READY: the Stylus engine differs .* 1 of 251/);
    expect(caught(() => assertDiffClean({ vectors: 0, identical: 0, different: 0 }))).toMatch(/^ERR_NOT_READY: /);
  });
});

describe("files and cargo-stylus output", () => {
  it("parses the cargo-stylus 0.10.10 deploy output (colours, activation hash without 0x)", () => {
    const out = [
      "\u001b[90mcontract size: 15.4 KB\u001b[0m",
      "INFO deployed code at address: \u001b[1m0xc090da6e365cc24aef07ae15f44c9c466cf0b597\u001b[0m",
      `INFO deployment tx hash: 0x${"a7".repeat(32)}`,
      `INFO successfully activated contract 0xc090da6e365cc24aef07ae15f44c9c466cf0b597 with tx "${"fa".repeat(32)}"`,
    ].join("\n");
    expect(parseStylusDeploy(out)).toEqual({ engine: "0xc090dA6e365cC24AEf07aE15f44C9c466cF0B597", deployTx: `0x${"a7".repeat(32)}`, activationTx: `0x${"fa".repeat(32)}` });
    expect(parseStylusDeploy(out.split("\n").slice(0, 3).join("\n")).activationTx).toBeUndefined();
    expect(caught(() => parseStylusDeploy("error: insufficient funds"))).toMatch(/^ERR_NOT_READY: cargo stylus deploy did not print/);
  });

  it("reads guard B's file for the RPC's chain only", () => {
    const raw = { chainId: 421614, owner: A(1), engine: A(2), guard: A(3), venue: A(4), token: A(5) };
    expect(parseGuardFile(raw, "421614-B.json", 421614)).toEqual({ chainId: 421614, owner: A(1), engine: A(2), guard: A(3) });
    expect(caught(() => parseGuardFile(raw, "421614-B.json", 412346))).toMatch(/^ERR_ENV_FILE: 421614-B.json is for chain 421614, not 412346/);
    expect(caught(() => parseGuardFile({ ...raw, engine: "0x0000000000000000000000000000000000000000" }, "f", 421614))).toMatch(/engine is not a valid non-zero address/);
  });

  it("the record round-trips and holds no key", () => {
    const r: StylusRecord = { chainId: 421614, engine: A(7), deployTx: TX, activationTx: null, guard: A(3), solEngine: A(2), diff: { vectors: 251, identical: 251, different: 0 }, setEngineTx: TX };
    const text = renderStylusRecord(r);
    expect(parseStylusRecord(JSON.parse(text), "f", 421614)).toEqual(r);
    expect(text).not.toMatch(/key|0x[0-9a-f]{64}[^"]/i);
    expect(caught(() => parseStylusRecord({ ...r, diff: undefined }, "f", 421614))).toMatch(/diff is missing/);
    expect(caught(() => parseStylusRecord({ ...r, deployTx: "0x12" }, "f", 421614))).toMatch(/deployTx is not a transaction hash/);
  });
});

describe("M6 6.6: cache bid and Sepolia gas", () => {
  it("knows the two new actions", () => {
    expect(pickAction({ "cache-bid": true })).toBe("cache-bid");
    expect(pickAction({ gas: true })).toBe("gas");
    expect(caught(() => pickAction({ gas: true, "cache-bid": true }))).toMatch(/^ERR_USAGE: pick one of .*--cache-bid, --gas/);
  });

  it("--write-readme goes with --gas on Sepolia only", async () => {
    expect(await caughtAsync(main(["--write-readme"], {}))).toMatch(/^ERR_USAGE: --write-readme goes with --gas/);
    expect(await caughtAsync(main(["--deploy", "--write-readme"], {}))).toMatch(/^ERR_USAGE: --write-readme goes with --gas/);
    expect(await caughtAsync(main(["--gas", "--write-readme", "--local-nitro", "--guard-file", "g", "--record-file", "r"], {}))).toMatch(/^ERR_USAGE: --write-readme goes with --gas/);
  });

  it("bids the CacheManager's minimum, and never more than 0.001 test ETH", () => {
    expect(MAX_CACHE_BID_WEI).toBe(10n ** 15n);
    expect(assertCacheBid(0n)).toBe(0n);
    expect(assertCacheBid(MAX_CACHE_BID_WEI)).toBe(MAX_CACHE_BID_WEI);
    expect(caught(() => assertCacheBid(MAX_CACHE_BID_WEI + 1n))).toMatch(/^ERR_NOT_READY: the CacheManager's minimum bid is .* above the .* cap.*Nothing was sent/);
  });

  it("reads the bid transaction from cargo-stylus 0.10.10 output", () => {
    expect(parseCacheBidTx(`INFO Successfully cached contract\nINFO Sent Stylus cache bid tx with hash: \u001b[38;5;183m0x${"cd".repeat(32)}\u001b[0m`)).toBe(`0x${"cd".repeat(32)}`);
    expect(parseCacheBidTx(`Sent Stylus cache bid tx with hash: "${"ef".repeat(32)}"`)).toBe(`0x${"ef".repeat(32)}`);
    expect(parseCacheBidTx("error: BidTooSmall")).toBeUndefined();
  });

  it("the record keeps the bid (wei as a string) and its transaction", () => {
    const r: StylusRecord = { chainId: 421614, engine: A(7), deployTx: TX, activationTx: null, guard: A(3), solEngine: A(2), diff: { vectors: 251, identical: 251, different: 0 }, cacheBidWei: "123", cacheBidTx: TX };
    expect(parseStylusRecord(JSON.parse(renderStylusRecord(r)), "f", 421614)).toEqual(r);
    expect(parseStylusRecord({ ...r, cacheBidWei: "1e5" }, "f", 421614).cacheBidWei).toBeUndefined();
  });
});

describe("Stylus activation pause (owner's Sepolia run, 3 Nov 2026)", () => {
  it("treats an activation gas charge above 30,000,000 as paused, as cargo-stylus does", () => {
    expect(() => assertActivationsOpen(undefined)).not.toThrow(); // chain without activationGas()
    expect(() => assertActivationsOpen(PAUSED_ACTIVATION_GAS)).not.toThrow();
    expect(caught(() => assertActivationsOpen(PAUSED_ACTIVATION_GAS + 1n))).toMatch(/^ERR_NOT_READY: Stylus activations are paused on this chain/);
    expect(caught(() => assertActivationsOpen(2n ** 64n - 1n))).toMatch(/activation gas charge 18446744073709551615\).*Nothing was sent/);
  });

  it.each(["--check", "--deploy", "--cache-bid"])("%s stops on a paused Sepolia before reading guard B, cargo or any key file", async (flag) => {
    const calls = fakeRpc(421614, 2n ** 64n - 1n);
    expect(await caughtAsync(main([flag, "--env-path", envFile(), "--rpc", "https://rpc.example"], {}))).toMatch(/^ERR_NOT_READY: Stylus activations are paused/);
    expect(calls).toEqual(["activationGas"]); // only the chain id and this one read
  });
});
