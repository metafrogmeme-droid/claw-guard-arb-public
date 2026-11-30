// `make demo-sepolia` (M4): the same Claw Guard story as `make demo`, on Arbitrum
// Sepolia (chain 421614), with the throwaway test keys that `make keys` wrote into .env. Prototype.
// Test networks only. Not audited.
//
//  1. offline checks (src/sepolia.ts): not in CI, keys match their addresses, three distinct roles;
//  2. the RPC must answer 421614 (Arbitrum One and every other mainnet are refused);
//  3. not within 20 minutes of 00:00 UTC; the owner key holds enough test ETH; the agent and guardian
//     keys get a small gas top-up from the owner key when they run low;
//     `--check` stops here and sends nothing;
//  4. deploys guard A and guard B with contracts/script/Deploy.s.sol (owner key in forge's
//     environment only), runs the plan and checks every decision;
//  5. writes deployments/421614-demo.json (addresses and transaction hashes, no keys) and, on
//     DEMO OK, fills the Arbitrum Sepolia section of docs/VERIFY.md with Arbiscan links.
// Contract source verification is a separate step: `make verify-sepolia`.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Address, createPublicClient, createWalletClient, formatEther, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia } from "viem/chains";
import type { Step } from "../agent/scenarios.js";
import { envValue } from "../envfile.js";
import { CgError, ERR_ENV_FILE, ERR_USAGE } from "../errors.js";
import { type Secret, log } from "../log.js";
import { REPO_ROOT, DEFAULT_ENV_FILE } from "../paths.js";
import type { Wallet } from "../sdk/client.js";
import { DEFAULT_RULES_FILE, loadRules } from "../sdk/rules.js";
import { assertNotNearDayEnd, assertSepoliaChain, loadSepoliaKeys, planFunding, refuseSepoliaInCi } from "../sepolia.js";
import { type GuardDeployment, type SepoliaRun, SEPOLIA_EXPLORER, parseBroadcast, renderSepoliaRun, replaceMarkedBlock } from "../sepolia_record.js";
import { isMain, runCli } from "./common.js";
import { forgeDeploy, runStory } from "./story.js";

