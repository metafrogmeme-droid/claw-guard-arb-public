// SPDX-License-Identifier: MIT
// `make verify-mainnet` (runbook review MR4): never in CI, needs deployments/42161.json and an RPC on
// chain 42161, and hands forge only `verify-contract` commands for chain 42161. forge itself is a
// stub here; the only "network" is a fake RPC answering eth_chainId.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main } from "../src/cli/verify_mainnet.js";
import { verifyCommands } from "../src/sepolia_record.js";

const ADDR = {
  engine: "0x4Bd07dA8A12c448c9ECDC3FbB525D94cFF0EeB0d",
  guard: "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC",
  venue: "0xb6CF3b2ab26214D95D860cFEc0E85Ff8AFC91360",
  token: "0x15346167db7995373830Df3A762edC4D0F9F2F15",
} as const;

let dir: string | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function deploymentFile(chainId: number): string {
  const d = mkdtempSync(join(tmpdir(), "cg-verify-mainnet-"));
  dir = d;
  const f = join(d, "42161.json");
  writeFileSync(f, JSON.stringify({ chainId, owner: ADDR.engine, ...ADDR }));
  return f;
}

function fakeRpc(chainId: number) {
  const methods: string[] = [];
  vi.stubGlobal("fetch", (_u: unknown, init?: { body?: string }) => {
    const req = JSON.parse(init?.body ?? "{}") as { id: number; method: string };
    methods.push(req.method);
    return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: `0x${chainId.toString(16)}` })));
  });
  return methods;
}

const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));
const quiet = () => vi.spyOn(console, "log").mockImplementation(() => undefined);

describe("verify-mainnet refusals", () => {
  it("never runs in CI, before reading any file", async () => {
    const run = vi.fn();
    expect(await caught(main([], { CI: "true" }, ["/nonexistent/42161-A.json"], run))).toMatch(/^ERR_MAINNET_REFUSED: CI never runs mainnet/);
    expect(run).not.toHaveBeenCalled();
  });

  it("needs deployments/42161.json, and one for chain 42161", async () => {
    const run = vi.fn();
    expect(await caught(main([], {}, ["/nonexistent/42161-A.json"], run))).toMatch(/^ERR_USAGE: .*not found: there is no Arbitrum One deploy to verify yet/);
    expect(await caught(main([], {}, [deploymentFile(421614)], run))).toMatch(/^ERR_USAGE: .* is for chain 421614, not 42161/);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([421614, 31337, 1])("refuses an RPC on chain %i before running forge", async (chainId) => {
    const methods = fakeRpc(chainId);
    const run = vi.fn();
    expect(await caught(main(["--rpc", "https://rpc.example", "--env-path", "/nonexistent/.env"], {}, [deploymentFile(42161)], run))).toMatch(/^ERR_USAGE: verify-mainnet needs an Arbitrum One RPC/);
    expect(methods).toEqual(["eth_chainId"]);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("verify-mainnet commands", () => {
  it("verifies the four contracts on chain 42161, on Sourcify without a key", async () => {
    fakeRpc(42161);
    quiet();
    const run = vi.fn((_a: string[], _e: NodeJS.ProcessEnv) => ({ status: 0, stdout: "ok", stderr: "" }));
    expect(await main(["--rpc", "https://rpc.example", "--env-path", "/nonexistent/.env"], { MAINNET_GO: "yes" }, [deploymentFile(42161)], run)).toBe(0);
    expect(run).toHaveBeenCalledTimes(4);
    for (const [args, env] of run.mock.calls) {
      expect(args.slice(0, 1)).toEqual(["verify-contract"]);
      expect(args).toEqual(expect.arrayContaining(["--chain", "42161", "--verifier", "sourcify"]));
      expect(env.MAINNET_GO).toBeUndefined(); // forge never gets a go from here
      expect(env.ETHERSCAN_API_KEY).toBeUndefined();
    }
    expect(run.mock.calls.map(([a]) => a[1])).toEqual([ADDR.engine, ADDR.guard, ADDR.venue, ADDR.token]);
  });

  it("uses Arbiscan with a key, which reaches forge only through its environment", async () => {
    fakeRpc(42161);
    quiet();
    const key = "K".repeat(34);
    const run = vi.fn((_a: string[], _e: NodeJS.ProcessEnv) => ({ status: 0, stdout: "", stderr: "" }));
    await main(["--rpc", "https://rpc.example", "--env-path", "/nonexistent/.env"], { ARBISCAN_API_KEY: key }, [deploymentFile(42161)], run);
    for (const [args, env] of run.mock.calls) {
      expect(args).toEqual(expect.arrayContaining(["--verifier", "etherscan"]));
      expect(args.join(" ")).not.toContain(key);
      expect(env.ETHERSCAN_API_KEY).toBe(key);
    }
  });

  it("counts a failed verification and exits 1; 'already verified' is fine", async () => {
    fakeRpc(42161);
    quiet();
    let n = 0;
    const run = vi.fn(() => {
      n += 1;
      return n === 1 ? { status: 1, stdout: "", stderr: "Contract source code already verified" } : n === 2 ? { status: 1, stdout: "", stderr: "boom" } : { status: 0, stdout: "", stderr: "" };
    });
    expect(await main(["--rpc", "https://rpc.example", "--env-path", "/nonexistent/.env"], {}, [deploymentFile(42161)], run)).toBe(1);
  });

  it("verifies guards A and B: eight contracts, A's first", async () => {
    fakeRpc(42161);
    quiet();
    const a = deploymentFile(42161);
    const d = mkdtempSync(join(tmpdir(), "cg-verify-mainnet-"));
    const b = join(d, "42161-B.json");
    const B = { engine: "0x1111111111111111111111111111111111111111", guard: "0x2222222222222222222222222222222222222222", venue: "0x3333333333333333333333333333333333333333", token: "0x4444444444444444444444444444444444444444" };
    writeFileSync(b, JSON.stringify({ chainId: 42161, ...B }));
    const run = vi.fn((_a: string[], _e: NodeJS.ProcessEnv) => ({ status: 0, stdout: "", stderr: "" }));
    expect(await main(["--rpc", "https://rpc.example", "--env-path", "/nonexistent/.env"], {}, [a, b], run)).toBe(0);
    expect(run.mock.calls.map(([x]) => x[1])).toEqual([ADDR.engine, ADDR.guard, ADDR.venue, ADDR.token, B.engine, B.guard, B.venue, B.token]);
    rmSync(d, { recursive: true, force: true });
  });

  it("verifyCommands keeps Arbitrum Sepolia as the default chain", () => {
    const d = { label: "A" as const, ...ADDR, txs: [] };
    expect(verifyCommands(d, "https://rpc.example", "sourcify")[0]?.args).toEqual(expect.arrayContaining(["--chain", "421614"]));
    expect(verifyCommands(d, "https://rpc.example", "sourcify", 42161)[0]?.args).toEqual(expect.arrayContaining(["--chain", "42161"]));
  });
});
