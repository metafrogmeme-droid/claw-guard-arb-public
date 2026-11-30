// SPDX-License-Identifier: MIT
// `make demo-mainnet`: the Arbitrum One demo (M8). Only the owner runs it, from his operator
// computer, after the M7 audits and his explicit go (docs/M8_CHECKLIST.md, docs/VERIFY.md
// "Arbitrum One"). CI and the coding agent never run it.
//
//  1. offline refusals (src/mainnet_preflight.ts): CI, MAINNET_GO=yes from the shell, no
//     contracts/.env, an owner-only .env, three distinct role keys that match their addresses,
//     TEAM_WALLET set and not a demo key;
//  2. read-only RPC checks (src/mainnet_funds.ts): chain 42161, then the gas price and each role's
//     balance; not within 20 minutes of 00:00 UTC (the guard's daily counters reset there);
//  3. **only with ARGS='--run'** (owner decision U15): deploys guards A and B with
//     contracts/script/Deploy.s.sol (each starts transferOwnership(TEAM_WALLET)), runs the demo
//     story and checks every decision, and writes deployments/42161-{A,B,demo}.json.
//     Without --run it stops after step 2 with ERR_NOT_READY and sends nothing.
// Next, by hand: make pause-mainnet, make verify-mainnet, acceptOwnership from TEAM_WALLET.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { type Address, type Hex, createPublicClient, createWalletClient, formatEther, formatGwei, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum } from "viem/chains";
import type { Step } from "../agent/scenarios.js";
import { envValue } from "../envfile.js";
import { CgError, ERR_ENV_FILE, ERR_NOT_READY, ERR_USAGE } from "../errors.js";
import { Secret, log, registerUrlSecrets } from "../log.js";
import { ARBITRUM_ONE_CHAIN_ID, DEFAULT_ARBITRUM_ONE_RPC, assertArbitrumOne, assertFunded } from "../mainnet_funds.js";
import { FORGE_DOTENV, type MainnetPlan, mainnetPreflight, refuseForgeDotenv, refuseForgeOverrides, refuseGlobalForgeConfig, refuseInCi, refuseOpenEnvFile } from "../mainnet_preflight.js";
import { DEFAULT_ENV_FILE, REPO_ROOT } from "../paths.js";
import type { Wallet } from "../sdk/client.js";
import { DEFAULT_RULES_FILE, loadRules } from "../sdk/rules.js";
import { assertNotNearDayEnd } from "../sepolia.js";
import { type GuardDeployment, type SepoliaRun, parseBroadcast } from "../sepolia_record.js";
import { isMain, runCli } from "./common.js";
import { DeployFailedError, forgeDeploy, runStory } from "./story.js";

export const USAGE = "Usage: MAINNET_GO=yes make demo-mainnet [ARGS='--run [--rpc URL]']   (operator computer only; never in CI)";
export const MAINNET_EXPLORER = "https://arbiscan.io";
const BROADCAST_LATEST = `${REPO_ROOT}contracts/broadcast/Deploy.s.sol/${ARBITRUM_ONE_CHAIN_ID}/run-latest.json`;
export const mainnetFile = (label: "A" | "B" | "demo"): string => `${REPO_ROOT}deployments/${ARBITRUM_ONE_CHAIN_ID}-${label}.json`;
/** forge's broadcast folder for Arbitrum One: present after any earlier or interrupted --run. */
export const MAINNET_BROADCAST_DIR = `${REPO_ROOT}contracts/broadcast/Deploy.s.sol/${ARBITRUM_ONE_CHAIN_ID}`;
/**
 * Everything an earlier Arbitrum One run leaves behind. --run refuses while any of it exists, so a run
 * is never repeated or continued from a half-finished one (review G1: `forge script --resume` would
 * re-send its transactions without Deploy.s.sol's checks; an interrupted run is deployed fresh).
 */
export const mainnetRecordPaths = (): string[] => [...(["A", "B", "demo"] as const).map(mainnetFile), MAINNET_BROADCAST_DIR];

