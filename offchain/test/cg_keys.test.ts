// cg-keys: mainnet refused, overwrite rules, no secret in any output,
// .env at mode 600, atomic all-or-nothing writes. Every key is made at run time in a temp folder;
// no key-shaped value is committed.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { privateKeyToAddress } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_SERVER_KEYS_LINE, ROLES, main } from "../src/cli/cg_keys.js";
import { errorText } from "../src/cli/common.js";
import { envValue } from "../src/envfile.js";

const OFFCHAIN = fileURLToPath(new URL("../", import.meta.url));
const EXAMPLE = fileURLToPath(new URL("../../.env.example", import.meta.url));
const ANY_KEY = /(?:0x)?[0-9a-fA-F]{64}/;

let dir: string;
let envPath: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cg-keys-"));
  envPath = join(dir, ".env");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function capture(): string[] {
  const out: string[] = [];
  for (const m of ["log", "error", "warn", "info"] as const) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      out.push(args.map(String).join(" "));
    });
  }
  return out;
}

/** Run main() in-process like runCli does; returns exit code and every console line. */
function run(argv: string[], env: NodeJS.ProcessEnv = {}): { code: number; out: string[] } {
  const out = capture();
  let code: number;
  try {
    code = main(argv, { envPath, examplePath: EXAMPLE, env });
  } catch (err) {
    console.error(errorText(err));
    code = 1;
  }
  vi.restoreAllMocks();
  return { code, out };
}

function keys(content: string): Record<string, string | undefined> {
  return Object.fromEntries(Object.values(ROLES).map(({ keyName }) => [keyName, envValue(content, keyName)]));
}

function tempFiles(): string[] {
  return readdirSync(dir).filter((f) => f.startsWith(".env.tmp-"));
}

describe("network guard", () => {
  it.each(["mainnet", "arbitrum-one", "arbitrum", "42161", "ethereum", "1", "nova", "Arbitrum-Mainnet"])(
    "refuses --network %s with ERR_MAINNET_REFUSED and writes nothing",
    (net) => {
      const { code, out } = run(["--network", net]);
      expect(code).toBe(1);
      expect(out.join("\n")).toMatch(/^ERR_MAINNET_REFUSED: /m);
      expect(existsSync(envPath)).toBe(false);
    },
  );

  it("refuses CG_NETWORK=mainnet from the shell even when --network is a test network", () => {
    const { code, out } = run(["--network", "arbitrum-sepolia"], { CG_NETWORK: "mainnet" });
    expect(code).toBe(1);
    expect(out.join("\n")).toContain("ERR_MAINNET_REFUSED");
    expect(existsSync(envPath)).toBe(false);
  });

  it("refuses when the .env file itself says CG_NETWORK=arbitrum-one and leaves the file unchanged", () => {
    const before = "CG_NETWORK=arbitrum-one\nOTHER=1\n";
    writeFileSync(envPath, before);
    const { code, out } = run([]);
    expect(code).toBe(1);
    expect(out.join("\n")).toContain("ERR_MAINNET_REFUSED");
    expect(readFileSync(envPath, "utf8")).toBe(before);
  });

  it("refuses an unknown network with ERR_NETWORK_UNKNOWN", () => {
    const { code, out } = run(["--network", "goerli"]);
    expect(code).toBe(1);
    expect(out.join("\n")).toMatch(/^ERR_NETWORK_UNKNOWN: /m);
    expect(existsSync(envPath)).toBe(false);
  });
});

