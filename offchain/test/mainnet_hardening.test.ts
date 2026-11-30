// SPDX-License-Identifier: MIT
// Review of T3 (50b91fb), findings H1, H2, H4 and H5 on the Arbitrum One operator path. Offline only:
// the "network" is a stubbed fetch, forge is never started, and nothing is ever sent.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main, pauseCommand, withPauseHint } from "../src/cli/demo_mainnet.js";
import { main as pauseMain } from "../src/cli/pause_mainnet.js";
import { main as verifyMain } from "../src/cli/verify_mainnet.js";
import { FORGE_DEPLOY_ARGS, MAINNET_BROADCAST_ROOT, forgeEnv } from "../src/cli/story.js";
import { REDACTED, Secret, redact, registerUrlSecrets } from "../src/log.js";
import { refuseForgeOverrides } from "../src/mainnet_preflight.js";

const GO = { MAINNET_GO: "yes" };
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
/** Every request is recorded; any request fails like an unreachable host would. */
function failingFetch(): string[] {
  const urls: string[] = [];
  vi.stubGlobal("fetch", (url: unknown) => {
    urls.push(String(url));
    return Promise.reject(new TypeError("fetch failed"));
  });
  return urls;
}
/** Records the methods; nothing may be called at all. */
function noNetwork(): string[] {
  const calls: string[] = [];
  vi.stubGlobal("fetch", (url: unknown) => {
    calls.push(String(url));
    return Promise.reject(new Error("no network call is allowed here"));
  });
  return calls;
}
const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));

let dir: string | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});
const tmp = () => (dir = mkdtempSync(join(tmpdir(), "cg-hardening-")));

describe("H1: FOUNDRY_* and ETH_* in the shell", () => {
  it.each([["FOUNDRY_BROADCAST", "/elsewhere"], ["FOUNDRY_PROFILE", "other"], ["ETH_RPC_URL", "https://rpc.other.example/v2/abcdefgh12345678"]])(
    "demo-mainnet refuses %s before reading any file or the network, naming it but not its value",
    async (name, value) => {
      const calls = noNetwork();
      const error = await caught(main(["--run", "--env-path", "/nonexistent/.env"], { ...GO, [name]: value }));
      expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell: .*review H1.*Nothing was read or sent`));
      expect(error).not.toContain(value);
      expect(calls).toEqual([]);
    },
  );

  it("names every variable that is set, sorted, and ignores empty ones", () => {
    expect(() => refuseForgeOverrides({ ETH_FROM: "x", FOUNDRY_OUT: "y", FOUNDRY_EMPTY: " ", PATH: "/bin" })).toThrow(/^ERR_USAGE: ETH_FROM, FOUNDRY_OUT are set in this shell/);
    expect(() => refuseForgeOverrides({ PATH: "/bin", HOME: "/h", FOUNDRYX: "not a prefix match" })).not.toThrow();
  });

  it("forgeEnv on Arbitrum One drops every FOUNDRY_* and ETH_* the caller holds; test networks keep their other FOUNDRY_* settings", () => {
    const o = {
      rpc: "https://rpc.example",
      ownerKey: new Secret(`0x${"11".repeat(32)}`),
      agent: "0x2222222222222222222222222222222222222222" as Address,
      guardian: "0x3333333333333333333333333333333333333333" as Address,
      rulesFile: "/r.json",
      out: "/o.json",
      label: "A",
    };
    const shell = { PATH: "/bin", FOUNDRY_BROADCAST: "/elsewhere", FOUNDRY_SOLC: "/solc", FOUNDRY_ETH_RPC_URL: "https://shell2.example", ETH_RPC_URL: "https://shell.example", ETH_FROM: "0x1" };
    const main1 = forgeEnv({ ...o, mainnet: { teamWallet: "0x6666666666666666666666666666666666666666", ownerAddress: "0x7777777777777777777777777777777777777777" } }, shell);
    // The only FOUNDRY_* left are the two we set ourselves: the checked RPC, and (review J1) the
    // broadcast folder pinned to this repo, never the shell's "/elsewhere".
    expect(Object.keys(main1).filter((k) => k.startsWith("FOUNDRY_")).sort()).toEqual(["FOUNDRY_BROADCAST", "FOUNDRY_ETH_RPC_URL"]);
    expect(main1.FOUNDRY_BROADCAST).toBe(MAINNET_BROADCAST_ROOT);
    expect(main1.ETH_FROM).toBeUndefined();
    expect(main1.ETH_RPC_URL).toBeUndefined();
    expect(main1.FOUNDRY_ETH_RPC_URL).toBe(o.rpc); // set by us, never the shell's
    expect(main1.PATH).toBe("/bin");
    const test1 = forgeEnv(o, shell);
    expect(test1.FOUNDRY_SOLC).toBe("/solc");
    // Test networks too: forge prefers ETH_RPC_URL over FOUNDRY_ETH_RPC_URL, so a stray one in the
    // shell must never redirect the deploy away from the RPC that was checked.
    expect(test1.ETH_RPC_URL).toBeUndefined();
    expect(test1.FOUNDRY_ETH_RPC_URL).toBe(o.rpc);
  });
});

describe("H2: the RPC URL never prints and never goes on a command line", () => {
  const KEY = "PATHKEY0123456789abcdef";
  const QKEY = "QUERYKEY9876543210";
  const URL_WITH_KEYS = `https://arb.provider.example/v2/${KEY}?apikey=${QKEY}`;

  it("registerUrlSecrets redacts the URL and the key in its path, query and user info", () => {
    registerUrlSecrets(URL_WITH_KEYS);
    registerUrlSecrets("https://user1234:pass5678abcd@node.example/rpc");
    const text = redact(`HTTP request failed. URL: ${URL_WITH_KEYS} / path /v2/${KEY} / key ${KEY} / q ${QKEY} / pass5678abcd`);
    for (const s of [KEY, QKEY, "pass5678abcd"]) expect(text).not.toContain(s);
    expect(text).toContain(REDACTED);
  });

  it("demo-mainnet: an unreachable RPC with a key in its URL fails without printing the key", async () => {
    const urls = failingFetch();
    const d = tmp();
    const url = `https://arb2.provider.example/v2/DEMOKEY0123456789xyz?apikey=DEMOQ0123456789`;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = await caught(main(["--env-path", envFile(d), "--rpc", url], GO, undefined, join(d, "none"), vi.fn(), [join(d, "no-record.json")]));
    expect(urls.length).toBeGreaterThan(0); // the request really used the URL
    expect(error).not.toMatch(/DEMOKEY0123456789xyz|DEMOQ0123456789/);
  });

  it("pause-mainnet: the same, for the guardian's run", async () => {
    failingFetch();
    const d = tmp();
    const url = "https://arb3.provider.example/v2/PAUSEKEY0123456789xy";
    const error = await caught(pauseMain(["--guard", "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC", "--env-path", envFile(d), "--rpc", url], GO, undefined, join(d, "none"), vi.fn()));
    expect(error).not.toContain("PAUSEKEY0123456789xy");
  });

  it("verify-mainnet: the same, and forge gets the RPC through FOUNDRY_ETH_RPC_URL, not argv", async () => {
    const d = tmp();
    const f = join(d, "42161-A.json");
    writeFileSync(f, JSON.stringify({ chainId: 42161, engine: "0x4Bd07dA8A12c448c9ECDC3FbB525D94cFF0EeB0d", guard: "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC", venue: "0xb6CF3b2ab26214D95D860cFEc0E85Ff8AFC91360", token: "0x15346167db7995373830Df3A762edC4D0F9F2F15" }));
    const url = "https://arb4.provider.example/v2/VERIFYKEY0123456789x";
    vi.stubGlobal("fetch", (_u: unknown, init?: { body?: string }) => {
      const req = JSON.parse(init?.body ?? "{}") as { id: number };
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: "0xa4b1" })));
    });
    const out: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    const run = vi.fn((_args: string[], _env: NodeJS.ProcessEnv) => ({ status: 1, stdout: `Error: request to ${url} failed`, stderr: "" }));
    // A non-empty stray ETH_RPC_URL is now refused before anything runs (review J4, tested in
    // mainnet_j_fixes.test.ts); an empty one passes that check and must still never reach forge.
    await verifyMain(["--rpc", url, "--env-path", join(d, "missing.env")], { ETH_RPC_URL: "" }, [f], run, join(d, "home"));
    expect(run).toHaveBeenCalled();
    for (const [args, env] of run.mock.calls) {
      expect(args).not.toContain("--rpc-url");
      expect(args.join(" ")).not.toContain("VERIFYKEY0123456789x");
      expect(env.FOUNDRY_ETH_RPC_URL).toBe(url);
      expect(env.ETH_RPC_URL).toBeUndefined();
    }
    expect(out.join("\n")).not.toContain("VERIFYKEY0123456789x"); // forge's own output is redacted too
  });

  it("forge deploy arguments carry no RPC URL and no key", () => {
    expect(FORGE_DEPLOY_ARGS).toEqual(["script", "script/Deploy.s.sol", "--broadcast", "--slow"]);
  });
});

