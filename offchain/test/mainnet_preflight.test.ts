// demo-mainnet preflight (Q4, Q13, Q4b): never in CI, MAINNET_GO=yes, three
// distinct role addresses from .env, keys that belong to them, and a team wallet that is none of the
// demo keys. Keys are made at run time; nothing touches a network.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { MAINNET_BROADCAST_DIR, type MainnetRun, type MainnetRunContext, main, mainnetFile, mainnetRecordPaths } from "../src/cli/demo_mainnet.js";
import { mainnetPreflight, refuseForgeDotenv, refuseOpenEnvFile } from "../src/mainnet_preflight.js";
import { DEFAULT_RULES_FILE } from "../src/sdk/rules.js";

const GO = { MAINNET_GO: "yes" };

function account() {
  const key = generatePrivateKey();
  return { key, address: privateKeyToAddress(key) };
}

function envText(overrides: Record<string, string> = {}) {
  const [o, a, g, t] = [account(), account(), account(), account()];
  const values: Record<string, string> = {
    OWNER_ADDRESS: o.address,
    OWNER_PRIVATE_KEY: o.key,
    AGENT_ADDRESS: a.address,
    AGENT_PRIVATE_KEY: a.key,
    GUARDIAN_ADDRESS: g.address,
    GUARDIAN_PRIVATE_KEY: g.key,
    TEAM_WALLET: t.address,
    ...overrides,
  };
  return { text: Object.entries(values).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", values, o, a, g };
}

describe("mainnetPreflight", () => {
  it("passes with three distinct keys and a separate team wallet", () => {
    const { text, values } = envText();
    const plan = mainnetPreflight(text, GO);
    expect(plan.owner).toBe(values.OWNER_ADDRESS);
    expect(plan.teamWallet).toBe(values.TEAM_WALLET);
  });

  it("ignores MAINNET_GO=yes in the .env file: the go must come from the shell for this run (review R7)", () => {
    const { values } = envText();
    const text = ["MAINNET_GO=yes", "OWNER_ADDRESS", "AGENT_ADDRESS", "GUARDIAN_ADDRESS", "TEAM_WALLET"]
      .map((k) => (k.includes("=") ? k : `${k}=${values[k]}`))
      .join("\n");
    expect(() => mainnetPreflight(text, {})).toThrow(/^ERR_MAINNET_REFUSED: MAINNET_GO=yes is required/);
    expect(mainnetPreflight(text, GO).agent).toBe(values.AGENT_ADDRESS); // addresses without private keys are fine
  });

  it.each(["true", "1"])("refuses in CI (CI=%s) even with MAINNET_GO=yes", (ci) => {
    expect(() => mainnetPreflight(envText().text, { ...GO, CI: ci })).toThrow(/^ERR_MAINNET_REFUSED: CI never runs mainnet/);
  });

  it.each([{}, { MAINNET_GO: "YES" }, { MAINNET_GO: "true" }])("refuses without exactly MAINNET_GO=yes (%j)", (shell) => {
    expect(() => mainnetPreflight(envText().text, shell)).toThrow(/^ERR_MAINNET_REFUSED: MAINNET_GO=yes is required/);
  });

  it.each([
    ["OWNER_ADDRESS", "AGENT_ADDRESS"],
    ["OWNER_ADDRESS", "GUARDIAN_ADDRESS"],
    ["AGENT_ADDRESS", "GUARDIAN_ADDRESS"],
  ])("refuses when %s and %s are the same (any letter case)", (first, second) => {
    const shared = account();
    const keyOf = (n: string) => n.replace("ADDRESS", "PRIVATE_KEY");
    const { text } = envText({
      [first]: shared.address,
      [keyOf(first)]: shared.key,
      [second]: shared.address.toLowerCase(),
      [keyOf(second)]: shared.key,
    });
    expect(() => mainnetPreflight(text, GO)).toThrow(new RegExp(`^ERR_ROLES_NOT_DISTINCT: ${first} and ${second} are the same`));
  });

  it("refuses a missing or zero role address", () => {
    const { text } = envText({ GUARDIAN_ADDRESS: "" });
    expect(() => mainnetPreflight(text, GO)).toThrow(/^ERR_ROLES_NOT_DISTINCT: GUARDIAN_ADDRESS is not set/);
    const zero = envText({ AGENT_ADDRESS: `0x${"0".repeat(40)}`, AGENT_PRIVATE_KEY: "" }).text;
    expect(() => mainnetPreflight(zero, GO)).toThrow(/AGENT_ADDRESS in \.env is the zero address/);
  });

  it("refuses a private key that does not belong to its address, without showing the key", () => {
    const other = account();
    const { text } = envText({ AGENT_PRIVATE_KEY: other.key });
    let message = "";
    try {
      mainnetPreflight(text, GO);
    } catch (err) {
      message = String(err);
    }
    expect(message).toMatch(/ERR_ENV_FILE: AGENT_PRIVATE_KEY in \.env does not belong to AGENT_ADDRESS/);
    expect(message).not.toContain(other.key.slice(2));
  });

  it("refuses when TEAM_WALLET is unset", () => {
    expect(() => mainnetPreflight(envText({ TEAM_WALLET: "" }).text, GO)).toThrow(/^ERR_TEAM_WALLET: TEAM_WALLET is not set/);
  });

  it.each(["OWNER_ADDRESS", "AGENT_ADDRESS", "GUARDIAN_ADDRESS"])("refuses when TEAM_WALLET equals %s", (name) => {
    const base = envText();
    const text = base.text.replace(`TEAM_WALLET=${base.values.TEAM_WALLET}`, `TEAM_WALLET=${(base.values[name] ?? "").toLowerCase()}`);
    expect(() => mainnetPreflight(text, GO)).toThrow(new RegExp(`^ERR_TEAM_WALLET: TEAM_WALLET equals ${name}`));
  });
});

describe("contracts/.env and the .env file mode (runbook review MR1, MR6)", () => {
  it("refuses while contracts/.env exists, whatever it holds", () => {
    // Review W2: the hook is now lstat-shaped (returns when the path is there, throws ENOENT when not).
    const there = () => undefined;
    const notThere = () => {
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    };
    expect(() => refuseForgeDotenv("/x/contracts/.env", "deploy", there)).toThrow(/^ERR_ENV_FILE: contracts\/\.env exists\. forge reads it by itself/);
    expect(() => refuseForgeDotenv("/x/contracts/.env", "deploy", notThere)).not.toThrow();
  });

  it.each([0o644, 0o640, 0o604, 0o660, 0o666, 0o700 | 0o004])("refuses a .env with group or other bits (mode %o)", (mode) => {
    expect(() => refuseOpenEnvFile(0o100000 | mode, "/x/.env", "linux")).toThrow(/^ERR_ENV_FILE: \/x\/\.env can be read or written by other users .*chmod 600/);
  });

  it.each([0o600, 0o400])("accepts an owner-only .env (mode %o)", (mode) => {
    expect(() => refuseOpenEnvFile(0o100000 | mode, "/x/.env", "linux")).not.toThrow();
  });

  it("does not check modes on Windows", () => {
    expect(() => refuseOpenEnvFile(0o100666, "C:\\x\\.env", "win32")).not.toThrow();
  });
});

describe("demo-mainnet CLI", () => {
  let dir: string | undefined;
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  });

  it("refuses in CI before looking for a .env file", async () => {
    await expect(main(["--env-path", "/nonexistent/.env"], { CI: "true", MAINNET_GO: "yes" })).rejects.toThrow(/^ERR_MAINNET_REFUSED: CI never runs mainnet/);
  });

  it("refuses while contracts/.env exists, before reading the .env", async () => {
    dir = mkdtempSync(join(tmpdir(), "cg-demo-mainnet-"));
    const forgeDotenv = join(dir, "contracts.env");
    writeFileSync(forgeDotenv, "MAINNET_GO=yes\n");
    await expect(main(["--env-path", "/nonexistent/.env"], GO, undefined, forgeDotenv)).rejects.toThrow(/^ERR_ENV_FILE: contracts\/\.env exists/);
  });

  it("refuses a .env that other users can read", async () => {
    const d = mkdtempSync(join(tmpdir(), "cg-demo-mainnet-"));
    dir = d;
    const envPath = join(d, ".env");
    writeFileSync(envPath, envText().text);
    chmodSync(envPath, 0o644);
    await expect(main(["--env-path", envPath], GO, undefined, join(d, "none"))).rejects.toThrow(/^ERR_ENV_FILE: .* can be read or written by other users/);
  });

  const block = (timestamp: number) => ({
    number: "0x10", hash: `0x${"ab".repeat(32)}`, parentHash: `0x${"cd".repeat(32)}`, timestamp: `0x${timestamp.toString(16)}`,
    nonce: "0x0", difficulty: "0x0", gasLimit: "0x1", gasUsed: "0x0", miner: `0x${"00".repeat(20)}`, extraData: "0x",
    logsBloom: `0x${"00".repeat(256)}`, transactionsRoot: `0x${"00".repeat(32)}`, stateRoot: `0x${"00".repeat(32)}`,
    receiptsRoot: `0x${"00".repeat(32)}`, sha3Uncles: `0x${"00".repeat(32)}`, size: "0x1", totalDifficulty: "0x0", uncles: [], transactions: [],
  });
  const MIDDAY = 1_794_000_000 - (1_794_000_000 % 86_400) + 43_200; // 12:00 UTC

  /** A fake Arbitrum RPC: answers reads only and records every method; anything that sends throws. */
  function fakeRpc(chainId: number, balance: (address: string) => bigint, gasPrice: bigint, timestamp: number) {
    const methods: string[] = [];
    vi.stubGlobal("fetch", (_url: unknown, init?: { body?: string }) => {
      const body = JSON.parse(init?.body ?? "{}") as { id: number; method: string; params?: unknown[] } | { id: number; method: string; params?: unknown[] }[];
      const one = (req: { id: number; method: string; params?: unknown[] }) => {
        methods.push(req.method);
        if (req.method === "eth_sendRawTransaction" || req.method === "eth_sendTransaction") throw new Error("nothing may be sent");
        const result =
          req.method === "eth_chainId" ? `0x${chainId.toString(16)}` :
          req.method === "eth_gasPrice" ? `0x${gasPrice.toString(16)}` :
          req.method === "eth_getBalance" ? `0x${balance(String((req.params ?? [])[0])).toString(16)}` :
          req.method === "eth_getBlockByNumber" ? block(timestamp) : "0x";
        return { jsonrpc: "2.0", id: req.id, result };
      };
      const out = Array.isArray(body) ? body.map(one) : one(body);
      return Promise.resolve(new Response(JSON.stringify(out)));
    });
    return methods;
  }

  /** `balance(address, values)` gets the run's own .env values, so a test can starve one role. */
  async function runWith(
    chainId: number,
    balance: (a: string, values: Record<string, string>) => bigint,
    o: { extra?: string[]; run?: MainnetRun; timestamp?: number; envOverrides?: Record<string, string> } = {},
  ) {
    const d = mkdtempSync(join(tmpdir(), "cg-demo-mainnet-"));
    dir = d;
    const envPath = join(d, ".env");
    const env = envText(o.envOverrides);
    writeFileSync(envPath, env.text, { mode: 0o600 });
    const methods = fakeRpc(chainId, (a) => balance(a, env.values), 10_000_000n, o.timestamp ?? MIDDAY);
    const out: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    let error = "";
    try {
      await main(["--env-path", envPath, "--rpc", "https://rpc.example", ...(o.extra ?? [])], GO, undefined, join(d, "none"), o.run, [join(d, "no-record.json")]);
    } catch (err) {
      error = errorText(err);
    }
    return { error, out, methods, values: env.values };
  }

  it("without --run: prints addresses only, reads chain id, balances and the block, then stops (nothing sent)", async () => {
    const run = vi.fn();
    const { error, out, methods, values } = await runWith(42161, () => 10n ** 18n, { run });
    expect(out).toContain(`OWNER_ADDRESS=${values.OWNER_ADDRESS}`);
    expect(out.join("\n")).toMatch(/Arbitrum One \(chain 42161\): read-only checks OK/);
    expect(error).toMatch(/^ERR_NOT_READY: every check passed\. To deploy guards A and B .* ARGS='--run'\. Nothing was sent\./);
    expect(run).not.toHaveBeenCalled();
    expect(methods[0]).toBe("eth_chainId");
    expect(new Set(methods)).toEqual(new Set(["eth_chainId", "eth_gasPrice", "eth_getBalance", "eth_getBlockByNumber"]));
    for (const k of ["OWNER_PRIVATE_KEY", "AGENT_PRIVATE_KEY", "GUARDIAN_PRIVATE_KEY"]) {
      expect(out.join("\n")).not.toContain((values[k] ?? "").slice(2));
    }
  });

  it.each([421614, 31337, 1])("refuses an RPC on chain %i after reading only its chain id (MR8)", async (chainId) => {
    const { error, methods } = await runWith(chainId, () => 10n ** 18n);
    expect(error).toMatch(/^ERR_USAGE: demo-mainnet needs an Arbitrum One RPC \(chain 42161\)/);
    expect(methods).toEqual(["eth_chainId"]);
  });

  it("refuses when a role key is short of ETH, naming it, after the read-only checks (MR7)", async () => {
    const { error, methods } = await runWith(42161, (a, v) => (a.toLowerCase() === (v.AGENT_ADDRESS ?? "").toLowerCase() ? 1n : 10n ** 18n));
    expect(error).toMatch(/^ERR_NEEDS_FUNDS: AGENT_ADDRESS holds 0\.000000000000000001 ETH, needs about 0\.00018 ETH .*Nothing was sent/);
    expect(error).not.toMatch(/OWNER_ADDRESS|GUARDIAN_ADDRESS/);
    expect(methods).not.toContain("eth_sendRawTransaction");
  });

  describe("--run (owner decision U15)", () => {
    it("hands the run every checked value and the three keys, only after every check passed", async () => {
      const run = vi.fn((_c: MainnetRunContext) => Promise.resolve(0));
      const { error, methods, values } = await runWith(42161, () => 10n ** 18n, { extra: ["--run"], run });
      expect(error).toBe("");
      expect(run).toHaveBeenCalledTimes(1);
      const c = run.mock.calls[0]?.[0];
      expect(c?.rpc).toBe("https://rpc.example");
      expect(c?.plan).toEqual({ owner: values.OWNER_ADDRESS, agent: values.AGENT_ADDRESS, guardian: values.GUARDIAN_ADDRESS, teamWallet: values.TEAM_WALLET });
      expect(c?.keys.owner.reveal()).toBe(values.OWNER_PRIVATE_KEY);
      expect(c?.keys.agent.reveal()).toBe(values.AGENT_PRIVATE_KEY);
      expect(c?.keys.guardian.reveal()).toBe(values.GUARDIAN_PRIVATE_KEY);
      expect(c?.rulesFile).toMatch(/demo\/rules\.json$/);
      expect(methods).not.toContain("eth_sendRawTransaction");
    });

    it("refuses when an Arbitrum One record already exists, before any network read", async () => {
      const run = vi.fn();
      const d = mkdtempSync(join(tmpdir(), "cg-demo-mainnet-rec-"));
      const rec = join(d, "42161-A.json");
      writeFileSync(rec, "{}");
      const e = mkdtempSync(join(tmpdir(), "cg-demo-mainnet-"));
      dir = e;
      writeFileSync(join(e, ".env"), envText().text, { mode: 0o600 });
      const methods = fakeRpc(42161, () => 10n ** 18n, 10_000_000n, MIDDAY);
      await expect(main(["--run", "--env-path", join(e, ".env"), "--rpc", "https://rpc.example"], GO, undefined, join(e, "none"), run, [rec])).rejects.toThrow(/^ERR_USAGE: .*42161-A\.json already exist: there is an Arbitrum One record/);
      expect(methods).toEqual([]);
      expect(run).not.toHaveBeenCalled();
      rmSync(d, { recursive: true, force: true });
    });

    it("refuses while an earlier Arbitrum One broadcast folder exists, naming --resume, before any network read (review G1)", async () => {
      const run = vi.fn();
      const d = mkdtempSync(join(tmpdir(), "cg-demo-mainnet-bc-"));
      const bc = join(d, "contracts", "broadcast", "Deploy.s.sol", "42161");
      mkdirSync(bc, { recursive: true });
      writeFileSync(join(bc, "run-latest.json"), "{}");
      const e = mkdtempSync(join(tmpdir(), "cg-demo-mainnet-"));
      dir = e;
      writeFileSync(join(e, ".env"), envText().text, { mode: 0o600 });
      const methods = fakeRpc(42161, () => 10n ** 18n, 10_000_000n, MIDDAY);
      await expect(main(["--run", "--env-path", join(e, ".env"), "--rpc", "https://rpc.example"], GO, undefined, join(e, "none"), run, [bc])).rejects.toThrow(
        /^ERR_USAGE: .*broadcast\/Deploy\.s\.sol\/42161 already exist: there is an Arbitrum One record\..*Never continue it with forge script --resume \(review G1\).*Nothing was sent/,
      );
      expect(methods).toEqual([]);
      expect(run).not.toHaveBeenCalled();
      rmSync(d, { recursive: true, force: true });
    });

    it("checks the three record files and the 42161 broadcast folder by default (review G1)", () => {
      expect(mainnetRecordPaths()).toEqual([mainnetFile("A"), mainnetFile("B"), mainnetFile("demo"), MAINNET_BROADCAST_DIR]);
      expect(MAINNET_BROADCAST_DIR).toMatch(/contracts\/broadcast\/Deploy\.s\.sol\/42161$/);
    });

    it("needs all three private keys, checked before any network read", async () => {
      const run = vi.fn();
      const { error, methods } = await runWith(42161, () => 10n ** 18n, { extra: ["--run"], run, envOverrides: { AGENT_PRIVATE_KEY: "" } });
      expect(error).toMatch(/^ERR_ENV_FILE: AGENT_PRIVATE_KEY is not set in \.env; --run needs all three role keys/);
      expect(methods).toEqual([]);
      expect(run).not.toHaveBeenCalled();
    });

    it("refuses a rules file that does not load, before any network read", async () => {
      const run = vi.fn();
      const { error, methods } = await runWith(42161, () => 10n ** 18n, { extra: ["--run", "--rules", "/nonexistent/rules.json"], run });
      expect(error).not.toBe("");
      expect(methods).toEqual([]);
      expect(run).not.toHaveBeenCalled();
    });

    it("review V3: the checks-only run refuses the same rules file the same way, before any network read", async () => {
      const run = vi.fn();
      const withRun = await runWith(42161, () => 10n ** 18n, { extra: ["--run", "--rules", "/nonexistent/rules.json"], run });
      const checksOnly = await runWith(42161, () => 10n ** 18n, { extra: ["--rules", "/nonexistent/rules.json"], run });
      expect(checksOnly.error).not.toMatch(/ERR_NOT_READY/); // never "every check passed"
      expect(checksOnly.error).toBe(withRun.error);
      expect(checksOnly.methods).toEqual([]);
      expect(run).not.toHaveBeenCalled();
    });

    it("review V3: a checks-only run with the default rules file still passes every check", async () => {
      const { error } = await runWith(42161, () => 10n ** 18n, { extra: ["--rules", DEFAULT_RULES_FILE] });
      expect(error).toMatch(/^ERR_NOT_READY: every check passed/);
    });

    it.each([421614, 31337])("never runs on chain %i", async (chainId) => {
      const run = vi.fn();
      const { error, methods } = await runWith(chainId, () => 10n ** 18n, { extra: ["--run"], run });
      expect(error).toMatch(/^ERR_USAGE: demo-mainnet needs an Arbitrum One RPC/);
      expect(methods).toEqual(["eth_chainId"]);
      expect(run).not.toHaveBeenCalled();
    });

    it("never runs when a key is short of ETH", async () => {
      const run = vi.fn();
      const { error } = await runWith(42161, (a, v) => (a.toLowerCase() === (v.OWNER_ADDRESS ?? "").toLowerCase() ? 0n : 10n ** 18n), { extra: ["--run"], run });
      expect(error).toMatch(/^ERR_NEEDS_FUNDS: OWNER_ADDRESS holds 0 ETH/);
      expect(run).not.toHaveBeenCalled();
    });

    it("never runs within 20 minutes of 00:00 UTC (the daily counters reset there)", async () => {
      const run = vi.fn();
      const nearMidnight = MIDDAY + 43_200 - 600; // 23:50 UTC
      const { error } = await runWith(42161, () => 10n ** 18n, { extra: ["--run"], run, timestamp: nearMidnight });
      expect(error).toMatch(/^ERR_DAY_END: /);
      expect(run).not.toHaveBeenCalled();
    });

    it("never runs without MAINNET_GO=yes from the shell, even with --run", async () => {
      const run = vi.fn();
      await expect(main(["--run", "--env-path", "/nonexistent/.env"], {}, undefined, "/nonexistent/contracts.env", run)).rejects.toThrow(/^ERR_ENV_FILE: \/nonexistent\/\.env not found/);
      const d = mkdtempSync(join(tmpdir(), "cg-demo-mainnet-"));
      dir = d;
      writeFileSync(join(d, ".env"), envText().text, { mode: 0o600 });
      await expect(main(["--run", "--env-path", join(d, ".env")], {}, undefined, join(d, "none"), run)).rejects.toThrow(/^ERR_MAINNET_REFUSED: MAINNET_GO=yes is required/);
      expect(run).not.toHaveBeenCalled();
    });
  });
});
