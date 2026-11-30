// SPDX-License-Identifier: MIT
// Review of T8 (233b527), findings S1 and S3. Offline only: the "network" is a stubbed fetch that
// answers reads and throws on any send, forge is never started (stub runner), nothing is sent.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main as verifyMain } from "../src/cli/verify_mainnet.js";
import { verifySepoliaEnv } from "../src/cli/verify_sepolia.js";
import { Secret } from "../src/log.js";

const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;
const caught = async (p: Promise<unknown>) => p.then(() => "no error", (e: unknown) => errorText(e));

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "cg-s-"));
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
/** A contracts/.env stand-in holding what the T8 reviewer planted (a redirect for the explorer key). */
function plantedDotenv(): string {
  const p = join(tmp(), ".env");
  writeFileSync(p, 'FOUNDRY_ETHERSCAN={arbitrum={key="${ETHERSCAN_API_KEY}",url="http://127.0.0.1:18547/api",chain=42161}}\n');
  return p;
}

describe("S1: verify-mainnet refuses contracts/.env, as demo-mainnet does (MR1)", () => {
  it("refuses while it exists, before any deployment file or the network is read, and never runs forge", async () => {
    const calls = noNetwork();
    const run = vi.fn();
    // The deployment file does not exist: without the refusal this would be "not found".
    const error = await caught(verifyMain([], {}, ["/nonexistent/42161-A.json"], run, tmp(), plantedDotenv()));
    expect(error).toMatch(/^ERR_ENV_FILE: contracts\/\.env exists\. forge reads it by itself/);
    expect(run).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("with no contracts/.env, it gets past the check and verifies (stub runner)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    chainIdOnly();
    const d = tmp();
    const f = join(d, "42161-A.json");
    writeFileSync(f, JSON.stringify({ chainId: 42161, engine: A, guard: A, venue: B, token: B }));
    const run = vi.fn((_args: string[], _env: NodeJS.ProcessEnv) => ({ status: 0, stdout: "", stderr: "" }));
    const code = await verifyMain(["--rpc", "https://checked.example", "--env-path", join(d, "missing.env")], { PATH: "/bin" }, [f], run, join(d, "home"), join(d, "no-such.env"));
    expect(code).toBe(0);
    expect(run).toHaveBeenCalled();
  });

  it("keeps the order: CI first, then the shell variables, then the global foundry.toml, then contracts/.env", async () => {
    noNetwork();
    const dotenv = plantedDotenv();
    const home = tmp();
    mkdirSync(join(home, ".foundry"));
    writeFileSync(join(home, ".foundry", "foundry.toml"), "");
    expect(await caught(verifyMain([], { CI: "true", MESC_PATH: "x" }, ["/x"], vi.fn(), home, dotenv))).toMatch(/^ERR_MAINNET_REFUSED/);
    expect(await caught(verifyMain([], { MESC_PATH: "x" }, ["/x"], vi.fn(), home, dotenv))).toMatch(/^ERR_USAGE: MESC_PATH is set in this shell/);
    expect(await caught(verifyMain([], {}, ["/x"], vi.fn(), home, dotenv))).toMatch(/^ERR_USAGE: ~\/\.foundry\/foundry\.toml exists/);
    expect(await caught(verifyMain([], {}, ["/x"], vi.fn(), tmp(), dotenv))).toMatch(/^ERR_ENV_FILE: contracts\/\.env exists/);
  });
});

describe("S3: verify-sepolia disables MESC too; otherwise its environment is unchanged", () => {
  it("sets MESC_MODE=DISABLED, replacing a shell copy in any case", () => {
    const env = verifySepoliaEnv({ PATH: "/bin", mesc_mode: "ENABLED", MESC_PATH: "/tmp/m.json" }, undefined);
    expect(Object.keys(env).filter((k) => k.toUpperCase() === "MESC_MODE")).toEqual(["MESC_MODE"]);
    expect(env.MESC_MODE).toBe("DISABLED");
  });

  it("keeps the caller's other variables (a test network), drops a shell explorer key and sets ours only when given", () => {
    const shell = { PATH: "/bin", FOUNDRY_SOLC: "/solc", ETHERSCAN_API_KEY: "shell-placeholder" };
    const without = verifySepoliaEnv(shell, undefined);
    expect(without.PATH).toBe("/bin");
    expect(without.FOUNDRY_SOLC).toBe("/solc");
    expect(without.ETHERSCAN_API_KEY).toBeUndefined();
    const withKey = verifySepoliaEnv(shell, new Secret("placeholder-not-a-real-key"));
    expect(withKey.ETHERSCAN_API_KEY).toBe("placeholder-not-a-real-key");
    expect(shell.ETHERSCAN_API_KEY).toBe("shell-placeholder"); // the caller's object is not changed
  });
});
