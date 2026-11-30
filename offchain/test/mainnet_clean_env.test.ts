// SPDX-License-Identifier: MIT
// Review of T7 (e975692), finding Q1, option B (owner-approved): forge starts from a clean
// environment on the Arbitrum One path and in verify-mainnet, MESC is disabled everywhere, and
// MESC_* plus the proxy and CA variables are refused while set. Offline only: the "network" is a
// stubbed fetch that answers reads and throws on any send, forge is never started (stub spawn or
// stub runner), and nothing is ever sent.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main } from "../src/cli/demo_mainnet.js";
import { MAINNET_BROADCAST_ROOT, forgeEnv } from "../src/cli/story.js";
import { main as verifyMain } from "../src/cli/verify_mainnet.js";
import { FORGE_ENV_ALLOW, FORGE_ENV_FIXED, cleanForgeEnv, isAllowedForgeEnv } from "../src/forge_env.js";
import { Secret } from "../src/log.js";
import { isRefusedShellVar } from "../src/mainnet_preflight.js";

const GO = { MAINNET_GO: "yes" };
const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;
const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "cg-q-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function noNetwork(): string[] {
  const calls: string[] = [];
  vi.stubGlobal("fetch", (url: unknown) => {
    calls.push(String(url));
    return Promise.reject(new Error("no network call is allowed here"));
  });
  return calls;
}
function chainIdOnly(): void {
  vi.stubGlobal("fetch", (_u: unknown, init?: { body?: string }) => {
    const req = JSON.parse(init?.body ?? "{}") as { id: number; method: string };
    if (req.method === "eth_sendRawTransaction" || req.method === "eth_sendTransaction") throw new Error("nothing may be sent");
    return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: "0xa4b1" })));
  });
}

/** A shell full of things that must never reach forge on the clean paths, plus a few allowed ones. */
const POLLUTED: NodeJS.ProcessEnv = {
  PATH: "/usr/bin", HOME: "/home/op", TMPDIR: "/tmp", LANG: "C.UTF-8",
  foundry_profile: "x", FOUNDRY_ETH_RPC_URL: "https://shadow.example", Foundry_Broadcast: "/elsewhere",
  MESC_PATH: "/tmp/mesc.json", mesc_env: "x", MESC_MODE: "ENABLED",
  XDG_DATA_HOME: "/tmp/evil-solc", XDG_CONFIG_HOME: "/tmp/cfg",
  HTTPS_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9", SSL_CERT_FILE: "/tmp/ca.pem",
  ETHERSCAN_API_KEY: "shell-placeholder", eth_rpc_url: "https://stray.example", CHAIN: "1", VERIFIER_URL: "https://v.example",
  RUST_LOG: "trace", LD_PRELOAD: "/tmp/x.so", NODE_OPTIONS: "--require x", SOMETHING_NEW: "y", CI: "",
};
const ALLOWED_IN_POLLUTED = ["PATH", "HOME", "TMPDIR", "LANG"];

