// SPDX-License-Identifier: MIT
// Review of T6 (7e44d03), findings P1 and P5 on the Arbitrum One operator path (P3 is the test
// setup itself). Offline only: the "network" is a stubbed fetch that answers reads and throws on any
// send, forge is never started (a stub spawn or a stub deploy stands in for it), nothing is sent.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { type MainnetRunContext, type RunDeps, main, runOnArbitrumOne } from "../src/cli/demo_mainnet.js";
import { DeployFailedError, MAINNET_BROADCAST_ROOT, forgeDeploy, forgeEnv } from "../src/cli/story.js";
import { main as verifyMain } from "../src/cli/verify_mainnet.js";
import { Secret } from "../src/log.js";
import { isEthRpcUrl, isExplorerKey, isForgeOverride } from "../src/mainnet_preflight.js";
import { DEFAULT_RULES_FILE } from "../src/sdk/rules.js";

const GO = { MAINNET_GO: "yes" };
const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;
const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "cg-p-"));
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
/** A fake Arbitrum One RPC for the reads verify-mainnet and runOnArbitrumOne make; sends throw. */
function fakeRpc(): void {
  vi.stubGlobal("fetch", (_url: unknown, init?: { body?: string }) => {
    type Req = { id: number; method: string };
    const body = JSON.parse(init?.body ?? "{}") as Req | Req[];
    const one = (req: Req) => {
      if (req.method === "eth_sendRawTransaction" || req.method === "eth_sendTransaction") throw new Error("nothing may be sent");
      return { jsonrpc: "2.0", id: req.id, result: req.method === "eth_chainId" ? "0xa4b1" : req.method === "eth_blockNumber" ? "0x10" : "0x" };
    };
    return Promise.resolve(new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body))));
  });
}
function noNetwork(): string[] {
  const calls: string[] = [];
  vi.stubGlobal("fetch", (url: unknown) => {
    calls.push(String(url));
    return Promise.reject(new Error("no network call is allowed here"));
  });
  return calls;
}
const account = () => {
  const key = generatePrivateKey();
  return { key, address: privateKeyToAddress(key) };
};
const demo = (env: NodeJS.ProcessEnv) => {
  const rec = tmp();
  return main(["--env-path", "/nonexistent/.env"], env, undefined, join(rec, "none"), vi.fn(), [join(rec, "42161-A.json")], join(rec, "42161-run.lock"), tmp());
};
const forgeOpts = (out: string) => ({
  rpc: "https://rpc.example",
  ownerKey: new Secret(`0x${"11".repeat(32)}`),
  agent: "0x2222222222222222222222222222222222222222" as Address,
  guardian: "0x3333333333333333333333333333333333333333" as Address,
  rulesFile: "/r.json",
  out,
  label: "A",
});
const MAINNET = { teamWallet: "0x6666666666666666666666666666666666666666" as Address, ownerAddress: "0x7777777777777777777777777777777777777777" as Address };
const upperKeys = (env: NodeJS.ProcessEnv, pred: (k: string) => boolean) => Object.keys(env).filter(pred);