/** The lock file name, written next to the record files (review H3). */
export const RUN_LOCK_NAME = `${ARBITRUM_ONE_CHAIN_ID}-run.lock`;

/**
 * True for forge's 42161 broadcast folder, whatever the path separator (review H6: the earlier
 * check matched forward slashes only, so on Windows the --resume hint was missing).
 */
export const isMainnetBroadcastDir = (path: string): boolean =>
  path.replace(/\\/g, "/").replace(/\/+$/, "").endsWith(`/broadcast/Deploy.s.sol/${ARBITRUM_ONE_CHAIN_ID}`);

const shown = (path: string): string => path.replace(REPO_ROOT, "");

/**
 * Review H3: two --runs started at the same moment could both pass the record check and both
 * deploy. --run first creates this lock file atomically (O_CREAT | O_EXCL, so exactly one process
 * can create it), and only then checks for an earlier record. A second --run, or a checks-only
 * run, refuses while the lock exists. The lock holds the process id and start time, never a key.
 * Returns the release function.
 */
export function acquireRunLock(path: string): () => void {
  mkdirSync(dirname(path), { recursive: true });
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") throw runLockRefusal(path);
    throw err;
  }
  try {
    writeSync(fd, `demo-mainnet --run, pid ${process.pid}, started ${new Date().toISOString()}\n`);
  } finally {
    closeSync(fd);
  }
  return () => rmSync(path, { force: true });
}

function runLockRefusal(path: string): CgError {
  return new CgError(
    ERR_USAGE,
    `${shown(path)} exists: another demo-mainnet --run is in progress, or an earlier one stopped part-way (review H3). Never start a second run. If no run is in progress: pause any guard it printed, move ${shown(path)} and every other deployments/${ARBITRUM_ONE_CHAIN_ID}-* file and the 42161 broadcast folder aside, and deploy fresh only after a new go (docs/M8_RUN_SHEET.md section 9). Nothing was sent`,
  );
}

/** Everything the run needs once every check has passed. Keys stay Secrets. */
export interface MainnetRunContext {
  readonly rpc: string;
  readonly plan: MainnetPlan;
  readonly keys: { readonly owner: Secret; readonly agent: Secret; readonly guardian: Secret };
  readonly rulesFile: string;
}

/** Sends the Arbitrum One transactions. Swapped out in tests; never called without --run. */
export type MainnetRun = (c: MainnetRunContext) => Promise<number>;

/** The three private keys, required for --run (the offline preflight accepts addresses alone). */
export function runKeys(envText: string): MainnetRunContext["keys"] {
  const read = (name: string): Secret => {
    const raw = envValue(envText, name);
    if (raw === undefined || raw.trim() === "") throw new CgError(ERR_ENV_FILE, `${name} is not set in .env; --run needs all three role keys`);
    const t = raw.trim();
    return new Secret(t.startsWith("0x") ? t : `0x${t}`);
  };
  return { owner: read("OWNER_PRIVATE_KEY"), agent: read("AGENT_PRIVATE_KEY"), guardian: read("GUARDIAN_PRIVATE_KEY") };
}

/** The pause-mainnet command for the guards a run has deployed (review H5). */
export function pauseCommand(guards: readonly Address[]): string {
  return `MAINNET_GO=yes make pause-mainnet ARGS='${guards.map((g) => `--guard ${g}`).join(" ")}'`;
}

/** A guard whose address forge's local run wrote before the deploy failed: possibly deployed (review J2). */
export interface PossibleGuard {
  readonly label: string;
  readonly guard: Address;
}

/**
 * Review H5, J2: if the run stops with an error after a guard was deployed, the guards stay live and
 * unpaused while the agent key is still on this computer. Print the pause command, then rethrow.
 *  - Confirmed guards (their deploy returned) share one command, as before.
 *  - A guard whose deploy failed after forge's local run wrote its address is "possibly deployed".
 *    Each gets its own command: pause-mainnet checks every guard before it sends anything, so an
 *    address with no guard there must never be in the same command as a real one.
 *  - Then the files and the owner's history to check for any guard not listed.
 */
