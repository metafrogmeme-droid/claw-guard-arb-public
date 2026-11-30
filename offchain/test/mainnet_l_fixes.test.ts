// SPDX-License-Identifier: MIT
// Review of T5 (486cd58), findings L1, L2, L3 and L6 on the Arbitrum One operator path. Offline
// only: the "network" is a stubbed fetch that answers reads and throws on any send, forge is never
// started (a stub spawn or a stub deploy stands in for it), and nothing is ever sent.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { type MainnetRunContext, type RunDeps, main, runOnArbitrumOne } from "../src/cli/demo_mainnet.js";
import { DeployFailedError, forgeDeploy, forgeEnv } from "../src/cli/story.js";
import { main as verifyMain } from "../src/cli/verify_mainnet.js";
import { Secret } from "../src/log.js";
import { FORGE_OVERRIDE_NAMES, FORGE_OVERRIDE_PREFIXES, isForgeOverride, refuseGlobalForgeConfig } from "../src/mainnet_preflight.js";
import { DEFAULT_RULES_FILE } from "../src/sdk/rules.js";

const GO = { MAINNET_GO: "yes" };
const MIDDAY = 1_794_000_000 - (1_794_000_000 % 86_400) + 43_200; // 12:00 UTC
const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;
const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "cg-l-"));
  dirs.push(d);
  return d;
}
const savedHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  process.env.HOME = savedHome.HOME;
  process.env.USERPROFILE = savedHome.USERPROFILE;
});
const quiet = (): string[] => {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  return out;
};