describe("P1: forge reads its variables in any case, so we match them in any case", () => {
  it("isForgeOverride, isExplorerKey and isEthRpcUrl ignore case; similar names are not matched", () => {
    for (const k of ["foundry_broadcast", "Foundry_Profile", "dapp_broadcast", "verifier_url", "Verifier_Api_Key", "eth_rpc_url", "chain", "Chain", "FOUNDRY_SRC"]) {
      expect(isForgeOverride(k), k).toBe(true);
    }
    for (const k of ["chain_id", "MYCHAIN", "PATH", "ARBISCAN_API_KEY", "foundry", "ethereum"]) expect(isForgeOverride(k), k).toBe(false);
    for (const k of ["ETHERSCAN_API_KEY", "etherscan_api_key", "Etherscan_Api_Key"]) expect(isExplorerKey(k), k).toBe(true);
    expect(isExplorerKey("ETHERSCAN_API_KEYS")).toBe(false);
    for (const k of ["ETH_RPC_URL", "eth_rpc_url", "Eth_Rpc_Url"]) expect(isEthRpcUrl(k), k).toBe(true);
    expect(isEthRpcUrl("FOUNDRY_ETH_RPC_URL")).toBe(false);
  });

  it.each(["foundry_etherscan", "Foundry_Profile", "dapp_broadcast", "verifier_url", "chain"])(
    "demo-mainnet refuses %s before any file or network read, naming it as written, never its value",
    async (name) => {
      const calls = noNetwork();
      const error = await caught(demo({ ...GO, [name]: "SECRETVALUE0123456789" }));
      expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell: .*Nothing was read or sent$`));
      expect(error).not.toContain("SECRETVALUE0123456789");
      expect(calls).toEqual([]);
    },
  );

  it.each(["foundry_etherscan", "Foundry_Profile", "chain"])("verify-mainnet refuses %s before any file or network read", async (name) => {
    const calls = noNetwork();
    const run = vi.fn();
    const error = await caught(verifyMain([], { [name]: "SECRETVALUE0123456789" }, ["/nonexistent/42161-A.json"], run, tmp()));
    expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell`)); // not "not found": no file was read
    expect(error).not.toContain("SECRETVALUE0123456789");
    expect(run).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  const verifyEnvs = async (shell: NodeJS.ProcessEnv) => {
    quiet();
    fakeRpc();
    const d = tmp();
    const f = join(d, "42161-A.json");
    writeFileSync(f, JSON.stringify({ chainId: 42161, engine: A, guard: A, venue: B, token: B }));
    const run = vi.fn((_args: string[], _env: NodeJS.ProcessEnv) => ({ status: 0, stdout: "", stderr: "" }));
    await verifyMain(["--rpc", "https://rpc.example", "--env-path", join(d, "missing.env")], shell, [f], run, join(d, "home"));
    expect(run).toHaveBeenCalled();
    return run.mock.calls.map(([, env]) => env);
  };

  it("verify-mainnet: empty mixed-case overrides pass the refusal and still never reach forge, nor an explorer key in any case", async () => {
    const shell = { PATH: "/bin", foundry_etherscan: "", Foundry_Profile: "", chain: "", eth_rpc_url: "", etherscan_api_key: "placeholder-lower", Etherscan_Api_Key: "placeholder-mixed" };
    for (const env of await verifyEnvs(shell)) {
      expect(upperKeys(env, isForgeOverride)).toEqual(["FOUNDRY_ETH_RPC_URL"]);
      expect(upperKeys(env, isExplorerKey)).toEqual([]); // Sourcify: no explorer key at all
      expect(upperKeys(env, isEthRpcUrl)).toEqual([]);
      expect(env.PATH).toBe("/bin");
    }
  });

  it("verify-mainnet: with ARBISCAN_API_KEY, forge gets exactly one explorer key, upper case and ours", async () => {
    const shell = { PATH: "/bin", ARBISCAN_API_KEY: "placeholder-not-a-real-key", etherscan_api_key: "placeholder-lower", ETHERSCAN_API_KEY: "placeholder-upper" };
    for (const env of await verifyEnvs(shell)) {
      expect(upperKeys(env, isExplorerKey)).toEqual(["ETHERSCAN_API_KEY"]);
      expect(env.ETHERSCAN_API_KEY).toBe("placeholder-not-a-real-key");
    }
  });

  it("forgeEnv on Arbitrum One drops every override and explorer key in any case; only our two pins are FOUNDRY_*", () => {
    const shell = {
      PATH: "/bin",
      foundry_profile: "x", foundry_src: "elsewhere", foundry_remappings: "a=b", foundry_etherscan: "{}", Foundry_Broadcast: "/elsewhere",
      foundry_eth_rpc_url: "https://shadow.example", dapp_libraries: "x", verifier_url: "https://v.example", chain: "1",
      etherscan_api_key: "e", Etherscan_Api_Key: "E", eth_rpc_url: "https://stray.example",
    };
    const m = forgeEnv({ ...forgeOpts("/o.json"), mainnet: MAINNET }, shell);
    expect(upperKeys(m, isForgeOverride).sort()).toEqual(["FOUNDRY_BROADCAST", "FOUNDRY_ETH_RPC_URL"]);
    expect(m.FOUNDRY_BROADCAST).toBe(MAINNET_BROADCAST_ROOT);
    expect(m.FOUNDRY_ETH_RPC_URL).toBe("https://rpc.example");
    expect(upperKeys(m, isExplorerKey)).toEqual([]);
    expect(m.PATH).toBe("/bin");
  });

  it("forgeEnv on test networks removes ETH_RPC_URL in any case and otherwise keeps the caller's variables as before", () => {
    const shell = { PATH: "/bin", eth_rpc_url: "https://stray1.example", Eth_Rpc_Url: "https://stray2.example", ETH_RPC_URL: "https://stray3.example", foundry_profile: "x", chain: "1", etherscan_api_key: "e" };
    const t = forgeEnv(forgeOpts("/o.json"), shell);
    expect(upperKeys(t, isEthRpcUrl)).toEqual([]);
    expect(t.FOUNDRY_ETH_RPC_URL).toBe("https://rpc.example");
    expect(t.foundry_profile).toBe("x"); // test networks keep their settings (unchanged behaviour)
    expect(t.chain).toBe("1");
    expect(t.etherscan_api_key).toBe("e");
  });
});

