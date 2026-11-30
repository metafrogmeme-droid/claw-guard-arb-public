// SPDX-License-Identifier: MIT
// Review of T4 (e6e664f), findings J1-J4 on the Arbitrum One operator path. Offline only: the
// "network" is a stubbed fetch that answers reads and throws on any send, forge is never started
// (a stub spawn or a stub deploy stands in for it), and nothing is ever sent.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { type MainnetRunContext, type RunDeps, main, pauseCommand, runOnArbitrumOne } from "../src/cli/demo_mainnet.js";
import { DeployFailedError, MAINNET_BROADCAST_ROOT, forgeDeploy, forgeEnv } from "../src/cli/story.js";
import { main as verifyMain } from "../src/cli/verify_mainnet.js";
import { REDACTED, Secret, redact, registerUrlSecrets } from "../src/log.js";
import { FORGE_OVERRIDE_PREFIXES, refuseGlobalForgeConfig } from "../src/mainnet_preflight.js";
import { DEFAULT_ARBITRUM_ONE_RPC } from "../src/mainnet_funds.js";
import { DEFAULT_RULES_FILE } from "../src/sdk/rules.js";

const GO = { MAINNET_GO: "yes" };
const MIDDAY = 1_794_000_000 - (1_794_000_000 % 86_400) + 43_200; // 12:00 UTC
const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;
const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "cg-j-"));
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

const block = (timestamp: number) => ({
  number: "0x10", hash: `0x${"ab".repeat(32)}`, parentHash: `0x${"cd".repeat(32)}`, timestamp: `0x${timestamp.toString(16)}`,
  nonce: "0x0", difficulty: "0x0", gasLimit: "0x1", gasUsed: "0x0", miner: `0x${"00".repeat(20)}`, extraData: "0x",
  logsBloom: `0x${"00".repeat(256)}`, transactionsRoot: `0x${"00".repeat(32)}`, stateRoot: `0x${"00".repeat(32)}`,
  receiptsRoot: `0x${"00".repeat(32)}`, sha3Uncles: `0x${"00".repeat(32)}`, size: "0x1", totalDifficulty: "0x0", uncles: [], transactions: [],
});
/** A fake Arbitrum One RPC: answers reads only and records every method; anything that sends throws. */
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
/** Any fetch fails the test's expectations: used where nothing may be read. */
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
/** demo-mainnet with a temporary record folder and the given home folder. */
const demo = (home: string, env: NodeJS.ProcessEnv = GO, argv: string[] = ["--env-path", "/nonexistent/.env"]) => {
  const rec = tmp();
  return main(argv, env, undefined, join(rec, "none"), vi.fn(), [join(rec, "42161-A.json")], join(rec, "42161-run.lock"), home);
};
const globalRefusal = /^ERR_USAGE: .*forge would read a global foundry\.toml.*\(review J1\).*Nothing was read or sent$/;

