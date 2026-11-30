// SPDX-License-Identifier: MIT
// Post-M8 fix plan (docs/POST_M8_FIX_PLAN.md), PR B: V2 and V4 (V3 sits with the checks-only tests in
// mainnet_preflight.test.ts). Offline only: the "network" is a stubbed fetch that answers reads and
// throws on any send, forge is never started (a stub deploy stands in), nothing is sent, and the role
// keys are throwaway keys made at run time.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { type MainnetRunContext, type RunDeps, main as demoMain, pauseCommand, runOnArbitrumOne } from "../src/cli/demo_mainnet.js";
import { main as pauseMain } from "../src/cli/pause_mainnet.js";
import type { StoryResult } from "../src/cli/story.js";
import { main as verifyMain } from "../src/cli/verify_mainnet.js";
import { Secret } from "../src/log.js";
import { isNetworkRouteVar, isRefusedShellVar, refuseForgeOverrides, refuseNetworkRouteVars } from "../src/mainnet_preflight.js";
import { DEFAULT_RULES_FILE } from "../src/sdk/rules.js";

const GO = { MAINNET_GO: "yes" };
const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;
const NODE_VARS = ["NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "NODE_USE_ENV_PROXY"] as const;
const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));
const caughtSync = (f: () => unknown) => {
  try {
    f();
    return "no error";
  } catch (e) {
    return errorText(e);
  }
};

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "cg-v-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const quiet = (): string[] => {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  return out;
};
function noNetwork(): string[] {
  const calls: string[] = [];
  vi.stubGlobal("fetch", (url: unknown) => {
    calls.push(String(url));
    return Promise.reject(new Error("no network call is allowed here"));
  });
  return calls;
}
/** Answers the one read runOnArbitrumOne makes before the story (the block number); never sends. */
function blockNumberOnly(): void {
  vi.stubGlobal("fetch", (_u: unknown, init?: { body?: string }) => {
    const req = JSON.parse(init?.body ?? "{}") as { id: number; method: string };
    if (req.method !== "eth_blockNumber") throw new Error(`unexpected ${req.method}`);
    return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: "0x10" })));
  });
}
const account = () => {
  const key = generatePrivateKey();
  return { key, address: privateKeyToAddress(key) };
};
/** variants of a name in different cases */
const cases = (n: string) => [n, n.toLowerCase(), n[0] + n.slice(1).toLowerCase()];

describe("V2: Node's routing variables are refused; pause-mainnet refuses proxy, CA and Node variables", () => {
  it.each(NODE_VARS.flatMap(cases))("%s is a refused shell variable for demo-mainnet and verify-mainnet, and a network-route variable for pause-mainnet", (name) => {
    expect(isRefusedShellVar(name)).toBe(true);
    expect(isNetworkRouteVar(name)).toBe(true);
    expect(caughtSync(() => refuseForgeOverrides({ [name]: "--require /tmp/x.js" }))).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell: forge or Node would read it`));
  });

  it("the forge prefixes are not network-route variables (pause-mainnet runs no forge)", () => {
    for (const n of ["FOUNDRY_PROFILE", "ETH_RPC_URL", "VERIFIER_URL", "CHAIN", "MESC_PATH", "PATH", "HOME"]) expect(isNetworkRouteVar(n)).toBe(false);
  });

  it("demo-mainnet refuses NODE_OPTIONS before any file or the network is read, never printing its value", async () => {
    const calls = noNetwork();
    const error = await caught(demoMain([], { ...GO, NODE_OPTIONS: "--require /tmp/x.js" }, join(tmp(), "missing.env")));
    expect(error).toMatch(/^ERR_USAGE: NODE_OPTIONS is set in this shell/);
    expect(error).not.toContain("/tmp/x.js");
    expect(calls).toEqual([]);
  });

  it("verify-mainnet refuses NODE_EXTRA_CA_CERTS (any case) before anything is read", async () => {
    const calls = noNetwork();
    const run = vi.fn();
    const error = await caught(verifyMain([], { node_extra_ca_certs: "/tmp/ca.pem" }, ["/nonexistent/42161-A.json"], run, tmp(), join(tmp(), "none.env")));
    expect(error).toMatch(/^ERR_USAGE: node_extra_ca_certs is set in this shell/);
    expect(run).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it.each(["HTTPS_PROXY", "https_proxy", "SSL_CERT_FILE", "ALL_PROXY", "NODE_OPTIONS", "Node_Use_Env_Proxy"])(
    "pause-mainnet refuses %s right after the CI check, before the flags, any file or the network",
    async (name) => {
      const calls = noNetwork();
      const send = vi.fn();
      // No --guard: without the refusal this would be the --guard usage error.
      const error = await caught(pauseMain([], { ...GO, [name]: "placeholder-value" }, join(tmp(), "missing.env"), join(tmp(), "none.env"), send));
      expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell: Node would read it and could send the reads and the pause by a different route than the RPC checked \\(review V2\\)`));
      expect(error).not.toContain("placeholder-value");
      expect(send).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    },
  );

  it("pause-mainnet still refuses CI first", async () => {
    noNetwork();
    expect(await caught(pauseMain([], { CI: "true", HTTPS_PROXY: "x" }, join(tmp(), "missing.env")))).toMatch(/^ERR_MAINNET_REFUSED/);
  });

  it("an empty value is not refused (as for every other refused variable)", () => {
    expect(caughtSync(() => refuseNetworkRouteVars({ NODE_OPTIONS: "", HTTPS_PROXY: "  " }))).toBe("no error");
    expect(caughtSync(() => refuseForgeOverrides({ NODE_OPTIONS: "" }))).toBe("no error");
  });

  it("names every variable set, sorted, in one message", () => {
    expect(caughtSync(() => refuseNetworkRouteVars({ NODE_OPTIONS: "a", HTTPS_PROXY: "b" }))).toMatch(/^ERR_USAGE: HTTPS_PROXY, NODE_OPTIONS are set in this shell/);
  });
});

