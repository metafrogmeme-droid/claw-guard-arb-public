// The Claw Guard demo story, shared by `make demo` (local anvil) and
// `make demo-sepolia` (Arbitrum Sepolia): deploy guards A and B with contracts/script/Deploy.s.sol,
// run the plan from agent/scenarios.ts, print every decision as one of the three allowed strings,
// check each one against the plan, and read all receipts back from the logs.
// The owner key reaches forge only through its environment; forge output is shown only on failure,
// redacted by runCli.
import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { type Address, isAddress, type Chain, type Hex, type PublicClient, type Transport, maxUint128 } from "viem";
import { type DemoPlan, type Step, type StepResult, finalLine, planDemo, summarize } from "../agent/scenarios.js";
import { GuardClient, type Wallet } from "../sdk/client.js";
import { decode } from "../sdk/decode.js";
import { type Secret, log } from "../log.js";
import { cleanForgeEnv, withForgeFixed } from "../forge_env.js";
import { FORGE_CWD, isEthRpcUrl } from "../mainnet_preflight.js";
import { REPO_ROOT } from "../paths.js";
import { readReceipts, tally } from "../sdk/receipts.js";
import type { DemoRules } from "../sdk/rules.js";
import type { StepRecord } from "../sepolia_record.js";

export const HEADERS: Record<Step["scenario"], string> = {
  normal: "normal: the agent trades within your rules (guard A)",
  injection: "injection: the agent follows a poisoned message (guard A)",
  confirm: "confirm: an order above your confirm threshold (guard B)",
  pause: "pause: the guardian stops the agent (guard B)",
  keys: "keys: the agent key tries owner actions (guard B)",
};

/** undefined when the result is what the plan expects, else a one-line reason. */
export function checkResult(step: Step, result: StepResult): string | undefined {
  const e = step.expect;
  if (e.type === "receipt") {
    if (result.type !== "receipt") return `expected a receipt, got ${result.type}`;
    if (result.outcome !== e.outcome || result.reason !== e.reason) {
      return `expected "${decode(e.outcome, e.reason, step.details)}", got "${decode(result.outcome, result.reason, step.details)}"`;
    }
    return undefined;
  }
  if (e.type === "reverts") return result.type === "reverted" ? undefined : "expected the guard to refuse the call";
  return result.type === "done" ? undefined : `expected no receipt, got ${result.type}`;
}

export interface Deployed {
  guard: Address;
  token: Address;
}

export interface ForgeDeployOptions {
  rpc: string;
  ownerKey: Secret;
  agent: Address;
  guardian: Address;
  rulesFile: string;
  /** deployments/<file>.json written by Deploy.s.sol */
  out: string;
  label: string;
  /** Extra variables for forge (never a key other than the owner's). */
  extraEnv?: NodeJS.ProcessEnv;
  /**
   * Arbitrum One only (`make demo-mainnet ARGS='--run'`, after every check passed): forge gets
   * MAINNET_GO=yes, the team wallet (Deploy.s.sol starts the two-step ownership move to it) and the
   * owner address (which must match the key). Left out on test networks.
   */
  mainnet?: { teamWallet: Address; ownerAddress: Address };
}

/**
 * forge's environment for one Deploy.s.sol run. On test networks every mainnet variable is removed,
 * so the script's guards decide; MAINNET_GO reaches forge only through `mainnet`, never from the
 * caller's environment (a stray MAINNET_GO in the shell is dropped).
 */
export function forgeEnv(o: ForgeDeployOptions, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const ours: Record<string, string> = {
    ...(Object.fromEntries(Object.entries(o.extraEnv ?? {}).filter((e): e is [string, string] => e[1] !== undefined))),
    OWNER_PRIVATE_KEY: o.ownerKey.reveal(),
    AGENT_ADDRESS: o.agent,
    GUARDIAN_ADDRESS: o.guardian,
    RULES_FILE: o.rulesFile,
    DEPLOYMENT_OUT: o.out,
    // Review H2: the RPC URL reaches forge through its config variable, never on the command line
    // (where `ps` would show a provider key in it).
    FOUNDRY_ETH_RPC_URL: o.rpc,
  };
  if (o.mainnet !== undefined) {
    // Review Q1 (option B): on Arbitrum One forge starts from a clean environment. Only the allowed
    // shell names (PATH, HOME, temp, locale, Windows system variables) reach it; every FOUNDRY_*,
    // ETH_*, DAPP_*, VERIFIER_*, CHAIN, MESC_*, XDG_*, proxy, CA or unknown variable is dropped, in
    // any case, and MESC is disabled. Review J1: the broadcast folder is pinned to this repo.
    return cleanForgeEnv(base, {
      ...ours,
      FOUNDRY_BROADCAST: MAINNET_BROADCAST_ROOT,
      MAINNET_GO: "yes",
      TEAM_WALLET: o.mainnet.teamWallet,
      OWNER_ADDRESS: o.mainnet.ownerAddress,
    });
  }
  // Test networks keep the caller's environment, as before, minus every mainnet variable.
  const env: NodeJS.ProcessEnv = { ...base, ...ours };
  // Review H2, P1: ETH_RPC_URL in any case, so the deploy goes to the checked RPC.
  for (const k of Object.keys(env)) if (isEthRpcUrl(k)) delete env[k];
  delete env.OWNER_ADDRESS;
  delete env.TEAM_WALLET;
  delete env.MAINNET_GO;
  // Review Q1, second layer: MESC is disabled on every network.
  return withForgeFixed(env);
}

