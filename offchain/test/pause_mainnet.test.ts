// SPDX-License-Identifier: MIT
// `make pause-mainnet` (runbook review MR5): refusals before anything is sent, the guardian check,
// "already paused" sends nothing, and the happy path sends exactly one pause() and reads paused()
// back. The chain is a fake RPC; the send itself is a stub, so no transaction is signed here.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeAbiParameters, toFunctionSelector } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main } from "../src/cli/pause_mainnet.js";

const GUARD = "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC";
const GO = { MAINNET_GO: "yes" };
const SEL_GUARDIAN = toFunctionSelector("guardian()");
const SEL_PAUSED = toFunctionSelector("paused()");
const HASH = `0x${"ab".repeat(32)}` as const;

let dir: string | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function setup(mode = 0o600) {
  const d = mkdtempSync(join(tmpdir(), "cg-pause-mainnet-"));
  dir = d;
  const keys = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey(), generatePrivateKey()];
  const [o, a, g, t] = keys.map((k) => ({ k, a: privateKeyToAddress(k) }));
  const text = `OWNER_ADDRESS=${o?.a}\nOWNER_PRIVATE_KEY=${o?.k}\nAGENT_ADDRESS=${a?.a}\nAGENT_PRIVATE_KEY=${a?.k}\nGUARDIAN_ADDRESS=${g?.a}\nGUARDIAN_PRIVATE_KEY=${g?.k}\nTEAM_WALLET=${t?.a}\n`;
  const envPath = join(d, ".env");
  writeFileSync(envPath, text, { mode });
  return { envPath, guardian: g?.a ?? "", guardianKey: g?.k ?? "", none: join(d, "none") };
}

/** A fake Arbitrum RPC: guardian(), paused() and a receipt. `state.paused` flips when the stub sends. */
function fakeRpc(chainId: number, guardian: string, state: { paused: boolean; byGuard?: Record<string, boolean> }) {
  const methods: string[] = [];
  vi.stubGlobal("fetch", (_u: unknown, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}") as { id: number; method: string; params?: { data?: string; input?: string; to?: string }[] };
    methods.push(body.method);
    let result: unknown = "0x";
    if (body.method === "eth_chainId") result = `0x${chainId.toString(16)}`;
    if (body.method === "eth_blockNumber") result = "0x10";
    if (body.method === "eth_call") {
      const data = body.params?.[0]?.data ?? body.params?.[0]?.input ?? "";
      if (data.startsWith(SEL_GUARDIAN)) result = encodeAbiParameters([{ type: "address" }], [guardian as `0x${string}`]);
      const to = (body.params?.[0]?.to ?? "").toLowerCase();
      const paused = state.byGuard?.[to] ?? state.paused;
      if (data.startsWith(SEL_PAUSED)) result = encodeAbiParameters([{ type: "bool" }], [paused]);
    }
    if (body.method === "eth_getTransactionReceipt") {
      result = {
        blockHash: `0x${"cd".repeat(32)}`, blockNumber: "0x10", contractAddress: null, cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1",
        from: guardian, gasUsed: "0x1", logs: [], logsBloom: `0x${"00".repeat(256)}`, status: "0x1", to: GUARD, transactionHash: HASH, transactionIndex: "0x0", type: "0x2",
      };
    }
    return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result })));
  });
  return methods;
}

const caught = async (p: Promise<unknown>) => p.then((v) => `returned ${String(v)}`, (e: unknown) => errorText(e));
const args = (envPath: string) => ["--guard", GUARD, "--env-path", envPath, "--rpc", "https://rpc.example"];