export async function withPauseHint<T>(
  deployed: () => readonly Address[],
  fn: () => Promise<T>,
  possible: () => readonly PossibleGuard[] = () => [],
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const guards = deployed();
    const maybe = possible();
    if (guards.length > 0) {
      log.error(`The run stopped after deploying ${guards.length} guard(s). Pause ${guards.length === 1 ? "it" : "them"} now (docs/M8_RUN_SHEET.md section 9):`);
      log.error(`  ${pauseCommand(guards)}`);
    }
    for (const p of maybe) {
      log.error(`Guard ${p.label} possibly deployed at ${p.guard}: forge failed after its local run wrote this address. Pause it with its own command; pause-mainnet refuses with nothing sent if no guard is there:`);
      log.error(`  ${pauseCommand([p.guard])}`);
    }
    // Review L6: any failed deploy also names the files, even with no address to print.
    if (guards.length > 0 || maybe.length > 0 || err instanceof DeployFailedError) {
      log.error(`For any guard not listed above, check deployments/${ARBITRUM_ONE_CHAIN_ID}-A.json, deployments/${ARBITRUM_ONE_CHAIN_ID}-B.json, contracts/broadcast/Deploy.s.sol/${ARBITRUM_ONE_CHAIN_ID}/run-latest.json and the owner address on ${MAINNET_EXPLORER}.`);
    }
    throw err;
  }
}

/** What runOnArbitrumOne calls; swapped out only in tests (review J2 wiring). */
export interface RunDeps {
  readonly deploy: typeof forgeDeploy;
  readonly story: typeof runStory;
  readonly outFile: (label: "A" | "B" | "demo") => string;
  readonly broadcastLatest: string;
}
const DEFAULT_RUN_DEPS: RunDeps = { deploy: forgeDeploy, story: runStory, outFile: mainnetFile, broadcastLatest: BROADCAST_LATEST };