/** forge's arguments for one deploy: no RPC URL and no key on the command line (review H2). */
export const FORGE_DEPLOY_ARGS = ["script", "script/Deploy.s.sol", "--broadcast", "--slow"] as const;

/** Deploy one guard with Deploy.s.sol. */
/** Where forge writes its broadcast files on the Arbitrum One path (review J1). */
export const MAINNET_BROADCAST_ROOT = `${REPO_ROOT}contracts/broadcast`;

/**
 * Review J2: a Deploy.s.sol run that failed. The script writes the deployment file during forge's
 * local run, before forge simulates and broadcasts, so when that file did not exist before this run,
 * its guard address is the predicted one: possibly deployed (the failure came after the guard's
 * creation landed) or not (nothing was sent). The message is the same as before. Review L6: also
 * thrown, with no address, when forge exits 0 but the deployment file cannot be read.
 */
export class DeployFailedError extends Error {
  constructor(
    message: string,
    readonly label: string,
    readonly possibleGuard: Address | undefined,
  ) {
    super(message);
    this.name = "DeployFailedError";
  }
}

/** The guard address in a deployment file this run wrote, if any (review J2). */
function writtenGuard(out: string, existedBefore: boolean): Address | undefined {
  if (existedBefore || !existsSync(out)) return undefined;
  try {
    const guard = (JSON.parse(readFileSync(out, "utf8")) as { guard?: unknown }).guard;
    return typeof guard === "string" && isAddress(guard) ? guard : undefined;
  } catch {
    return undefined;
  }
}

type Spawn = (cmd: string, args: string[], opts: Parameters<typeof spawnSync>[2]) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "error">;

