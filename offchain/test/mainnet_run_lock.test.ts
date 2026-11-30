// SPDX-License-Identifier: MIT
// Review of T3 (50b91fb), findings H3 (two --runs at the same moment) and H6 (empty or dry-run-only
// broadcast folder; Windows path separators). Offline only: the "network" is a stubbed fetch that
// answers reads and throws on any send, forge is never started, and the run itself is a stub.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { MAINNET_BROADCAST_DIR, RUN_LOCK_NAME, acquireRunLock, isMainnetBroadcastDir, main, mainnetFile } from "../src/cli/demo_mainnet.js";

const GO = { MAINNET_GO: "yes" };
const MIDDAY = 1_794_000_000 - (1_794_000_000 % 86_400) + 43_200; // 12:00 UTC
const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));

const block = (timestamp: number) => ({
  number: "0x10", hash: `0x${"ab".repeat(32)}`, parentHash: `0x${"cd".repeat(32)}`, timestamp: `0x${timestamp.toString(16)}`,
  nonce: "0x0", difficulty: "0x0", gasLimit: "0x1", gasUsed: "0x0", miner: `0x${"00".repeat(20)}`, extraData: "0x",
  logsBloom: `0x${"00".repeat(256)}`, transactionsRoot: `0x${"00".repeat(32)}`, stateRoot: `0x${"00".repeat(32)}`,
  receiptsRoot: `0x${"00".repeat(32)}`, sha3Uncles: `0x${"00".repeat(32)}`, size: "0x1", totalDifficulty: "0x0", uncles: [], transactions: [],
});

/** A fake Arbitrum One RPC: answers reads only and records every method; anything that sends throws. */
function fakeRpc(chainId = 42161, urls: string[] = []): string[] {
  const methods: string[] = [];
  vi.stubGlobal("fetch", (url: unknown, init?: { body?: string }) => {
    urls.push(String(url));
    type Req = { id: number; method: string };
    const body = JSON.parse(init?.body ?? "{}") as Req | Req[];
    const one = (req: Req) => {
      methods.push(req.method);
      if (req.method === "eth_sendRawTransaction" || req.method === "eth_sendTransaction") throw new Error("nothing may be sent");
      const result =
        req.method === "eth_chainId" ? `0x${chainId.toString(16)}` :
        req.method === "eth_gasPrice" ? "0x989680" :
        req.method === "eth_getBalance" ? `0x${(10n ** 18n).toString(16)}` :
        req.method === "eth_getBlockByNumber" ? block(MIDDAY) : "0x";
      return { jsonrpc: "2.0", id: req.id, result };
    };
    return Promise.resolve(new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body))));
  });
  return methods;
}

const keys: string[] = [];
function envFile(dir: string): string {
  const acct = () => {
    const key = generatePrivateKey();
    keys.push(key);
    return { key, address: privateKeyToAddress(key) };
  };
  const [o, a, g, t] = [acct(), acct(), acct(), acct()];
  const lines = [
    `OWNER_ADDRESS=${o.address}`, `OWNER_PRIVATE_KEY=${o.key}`,
    `AGENT_ADDRESS=${a.address}`, `AGENT_PRIVATE_KEY=${a.key}`,
    `GUARDIAN_ADDRESS=${g.address}`, `GUARDIAN_PRIVATE_KEY=${g.key}`,
    `TEAM_WALLET=${t.address}`,
  ];
  const p = join(dir, ".env");
  writeFileSync(p, `${lines.join("\n")}\n`, { mode: 0o600 });
  return p;
}

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "cg-run-lock-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  keys.length = 0;
});
const quiet = (): string[] => {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  return out;
};

/** One demo-mainnet call against a record folder `rec` (its lock is rec/42161-run.lock). */
const call = (rec: string, run: (() => Promise<number>) | ReturnType<typeof vi.fn>, extra: string[] = ["--run"], rpc = "https://rpc.example") =>
  main(["--env-path", envFile(tmp()), "--rpc", rpc, ...extra], GO, undefined, join(rec, "none"), run as never, [join(rec, "42161-A.json")]);

