// `make verify-sepolia` (M4): publish the source of every contract that
// `make demo-sepolia` deployed (deployments/421614-A.json and -B.json), and guard C when
// deployments/421614-C.json exists (make redeploy-sepolia), with `forge verify-contract`.
//   - with ARBISCAN_API_KEY (an Etherscan API key, v2: one key for every Etherscan explorer) in the
//     shell or .env: verified on https://sepolia.arbiscan.io;
//   - without it: verified on Sourcify (no key needed), and the output says Arbiscan still needs a key.
// The key reaches forge only through its environment (ETHERSCAN_API_KEY), never the command line,
// and is never printed. Never in CI. Arbitrum Sepolia only: the RPC must answer 421614.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Address, createPublicClient, http } from "viem";
import { arbitrumSepolia } from "viem/chains";
import { envValue } from "../envfile.js";
import { CgError, ERR_USAGE } from "../errors.js";
import { withForgeFixed } from "../forge_env.js";
import { FORGE_CWD, FORGE_DOTENV, isExplorerKey, refuseForgeDotenv, refuseForgeOverrides, refuseGlobalForgeConfig } from "../mainnet_preflight.js";
import { Secret, log } from "../log.js";
import { DEFAULT_ENV_FILE, REPO_ROOT } from "../paths.js";
import { assertSepoliaChain, refuseSepoliaInCi } from "../sepolia.js";
import { type GuardDeployment, SEPOLIA_EXPLORER, type Verifier, verifyCommands } from "../sepolia_record.js";
import { isMain, runCli } from "./common.js";
import { DEFAULT_SEPOLIA_RPC } from "./demo_sepolia.js";

export const USAGE = "Usage: make verify-sepolia (or npm --prefix offchain run verify-sepolia -- [--rpc URL] [--env-path PATH])";

/** Etherscan (Arbiscan) when a key is set, else Sourcify. */
export function pickVerifier(key: string | undefined): Verifier {
  return key !== undefined && key.trim() !== "" ? "etherscan" : "sourcify";
}

/**
 * forge's environment for verify-sepolia: the caller's environment as before (a test network; the
 * variables that could steer forge are refused before this, review W1), without a shell explorer key
 * in any case (review W1, as P1 on Arbitrum One), with ours when given, and MESC disabled (review S3).
 */
export function verifySepoliaEnv(shell: NodeJS.ProcessEnv, key: Secret | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(shell)) if (!isExplorerKey(k)) env[k] = v;
  if (key !== undefined) env.ETHERSCAN_API_KEY = key.reveal();
  return withForgeFixed(env);
}

export async function main(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  forgeHome?: string, // found inside the check, after the CI refusal (as review L3)
  forgeDotenv: string = FORGE_DOTENV,
): Promise<number> {
  // Review W1: the same refusals as verify-mainnet, in the same order, before any argument or file
  // is read. ARBISCAN_API_KEY is one Etherscan v2 key for every explorer, so a redirect here would
  // leak the key verify-mainnet uses too.
  refuseSepoliaInCi(env);
  refuseForgeOverrides(env); // FOUNDRY_*, ETH_*, DAPP_*, VERIFIER_*, CHAIN, MESC_*, proxy/CA, any case
  refuseGlobalForgeConfig(forgeHome);
  refuseForgeDotenv(forgeDotenv, "verify");
  let values;
  try {
    values = parseArgs({ args: argv, options: { rpc: { type: "string" }, "env-path": { type: "string" } }, strict: true, allowPositionals: false }).values;
  } catch (err) {
    throw new CgError(ERR_USAGE, `${err instanceof Error ? err.message : String(err)}. ${USAGE}`);
  }
  const envPath = values["env-path"] ?? DEFAULT_ENV_FILE;
  const envText = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const rpc = values.rpc ?? env.ARBITRUM_SEPOLIA_RPC_URL ?? envValue(envText, "ARBITRUM_SEPOLIA_RPC_URL") ?? DEFAULT_SEPOLIA_RPC;
  const client = createPublicClient({ chain: arbitrumSepolia, transport: http(rpc) });
  assertSepoliaChain(await client.getChainId());

  const rawKey = env.ARBISCAN_API_KEY ?? envValue(envText, "ARBISCAN_API_KEY");
  const verifier = pickVerifier(rawKey);
  const key = rawKey === undefined || rawKey.trim() === "" ? undefined : new Secret(rawKey.trim());
  if (verifier === "sourcify") log.info("ARBISCAN_API_KEY is not set: verifying on Sourcify only. Arbiscan needs an Etherscan API key (v2) in .env.");

  const labels = existsSync(`${REPO_ROOT}deployments/421614-C.json`) ? (["A", "B", "C"] as const) : (["A", "B"] as const);
  const deployments: GuardDeployment[] = labels.map((label) => {
    const file = `${REPO_ROOT}deployments/421614-${label}.json`;
    if (!existsSync(file)) throw new CgError(ERR_USAGE, `${file.replace(REPO_ROOT, "")} not found; run \`make demo-sepolia\` first`);
    const d = JSON.parse(readFileSync(file, "utf8")) as Record<"engine" | "guard" | "venue" | "token", Address>;
    return { label, engine: d.engine, guard: d.guard, venue: d.venue, token: d.token, txs: [] };
  });

  const childEnv = verifySepoliaEnv(env, key);
  let failed = 0;
  for (const d of deployments) {
    for (const c of verifyCommands(d, rpc, verifier)) {
      const run = spawnSync("forge", c.args, { cwd: FORGE_CWD, env: childEnv, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
      const text = `${run.stdout ?? ""}${run.stderr ?? ""}`;
      const ok = run.status === 0 || /already verified/i.test(text);
      if (!ok) failed += 1;
      log.info(`${ok ? "verified" : "NOT verified"} (${verifier}): ${c.what} ${SEPOLIA_EXPLORER}/address/${c.address}#code`);
      if (!ok) log.info(text.split("\n").slice(-6).join("\n"));
    }
  }
  log.info(failed === 0 ? "All contracts verified." : `${failed} contract(s) not verified.`);
  return failed === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) void runCli(() => main());