export function forgeDeploy(o: ForgeDeployOptions, spawn: Spawn = spawnSync as unknown as Spawn): Deployed {
  const env = forgeEnv(o);
  const existedBefore = existsSync(o.out);
  const run = spawn("forge", [...FORGE_DEPLOY_ARGS], {
    cwd: FORGE_CWD,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error !== undefined || run.status !== 0) {
    const tail = `${run.stdout ?? ""}${run.stderr ?? ""}`.split("\n").slice(-15).join("\n");
    throw new DeployFailedError(`deploying guard ${o.label} failed:\n${tail}`, o.label, writtenGuard(o.out, existedBefore)); // runCli redacts the key
  }
  let d: { guard: Address; token: Address };
  try {
    d = JSON.parse(readFileSync(o.out, "utf8")) as { guard: Address; token: Address };
  } catch (err) {
    // Review L6: forge reported success, so a guard may be live, but its address cannot be read.
    throw new DeployFailedError(`deploying guard ${o.label}: forge exited 0 but the deployment file could not be read (${err instanceof Error ? err.message : String(err)})`, o.label, undefined);
  }
  // Review P5: a file without a valid guard address (e.g. {}) is a failed deploy too, never a
  // "confirmed" guard of undefined in the pause hint.
  if (typeof d !== "object" || d === null || typeof d.guard !== "string" || !isAddress(d.guard)) {
    throw new DeployFailedError(`deploying guard ${o.label}: forge exited 0 but the deployment file has no valid guard address`, o.label, undefined);
  }
  return { guard: d.guard, token: d.token };
}

async function runStep(step: Step, c: GuardClient, w: Record<Step["actor"], Wallet>, ids: Map<string, bigint>): Promise<StepResult> {
  const a = step.action;
  switch (a.type) {
    case "order":
    case "transfer": {
      const r = a.type === "order" ? await c.proposeOrder(w.agent, a.order) : await c.proposeTransfer(w.agent, a.transfer);
      ids.set(step.label, r.id);
      return { type: "receipt", outcome: r.outcome, reason: r.reason };
    }
    case "approve": {
      const id = ids.get(a.ref);
      if (id === undefined) throw new Error(`step ${step.label}: no receipt id for step ${a.ref}`);
      const r = await c.approvePending(w.owner, id);
      return { type: "receipt", outcome: r.outcome, reason: r.reason };
    }
    case "pause":
      await c.pause(w.guardian);
      return { type: "done" };
    case "unpause":
      await c.unpause(w.owner);
      return { type: "done" };
    case "agentCall": {
      const args =
        a.fn === "setLimits"
          ? [{ maxOrderNotional: maxUint128, dailyCap: maxUint128, maxOrdersPerDay: 4_294_967_295, maxLeverage: 255, expiresAt: 2n ** 63n, confirmAbove: maxUint128 }]
          : a.fn === "withdraw"
            ? [c.token, w.agent.account.address, 1n]
            : [];
      const res = await c.tryCall(w.agent, a.fn, args);
      return res.reverted ? { type: "reverted" } : { type: "done" };
    }
  }
}

export function describeResult(step: Step, result: StepResult, id: bigint | undefined): string {
  if (result.type === "receipt") return `#${id ?? "?"} ${decode(result.outcome, result.reason, step.details)}`;
  if (result.type === "reverted") return "refused by the guard (NotOwner): the agent key cannot do this";
  return step.action.type === "pause" ? "the guard is paused" : "the guard is running again";
}

export interface StoryOptions {
  publicClient: PublicClient<Transport, Chain>;
  wallets: Record<Step["actor"], Wallet>;
  rules: DemoRules;
  /** Deploys guard A or B (called once each, A first). */
  deployGuard: (label: "A" | "B") => Deployed;
  /** First block to read receipts from (the block before the first deploy). */
  fromBlock: bigint;
  started: number;
}

export interface StoryResult {
  code: number;
  a: Deployed;
  b: Deployed;
  steps: StepRecord[];
  receipts: string;
  final: string;
}

/** Deploy both guards, run the plan and check it. Returns exit code 0 only on DEMO OK. */
export async function runStory(o: StoryOptions): Promise<StoryResult> {
  const { publicClient, wallets } = o;
  const a = o.deployGuard("A");
  const b = o.deployGuard("B");
  log.info(`Deployed guard A ${a.guard} and guard B ${b.guard}`);
  const block = await publicClient.getBlock();
  const plan: DemoPlan = planDemo(o.rules, Number(block.timestamp));
  let sent: Hex[] = [];
  const onTx = (h: Hex): void => {
    sent.push(h);
  };
  const clients = { A: new GuardClient(publicClient, a.guard, a.token, onTx), B: new GuardClient(publicClient, b.guard, b.token, onTx) };

  const results = new Map<string, StepResult>();
  const records: StepRecord[] = [];
  const mismatches: string[] = [];
  const ids = { A: new Map<string, bigint>(), B: new Map<string, bigint>() };
  let scenario = "";
  for (const step of plan.steps) {
    if (step.scenario !== scenario) {
      scenario = step.scenario;
      log.info(`\n== ${HEADERS[step.scenario]} ==`);
      if (scenario === "injection") log.info(`agent reads demo/poisoned_message.txt (demo fixture): "${plan.fixtureSubject}"`);
    }
    sent = [];
    const result = await runStep(step, clients[step.guard], wallets, ids[step.guard]);
    results.set(step.label, result);
    const ref = step.action.type === "approve" ? ids[step.guard].get(step.action.ref) : ids[step.guard].get(step.label);
    const text = describeResult(step, result, ref);
    log.info(`step ${step.label} (${step.actor}): ${step.title}${step.quote === undefined ? "" : `  [${step.quote}]`}`);
    log.info(`  ${text}`);
    records.push({ label: step.label, actor: step.actor, title: `${step.title} (guard ${step.guard})`, result: text, txs: [...sent] });
    const bad = checkResult(step, result);
    if (bad !== undefined) {
      mismatches.push(`step ${step.label}: ${bad}`);
      log.info(`  MISMATCH: ${bad}`);
    }
  }

  const ra = tally(await readReceipts(publicClient, a.guard, o.fromBlock));
  const rb = tally(await readReceipts(publicClient, b.guard, o.fromBlock));
  const receipts = `Receipts read back from the logs: guard A ${ra.allowed} allowed, ${ra.blocked} blocked; guard B ${rb.allowed} allowed, ${rb.blocked} blocked, ${rb.neededOk} needed your OK.`;
  log.info(`\n${receipts}`);
  const summary = summarize(plan.steps, results);
  const sameAsPlan = JSON.stringify(summary) === JSON.stringify(plan.summary);
  if (!sameAsPlan) mismatches.push(`totals differ from the plan: ${finalLine(plan.summary)}`);
  log.info(`Demo took ${Math.round((Date.now() - o.started) / 1000)} s.`);
  if (mismatches.length > 0) {
    const failed = finalLine(summary).replace(/^DEMO OK/, "DEMO FAILED");
    log.info(failed);
    for (const m of mismatches) log.error(m);
    return { code: 1, a, b, steps: records, receipts, final: failed };
  }
  const final = finalLine(summary);
  log.info(final);
  return { code: final.startsWith("DEMO OK") ? 0 : 1, a, b, steps: records, receipts, final };
}