/** The real run: guards A and B, the story, the record. */
export const runOnArbitrumOne = async (c: MainnetRunContext, deps: RunDeps = DEFAULT_RUN_DEPS): Promise<number> => {
  const publicClient = createPublicClient({ chain: arbitrum, transport: http(c.rpc) });
  const wallet = (k: Secret): Wallet => createWalletClient({ account: privateKeyToAccount(k.reveal() as Hex), chain: arbitrum, transport: http(c.rpc) });
  const wallets: Record<Step["actor"], Wallet> = { owner: wallet(c.keys.owner), agent: wallet(c.keys.agent), guardian: wallet(c.keys.guardian) };
  const startedAt = new Date().toISOString();
  const fromBlock = await publicClient.getBlockNumber();
  const deployments: GuardDeployment[] = [];
  const confirmed: Address[] = []; // review J2: recorded as soon as a deploy returns, before any file is parsed
  const possible: PossibleGuard[] = [];
  const story = await withPauseHint(() => confirmed, () => deps.story({
    publicClient,
    wallets,
    rules: loadRules(c.rulesFile),
    fromBlock,
    started: Date.now(),
    deployGuard: (label) => {
      const out = deps.outFile(label);
      let d;
      try {
        d = deps.deploy({
          rpc: c.rpc,
          ownerKey: c.keys.owner,
          agent: c.plan.agent,
          guardian: c.plan.guardian,
          rulesFile: c.rulesFile,
          out,
          label,
          mainnet: { teamWallet: c.plan.teamWallet, ownerAddress: c.plan.owner },
        });
      } catch (err) {
        if (err instanceof DeployFailedError && err.possibleGuard !== undefined) possible.push({ label, guard: err.possibleGuard });
        throw err;
      }
      confirmed.push(d.guard);
      const file = JSON.parse(readFileSync(out, "utf8")) as Record<"engine" | "guard" | "venue" | "token", Address>;
      deployments.push({ label, engine: file.engine, guard: file.guard, venue: file.venue, token: file.token, txs: parseBroadcast(readFileSync(deps.broadcastLatest, "utf8")) });
      log.info(`guard ${label}: ${MAINNET_EXPLORER}/address/${d.guard} (ownership step 1 to TEAM_WALLET sent)`);
      return d;
    },
  }), () => possible);
  const run: SepoliaRun = {
    chainId: ARBITRUM_ONE_CHAIN_ID,
    startedAt,
    owner: c.plan.owner,
    agent: c.plan.agent,
    guardian: c.plan.guardian,
    topUps: [],
    deployments,
    steps: story.steps,
    receipts: story.receipts,
    final: story.final,
  };
  // Review V4: both guards are live and unpaused from here on. Name the pause command before the
  // record is written, and again if writing it fails, so a full disk or a permission error never
  // hides it. The addresses are also in 42161-A.json and 42161-B.json.
  const pauseBoth = pauseCommand([story.a.guard, story.b.guard]);
  log.info(`Both guards are live. Pause them right after this run (docs/M8_RUN_SHEET.md section 6): ${pauseBoth}`);
  try {
    writeFileSync(deps.outFile("demo"), `${JSON.stringify(run, null, 2)}\n`);
  } catch (err) {
    log.error(`Writing deployments/${ARBITRUM_ONE_CHAIN_ID}-demo.json failed after both guards went live. Pause them now (docs/M8_RUN_SHEET.md section 6):`);
    log.error(`  ${pauseBoth}`);
    log.error(`Their addresses are also in deployments/${ARBITRUM_ONE_CHAIN_ID}-A.json and deployments/${ARBITRUM_ONE_CHAIN_ID}-B.json.`);
    throw err;
  }
  log.info(`Record: deployments/${ARBITRUM_ONE_CHAIN_ID}-{A,B,demo}.json (addresses and transaction hashes, no keys)`);
  log.info("Next, in this order (docs/M8_CHECKLIST.md):");
  log.info(`  1. ${pauseCommand([story.a.guard, story.b.guard])}`);
  log.info("  2. make verify-mainnet");
  log.info(`  3. acceptOwnership() from TEAM_WALLET ${c.plan.teamWallet} on guards A and B (arbiscan.io, Write Contract)`);
  return story.code;
};