describe("H4: the checks-only run sees a leftover record too", () => {
  it("refuses before the network, the same as --run, instead of reporting every check passed", async () => {
    const calls = noNetwork();
    const d = tmp();
    const rec = join(d, "42161-A.json");
    writeFileSync(rec, "{}");
    const error = await caught(main(["--env-path", envFile(d), "--rpc", "https://rpc.example"], GO, undefined, join(d, "none"), vi.fn(), [rec]));
    expect(error).toMatch(/^ERR_USAGE: .*42161-A\.json already exist: there is an Arbitrum One record.*Nothing was sent/);
    expect(error).not.toMatch(/every check passed/);
    expect(calls).toEqual([]);
  });
});

describe("H5: a run that stops after deploying prints the pause command", () => {
  const A = "0x1111111111111111111111111111111111111111" as Address;
  const B = "0x2222222222222222222222222222222222222222" as Address;

  it("prints pause-mainnet for every guard deployed so far, then rethrows the same error", async () => {
    const errs: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void errs.push(a.join(" ")));
    const deployed: Address[] = [];
    const boom = new Error("RPC went away after guard A");
    await expect(withPauseHint(() => deployed, () => {
      deployed.push(A);
      return Promise.reject(boom);
    })).rejects.toBe(boom);
    expect(errs.join("\n")).toContain(pauseCommand([A]));
    expect(pauseCommand([A, B])).toBe(`MAINNET_GO=yes make pause-mainnet ARGS='--guard ${A} --guard ${B}'`);
  });

  it("prints nothing when no guard was deployed, and passes a result through", async () => {
    const errs: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void errs.push(a.join(" ")));
    await expect(withPauseHint(() => [], () => Promise.reject(new Error("before any deploy")))).rejects.toThrow("before any deploy");
    expect(errs).toEqual([]);
    await expect(withPauseHint(() => [A], () => Promise.resolve(7))).resolves.toBe(7);
    expect(errs).toEqual([]);
  });
});
