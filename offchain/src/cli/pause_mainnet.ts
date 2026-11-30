// SPDX-License-Identifier: MIT
// `MAINNET_GO=yes make pause-mainnet ARGS='--guard 0x…'` (M8, runbook review MR5): right after the
// Arbitrum One demo, the guardian pauses the guard so the agent key left on the operator computer
// can no longer get anything allowed. Only the owner can unpause afterwards.
// Owner's operator computer only. Refusals before anything is sent: CI (ERR_MAINNET_REFUSED),
// MAINNET_GO=yes from the shell, the same offline preflight as demo-mainnet (no contracts/.env, an
// owner-only .env, distinct role keys), an RPC on chain 42161, and a guard whose guardian is the
// .env guardian. A guard that is already paused is left as it is (nothing sent). The guardian key
// comes from .env, is never printed and never goes on a command line.
import { existsSync, readFileSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Address, type Hex, createPublicClient, createWalletClient, getAddress, http, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum } from "viem/chains";
import { envValue } from "../envfile.js";
import { CgError, ERR_ENV_FILE, ERR_NOT_READY, ERR_USAGE } from "../errors.js";
import { Secret, log, registerUrlSecrets } from "../log.js";
import { DEFAULT_ARBITRUM_ONE_RPC, assertArbitrumOne } from "../mainnet_funds.js";
import { FORGE_DOTENV, mainnetPreflight, refuseForgeDotenv, refuseInCi, refuseNetworkRouteVars, refuseOpenEnvFile } from "../mainnet_preflight.js";
import { DEFAULT_ENV_FILE } from "../paths.js";
import { clawGuardAbi } from "../sdk/abi.js";
import { isMain, runCli } from "./common.js";

export const USAGE = "Usage: MAINNET_GO=yes make pause-mainnet ARGS='--guard 0xGuardA --guard 0xGuardB [--rpc URL]'   (operator computer only; never in CI)";
const EXPLORER = "https://arbiscan.io";

/** Sends pause() from the guardian key; returns the transaction hash. Swapped out in tests. */
export type SendPause = (o: { rpc: string; guard: Address; key: Secret }) => Promise<Hex>;
const sendPause: SendPause = async ({ rpc, guard, key }) => {
  const wallet = createWalletClient({ account: privateKeyToAccount(key.reveal() as Hex), chain: arbitrum, transport: http(rpc) });
  return wallet.writeContract({ address: guard, abi: clawGuardAbi, functionName: "pause" });
};

export async function main(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  envPath = DEFAULT_ENV_FILE,
  forgeDotenv = FORGE_DOTENV,
  send: SendPause = sendPause,
): Promise<number> {
  refuseInCi(env); // before parsing flags or reading any file
  refuseNetworkRouteVars(env); // review V2: proxy, CA and Node routing variables, any case
  let values;
  try {
    values = parseArgs({ args: argv, options: { guard: { type: "string", multiple: true }, rpc: { type: "string" }, "env-path": { type: "string" } }, strict: true, allowPositionals: false }).values;
  } catch (err) {
    throw new CgError(ERR_USAGE, `${err instanceof Error ? err.message : String(err)}. ${USAGE}`);
  }
  const rawGuards = (values.guard ?? []).map((g) => g.trim());
  if (rawGuards.length === 0 || rawGuards.some((g) => !isAddress(g, { strict: false }))) throw new CgError(ERR_USAGE, `--guard must be the ClawGuard address. ${USAGE}`);
  const guards = [...new Set(rawGuards.map((g) => getAddress(g)))];
  const path = values["env-path"] ?? envPath;
  refuseForgeDotenv(forgeDotenv);
  if (!existsSync(path)) throw new CgError(ERR_ENV_FILE, `${path} not found. ${USAGE}`);
  refuseOpenEnvFile(statSync(path).mode, path);
  const envText = readFileSync(path, "utf8");
  const plan = mainnetPreflight(envText, env); // MAINNET_GO=yes from the shell, distinct roles, keys that match
  const rawKey = envValue(envText, "GUARDIAN_PRIVATE_KEY");
  if (rawKey === undefined) throw new CgError(ERR_ENV_FILE, "GUARDIAN_PRIVATE_KEY is not set in .env");
  const key = new Secret(rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`);

  const set = (v: string | undefined): string | undefined => (v !== undefined && v.trim() !== "" ? v.trim() : undefined);
  const rpc = set(values.rpc) ?? set(env.ARBITRUM_ONE_RPC_URL) ?? set(envValue(envText, "ARBITRUM_ONE_RPC_URL")) ?? DEFAULT_ARBITRUM_ONE_RPC;
  if (rpc !== DEFAULT_ARBITRUM_ONE_RPC) registerUrlSecrets(rpc); // review H2: a provider key never prints
  const client = createPublicClient({ chain: arbitrum, transport: http(rpc) });
  assertArbitrumOne(await client.getChainId(), "pause-mainnet");
  // Every guard is checked before the first transaction: a guardian mismatch on the second guard
  // must not leave the first one paused alone.
  const toPause: Address[] = [];
  for (const guard of guards) {
    const read = { address: guard, abi: clawGuardAbi } as const;
    const guardian = await client.readContract({ ...read, functionName: "guardian" });
    if (getAddress(guardian) !== plan.guardian) {
      throw new CgError(ERR_USAGE, `guard ${guard} has guardian ${guardian}, not GUARDIAN_ADDRESS ${plan.guardian} from .env. Nothing was sent`);
    }
    if (await client.readContract({ ...read, functionName: "paused" })) log.info(`guard ${guard} is already paused. Nothing sent for it.`);
    else toPause.push(guard);
  }
  for (const guard of toPause) {
    const hash = await send({ rpc, guard, key });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new CgError(ERR_NOT_READY, `pause() on ${guard} reverted: ${EXPLORER}/tx/${hash}`);
    if (!(await client.readContract({ address: guard, abi: clawGuardAbi, functionName: "paused" }))) {
      throw new CgError(ERR_NOT_READY, `pause() went through but paused() reads false on ${guard}: ${EXPLORER}/tx/${hash}`);
    }
    log.info(`guard ${guard} paused by the guardian: ${EXPLORER}/tx/${hash}`);
  }
  if (toPause.length === 0) return 0;
  log.info("Only the owner can unpause. Record the transaction in docs/VERIFY.md (Arbitrum One, Record).");
  return 0;
}

if (isMain(import.meta.url)) void runCli(() => main());