const block = (timestamp: number) => ({
  number: "0x10", hash: `0x${"ab".repeat(32)}`, parentHash: `0x${"cd".repeat(32)}`, timestamp: `0x${timestamp.toString(16)}`,
  nonce: "0x0", difficulty: "0x0", gasLimit: "0x1", gasUsed: "0x0", miner: `0x${"00".repeat(20)}`, extraData: "0x",
  logsBloom: `0x${"00".repeat(256)}`, transactionsRoot: `0x${"00".repeat(32)}`, stateRoot: `0x${"00".repeat(32)}`,
  receiptsRoot: `0x${"00".repeat(32)}`, sha3Uncles: `0x${"00".repeat(32)}`, size: "0x1", totalDifficulty: "0x0", uncles: [], transactions: [],
});
/** A fake Arbitrum One RPC: answers reads only; anything that sends throws. */
function fakeRpc(): string[] {
  const methods: string[] = [];
  vi.stubGlobal("fetch", (_url: unknown, init?: { body?: string }) => {
    type Req = { id: number; method: string };
    const body = JSON.parse(init?.body ?? "{}") as Req | Req[];
    const one = (req: Req) => {
      methods.push(req.method);
      if (req.method === "eth_sendRawTransaction" || req.method === "eth_sendTransaction") throw new Error("nothing may be sent");
      const result =
        req.method === "eth_chainId" ? "0xa4b1" :
        req.method === "eth_gasPrice" ? "0x989680" :
        req.method === "eth_blockNumber" ? "0x10" :
        req.method === "eth_getBalance" ? `0x${(10n ** 18n).toString(16)}` :
        req.method === "eth_getBlockByNumber" ? block(MIDDAY) : "0x";
      return { jsonrpc: "2.0", id: req.id, result };
    };
    return Promise.resolve(new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body))));
  });
  return methods;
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
function envFile(dir: string): string {
  const [o, a, g, t] = [account(), account(), account(), account()];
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
/** demo-mainnet with a temporary record folder; `home` undefined uses the real default lookup. */
const demo = (env: NodeJS.ProcessEnv, argv: string[] = ["--env-path", "/nonexistent/.env"], home?: string) => {
  const rec = tmp();
  return main(argv, env, undefined, join(rec, "none"), vi.fn(), [join(rec, "42161-A.json")], join(rec, "42161-run.lock"), home);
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

describe("L1: VERIFIER_* and CHAIN would send verification (and the explorer key) elsewhere", () => {
  it("the refused list: four prefixes and CHAIN, matched exactly", () => {
    expect(FORGE_OVERRIDE_PREFIXES).toEqual(["FOUNDRY_", "ETH_", "DAPP_", "VERIFIER_"]);
    expect(FORGE_OVERRIDE_NAMES).toEqual(["CHAIN"]);
    expect(isForgeOverride("CHAIN")).toBe(true);
    expect(isForgeOverride("VERIFIER_URL")).toBe(true);
    expect(isForgeOverride("CHAIN_ID")).toBe(false);
    expect(isForgeOverride("MY_CHAIN")).toBe(false);
    expect(isForgeOverride("PATH")).toBe(false);
  });

  it.each(["VERIFIER_URL", "VERIFIER_API_KEY", "CHAIN"])("demo-mainnet refuses %s before any file or network read, never printing its value", async (name) => {
    const calls = noNetwork();
    const error = await caught(demo({ ...GO, [name]: "SECRETVALUE0123456789" }, undefined, tmp()));
    expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell: .*review H1, L1.*Nothing was read or sent$`));
    expect(error).not.toContain("SECRETVALUE0123456789");
    expect(calls).toEqual([]);
  });

  it.each(["VERIFIER_URL", "VERIFIER_API_KEY", "CHAIN"])("verify-mainnet refuses %s before any file or network read", async (name) => {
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

  it("verify-mainnet: empty VERIFIER_*/CHAIN pass the refusal and still never reach forge; a shell ETHERSCAN_API_KEY never does either", async () => {
    for (const env of await verifyEnvs({ PATH: "/bin", VERIFIER_URL: "", VERIFIER_API_KEY: "", CHAIN: "", ETHERSCAN_API_KEY: "SHELLKEY0123456789" })) {
      expect(Object.keys(env).filter(isForgeOverride)).toEqual(["FOUNDRY_ETH_RPC_URL"]);
      expect(env.ETHERSCAN_API_KEY).toBeUndefined(); // Sourcify: no explorer key at all
    }
  });

  it("verify-mainnet: ETHERSCAN_API_KEY reaches forge only from ARBISCAN_API_KEY", async () => {
    for (const env of await verifyEnvs({ PATH: "/bin", ARBISCAN_API_KEY: "placeholder-not-a-real-key", ETHERSCAN_API_KEY: "SHELLKEY0123456789" })) {
      expect(env.ETHERSCAN_API_KEY).toBe("placeholder-not-a-real-key");
      expect(Object.keys(env).filter(isForgeOverride)).toEqual(["FOUNDRY_ETH_RPC_URL"]);
    }
  });

  it("forgeEnv on Arbitrum One drops VERIFIER_*, CHAIN and ETHERSCAN_API_KEY; test networks keep them", () => {
    const shell = { PATH: "/bin", VERIFIER_URL: "https://elsewhere.example", VERIFIER_API_KEY: "k", CHAIN: "1", ETHERSCAN_API_KEY: "e" };
    const m = forgeEnv({ ...forgeOpts("/o.json"), mainnet: MAINNET }, shell);
    for (const k of ["VERIFIER_URL", "VERIFIER_API_KEY", "CHAIN", "ETHERSCAN_API_KEY"]) expect(m[k]).toBeUndefined();
    expect(m.PATH).toBe("/bin");
    const t = forgeEnv(forgeOpts("/o.json"), shell);
    expect(t.VERIFIER_URL).toBe("https://elsewhere.example");
    expect(t.CHAIN).toBe("1");
    expect(t.ETHERSCAN_API_KEY).toBe("e");
  });
});

describe("L2: tests never see the developer's real home folder", () => {
  it("HOME and USERPROFILE point at an empty temporary folder made by the test setup", () => {
    expect(process.env.HOME).toBe(homedir());
    expect(process.env.USERPROFILE).toBe(process.env.HOME);
    expect(homedir().startsWith(tmpdir())).toBe(true);
    expect(basename(homedir())).toMatch(/^cg-test-home-/);
    expect(existsSync(join(homedir(), ".foundry", "foundry.toml"))).toBe(false);
  });

  it("the default home lookup (no forgeHome argument) reads that folder: clean passes, a foundry.toml there is refused", async () => {
    quiet();
    fakeRpc();
    const d = tmp();
    expect(await caught(demo(GO, ["--env-path", envFile(d)]))).toMatch(/^ERR_NOT_READY: every check passed/);
    const g = join(homedir(), ".foundry");
    mkdirSync(g, { recursive: true });
    writeFileSync(join(g, "foundry.toml"), "");
    try {
      expect(await caught(demo(GO, ["--env-path", envFile(d)]))).toMatch(/^ERR_USAGE: ~\/\.foundry\/foundry\.toml exists/);
    } finally {
      rmSync(g, { recursive: true, force: true });
    }
  });
});

describe("L3: an unknown home folder is a clear refusal, after the CI refusal", () => {
  it("a home lookup that throws is the 'home folder is unknown' refusal, not a raw system error", () => {
    expect(() =>
      refuseGlobalForgeConfig(undefined, () => {
        throw new Error("ENOENT: no such file or directory, uv_os_homedir");
      }),
    ).toThrow(/^ERR_USAGE: the home folder is unknown/);
  });

  it("demo-mainnet and verify-mainnet with no home folder: the same refusal, before any file or network read", async () => {
    const calls = noNetwork();
    process.env.HOME = "";
    process.env.USERPROFILE = "";
    expect(await caught(demo(GO))).toMatch(/^ERR_USAGE: the home folder is unknown/);
    expect(await caught(verifyMain([], {}, ["/nonexistent/42161-A.json"], vi.fn()))).toMatch(/^ERR_USAGE: the home folder is unknown/);
    expect(calls).toEqual([]);
  });

  it("the CI refusal still comes first, even with no home folder", async () => {
    process.env.HOME = "";
    process.env.USERPROFILE = "";
    expect(await caught(demo({ ...GO, CI: "true" }))).toMatch(/^ERR_MAINNET_REFUSED/);
    expect(await caught(verifyMain([], { CI: "true" }, ["/nonexistent/42161-A.json"], vi.fn()))).toMatch(/^ERR_MAINNET_REFUSED/);
  });
});

describe("L6: forge exits 0 but its deployment file cannot be read", () => {
  const exitsZero = (write?: (out: string) => void) => (_cmd: string, _args: string[], o: { env?: NodeJS.ProcessEnv }) => {
    if (write !== undefined) write(String(o.env?.DEPLOYMENT_OUT));
    return { status: 0, stdout: "", stderr: "", error: undefined };
  };
  const failure = (out: string, spawn: ReturnType<typeof exitsZero>) => {
    try {
      return forgeDeploy(forgeOpts(out), spawn as never);
    } catch (e) {
      return e;
    }
  };

  it("an unparsable file: DeployFailedError with no address, not a bare SyntaxError", () => {
    const e = failure(join(tmp(), "42161-A.json"), exitsZero((p) => writeFileSync(p, "not json")));
    expect(e).toBeInstanceOf(DeployFailedError);
    expect((e as DeployFailedError).possibleGuard).toBeUndefined();
    expect((e as Error).message).toMatch(/^deploying guard A: forge exited 0 but the deployment file could not be read/);
  });

  it("a missing file: the same", () => {
    const e = failure(join(tmp(), "42161-A.json"), exitsZero());
    expect(e).toBeInstanceOf(DeployFailedError);
    expect((e as DeployFailedError).possibleGuard).toBeUndefined();
  });

  it("a normal success still returns the guard", () => {
    expect(failure(join(tmp(), "42161-A.json"), exitsZero((p) => writeFileSync(p, JSON.stringify({ guard: A, token: B }))))).toEqual({ guard: A, token: B });
  });

  it("runOnArbitrumOne: such a failure names the files to check, prints no pause command, and rethrows", async () => {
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
    const fail = new DeployFailedError("deploying guard A: forge exited 0 but the deployment file could not be read (x)", "A", undefined);
    const story = (s: Parameters<RunDeps["story"]>[0]) => {
      s.deployGuard("A");
      return Promise.reject(new Error("story should not get this far"));
    };
    const deps: RunDeps = {
      deploy: () => {
        throw fail;
      },
      story,
      outFile: (l) => join(d, `42161-${l}.json`),
      broadcastLatest: join(d, "run-latest.json"),
    };
    let error: unknown;
    try {
      await runOnArbitrumOne(c, deps);
    } catch (e) {
      error = e;
    }
    expect(error).toBe(fail);
    const text = out.join("\n");
    expect(text).toMatch(/For any guard not listed above, check deployments\/42161-A\.json, deployments\/42161-B\.json, contracts\/broadcast\/Deploy\.s\.sol\/42161\/run-latest\.json and the owner address/);
    expect(text).not.toContain("pause-mainnet");
  });
});