describe("key generation", () => {
  it("creates .env from .env.example with three keys whose printed addresses match", () => {
    const { code, out } = run([]);
    expect(code).toBe(0);
    const content = readFileSync(envPath, "utf8");
    expect(content).toContain("USE_STYLUS_ENGINE=false"); // template kept
    expect(envValue(content, "CG_NETWORK")).toBe("arbitrum-sepolia");
    for (const { keyName, addressName } of Object.values(ROLES)) {
      const key = envValue(content, keyName);
      expect(key).toMatch(/^0x[0-9a-f]{64}$/);
      const address = privateKeyToAddress(key as `0x${string}`);
      expect(envValue(content, addressName)).toBe(address);
      expect(out).toContain(`${addressName}=${address}`);
    }
    expect(out).toContain(NO_SERVER_KEYS_LINE);
  });

  it("writes .env at mode 600, even over an existing 644 file and with umask 000", () => {
    writeFileSync(envPath, "OTHER=1\n");
    chmodSync(envPath, 0o644);
    const old = process.umask(0);
    try {
      expect(run(["--network", "anvil"]).code).toBe(0);
    } finally {
      process.umask(old);
    }
    expect(statSync(envPath).mode & 0o777).toBe(0o600);
    expect(envValue(readFileSync(envPath, "utf8"), "CG_NETWORK")).toBe("anvil");
  });

  it("keeps every other line and comment of an existing .env", () => {
    writeFileSync(envPath, "# my notes\nARBISCAN_API_KEY=abc # mine\nAGENT_PRIVATE_KEY= # filled by cg-keys\n");
    expect(run(["--role", "agent"]).code).toBe(0);
    const content = readFileSync(envPath, "utf8");
    expect(content).toMatch(/^# my notes$/m);
    expect(content).toMatch(/^ARBISCAN_API_KEY=abc # mine$/m);
    expect(content).toMatch(/^AGENT_PRIVATE_KEY=0x[0-9a-f]{64} # filled by cg-keys$/m);
    expect(envValue(content, "OWNER_PRIVATE_KEY")).toBeUndefined();
  });

  it("never prints a key (in-process: stdout and stderr)", () => {
    const { code, out } = run([]);
    expect(code).toBe(0);
    const text = out.join("\n");
    for (const key of Object.values(keys(readFileSync(envPath, "utf8")))) {
      expect(key).toBeDefined();
      expect(text).not.toContain(key);
      expect(text.toLowerCase()).not.toContain((key ?? "").slice(2).toLowerCase());
    }
    expect(text).not.toMatch(ANY_KEY);
  });

  it("never prints a key (real CLI process, success and refusal)", () => {
    const cli = (args: string[]) =>
      spawnSync(process.execPath, ["--import", "tsx", "src/cli/cg_keys.ts", "--env-path", envPath, ...args], {
        cwd: OFFCHAIN,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "" },
      });
    const first = cli([]);
    expect(first.status).toBe(0);
    const again = cli(["--force"]); // owner key exists: refused
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("ERR_OWNER_FORCE_REFUSED");
    const content = readFileSync(envPath, "utf8");
    for (const stream of [first.stdout, first.stderr, again.stdout, again.stderr]) {
      expect(stream).not.toMatch(ANY_KEY);
      for (const key of Object.values(keys(content))) expect(stream).not.toContain((key ?? "").slice(2));
    }
    expect(first.stdout).toMatch(/^OWNER_ADDRESS=0x[0-9a-fA-F]{40}$/m);
  });
});

describe("overwrite rules", () => {
  it("refuses to overwrite an existing key without --force (ERR_KEY_EXISTS), file byte for byte unchanged", () => {
    expect(run(["--role", "agent"]).code).toBe(0);
    const before = readFileSync(envPath, "utf8");
    const { code, out } = run(["--role", "agent"]);
    expect(code).toBe(1);
    expect(out.join("\n")).toMatch(/^ERR_KEY_EXISTS: AGENT_PRIVATE_KEY/m);
    expect(readFileSync(envPath, "utf8")).toBe(before);
  });

  it("refuses --force alone for the owner key (ERR_OWNER_FORCE_REFUSED), nothing written for any role", () => {
    expect(run([]).code).toBe(0);
    const before = readFileSync(envPath, "utf8");
    for (const args of [["--force"], ["--role", "owner", "--force"]]) {
      const { code, out } = run(args);
      expect(code).toBe(1);
      expect(out.join("\n")).toMatch(/^ERR_OWNER_FORCE_REFUSED: /m);
      expect(readFileSync(envPath, "utf8")).toBe(before);
    }
    expect(tempFiles()).toEqual([]);
  });

  it("refuses --replace-owner-key without --force", () => {
    expect(run([]).code).toBe(0);
    const before = readFileSync(envPath, "utf8");
    const { code, out } = run(["--role", "owner", "--replace-owner-key"]);
    expect(code).toBe(1);
    expect(out.join("\n")).toMatch(/^ERR_USAGE: --replace-owner-key needs --force/m);
    expect(readFileSync(envPath, "utf8")).toBe(before);
  });

  it("--force replaces the agent key only; the owner key is untouched", () => {
    expect(run([]).code).toBe(0);
    const before = keys(readFileSync(envPath, "utf8"));
    expect(run(["--role", "agent", "--force"]).code).toBe(0);
    const after = keys(readFileSync(envPath, "utf8"));
    expect(after.AGENT_PRIVATE_KEY).not.toBe(before.AGENT_PRIVATE_KEY);
    expect(after.OWNER_PRIVATE_KEY).toBe(before.OWNER_PRIVATE_KEY);
    expect(after.GUARDIAN_PRIVATE_KEY).toBe(before.GUARDIAN_PRIVATE_KEY);
  });

  it("--force --replace-owner-key replaces the owner key and says so", () => {
    expect(run([]).code).toBe(0);
    const before = keys(readFileSync(envPath, "utf8"));
    const { code, out } = run(["--role", "owner", "--force", "--replace-owner-key"]);
    expect(code).toBe(0);
    expect(keys(readFileSync(envPath, "utf8")).OWNER_PRIVATE_KEY).not.toBe(before.OWNER_PRIVATE_KEY);
    expect(out.join("\n")).toContain("The previous owner key was replaced");
  });
});

describe("file safety and usage", () => {
  it("refuses a symlinked .env before making a key, and writes nothing through the link", () => {
    const real = join(dir, "real.env");
    writeFileSync(real, "OTHER=1\n");
    symlinkSync(real, envPath);
    const { code, out } = run([]);
    expect(code).toBe(1);
    expect(out.join("\n")).toMatch(/^ERR_ENV_FILE: .*symbolic link/m);
    expect(readFileSync(real, "utf8")).toBe("OTHER=1\n");
  });

  it.each([[["--network", "anvil", "--network", "anvil"]], [["--bogus"]], [["positional"]], [["--role", "admin"]]])(
    "refuses bad usage %j with ERR_USAGE",
    (args) => {
      const { code, out } = run(args);
      expect(code).toBe(1);
      expect(out.join("\n")).toMatch(/^ERR_USAGE: /m);
      expect(existsSync(envPath)).toBe(false);
    },
  );
});