describe("H3: only one --run at a time (atomic lock file)", () => {
  it("the default lock sits next to the record files, outside git", () => {
    expect(RUN_LOCK_NAME).toBe("42161-run.lock");
    const gitignore = readFileSync(new URL("../../.gitignore", import.meta.url), "utf8");
    expect(gitignore.split("\n")).toContain(`deployments/${RUN_LOCK_NAME}`);
    expect(mainnetFile("A")).toMatch(/deployments\/42161-A\.json$/);
  });

  it("two --runs started at the same moment: exactly one reaches the run, the other refuses before any network read", async () => {
    const out = quiet();
    const urls: string[] = [];
    const methods = fakeRpc(42161, urls);
    const rec = tmp();
    let finish: (code: number) => void = () => undefined;
    const run = vi.fn(() => new Promise<number>((resolve) => (finish = resolve)));
    const first = call(rec, run);
    const second = caught(call(rec, run, ["--run"], "https://second.example")); // started before the first has made any network call
    expect(await second).toMatch(/^ERR_USAGE: .*42161-run\.lock exists: another demo-mainnet --run is in progress.*review H3.*Nothing was sent$/);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(existsSync(join(rec, RUN_LOCK_NAME))).toBe(true); // held while the run is going
    finish(0);
    expect(await first).toBe(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(existsSync(join(rec, RUN_LOCK_NAME))).toBe(false); // released after a finished run
    expect(methods).not.toContain("eth_sendRawTransaction");
    expect(urls.some((u) => u.includes("second.example"))).toBe(false); // the refused one read nothing
    for (const k of keys) expect(out.join("\n")).not.toContain(k.slice(2));
  });

  it("--run takes the lock before it looks for a record, so the record check is never raced", async () => {
    // With both a record and a held lock, the lock refuses first: the record check runs only while
    // this process holds the lock, so no second --run can pass it during or after this one.
    quiet();
    const methods = fakeRpc();
    const rec = tmp();
    writeFileSync(join(rec, "42161-A.json"), "{}");
    writeFileSync(join(rec, RUN_LOCK_NAME), "held");
    expect(await caught(call(rec, vi.fn()))).toMatch(/^ERR_USAGE: .*42161-run\.lock exists/);
    expect(methods).toEqual([]);
    expect(readFileSync(join(rec, RUN_LOCK_NAME), "utf8")).toBe("held");
  });

  it("a checks-only run refuses while a lock exists, before any network read", async () => {
    quiet();
    const methods = fakeRpc();
    const rec = tmp();
    writeFileSync(join(rec, RUN_LOCK_NAME), "held");
    const run = vi.fn();
    expect(await caught(call(rec, run, []))).toMatch(/^ERR_USAGE: .*42161-run\.lock exists/);
    expect(methods).toEqual([]);
    expect(run).not.toHaveBeenCalled();
    expect(readFileSync(join(rec, RUN_LOCK_NAME), "utf8")).toBe("held"); // never removes a lock it does not own
  });

  it("a checks-only run takes no lock, so two of them can run side by side", async () => {
    quiet();
    fakeRpc();
    const rec = tmp();
    const [a, b] = await Promise.all([caught(call(rec, vi.fn(), [])), caught(call(rec, vi.fn(), []))]);
    expect(a).toMatch(/^ERR_NOT_READY: every check passed/);
    expect(b).toMatch(/^ERR_NOT_READY: every check passed/);
    expect(existsSync(join(rec, RUN_LOCK_NAME))).toBe(false);
  });

  it("a --run refused before anything is sent releases its lock (record found, wrong chain)", async () => {
    quiet();
    const rec = tmp();
    writeFileSync(join(rec, "42161-A.json"), "{}");
    fakeRpc();
    expect(await caught(call(rec, vi.fn()))).toMatch(/^ERR_USAGE: .*42161-A\.json already exist/);
    expect(existsSync(join(rec, RUN_LOCK_NAME))).toBe(false);
    rmSync(join(rec, "42161-A.json"));
    fakeRpc(421614);
    expect(await caught(call(rec, vi.fn()))).toMatch(/^ERR_USAGE: demo-mainnet needs an Arbitrum One RPC/);
    expect(existsSync(join(rec, RUN_LOCK_NAME))).toBe(false);
  });

  it("a --run that fails part-way keeps the lock, so no new --run starts until the operator has cleaned up", async () => {
    const out = quiet();
    fakeRpc();
    const rec = tmp();
    const boom = new Error("RPC went away after guard A");
    await expect(call(rec, vi.fn(() => Promise.reject(boom)))).rejects.toBe(boom);
    expect(existsSync(join(rec, RUN_LOCK_NAME))).toBe(true);
    expect(out.join("\n")).toMatch(/42161-run\.lock is kept: the run stopped part-way/);
    const run = vi.fn();
    expect(await caught(call(rec, run))).toMatch(/^ERR_USAGE: .*42161-run\.lock exists.*stopped part-way/);
    expect(run).not.toHaveBeenCalled();
  });

  it("the lock is created exclusively, mode 600, and holds a pid and time but never a key", () => {
    const d = tmp();
    const path = join(d, "sub", RUN_LOCK_NAME); // creates the folder when needed
    const release = acquireRunLock(path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readFileSync(path, "utf8")).toMatch(/^demo-mainnet --run, pid \d+, started \d{4}-\d{2}-\d{2}T[\d:.]+Z\n$/);
    expect(errorText((() => {
      try {
        acquireRunLock(path);
        return "no error";
      } catch (e) {
        return e;
      }
    })())).toMatch(/^ERR_USAGE: .*exists: another demo-mainnet --run is in progress/);
    release();
    expect(existsSync(path)).toBe(false);
    acquireRunLock(path)(); // free again after release
  });
});

describe("H6: the broadcast-folder refusal", () => {
  const refusal = /^ERR_USAGE: .*already exist: there is an Arbitrum One record\..*Never continue it with forge script --resume \(review G1\).*Nothing was sent$/;
  const broadcastRun = async (fill: (bc: string) => void, name = join("contracts", "broadcast", "Deploy.s.sol", "42161")) => {
    quiet();
    const methods = fakeRpc();
    const rec = tmp();
    const bc = join(rec, name);
    mkdirSync(bc, { recursive: true });
    fill(bc);
    const run = vi.fn();
    const error = await caught(main(["--run", "--env-path", envFile(tmp()), "--rpc", "https://rpc.example"], GO, undefined, join(rec, "none"), run, [bc]));
    return { error, methods, run };
  };

  it("refuses an empty broadcast folder", async () => {
    const { error, methods, run } = await broadcastRun(() => undefined);
    expect(error).toMatch(refusal);
    expect(methods).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a folder that holds only a dry run (forge script without --broadcast)", async () => {
    const { error, methods, run } = await broadcastRun((bc) => {
      mkdirSync(join(bc, "dry-run"));
      writeFileSync(join(bc, "dry-run", "run-latest.json"), "{}");
    });
    expect(error).toMatch(refusal);
    expect(methods).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it("names --resume for a Windows-style path too (backslashes)", async () => {
    // On Linux a backslash is an ordinary file-name character, so this folder exists under one name.
    const { error, run } = await broadcastRun(() => undefined, "contracts\\broadcast\\Deploy.s.sol\\42161");
    expect(error).toMatch(refusal);
    expect(run).not.toHaveBeenCalled();
  });

  it("isMainnetBroadcastDir matches either separator and a trailing one, and nothing else", () => {
    expect(isMainnetBroadcastDir(MAINNET_BROADCAST_DIR)).toBe(true);
    expect(isMainnetBroadcastDir("C:\\Users\\op\\ARB\\contracts\\broadcast\\Deploy.s.sol\\42161")).toBe(true);
    expect(isMainnetBroadcastDir("C:\\Users\\op\\ARB/contracts/broadcast/Deploy.s.sol/42161\\")).toBe(true);
    expect(isMainnetBroadcastDir("/repo/contracts/broadcast/Deploy.s.sol/42161/")).toBe(true);
    expect(isMainnetBroadcastDir("/repo/contracts/broadcast/Deploy.s.sol/421614")).toBe(false);
    expect(isMainnetBroadcastDir("/repo/deployments/42161-A.json")).toBe(false);
    expect(isMainnetBroadcastDir("/repo/contracts/broadcast/Other.s.sol/42161")).toBe(false);
  });
});