describe("P5: a deployment file without a valid guard address is a failed deploy", () => {
  const exitsZero = (write: (out: string) => void) => (_cmd: string, _args: string[], o: { env?: NodeJS.ProcessEnv }) => {
    write(String(o.env?.DEPLOYMENT_OUT));
    return { status: 0, stdout: "", stderr: "", error: undefined };
  };
  const result = (content: string) => {
    try {
      return forgeDeploy(forgeOpts(join(tmp(), "42161-A.json")), exitsZero((p) => writeFileSync(p, content)) as never);
    } catch (e) {
      return e;
    }
  };

  it.each(["{}", '{"guard":"0x12"}', '{"guard":null}', "null", "[]"])("forge exits 0 and the file holds %s: DeployFailedError with no address", (content) => {
    const e = result(content);
    expect(e).toBeInstanceOf(DeployFailedError);
    expect((e as DeployFailedError).possibleGuard).toBeUndefined();
    expect((e as Error).message).toMatch(/^deploying guard A: forge exited 0 but the deployment file (has no valid guard address|could not be read)/);
  });

  it("a valid file still returns the guard", () => {
    expect(result(JSON.stringify({ guard: A, token: B }))).toEqual({ guard: A, token: B });
  });

  it("runOnArbitrumOne: such a failure names the files, never prints --guard undefined, and rethrows", async () => {
    const out = quiet();
    fakeRpc();
    const d = tmp();
    const [o, a, g] = [account(), account(), account()];
    const c: MainnetRunContext = {
      rpc: "https://rpc.example",
      plan: { owner: o.address, agent: a.address, guardian: g.address, teamWallet: account().address },
      keys: { owner: new Secret(o.key), agent: new Secret(a.key), guardian: new Secret(g.key) },
      rulesFile: DEFAULT_RULES_FILE,
    };
    // The real forgeDeploy with a stub spawn that exits 0 and writes "{}".
    const deploy: RunDeps["deploy"] = (opts) => forgeDeploy(opts, exitsZero((p) => writeFileSync(p, "{}")) as never);
    const story = (s: Parameters<RunDeps["story"]>[0]) => {
      s.deployGuard("A");
      return Promise.reject(new Error("story should not get this far"));
    };
    let error: unknown;
    try {
      await runOnArbitrumOne(c, { deploy, story, outFile: (l) => join(d, `42161-${l}.json`), broadcastLatest: join(d, "run-latest.json") });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DeployFailedError);
    const text = out.join("\n");
    expect(text).not.toContain("undefined");
    expect(text).not.toContain("pause-mainnet");
    expect(text).toMatch(/For any guard not listed above, check deployments\/42161-A\.json/);
  });
});