describe("Q1: the allow-list", () => {
  it("lists exactly what forge needs, and nothing that steers it", () => {
    expect(FORGE_ENV_ALLOW).toEqual(["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT"]);
    expect(FORGE_ENV_FIXED).toEqual({ MESC_MODE: "DISABLED" });
    for (const k of ["XDG_DATA_HOME", "HTTPS_PROXY", "SSL_CERT_FILE", "MESC_PATH", "FOUNDRY_PROFILE", "ETH_RPC_URL", "LD_PRELOAD", "NODE_OPTIONS", "CI"]) {
      expect(isAllowedForgeEnv(k), k).toBe(false);
    }
  });

  it("cleanForgeEnv keeps only allowed shell names, then ours, then MESC_MODE=DISABLED; each of ours exactly once", () => {
    const env = cleanForgeEnv(POLLUTED, { FOUNDRY_ETH_RPC_URL: "https://checked.example", OWNER_ADDRESS: A });
    expect(Object.keys(env).sort()).toEqual([...ALLOWED_IN_POLLUTED, "FOUNDRY_ETH_RPC_URL", "MESC_MODE", "OWNER_ADDRESS"].sort());
    expect(env.FOUNDRY_ETH_RPC_URL).toBe("https://checked.example"); // ours, never the shell's shadow copy
    expect(env.MESC_MODE).toBe("DISABLED"); // never the shell's ENABLED
    expect(env.HOME).toBe("/home/op");
  });

  it("matches allowed names in any case, as Windows reports them (Path, SystemRoot, PathExt, UserProfile)", () => {
    const env = cleanForgeEnv({ Path: "C:\\bin", SystemRoot: "C:\\Windows", PathExt: ".EXE", UserProfile: "C:\\Users\\op", Unknown: "z" }, {});
    expect(Object.keys(env).sort()).toEqual(["MESC_MODE", "Path", "PathExt", "SystemRoot", "UserProfile"].sort());
  });

  it("a shell copy of one of ours in another case is removed, so ours is the only one", () => {
    const env = cleanForgeEnv({ PATH: "/bin", path: "/evil", Home: "/h" }, { PATH: "/ours" });
    expect(Object.keys(env).filter((k) => k.toUpperCase() === "PATH")).toEqual(["PATH"]);
    expect(env.PATH).toBe("/ours");
    expect(env.Home).toBe("/h");
  });
});

describe("Q1: demo-mainnet's forge environment on Arbitrum One is clean", () => {
  const opts = {
    rpc: "https://checked.example",
    ownerKey: new Secret(`0x${"11".repeat(32)}`),
    agent: A,
    guardian: B,
    rulesFile: "/r.json",
    out: "/o.json",
    label: "A",
    mainnet: { teamWallet: "0x6666666666666666666666666666666666666666" as Address, ownerAddress: "0x7777777777777777777777777777777777777777" as Address },
  };

  it("holds the allowed shell names, exactly our variables and MESC_MODE=DISABLED, nothing else", () => {
    const env = forgeEnv(opts, POLLUTED);
    expect(Object.keys(env).sort()).toEqual([
      ...ALLOWED_IN_POLLUTED,
      "AGENT_ADDRESS", "DEPLOYMENT_OUT", "FOUNDRY_BROADCAST", "FOUNDRY_ETH_RPC_URL", "GUARDIAN_ADDRESS", "MAINNET_GO",
      "MESC_MODE", "OWNER_ADDRESS", "OWNER_PRIVATE_KEY", "RULES_FILE", "TEAM_WALLET",
    ].sort());
    expect(env.FOUNDRY_ETH_RPC_URL).toBe("https://checked.example");
    expect(env.FOUNDRY_BROADCAST).toBe(MAINNET_BROADCAST_ROOT);
    expect(env.MAINNET_GO).toBe("yes");
    expect(env.MESC_MODE).toBe("DISABLED");
  });

  it("test networks keep the caller's environment as before, plus MESC_MODE=DISABLED in place of any shell copy", () => {
    const { mainnet: _m, ...test } = opts;
    const env = forgeEnv(test, { PATH: "/bin", FOUNDRY_SOLC: "/solc", mesc_mode: "ENABLED", MESC_PATH: "/tmp/m.json" });
    expect(env.FOUNDRY_SOLC).toBe("/solc"); // unchanged behaviour on test networks
    expect(env.MESC_PATH).toBe("/tmp/m.json"); // kept, but MESC is off:
    expect(Object.keys(env).filter((k) => k.toUpperCase() === "MESC_MODE")).toEqual(["MESC_MODE"]);
    expect(env.MESC_MODE).toBe("DISABLED");
    expect(env.MAINNET_GO).toBeUndefined();
  });
});

