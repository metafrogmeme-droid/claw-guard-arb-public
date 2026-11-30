// SPDX-License-Identifier: MIT
// Post-M8 fix plan (docs/POST_M8_FIX_PLAN.md), PR A: W1, W2, W4, W5. Offline only: the "network" is a
// stubbed fetch that refuses every call, forge is never started, nothing is sent and no key is used.
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main as verifyMain } from "../src/cli/verify_mainnet.js";
import { main as verifySepolia, verifySepoliaEnv } from "../src/cli/verify_sepolia.js";
import { Secret } from "../src/log.js";
import { FORGE_CWD, FORGE_DOTENV, refuseForgeDotenv } from "../src/mainnet_preflight.js";
import { REPO_ROOT } from "../src/paths.js";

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
  const d = mkdtempSync(join(tmpdir(), "cg-w-"));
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
/** A contracts/.env stand-in with a line that would redirect verification and the explorer key. */
function plantedDotenv(): string {
  const p = join(tmp(), ".env");
  writeFileSync(p, 'FOUNDRY_ETHERSCAN={arbitrum={key="${ETHERSCAN_API_KEY}",url="http://127.0.0.1:18547/api",chain=421614}}\n');
  return p;
}
const missing = (): string => join(tmp(), "no-such.env");
const errno = (code: string) => () => {
  throw Object.assign(new Error(code), { code });
};

describe("W1: verify-sepolia refuses what verify-mainnet refuses, in the same order", () => {
  it("refuses contracts/.env before any argument, file or network is read", async () => {
    const calls = noNetwork();
    const error = await caught(verifySepolia([], {}, tmp(), plantedDotenv()));
    expect(error).toMatch(/^ERR_ENV_FILE: contracts\/\.env exists\. forge reads it by itself/);
    expect(calls).toEqual([]);
  });

  it.each(["FOUNDRY_ETHERSCAN", "VERIFIER_URL", "foundry_profile", "Eth_Rpc_Url", "CHAIN", "MESC_PATH", "https_proxy"])(
    "refuses %s set in the shell, naming it, never its value, with nothing read or sent",
    async (name) => {
      const calls = noNetwork();
      const error = await caught(verifySepolia([], { [name]: "placeholder-value" }, tmp(), missing()));
      expect(error).toMatch(new RegExp(`^ERR_USAGE: ${name} is set in this shell`));
      expect(error).not.toContain("placeholder-value");
      expect(calls).toEqual([]);
    },
  );

  it("refuses a global ~/.foundry/foundry.toml", async () => {
    noNetwork();
    const home = tmp();
    mkdirSync(join(home, ".foundry"));
    writeFileSync(join(home, ".foundry", "foundry.toml"), "");
    expect(await caught(verifySepolia([], {}, home, missing()))).toMatch(/^ERR_USAGE: ~\/\.foundry\/foundry\.toml exists/);
  });

  it("keeps the order: CI, then the shell variables, then the global foundry.toml, then contracts/.env", async () => {
    noNetwork();
    const dotenv = plantedDotenv();
    const home = tmp();
    mkdirSync(join(home, ".foundry"));
    writeFileSync(join(home, ".foundry", "foundry.toml"), "");
    expect(await caught(verifySepolia([], { CI: "1", VERIFIER_URL: "x" }, home, dotenv))).toMatch(/^ERR_CI_REFUSED/);
    expect(await caught(verifySepolia([], { VERIFIER_URL: "x" }, home, dotenv))).toMatch(/^ERR_USAGE: VERIFIER_URL is set in this shell/);
    expect(await caught(verifySepolia([], {}, home, dotenv))).toMatch(/^ERR_USAGE: ~\/\.foundry\/foundry\.toml exists/);
    expect(await caught(verifySepolia([], {}, tmp(), dotenv))).toMatch(/^ERR_ENV_FILE: contracts\/\.env exists/);
  });

  it("drops the explorer key from forge's environment in any case, then sets ours only when given", () => {
    const shell = { PATH: "/bin", etherscan_api_key: "shell-lower", Etherscan_Api_Key: "shell-mixed", ETHERSCAN_API_KEY: "shell-upper" };
    const without = verifySepoliaEnv(shell, undefined);
    expect(Object.keys(without).filter((k) => k.toUpperCase() === "ETHERSCAN_API_KEY")).toEqual([]);
    const withKey = verifySepoliaEnv(shell, new Secret("placeholder-not-a-real-key"));
    expect(Object.keys(withKey).filter((k) => k.toUpperCase() === "ETHERSCAN_API_KEY")).toEqual(["ETHERSCAN_API_KEY"]);
    expect(withKey.ETHERSCAN_API_KEY).toBe("placeholder-not-a-real-key");
    expect(withKey.PATH).toBe("/bin");
  });
});

