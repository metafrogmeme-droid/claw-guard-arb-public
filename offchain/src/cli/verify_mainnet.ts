// SPDX-License-Identifier: MIT
// `make verify-mainnet` (M8 prep, runbook review MR4): publish the source of the contracts the
// Arbitrum One run deployed (deployments/42161-A.json and -B.json), with `forge verify-contract`. It sends no
// transaction: verification is a request to the explorer, not to the chain.
//   - with ARBISCAN_API_KEY (an Etherscan API key, v2) in the shell or .env: verified on
//     https://arbiscan.io; without it: on Sourcify (no key needed), and the output says so.
// The key reaches forge only through its environment (ETHERSCAN_API_KEY), never the command line,
// and is never printed. Never in CI (ERR_MAINNET_REFUSED). The RPC must answer chain 42161.
import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Address, createPublicClient, http } from "viem";
import { arbitrum } from "viem/chains";
import { envValue } from "../envfile.js";
import { CgError, ERR_USAGE } from "../errors.js";
import { Secret, log, registerUrlSecrets } from "../log.js";
import { ARBITRUM_ONE_CHAIN_ID, DEFAULT_ARBITRUM_ONE_RPC, assertArbitrumOne } from "../mainnet_funds.js";
import { FORGE_CWD, FORGE_DOTENV, refuseForgeDotenv, refuseForgeOverrides, refuseGlobalForgeConfig, refuseInCi } from "../mainnet_preflight.js";
import { cleanForgeEnv } from "../forge_env.js";
import { DEFAULT_ENV_FILE, REPO_ROOT } from "../paths.js";
import { type GuardDeployment, verifyCommands } from "../sepolia_record.js";
import { isMain, runCli } from "./common.js";
import { pickVerifier } from "./verify_sepolia.js";

export const USAGE = "Usage: make verify-mainnet [ARGS='--rpc URL']   (operator computer only, after the M8 deploy; never in CI)";
export const MAINNET_EXPLORER = "https://arbiscan.io";
/** The guards `make demo-mainnet ARGS='--run'` deploys (A and B), as Deploy.s.sol writes them. */
export const MAINNET_DEPLOYMENTS = ["A", "B"].map((l) => `${REPO_ROOT}deployments/${ARBITRUM_ONE_CHAIN_ID}-${l}.json`);

type Run = (args: string[], env: NodeJS.ProcessEnv) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr">;
const forge: Run = (args, env) => spawnSync("forge", args, { cwd: FORGE_CWD, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });

export async function main(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  deploymentFiles: readonly string[] = MAINNET_DEPLOYMENTS,
  run: Run = forge,
  forgeHome?: string, // review L3: found inside the check, after the CI refusal
  forgeDotenv: string = FORGE_DOTENV,
): Promise<number> {
  refuseInCi(env); // before parsing flags or reading any file
  refuseForgeOverrides(env); // review J4 (as H1 in demo-mainnet): FOUNDRY_*, ETH_*, DAPP_* would steer forge
  refuseGlobalForgeConfig(forgeHome); // review J1, J4: a global foundry.toml would too
  // Review S1 (as MR1 in demo-mainnet): forge loads contracts/.env by itself after it starts, which
  // would put back variables the clean environment removed (e.g. FOUNDRY_ETHERSCAN sending the
  // explorer key to another host). Refused while it exists, before any argument or file is read.
  refuseForgeDotenv(forgeDotenv, "verify"); // review W5: names the explorer-key risk
  let values;
  try {
    values = parseArgs({ args: argv, options: { rpc: { type: "string" }, "env-path": { type: "string" } }, strict: true, allowPositionals: false }).values;
  } catch (err) {
    throw new CgError(ERR_USAGE, `${err instanceof Error ? err.message : String(err)}. ${USAGE}`);
  }
  const deployments: GuardDeployment[] = deploymentFiles.map((file, i) => {
    const name = file.replace(REPO_ROOT, "");
    if (!existsSync(file)) throw new CgError(ERR_USAGE, `${name} not found: there is no Arbitrum One deploy to verify yet`);
    const d = JSON.parse(readFileSync(file, "utf8")) as { chainId?: number } & Record<"engine" | "guard" | "venue" | "token", Address>;
    if (d.chainId !== ARBITRUM_ONE_CHAIN_ID) throw new CgError(ERR_USAGE, `${name} is for chain ${String(d.chainId)}, not ${ARBITRUM_ONE_CHAIN_ID}`);
    return { label: i === 0 ? "A" : "B", engine: d.engine, guard: d.guard, venue: d.venue, token: d.token, txs: [] };
  });

  const envPath = values["env-path"] ?? DEFAULT_ENV_FILE;
  const envText = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const set = (v: string | undefined): string | undefined => (v !== undefined && v.trim() !== "" ? v.trim() : undefined);
  const rpc = set(values.rpc) ?? set(env.ARBITRUM_ONE_RPC_URL) ?? set(envValue(envText, "ARBITRUM_ONE_RPC_URL")) ?? DEFAULT_ARBITRUM_ONE_RPC;
  if (rpc !== DEFAULT_ARBITRUM_ONE_RPC) registerUrlSecrets(rpc); // review H2: a provider key never prints
  const client = createPublicClient({ chain: arbitrum, transport: http(rpc) });
  assertArbitrumOne(await client.getChainId(), "verify-mainnet");

  const rawKey = set(env.ARBISCAN_API_KEY) ?? set(envValue(envText, "ARBISCAN_API_KEY"));
  const verifier = pickVerifier(rawKey);
  if (verifier === "sourcify") log.info("ARBISCAN_API_KEY is not set: verifying on Sourcify only. Arbiscan needs an Etherscan API key (v2) in .env.");
  // Review Q1 (option B): forge starts from a clean environment (allowed shell names only, MESC
  // disabled). It gets only our own FOUNDRY_ETH_RPC_URL (review H2: never on the command line) and,
  // for Arbiscan, the explorer key from ARBISCAN_API_KEY; no shell copy of either, in any case.
  const childEnv = cleanForgeEnv(env, {
    ...(rawKey !== undefined ? { ETHERSCAN_API_KEY: new Secret(rawKey).reveal() } : {}),
    FOUNDRY_ETH_RPC_URL: rpc,
  });

  let failed = 0;
  for (const c of deployments.flatMap((d) => verifyCommands(d, undefined, verifier, ARBITRUM_ONE_CHAIN_ID))) {
    const r = run(c.args, childEnv);
    const text = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    const ok = r.status === 0 || /already verified/i.test(text);
    if (!ok) failed += 1;
    log.info(`${ok ? "verified" : "NOT verified"} (${verifier}): ${c.what} ${MAINNET_EXPLORER}/address/${c.address}#code`);
    if (!ok) log.info(text.split("\n").slice(-6).join("\n"));
  }
  log.info(failed === 0 ? "All contracts verified." : `${failed} contract(s) not verified.`);
  return failed === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) void runCli(() => main());
