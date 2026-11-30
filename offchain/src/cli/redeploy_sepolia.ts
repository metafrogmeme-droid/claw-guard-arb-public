// SPDX-License-Identifier: MIT
// `make redeploy-sepolia ARGS='--new-owner 0x… [--check]'` (owner decision U11): fresh guards A, B
// and C on Arbitrum Sepolia with the hardened ClawGuard, then ownership step 1 to the owner's own
// wallet. Run by the operator computer only, with the throwaway test keys from `make keys` (the
// owner's own wallet never signs here; it only accepts afterwards). Prototype. Test networks only.
//
//  0. refusals first: CI (ERR_CI_REFUSED), any chain but 421614 (mainnets ERR_MAINNET_REFUSED), a
//     missing or demo-key --new-owner; --check stops after the preflight and sends nothing;
//  1. copies today's deployments/421614-{A,B,C,demo}.json to deployments/superseded/<date>/;
//  2. runs the demo-sepolia story: deploys guards A and B, runs every scenario, records the run and
//     fills docs/VERIFY.md (a run that does not end in DEMO OK stops here, nothing is handed over);
//  3. deploys guard C with contracts/script/Deploy.s.sol;
//  4. writes each guard's creation block into its deployments file (the web app scans logs from
//     there; the creation transaction goes into docs/VERIFY.md only: a 64-hex value in a file the
//     web bundle imports would trip the bundle's key scan);
//  5. transferOwnership(--new-owner) on A, B and C with the test owner key, and reads pendingOwner back;
//  6. lists the new guards and the superseded ones in docs/VERIFY.md.
// Next steps (printed): make verify-sepolia, acceptOwnership in the new owner's wallet for each
// guard, then the owner actions in docs/VERIFY.md section C again.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Address, type Hex, createPublicClient, createWalletClient, formatEther, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia } from "viem/chains";
import { envValue } from "../envfile.js";
import { CgError, ERR_ENV_FILE, ERR_NEEDS_FUNDS, ERR_NOT_READY, ERR_USAGE } from "../errors.js";
import { log } from "../log.js";
import { DEFAULT_ENV_FILE, REPO_ROOT } from "../paths.js";
import {
  GUARDS_END,
  GUARDS_START,
  GUARD_LABELS,
  type GuardLabel,
  type GuardRow,
  SUPERSEDED_END,
  SUPERSEDED_START,
  appendBetween,
  guardCreation,
  parseNewOwner,
  renderGuards,
  replaceBetween,
  supersededDir,
  supersededLines,
} from "../redeploy.js";
import { clawGuardAbi } from "../sdk/abi.js";
import { DEFAULT_RULES_FILE } from "../sdk/rules.js";
import { OWNER_RUN_BUDGET_WEI, assertSepoliaChain, loadSepoliaKeys, refuseSepoliaInCi } from "../sepolia.js";
import { type SepoliaRun, parseBroadcast } from "../sepolia_record.js";
import { isMain, runCli } from "./common.js";
import { main as demoSepolia } from "./demo_sepolia.js";
import { forgeDeploy } from "./story.js";

export const USAGE = "Usage: make redeploy-sepolia ARGS='--new-owner 0xYourWallet [--check] [--rpc URL] [--env-path PATH]'";
const DEFAULT_SEPOLIA_RPC = "https://sepolia-rollup.arbitrum.io/rpc";
const DEPLOYMENTS = `${REPO_ROOT}deployments`;
const VERIFY_DOC = `${REPO_ROOT}docs/VERIFY.md`;
const BROADCAST_LATEST = `${REPO_ROOT}contracts/broadcast/Deploy.s.sol/421614/run-latest.json`;
/** Guard C's deploy plus three transferOwnership calls, on top of the demo story's own budget. */
export const EXTRA_BUDGET_WEI = parseEther("0.002");