describe("J1: DAPP_* variables and a global foundry.toml", () => {
  it("DAPP_* is one of the refused prefixes", () => {
    expect(FORGE_OVERRIDE_PREFIXES).toContain("DAPP_"); // the full list (with VERIFIER_, review L1) is checked in mainnet_l_fixes.test.ts
  });

  it.each(["DAPP_ETH_RPC_URL", "DAPP_BROADCAST"])("demo-mainnet refuses %s before any file or network read, never printing its value", async (name) => {
    const calls = noNetwork();
    const error = await caught(demo(tmp(), { ...GO, [name]: "SECRETVALUE0123456789" }));
    expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell`));
    expect(error).not.toContain("SECRETVALUE0123456789");
    expect(calls).toEqual([]);
  });

  const homes: [string, (foundry: string) => void][] = [
    ["an empty file", (f) => writeFileSync(join(f, "foundry.toml"), "")],
    ["a folder", (f) => mkdirSync(join(f, "foundry.toml"))],
    ["a symlink to a file", (f) => {
      writeFileSync(join(f, "real.toml"), "[profile.default]\nvia_ir = true\n");
      symlinkSync(join(f, "real.toml"), join(f, "foundry.toml"));
    }],
    ["a broken symlink", (f) => symlinkSync(join(f, "missing.toml"), join(f, "foundry.toml"))],
  ];
  it.each(homes)("demo-mainnet refuses a global foundry.toml that is %s, before .env or the network is read", async (_what, make) => {
    const calls = noNetwork();
    const home = tmp();
    mkdirSync(join(home, ".foundry"));
    make(join(home, ".foundry"));
    // .env does not exist: without the refusal this would be ERR_ENV_FILE.
    expect(await caught(demo(home))).toMatch(globalRefusal);
    expect(calls).toEqual([]);
  });

  it("refuses when the check itself fails for another reason than 'not there' (here ENOTDIR)", () => {
    const home = tmp();
    writeFileSync(join(home, ".foundry"), "a file, not a folder"); // lstat of .foundry/foundry.toml fails with ENOTDIR
    expect(() => refuseGlobalForgeConfig(home)).toThrow(/^ERR_USAGE: ~\/\.foundry\/foundry\.toml could not be checked \(ENOTDIR\)/);
  });

  it("refuses when the home folder is unknown", () => {
    expect(() => refuseGlobalForgeConfig("")).toThrow(/^ERR_USAGE: the home folder is unknown/);
    expect(() => refuseGlobalForgeConfig("  ")).toThrow(/^ERR_USAGE: the home folder is unknown/);
  });

  it("passes with no global file (a ~/.foundry folder with other things in it is fine): a checks-only run reaches every check", async () => {
    quiet();
    const methods = fakeRpc();
    const home = tmp();
    mkdirSync(join(home, ".foundry", "bin"), { recursive: true });
    const d = tmp();
    const error = await caught(demo(home, GO, ["--env-path", envFile(d)]));
    expect(error).toMatch(/^ERR_NOT_READY: every check passed/);
    expect(methods).toContain("eth_chainId");
    expect(redact(`request to ${DEFAULT_ARBITRUM_ONE_RPC} failed`)).toContain(DEFAULT_ARBITRUM_ONE_RPC); // the default public RPC is not redacted
  });

  it("forgeEnv on Arbitrum One drops DAPP_* and pins the broadcast folder; test networks are unchanged", () => {
    const o = {
      rpc: "https://rpc.example",
      ownerKey: new Secret(`0x${"11".repeat(32)}`),
      agent: "0x2222222222222222222222222222222222222222" as Address,
      guardian: "0x3333333333333333333333333333333333333333" as Address,
      rulesFile: "/r.json",
      out: "/o.json",
      label: "A",
    };
    const shell = { PATH: "/bin", DAPP_BROADCAST: "/dapp", DAPP_ETH_RPC_URL: "https://dapp.example", FOUNDRY_BROADCAST: "/elsewhere" };
    const m = forgeEnv({ ...o, mainnet: { teamWallet: "0x6666666666666666666666666666666666666666", ownerAddress: "0x7777777777777777777777777777777777777777" } }, shell);
    expect(Object.keys(m).filter((k) => k.startsWith("DAPP_"))).toEqual([]);
    expect(m.FOUNDRY_BROADCAST).toBe(MAINNET_BROADCAST_ROOT);
    expect(MAINNET_BROADCAST_ROOT).toMatch(/contracts\/broadcast$/);
    const t = forgeEnv(o, shell);
    expect(t.FOUNDRY_BROADCAST).toBe("/elsewhere"); // test networks keep the caller's settings, as before
    expect(t.DAPP_BROADCAST).toBe("/dapp");
  });
});

describe("J2: a deploy that fails after forge's simulation", () => {
  const opts = (out: string) => ({
    rpc: "https://rpc.example",
    ownerKey: new Secret(`0x${"11".repeat(32)}`),
    agent: "0x2222222222222222222222222222222222222222" as Address,
    guardian: "0x3333333333333333333333333333333333333333" as Address,
    rulesFile: "/r.json",
    out,
    label: "A",
  });
  const failing = (write?: (out: string) => void) => (_cmd: string, _args: string[], o: { env?: NodeJS.ProcessEnv }) => {
    if (write !== undefined) write(String(o.env?.DEPLOYMENT_OUT));
    return { status: 1, stdout: "", stderr: "receipt timed out", error: undefined };
  };

  it("forgeDeploy reports the guard address forge wrote during this run as possibly deployed", () => {
    const out = join(tmp(), "42161-A.json");
    let error: unknown;
    try {
      forgeDeploy(opts(out), failing((p) => writeFileSync(p, JSON.stringify({ guard: A, token: B }))) as never);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DeployFailedError);
    expect((error as DeployFailedError).possibleGuard).toBe(A);
    expect((error as Error).message).toMatch(/^deploying guard A failed:\n/); // same message as before
  });

  it("forgeDeploy reports none when forge wrote nothing, when the file was there before, or when it holds no address", () => {
    const d = tmp();
    const get = (out: string, spawn: ReturnType<typeof failing>) => {
      try {
        forgeDeploy(opts(out), spawn as never);
      } catch (e) {
        return (e as DeployFailedError).possibleGuard;
      }
      return "no error";
    };
    expect(get(join(d, "none.json"), failing())).toBeUndefined();
    const before = join(d, "before.json");
    writeFileSync(before, JSON.stringify({ guard: B }));
    expect(get(before, failing((p) => writeFileSync(p, JSON.stringify({ guard: A }))))).toBeUndefined();
    expect(get(join(d, "junk.json"), failing((p) => writeFileSync(p, "not json")))).toBeUndefined();
    expect(get(join(d, "bad.json"), failing((p) => writeFileSync(p, JSON.stringify({ guard: "0x12" }))))).toBeUndefined();
  });

  /** The real runOnArbitrumOne with a stub deploy and a stub story that deploys A, then B. */
  const runWith = async (deploy: RunDeps["deploy"], broadcast: string | undefined) => {
    const out = quiet();
    fakeRpc();
    const d = tmp();
    if (broadcast !== undefined) writeFileSync(join(d, "run-latest.json"), broadcast);
    const [o, a, g] = [account(), account(), account()];
    const c: MainnetRunContext = {
      rpc: "https://rpc.example",
      plan: { owner: o.address, agent: a.address, guardian: g.address, teamWallet: account().address },
      keys: { owner: new Secret(o.key), agent: new Secret(a.key), guardian: new Secret(g.key) },
      rulesFile: DEFAULT_RULES_FILE,
    };
    const story = vi.fn((s: Parameters<RunDeps["story"]>[0]) => {
      s.deployGuard("A");
      s.deployGuard("B");
      return Promise.reject(new Error("story should not get this far"));
    });
    const deps: RunDeps = { deploy, story: story, outFile: (l) => join(d, `42161-${l}.json`), broadcastLatest: join(d, "run-latest.json") };
    let error: unknown;
    try {
      await runOnArbitrumOne(c, deps);
    } catch (e) {
      error = e;
    }
    return { error, text: out.join("\n"), lines: out };
  };
  const deployA = (o: { out: string; label: string }) => {
    writeFileSync(o.out, JSON.stringify({ engine: B, guard: A, venue: B, token: B }));
    return { guard: A, token: B };
  };

  it("guard A confirmed, guard B possibly deployed: separate pause commands, never one with both, then the files to check", async () => {
    const failB = new DeployFailedError("deploying guard B failed:\nreceipt timed out", "B", B);
    const { error, text, lines } = await runWith((o) => (o.label === "A" ? deployA(o) : (() => { throw failB; })()), JSON.stringify({ transactions: [] }));
    expect(error).toBe(failB); // the same error is rethrown
    expect(text).toContain(pauseCommand([A]));
    expect(text).toMatch(/Guard B possibly deployed at 0x2222222222222222222222222222222222222222: forge failed after its local run/);
    expect(text).toContain(pauseCommand([B]));
    expect(lines.some((l) => l.includes(A) && l.includes(B))).toBe(false); // no command holds both
    expect(text).toMatch(/deployments\/42161-A\.json, deployments\/42161-B\.json, contracts\/broadcast\/Deploy\.s\.sol\/42161\/run-latest\.json and the owner address/);
  });

  it("a guard whose deploy returned is confirmed even when reading the broadcast file then fails", async () => {
    const { error, text } = await runWith((o) => deployA(o), undefined); // no run-latest.json
    expect(String(error)).toMatch(/ENOENT/);
    expect(text).toContain(pauseCommand([A]));
  });

  it("a failure before forge wrote any address prints no pause command at all", async () => {
    const fail = new DeployFailedError("deploying guard A failed:\nsimulation reverted", "A", undefined);
    const { error, text } = await runWith(() => {
      throw fail;
    }, JSON.stringify({ transactions: [] }));
    expect(error).toBe(fail);
    expect(text).not.toContain("pause-mainnet");
  });
});

describe("J3: provider keys in the host name and percent-encoded keys", () => {
  it("redacts a key in the host name, also in an error that names only the host", () => {
    registerUrlSecrets("https://hostkeyabcdef0123456789.arbitrum.example.com/");
    const out = redact("getaddrinfo ENOTFOUND hostkeyabcdef0123456789.arbitrum.example.com");
    expect(out).not.toContain("hostkeyabcdef0123456789");
    expect(out).toContain(REDACTED);
  });

  it("redacts raw and decoded forms of a percent-encoded key in the query and in the path", () => {
    registerUrlSecrets("https://rpc.example/v2/PATHKEY%2Babc0123456789?apikey=QRYKEY%2Bxyz0123456789&x=1");
    for (const s of ["PATHKEY%2Babc0123456789", "PATHKEY+abc0123456789", "QRYKEY%2Bxyz0123456789", "QRYKEY+xyz0123456789"]) {
      expect(redact(`error near ${s} here`)).not.toContain(s);
    }
  });

  it("a bad % sequence never throws, and the raw form is still redacted", () => {
    expect(() => registerUrlSecrets("https://rpc.example/v2/BADKEY%ZZ0123456789?k=QBAD%ZZ0123456789")).not.toThrow();
    expect(redact("x BADKEY%ZZ0123456789 y")).not.toContain("BADKEY%ZZ0123456789");
    expect(redact("x QBAD%ZZ0123456789 y")).not.toContain("QBAD%ZZ0123456789");
  });
});

describe("J4: verify-mainnet refuses and filters what would steer forge", () => {
  const files = () => {
    const d = tmp();
    const f = join(d, "42161-A.json");
    writeFileSync(f, JSON.stringify({ chainId: 42161, engine: A, guard: A, venue: B, token: B }));
    return { d, f };
  };

  it.each(["FOUNDRY_BROADCAST", "ETH_RPC_URL", "DAPP_BROADCAST"])("refuses %s before reading any file or the network", async (name) => {
    const calls = noNetwork();
    const run = vi.fn();
    const error = await caught(verifyMain([], { [name]: "VALUE0123456789abc" }, ["/nonexistent/42161-A.json"], run, tmp()));
    expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell`)); // not "not found": no file was read
    expect(error).not.toContain("VALUE0123456789abc");
    expect(run).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("refuses a global foundry.toml before reading any file or the network", async () => {
    const calls = noNetwork();
    const home = tmp();
    mkdirSync(join(home, ".foundry"));
    writeFileSync(join(home, ".foundry", "foundry.toml"), "");
    const run = vi.fn();
    expect(await caught(verifyMain([], {}, ["/nonexistent/42161-A.json"], run, home))).toMatch(globalRefusal);
    expect(run).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("forge's environment holds no FOUNDRY_*, ETH_* or DAPP_* but our FOUNDRY_ETH_RPC_URL", async () => {
    quiet();
    fakeRpc();
    const { d, f } = files();
    const run = vi.fn((_args: string[], _env: NodeJS.ProcessEnv) => ({ status: 0, stdout: "", stderr: "" }));
    // Empty values pass the refusal (as before) and must still be filtered out.
    const shell = { PATH: "/bin", FOUNDRY_SOLC: "", ETH_FROM: "", DAPP_BROADCAST: "" };
    await verifyMain(["--rpc", "https://rpc.example", "--env-path", join(d, "missing.env")], shell, [f], run, join(d, "home"));
    expect(run).toHaveBeenCalled();
    for (const [, env] of run.mock.calls) {
      expect(Object.keys(env).filter((k) => FORGE_OVERRIDE_PREFIXES.some((p) => k.startsWith(p)))).toEqual(["FOUNDRY_ETH_RPC_URL"]);
      expect(env.FOUNDRY_ETH_RPC_URL).toBe("https://rpc.example");
      expect(env.PATH).toBe("/bin");
    }
  });
});