describe("W2: the contracts/.env check fails closed", () => {
  it("passes only when the file is not there (ENOENT)", () => {
    expect(caughtSync(() => refuseForgeDotenv("/x/contracts/.env", "deploy", errno("ENOENT")))).toBe("no error");
    expect(caughtSync(() => refuseForgeDotenv(missing()))).toBe("no error");
  });

  it("refuses a file that is there", () => {
    expect(caughtSync(() => refuseForgeDotenv(plantedDotenv()))).toMatch(/^ERR_ENV_FILE: contracts\/\.env exists\. forge reads it by itself/);
  });

  it("refuses a broken symlink (lstat sees it, existsSync did not)", () => {
    const d = tmp();
    const link = join(d, ".env");
    symlinkSync(join(d, "nowhere"), link);
    expect(existsSync(link)).toBe(false); // what the old check saw
    expect(caughtSync(() => refuseForgeDotenv(link))).toMatch(/^ERR_ENV_FILE: contracts\/\.env exists/);
  });

  it.each(["EACCES", "ENOTDIR", "ELOOP"])("refuses when the check fails with %s, naming the code", (code) => {
    const error = caughtSync(() => refuseForgeDotenv("/x/contracts/.env", "verify", errno(code)));
    expect(error).toMatch(new RegExp(`^ERR_ENV_FILE: contracts/\\.env could not be checked \\(${code}\\)`));
  });
});

describe("W4: the dotenv refusal comes before argument parsing; its default path is forge's working folder", () => {
  it("verify-mainnet: a bad flag with contracts/.env present fails on contracts/.env, not the flag", async () => {
    const calls = noNetwork();
    const run = vi.fn();
    const error = await caught(verifyMain(["--bogus"], {}, ["/nonexistent/42161-A.json"], run, tmp(), plantedDotenv()));
    expect(error).toMatch(/^ERR_ENV_FILE: /);
    expect(run).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("verify-sepolia: the same", async () => {
    const calls = noNetwork();
    expect(await caught(verifySepolia(["--bogus"], {}, tmp(), plantedDotenv()))).toMatch(/^ERR_ENV_FILE: /);
    expect(calls).toEqual([]);
  });

  it("without contracts/.env the same bad flag is a usage error (the check above is what stopped it)", async () => {
    noNetwork();
    expect(await caught(verifyMain(["--bogus"], {}, ["/x"], vi.fn(), tmp(), missing()))).toMatch(/^ERR_USAGE: /);
    expect(await caught(verifySepolia(["--bogus"], {}, tmp(), missing()))).toMatch(/^ERR_USAGE: /);
  });

  it("FORGE_DOTENV is contracts/.env inside FORGE_CWD, the folder that holds foundry.toml (forge's project root)", () => {
    expect(FORGE_CWD).toBe(`${REPO_ROOT}contracts`);
    expect(FORGE_DOTENV).toBe(join(FORGE_CWD, ".env"));
    expect(dirname(FORGE_DOTENV)).toBe(FORGE_CWD);
    expect(existsSync(join(FORGE_CWD, "foundry.toml"))).toBe(true);
  });
});

describe("W5: the contracts/.env refusal names each tool's own risk", () => {
  it("deploy tools (demo-mainnet, pause-mainnet) name the MAINNET_GO line, as before", () => {
    const error = caughtSync(() => refuseForgeDotenv(plantedDotenv(), "deploy"));
    expect(error).toMatch(/MAINNET_GO line there would count as a go for Deploy\.s\.sol/);
    expect(error).not.toMatch(/explorer key/);
  });

  it("verify tools name the verification and the explorer key, not MAINNET_GO", async () => {
    noNetwork();
    const dotenv = plantedDotenv();
    for (const error of [
      caughtSync(() => refuseForgeDotenv(dotenv, "verify")),
      await caught(verifyMain([], {}, ["/x"], vi.fn(), tmp(), dotenv)),
      await caught(verifySepolia([], {}, tmp(), dotenv)),
    ]) {
      expect(error).toMatch(/^ERR_ENV_FILE: contracts\/\.env exists\. forge reads it by itself, so a line there could send the verification, with the explorer key, to another host/);
      expect(error).not.toMatch(/MAINNET_GO/);
      expect(error).not.toContain("127.0.0.1"); // never the file's contents
    }
  });
});