const file = (label: GuardLabel | "demo"): string => `${DEPLOYMENTS}/421614-${label}.json`;
const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  refuseSepoliaInCi(env); // before parsing flags or reading any file
  let values;
  try {
    values = parseArgs({
      args: argv,
      options: { "new-owner": { type: "string" }, check: { type: "boolean" }, rpc: { type: "string" }, "env-path": { type: "string" } },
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
  const newOwner = parseNewOwner(values["new-owner"], [keys.owner.address, keys.agent.address, keys.guardian.address]);
  const rpc = values.rpc ?? env.ARBITRUM_SEPOLIA_RPC_URL ?? envValue(envText, "ARBITRUM_SEPOLIA_RPC_URL") ?? DEFAULT_SEPOLIA_RPC;
  const client = createPublicClient({ chain: arbitrumSepolia, transport: http(rpc) });
  assertSepoliaChain(await client.getChainId());

  const balance = await client.getBalance({ address: keys.owner.address });
  const needed = OWNER_RUN_BUDGET_WEI + EXTRA_BUDGET_WEI;
  log.info(`redeploy-sepolia: guards A, B and C on Arbitrum Sepolia, then ownership step 1 to ${newOwner}`);
  log.info(`OWNER_ADDRESS ${keys.owner.address} (test key) holds ${formatEther(balance)} test ETH; this run needs about ${formatEther(needed)}`);
  if (balance < needed) throw new CgError(ERR_NEEDS_FUNDS, `OWNER_ADDRESS needs at least ${formatEther(needed)} test ETH. Nothing was sent.`);
  const old = GUARD_LABELS.filter((l) => existsSync(file(l))).map((l) => ({ label: l, guard: readJson(file(l)).guard as Address }));
  for (const o of old) log.info(`guard ${o.label} today: ${o.guard} (will be listed as superseded)`);
  if (values.check === true) {
    const code = await demoSepolia(["--check", "--rpc", rpc, "--env-path", envPath], env);
    log.info(`redeploy-sepolia --check: ${code === 0 ? "OK" : "the demo preflight did not pass"}. Nothing was sent.`);
    return code;
  }

  // 1. Keep today's records.
  const archive = supersededDir(new Date(), (name) => existsSync(`${DEPLOYMENTS}/superseded/${name}`));
  mkdirSync(`${DEPLOYMENTS}/superseded/${archive}`, { recursive: true });
  for (const l of [...GUARD_LABELS, "demo"] as const) if (existsSync(file(l))) copyFileSync(file(l), `${DEPLOYMENTS}/superseded/${archive}/421614-${l}.json`);
  log.info(`kept the current records in deployments/superseded/${archive}/`);

  // 2. Guards A and B with the whole demo story (needs the test owner key as owner while it runs).
  const code = await demoSepolia(["--rpc", rpc, "--env-path", envPath], env);
  if (code !== 0) throw new CgError(ERR_NOT_READY, "the demo story did not end in DEMO OK; guard C was not deployed and no ownership was handed over");

  // 3. Guard C.
  forgeDeploy({ rpc, ownerKey: keys.owner.key, agent: keys.agent.address, guardian: keys.guardian.address, rulesFile: DEFAULT_RULES_FILE, out: file("C"), label: "C" });
  const creationC = guardCreation(parseBroadcast(readFileSync(BROADCAST_LATEST, "utf8")), "C");

  // 4. Creation blocks into the deployments files.
  const run = readJson(file("demo")) as unknown as SepoliaRun;
  const creation: Record<GuardLabel, Hex> = {
    A: guardCreation(run.deployments.find((d) => d.label === "A")?.txs ?? [], "A"),
    B: guardCreation(run.deployments.find((d) => d.label === "B")?.txs ?? [], "B"),
    C: creationC,
  };
  const guards = {} as Record<GuardLabel, Address>;
  const blocks = {} as Record<GuardLabel, bigint>;
  for (const l of GUARD_LABELS) {
    const receipt = await client.getTransactionReceipt({ hash: creation[l] });
    const f = readJson(file(l));
    guards[l] = f.guard as Address;
    blocks[l] = receipt.blockNumber;
    writeFileSync(file(l), `${JSON.stringify({ ...f, deployBlock: Number(receipt.blockNumber) }, null, 2)}\n`);
  }

  // 5. Ownership step 1, from the test owner key.
  const wallet = createWalletClient({ account: privateKeyToAccount(keys.owner.key.reveal() as Hex), chain: arbitrumSepolia, transport: http(rpc) });
  const rows: GuardRow[] = [];
  for (const l of GUARD_LABELS) {
    const hash = await wallet.writeContract({ address: guards[l], abi: clawGuardAbi, functionName: "transferOwnership", args: [newOwner] });
    const r = await client.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new CgError(ERR_NOT_READY, `transferOwnership on guard ${l} reverted: https://sepolia.arbiscan.io/tx/${hash}`);
    const pending = await client.readContract({ address: guards[l], abi: clawGuardAbi, functionName: "pendingOwner" });
    if (pending !== newOwner) throw new CgError(ERR_NOT_READY, `guard ${l} reports pending owner ${pending}, expected ${newOwner}`);
    log.info(`guard ${l} ${guards[l]}: pending owner ${newOwner} (tx https://sepolia.arbiscan.io/tx/${hash})`);
    rows.push({ label: l, guard: guards[l], deployBlock: blocks[l], creationTx: creation[l], pendingOwner: pending });
  }

  // 6. docs/VERIFY.md.
  let doc = readFileSync(VERIFY_DOC, "utf8");
  doc = replaceBetween(doc, GUARDS_START, GUARDS_END, renderGuards(rows, new Date().toISOString().slice(0, 10), newOwner));
  doc = appendBetween(doc, SUPERSEDED_START, SUPERSEDED_END, supersededLines(old, archive));
  writeFileSync(VERIFY_DOC, doc);

  log.info("redeploy-sepolia: done. Next:");
  log.info("  1. make verify-sepolia   (guards A, B and C)");
  log.info(`  2. in ${newOwner}'s own wallet: acceptOwnership() on guards A, B and C (Arbiscan, Write Contract)`);
  log.info("  3. the owner actions in docs/VERIFY.md section C again, on the new guards");
  log.info("  4. commit deployments/ and docs/VERIFY.md");
  return 0;
}

if (isMain(import.meta.url)) void runCli(() => main());