export const USAGE = "Usage: make demo-sepolia [ARGS='--check'] (or npm --prefix offchain run demo-sepolia -- [--check] [--rpc URL] [--rules FILE] [--env-path PATH])";
export const DEFAULT_SEPOLIA_RPC = "https://sepolia-rollup.arbitrum.io/rpc";
const RECORD_FILE = `${REPO_ROOT}deployments/421614-demo.json`;
const VERIFY_DOC = `${REPO_ROOT}docs/VERIFY.md`;
const BROADCAST_LATEST = `${REPO_ROOT}contracts/broadcast/Deploy.s.sol/421614/run-latest.json`;

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  refuseSepoliaInCi(env); // before parsing flags or reading any file
  let values;
  try {
    values = parseArgs({
      args: argv,
      options: { check: { type: "boolean" }, rpc: { type: "string" }, rules: { type: "string" }, "env-path": { type: "string" } },
      strict: true,
      allowPositionals: false,
    }).values;
  } catch (err) {
    throw new CgError(ERR_USAGE, `${err instanceof Error ? err.message : String(err)}. ${USAGE}`);
  }
  const envPath = values["env-path"] ?? DEFAULT_ENV_FILE;
  if (!existsSync(envPath)) throw new CgError(ERR_ENV_FILE, `${envPath} not found; run \`make keys\` first`);
  const envText = readFileSync(envPath, "utf8");
  const keys = loadSepoliaKeys(envText);
  const rpc = values.rpc ?? env.ARBITRUM_SEPOLIA_RPC_URL ?? envValue(envText, "ARBITRUM_SEPOLIA_RPC_URL") ?? DEFAULT_SEPOLIA_RPC;
  const rulesFile = values.rules ?? DEFAULT_RULES_FILE;
  const rules = loadRules(rulesFile);

  const publicClient = createPublicClient({ chain: arbitrumSepolia, transport: http(rpc) });
  assertSepoliaChain(await publicClient.getChainId());
  log.info(`Arbitrum Sepolia (chain 421614) · test network. Throwaway keys from .env; only addresses are shown.`);
  log.info(`owner ${keys.owner.address} · agent ${keys.agent.address} · guardian ${keys.guardian.address}`);
  const head = await publicClient.getBlock();
  assertNotNearDayEnd(Number(head.timestamp));
  const balances = {
    owner: await publicClient.getBalance({ address: keys.owner.address }),
    agent: await publicClient.getBalance({ address: keys.agent.address }),
    guardian: await publicClient.getBalance({ address: keys.guardian.address }),
  };
  log.info(`balances: owner ${formatEther(balances.owner)} ETH · agent ${formatEther(balances.agent)} ETH · guardian ${formatEther(balances.guardian)} ETH`);
  const topUps = planFunding(keys, balances);
  if (values.check === true) {
    log.info(`preflight OK: ${topUps.length} gas top-up(s) planned. --check sends nothing.`);
    return 0;
  }

  const wallet = (k: Secret): Wallet => createWalletClient({ account: privateKeyToAccount(k.reveal() as `0x${string}`), chain: arbitrumSepolia, transport: http(rpc) });
  const wallets: Record<Step["actor"], Wallet> = { owner: wallet(keys.owner.key), agent: wallet(keys.agent.key), guardian: wallet(keys.guardian.key) };
  const started = Date.now();
  const startedAt = new Date().toISOString();
  const sentTopUps: SepoliaRun["topUps"] = [];
  for (const t of topUps) {
    const hash = await wallets.owner.sendTransaction({ to: t.to, value: t.wei });
    const r = await publicClient.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`gas top-up for the ${t.role} key reverted (${hash})`);
    log.info(`gas top-up: ${formatEther(t.wei)} ETH to the ${t.role} key · ${SEPOLIA_EXPLORER}/tx/${hash}`);
    sentTopUps.push({ role: t.role, to: t.to, hash });
  }

  const fromBlock = await publicClient.getBlockNumber();
  const deployments: GuardDeployment[] = [];
  const story = await runStory({
    publicClient,
    wallets,
    rules,
    fromBlock,
    started,
    deployGuard: (label) => {
      const out = `${REPO_ROOT}deployments/421614-${label}.json`;
      const d = forgeDeploy({ rpc, ownerKey: keys.owner.key, agent: keys.agent.address, guardian: keys.guardian.address, rulesFile, out, label });
      const file = JSON.parse(readFileSync(out, "utf8")) as Record<"engine" | "guard" | "venue" | "token", Address>;
      deployments.push({ label, engine: file.engine, guard: file.guard, venue: file.venue, token: file.token, txs: parseBroadcast(readFileSync(BROADCAST_LATEST, "utf8")) });
      log.info(`guard ${label}: ${SEPOLIA_EXPLORER}/address/${d.guard}`);
      return d;
    },
  });

  const run: SepoliaRun = {
    chainId: 421614,
    startedAt,
    owner: keys.owner.address,
    agent: keys.agent.address,
    guardian: keys.guardian.address,
    topUps: sentTopUps,
    deployments,
    steps: story.steps,
    receipts: story.receipts,
    final: story.final,
  };
  writeFileSync(RECORD_FILE, `${JSON.stringify(run, null, 2)}\n`);
  log.info(`Record: deployments/421614-demo.json`);
  if (story.code === 0) {
    writeFileSync(VERIFY_DOC, replaceMarkedBlock(readFileSync(VERIFY_DOC, "utf8"), renderSepoliaRun(run)));
    log.info("docs/VERIFY.md: Arbitrum Sepolia section filled in. Next: make verify-sepolia");
  }
  return story.code;
}

if (isMain(import.meta.url)) void runCli(() => main());