describe("Q1: verify-mainnet's forge environment is clean", () => {
  const run = async (shell: NodeJS.ProcessEnv) => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    chainIdOnly();
    const d = tmp();
    const f = join(d, "42161-A.json");
    writeFileSync(f, JSON.stringify({ chainId: 42161, engine: A, guard: A, venue: B, token: B }));
    const runner = vi.fn((_args: string[], _env: NodeJS.ProcessEnv) => ({ status: 0, stdout: "", stderr: "" }));
    await verifyMain(["--rpc", "https://checked.example", "--env-path", join(d, "missing.env")], shell, [f], runner, join(d, "home"));
    expect(runner).toHaveBeenCalled();
    return runner.mock.calls.map(([, env]) => env);
  };
  // The shell may only hold empty values of refused names (empty ones pass the refusal, as before).
  const shell = { PATH: "/usr/bin", HOME: "/home/op", MESC_PATH: "", HTTPS_PROXY: "", XDG_DATA_HOME: "/tmp/evil-solc", RUST_LOG: "trace", SOMETHING_NEW: "y", ETHERSCAN_API_KEY: "shell-placeholder" };

  it("Sourcify: allowed shell names, our FOUNDRY_ETH_RPC_URL and MESC_MODE=DISABLED, nothing else", async () => {
    for (const env of await run(shell)) {
      expect(Object.keys(env).sort()).toEqual(["FOUNDRY_ETH_RPC_URL", "HOME", "MESC_MODE", "PATH"]);
      expect(env.FOUNDRY_ETH_RPC_URL).toBe("https://checked.example");
    }
  });

  it("Arbiscan: the explorer key comes only from ARBISCAN_API_KEY, once", async () => {
    for (const env of await run({ ...shell, ARBISCAN_API_KEY: "placeholder-not-a-real-key" })) {
      expect(Object.keys(env).sort()).toEqual(["ETHERSCAN_API_KEY", "FOUNDRY_ETH_RPC_URL", "HOME", "MESC_MODE", "PATH"]);
      expect(env.ETHERSCAN_API_KEY).toBe("placeholder-not-a-real-key");
    }
  });
});

describe("Q1: MESC_* and proxy/CA variables are refused while set", () => {
  it("isRefusedShellVar covers MESC_* and the six proxy/CA names in any case, and still every forge override", () => {
    for (const k of ["MESC_PATH", "mesc_mode", "Mesc_Env", "HTTP_PROXY", "https_proxy", "ALL_PROXY", "no_proxy", "SSL_CERT_FILE", "ssl_cert_dir", "foundry_profile", "CHAIN"]) {
      expect(isRefusedShellVar(k), k).toBe(true);
    }
    for (const k of ["PATH", "HOME", "PROXY", "MESCALINE", "SSL_CERT", "XDG_DATA_HOME"]) expect(isRefusedShellVar(k), k).toBe(false);
  });

  it.each(["MESC_PATH", "mesc_mode", "HTTPS_PROXY", "ssl_cert_file"])("demo-mainnet refuses %s before any file or network read, never printing its value", async (name) => {
    const calls = noNetwork();
    const rec = tmp();
    const error = await caught(main(["--env-path", "/nonexistent/.env"], { ...GO, [name]: "SECRETVALUE0123456789" }, undefined, join(rec, "none"), vi.fn(), [join(rec, "42161-A.json")], join(rec, "42161-run.lock"), tmp()));
    expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell: .*review H1, L1, Q1.*Nothing was read or sent$`));
    expect(error).not.toContain("SECRETVALUE0123456789");
    expect(calls).toEqual([]);
  });

  it.each(["MESC_PATH", "HTTPS_PROXY", "ssl_cert_dir"])("verify-mainnet refuses %s before any file or network read", async (name) => {
    const calls = noNetwork();
    const runner = vi.fn();
    const error = await caught(verifyMain([], { [name]: "SECRETVALUE0123456789" }, ["/nonexistent/42161-A.json"], runner, tmp()));
    expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell`));
    expect(error).not.toContain("SECRETVALUE0123456789");
    expect(runner).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});
