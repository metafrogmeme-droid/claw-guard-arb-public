// SPDX-License-Identifier: MIT
// `make redeploy-sepolia` (U11): refusals before anything is sent, the new owner, the superseded
// archive name, the creation transaction, and the VERIFY.md blocks. The only "network" is a fake
// fetch that plays an RPC answering eth_chainId.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main } from "../src/cli/redeploy_sepolia.js";
import {
  GUARDS_END,
  GUARDS_START,
  SUPERSEDED_END,
  SUPERSEDED_START,
  appendBetween,
  guardCreation,
  parseNewOwner,
  renderGuards,
  replaceBetween,
  supersededDir,
  supersededLines,
} from "../src/redeploy.js";

const OWNER_WALLET = "0x020A4366595292aa16184536bAB2E9949d0D925F";
const caught = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    return errorText(e);
  }
  return "no error";
};
const caughtAsync = async (p: Promise<unknown>): Promise<string> => p.then(() => "no error", (e: unknown) => errorText(e));

function envFile(): { file: string; addresses: `0x${string}`[] } {
  const keys = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()];
  const [o, a, g] = keys.map((k) => ({ k, a: privateKeyToAddress(k) }));
  const text = `OWNER_ADDRESS=${o?.a}\nOWNER_PRIVATE_KEY=${o?.k}\nAGENT_ADDRESS=${a?.a}\nAGENT_PRIVATE_KEY=${a?.k}\nGUARDIAN_ADDRESS=${g?.a}\nGUARDIAN_PRIVATE_KEY=${g?.k}\n`;
  const dir = mkdtempSync(path.join(tmpdir(), "cg-redeploy-test-"));
  const file = path.join(dir, ".env");
  writeFileSync(file, text, { mode: 0o600 });
  return { file, addresses: [o?.a, a?.a, g?.a] as `0x${string}`[] };
}

function fakeRpc(chainId: number) {
  const other: string[] = [];
  vi.stubGlobal("fetch", (_url: unknown, init?: { body?: string }) => {
    const req = JSON.parse(init?.body ?? "{}") as { id: number; method: string };
    if (req.method !== "eth_chainId") other.push(req.method);
    return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: req.method === "eth_chainId" ? `0x${chainId.toString(16)}` : "0x" })));
  });
  return other;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal("fetch", (input: unknown) => {
    throw new Error(`network access is disabled in unit tests (fetch ${String(input)})`);
  });
});

describe("redeploy-sepolia refusals", () => {
  it("never runs in CI", async () => {
    expect(await caughtAsync(main(["--new-owner", OWNER_WALLET], { CI: "true" }))).toMatch(/^ERR_CI_REFUSED: /);
  });

  it("needs --new-owner, checked before any network call", async () => {
    const other = fakeRpc(421614);
    expect(await caughtAsync(main(["--env-path", envFile().file], {}))).toMatch(/^ERR_USAGE: --new-owner is required/);
    expect(other).toEqual([]);
  });

  it("refuses a demo key as the new owner, before any network call", async () => {
    const other = fakeRpc(421614);
    const { file, addresses } = envFile();
    expect(await caughtAsync(main(["--env-path", file, "--new-owner", addresses[0] ?? ""], {}))).toMatch(/^ERR_USAGE: --new-owner .* is one of the .env demo keys/);
    expect(other).toEqual([]);
  });

  it.each([42161, 1, 31337])("refuses an RPC on chain %i before any other call", async (chainId) => {
    const other = fakeRpc(chainId);
    expect(await caughtAsync(main(["--env-path", envFile().file, "--new-owner", OWNER_WALLET, "--rpc", "https://rpc.example"], {}))).toMatch(
      chainId === 31337 ? /^ERR_USAGE: / : /^ERR_MAINNET_REFUSED: /,
    );
    expect(other).toEqual([]);
  });
});

describe("redeploy-sepolia helpers", () => {
  it("parseNewOwner: the owner's wallet, as given or lowercase; never zero, a bad checksum or a demo key", () => {
    expect(parseNewOwner(OWNER_WALLET, [])).toBe(OWNER_WALLET);
    expect(parseNewOwner(OWNER_WALLET.toLowerCase(), [])).toBe(OWNER_WALLET);
    expect(caught(() => parseNewOwner(undefined, []))).toMatch(/--new-owner is required/);
    expect(caught(() => parseNewOwner("0x1234", []))).toMatch(/is not an address/);
    expect(caught(() => parseNewOwner("0x0000000000000000000000000000000000000000", []))).toMatch(/zero address/);
    expect(caught(() => parseNewOwner("0x020a4366595292aa16184536bAB2E9949d0D925F", []))).toMatch(/wrong checksum/);
    expect(caught(() => parseNewOwner(OWNER_WALLET, [OWNER_WALLET]))).toMatch(/one of the .env demo keys/);
  });

  it("supersededDir: the date, then -2, -3 when taken", () => {
    const now = new Date("2026-11-03T09:00:00Z");
    expect(supersededDir(now, () => false)).toBe("2026-11-03");
    expect(supersededDir(now, (n) => n === "2026-11-03")).toBe("2026-11-03-2");
    expect(supersededDir(now, (n) => n === "2026-11-03" || n === "2026-11-03-2")).toBe("2026-11-03-3");
  });

  it("guardCreation: the ClawGuard CREATE, not the engine or a call", () => {
    const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
    const a = "0x1111111111111111111111111111111111111111" as const;
    const txs = [
      { hash: h(1), type: "CREATE" as const, contractName: "PolicyEngineSol", contractAddress: a, fn: undefined },
      { hash: h(2), type: "CREATE" as const, contractName: "ClawGuard", contractAddress: a, fn: undefined },
      { hash: h(3), type: "CALL" as const, contractName: "ClawGuard", contractAddress: a, fn: "setVenue(address)" },
    ];
    expect(guardCreation(txs, "A")).toBe(h(2));
    expect(() => guardCreation(txs.slice(0, 1), "A")).toThrow(/no ClawGuard creation/);
  });

  it("VERIFY blocks: the new guards replace the old table; superseded guards are added, not replaced", () => {
    const g = "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC" as const;
    const doc = `x\n${GUARDS_START}\nold table\n${GUARDS_END}\n${SUPERSEDED_START}\n- Guard A old1\n${SUPERSEDED_END}\ny\n`;
    const table = renderGuards([{ label: "A", guard: g, deployBlock: 7n, creationTx: `0x${"ab".repeat(32)}`, pendingOwner: OWNER_WALLET }], "2026-11-03", OWNER_WALLET);
    let out = replaceBetween(doc, GUARDS_START, GUARDS_END, table);
    expect(out).toContain(`| A | [\`${g}\`]`);
    expect(out).not.toContain("old table");
    out = appendBetween(out, SUPERSEDED_START, SUPERSEDED_END, supersededLines([{ label: "B", guard: g }], "2026-11-03"));
    expect(out).toContain("- Guard A old1\n- Guard B");
    expect(out).toContain("deployments/superseded/2026-11-03/");
    expect(appendBetween(`${SUPERSEDED_START}\nNone yet.\n${SUPERSEDED_END}`, SUPERSEDED_START, SUPERSEDED_END, ["- one"])).toBe(`${SUPERSEDED_START}\n- one\n${SUPERSEDED_END}`);
    expect(() => replaceBetween("no markers", GUARDS_START, GUARDS_END, "t")).toThrow(/has no/);
  });
});