describe("V4: the pause command for both guards prints before the record write, and again if the write fails", () => {
  /** The real runOnArbitrumOne with a stub story that returns two live guards; the record path is ours. */
  const runWith = async (demoPath: (d: string) => string) => {
    const out = quiet();
    blockNumberOnly();
    const d = tmp();
    const [o, a, g] = [account(), account(), account()];
    const c: MainnetRunContext = {
      rpc: "https://rpc.example",
      plan: { owner: o.address, agent: a.address, guardian: g.address, teamWallet: account().address },
      keys: { owner: new Secret(o.key), agent: new Secret(a.key), guardian: new Secret(g.key) },
      rulesFile: DEFAULT_RULES_FILE,
    };
    const result: StoryResult = {
      code: 0,
      a: { guard: A, token: B },
      b: { guard: B, token: A },
      steps: [],
      receipts: "Receipts read back from the logs: none (stub)",
      final: "DEMO OK (stub)",
    };
    const deps: RunDeps = {
      deploy: vi.fn(),
      story: vi.fn(() => Promise.resolve(result)),
      outFile: (l) => (l === "demo" ? demoPath(d) : join(d, `42161-${l}.json`)),
      broadcastLatest: join(d, "run-latest.json"),
    };
    let error: unknown;
    let code: number | undefined;
    try {
      code = await runOnArbitrumOne(c, deps);
    } catch (e) {
      error = e;
    }
    return { error, code, out };
  };
  const both = pauseCommand([A, B]);

  it("on success: the pause command for both guards comes before the record line", async () => {
    const { error, code, out } = await runWith((d) => join(d, "42161-demo.json"));
    expect(error).toBeUndefined();
    expect(code).toBe(0);
    const pauseLine = out.findIndex((l) => l.includes("Both guards are live") && l.includes(both));
    const recordLine = out.findIndex((l) => l.startsWith("Record:") || l.includes("Record: deployments/42161-{A,B,demo}.json"));
    expect(pauseLine).toBeGreaterThanOrEqual(0);
    expect(recordLine).toBeGreaterThan(pauseLine);
  });

  it("if writing 42161-demo.json fails: the same error is rethrown, after the pause command and both guard files", async () => {
    const { error, out } = await runWith((d) => {
      const dir = join(d, "42161-demo.json");
      mkdirSync(dir); // a folder where the file should go: writeFileSync fails with EISDIR
      return dir;
    });
    expect(String(error)).toMatch(/EISDIR/);
    const text = out.join("\n");
    expect(out.filter((l) => l.includes(both)).length).toBe(2); // before the write, and on the failure
    expect(text).toMatch(/Writing deployments\/42161-demo\.json failed after both guards went live\. Pause them now/);
    expect(text).toContain("deployments/42161-A.json and deployments/42161-B.json");
    expect(text).not.toMatch(/Record: deployments/); // the success line never printed
  });
});