export async function main(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  envPath = DEFAULT_ENV_FILE,
  forgeDotenv = FORGE_DOTENV,
  run: MainnetRun = runOnArbitrumOne,
  recordFiles: readonly string[] = mainnetRecordPaths(),
  lockFile: string = join(dirname(recordFiles[0] ?? mainnetFile("A")), RUN_LOCK_NAME),
  forgeHome?: string, // review L3: found inside the check, after the CI refusal
): Promise<number> {
  refuseInCi(env); // before parsing flags or reading any file
  refuseForgeOverrides(env); // review H1, also before any file is read
  refuseGlobalForgeConfig(forgeHome); // review J1, also before any file is read
  let values;
  try {
    values = parseArgs({
      options: { "env-path": { type: "string" }, rpc: { type: "string" }, run: { type: "boolean" }, rules: { type: "string" } },
      args: argv,
      strict: true,
      allowPositionals: false,
    }).values;
  } catch (err) {
    throw new CgError(ERR_USAGE, `${err instanceof Error ? err.message : String(err)}. ${USAGE}`);
  }
  const path = values["env-path"] ?? envPath;
  refuseForgeDotenv(forgeDotenv);
  if (!existsSync(path)) throw new CgError(ERR_ENV_FILE, `${path} not found. ${USAGE}`);
  refuseOpenEnvFile(statSync(path).mode, path);
  const envText = readFileSync(path, "utf8");
  const plan = mainnetPreflight(envText, env);
  const keys = values.run === true ? runKeys(envText) : undefined; // before any network read
  // Review H3: --run takes the lock before it checks for a record, so a second --run started at the
  // same moment refuses here instead of also passing the record check. A checks-only run takes no
  // lock but refuses while one exists, so it never reports "every check passed" during a run.
  let release: (() => void) | undefined;
  if (keys !== undefined) release = acquireRunLock(lockFile);
  else if (existsSync(lockFile)) throw runLockRefusal(lockFile);
  let rpc: string;
  let rulesFile: string;
  try {
    // A second --run would deploy again and overwrite the record (or a rehearsal's leftovers). Checked
    // in both modes (review H4), so the checks-only run never reports "every check passed" when --run
    // would then refuse.
    const existing = recordFiles.filter((f) => existsSync(f));
    if (existing.length > 0) {
      const broadcast = existing.some(isMainnetBroadcastDir)
        ? " Never continue it with forge script --resume (review G1): pause any guard it deployed and move these aside first."
        : "";
      throw new CgError(ERR_USAGE, `${existing.map(shown).join(", ")} already exist: there is an Arbitrum One record. Move them away first if this is really a new run.${broadcast} Nothing was sent`);
    }
    rulesFile = values.rules ?? DEFAULT_RULES_FILE;
    // Review V3: both modes load the rules file, so a checks-only run never reports "every check
    // passed" for rules --run would refuse. A bad file stops here, before any RPC read or deploy.
    loadRules(rulesFile);
    log.info("demo-mainnet preflight: OK (offline checks only, nothing sent)");
    log.info(`OWNER_ADDRESS=${plan.owner}`);
    log.info(`AGENT_ADDRESS=${plan.agent}`);
    log.info(`GUARDIAN_ADDRESS=${plan.guardian}`);
    log.info(`TEAM_WALLET=${plan.teamWallet} (ownership moves here, two-step)`);

    // Read-only RPC checks, still before anything is sent (runbook review MR8, MR7).
    const set = (v: string | undefined): string | undefined => (v !== undefined && v.trim() !== "" ? v.trim() : undefined);
    rpc = set(values.rpc) ?? set(env.ARBITRUM_ONE_RPC_URL) ?? set(envValue(envText, "ARBITRUM_ONE_RPC_URL")) ?? DEFAULT_ARBITRUM_ONE_RPC;
    if (rpc !== DEFAULT_ARBITRUM_ONE_RPC) registerUrlSecrets(rpc); // review H2: a provider key never prints
    const client = createPublicClient({ chain: arbitrum, transport: http(rpc) });
    assertArbitrumOne(await client.getChainId());
    const [gasPrice, owner, agent, guardian, head] = await Promise.all([
      client.getGasPrice(),
      client.getBalance({ address: plan.owner }),
      client.getBalance({ address: plan.agent }),
      client.getBalance({ address: plan.guardian }),
      client.getBlock(),
    ]);
    const need = assertFunded({ owner, agent, guardian }, gasPrice);
    assertNotNearDayEnd(Number(head.timestamp));
    log.info(`Arbitrum One (chain ${ARBITRUM_ONE_CHAIN_ID}): read-only checks OK, gas price ${formatGwei(gasPrice)} gwei`);
    log.info(`  owner ${formatEther(owner)} ETH (needs about ${formatEther(need.owner)}), agent ${formatEther(agent)} (about ${formatEther(need.agent)}), guardian ${formatEther(guardian)} (about ${formatEther(need.guardian)})`);
  } catch (err) {
    release?.(); // refused before anything was sent: nothing to keep the lock for
    throw err;
  }

  if (keys === undefined || release === undefined) {
    throw new CgError(ERR_NOT_READY, "every check passed. To deploy guards A and B and run the demo on Arbitrum One, run again with ARGS='--run'. Nothing was sent.");
  }
  log.info("--run: deploying guards A and B on Arbitrum One and running the demo story.");
  let code: number;
  try {
    code = await run({ rpc, plan, keys, rulesFile });
  } catch (err) {
    // Something may have been sent. Keep the lock, so no new --run starts until the operator has
    // followed the part-way procedure (pause, move the files aside, a new go).
    log.error(`${shown(lockFile)} is kept: the run stopped part-way. Follow docs/M8_RUN_SHEET.md section 9 before any new run.`);
    throw err;
  }
  release(); // the record files now refuse any second run
  return code;
}

if (isMain(import.meta.url)) void runCli(() => main());