describe("pause-mainnet refusals (nothing is sent)", () => {
  it("never runs in CI, before reading anything", async () => {
    const send = vi.fn();
    expect(await caught(main(["--guard", GUARD], { CI: "true", ...GO }, "/nonexistent/.env", "/nonexistent", send))).toMatch(/^ERR_MAINNET_REFUSED: CI never runs mainnet/);
    expect(send).not.toHaveBeenCalled();
  });

  it("needs --guard as an address", async () => {
    expect(await caught(main([], GO))).toMatch(/^ERR_USAGE: --guard must be the ClawGuard address/);
    expect(await caught(main(["--guard", "0x123"], GO))).toMatch(/^ERR_USAGE: --guard must be the ClawGuard address/);
  });

  it("needs MAINNET_GO=yes from the shell, an owner-only .env and no contracts/.env", async () => {
    const s = setup();
    const send = vi.fn();
    expect(await caught(main(args(s.envPath), {}, undefined, s.none, send))).toMatch(/^ERR_MAINNET_REFUSED: MAINNET_GO=yes is required/);
    writeFileSync(s.none, "MAINNET_GO=yes\n");
    expect(await caught(main(args(s.envPath), GO, undefined, s.none, send))).toMatch(/^ERR_ENV_FILE: contracts\/\.env exists/);
    const open = setup(0o644);
    expect(await caught(main(args(open.envPath), GO, undefined, open.none, send))).toMatch(/^ERR_ENV_FILE: .* can be read or written by other users/);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([421614, 31337, 1])("refuses an RPC on chain %i after reading only its chain id", async (chainId) => {
    const s = setup();
    const methods = fakeRpc(chainId, s.guardian, { paused: false });
    const send = vi.fn();
    expect(await caught(main(args(s.envPath), GO, undefined, s.none, send))).toMatch(/^ERR_USAGE: pause-mainnet needs an Arbitrum One RPC/);
    expect(methods).toEqual(["eth_chainId"]);
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses a guard whose guardian is not the .env guardian", async () => {
    const s = setup();
    fakeRpc(42161, "0x1111111111111111111111111111111111111111", { paused: false });
    const send = vi.fn();
    expect(await caught(main(args(s.envPath), GO, undefined, s.none, send))).toMatch(/^ERR_USAGE: guard .* has guardian 0x1111111111111111111111111111111111111111, not GUARDIAN_ADDRESS .* Nothing was sent/);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("pause-mainnet", () => {
  it("leaves an already paused guard as it is", async () => {
    const s = setup();
    fakeRpc(42161, s.guardian, { paused: true });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const send = vi.fn();
    expect(await main(args(s.envPath), GO, undefined, s.none, send)).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends one pause() with the guardian key and reads paused() back, printing no key", async () => {
    const s = setup();
    const state = { paused: false };
    fakeRpc(42161, s.guardian, state);
    const out: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    const send = vi.fn((o: { guard: string; key: { reveal(): string } }) => {
      state.paused = true;
      expect(o.guard).toBe(GUARD);
      expect(o.key.reveal()).toBe(s.guardianKey);
      return Promise.resolve(HASH);
    });
    expect(await main(args(s.envPath), GO, undefined, s.none, send)).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(out.join("\n")).toContain(`https://arbiscan.io/tx/${HASH}`);
    expect(out.join("\n")).not.toContain(s.guardianKey.slice(2));
  });

  it("pauses guards A and B in one run; one already paused is skipped; every guard is checked before any send", async () => {
    const s = setup();
    const B = "0x520D5b620Cc701FB052EBeC3445dA4Aa7CED01bC";
    const state = { paused: false, byGuard: { [GUARD.toLowerCase()]: false, [B.toLowerCase()]: true } as Record<string, boolean> };
    fakeRpc(42161, s.guardian, state);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const send = vi.fn((o: { guard: string }) => {
      state.byGuard[o.guard.toLowerCase()] = true;
      return Promise.resolve(HASH);
    });
    expect(await main(["--guard", GUARD, "--guard", B, "--env-path", s.envPath, "--rpc", "https://rpc.example"], GO, undefined, s.none, send)).toBe(0);
    expect(send.mock.calls.map(([o]) => o.guard)).toEqual([GUARD]);
  });

  it("a wrong guardian on any guard stops the run before the first send", async () => {
    const s = setup();
    fakeRpc(42161, s.guardian, { paused: false });
    const send = vi.fn();
    const other = "0x1111111111111111111111111111111111111111";
    // the fake answers guardian() the same for every address, so make the .env guardian differ instead
    const wrong = setup();
    expect(await caught(main(["--guard", GUARD, "--guard", other, "--env-path", wrong.envPath, "--rpc", "https://rpc.example"], GO, undefined, wrong.none, send))).toMatch(/^ERR_USAGE: guard .* has guardian .* Nothing was sent/);
    expect(send).not.toHaveBeenCalled();
  });

  it("says so when paused() still reads false after the transaction", async () => {
    const s = setup();
    fakeRpc(42161, s.guardian, { paused: false });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await caught(main(args(s.envPath), GO, undefined, s.none, () => Promise.resolve(HASH)))).toMatch(/^ERR_NOT_READY: pause\(\) went through but paused\(\) reads false/);
  });
});
