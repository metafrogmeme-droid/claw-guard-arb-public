// SPDX-License-Identifier: MIT
// `make stylus-sepolia ARGS='…'` (M6 6.4): the Stylus policy engine on Arbitrum Sepolia. Run by the
// operator computer only, with the test owner key from `make keys`. Prototype. Test networks only.
//
//   --check          (default) offline and read-only checks, `cargo stylus check` against the RPC; sends nothing
//   --deploy         deploy and activate the engine (cargo stylus deploy), then run all shared vectors
//                    through it and through guard B's PolicyEngineSol with eth_call; writes
//                    deployments/421614-stylus.json (addresses and tx hashes, no keys)
//   --set-engine     guard B only, and only with USE_STYLUS_ENGINE=true in .env (the owner's OK):
//                    re-runs the vectors live, then guard B's owner calls setEngine(stylus)
//   --revert-engine  guard B back to the PolicyEngineSol it was deployed with
//   --cache-bid      (M6 6.6) cache the deployed engine in ArbOS: the CacheManager's minimum bid, never
//                    above 0.001 test ETH, placed with `cargo stylus cache bid`; then checks it is cached
//   --gas            (M6 6.6) read-only: L2 gas of PolicyEngineSol vs the Stylus engine on every valid
//                    shared vector (NodeInterface.gasEstimateComponents); --write-readme fills the
//                    README's Sepolia gas block
//
// Refusals that have no override: CI (ERR_CI_REFUSED); Arbitrum One and every other mainnet
// (ERR_MAINNET_REFUSED); any chain but 421614. `--local-nitro` rehearses the same steps on a local Nitro
// dev node (chain 412346, localhost RPC) with throwaway keys; see scripts/stylus-rehearsal.sh.
// The owner key reaches cargo-stylus only as a mode-600 file in a private temp dir, deleted after.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { type Address, type Chain, type Hex, type PublicClient, createPublicClient, createWalletClient, defineChain, formatEther, http, keccak256, parseAbi, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia } from "viem/chains";
import { envValue } from "../envfile.js";
import { CgError, ERR_CI_REFUSED, ERR_ENV_FILE, ERR_NEEDS_FUNDS, ERR_NOT_READY, ERR_USAGE } from "../errors.js";
import { log } from "../log.js";
import { DEFAULT_ENV_FILE, REPO_ROOT } from "../paths.js";
import { clawGuardAbi } from "../sdk/abi.js";
import { loadSepoliaKeys } from "../sepolia.js";
import {
  type DiffSummary,
  type GuardFile,
  NITRO_DEVNODE_CHAIN_ID,
  type StylusRecord,
  type Target,
  assertActivationsOpen,
  assertCacheBid,
  assertDiffClean,
  assertStylusChain,
  assertSwitchAllowed,
  parseCacheBidTx,
  parseGuardFile,
  parseStylusDeploy,
  parseStylusRecord,
  pickAction,
  renderStylusRecord,
  stripAnsi,
} from "../stylus_deploy.js";
import { isMain, runCli } from "./common.js";
import { diff, loadVectors } from "./engine_diff.js";
import { README, SEPOLIA_GAS_END, SEPOLIA_GAS_START, measureEngines, nodeInterfaceEstimator, renderTable, replaceBlock } from "./engine_gas.js";

export const USAGE =
  "Usage: make stylus-sepolia ARGS='[--check | --deploy | --set-engine | --revert-engine | --cache-bid | --gas [--write-readme]] [--rpc URL] [--env-path PATH] [--no-docker]' " +
  "(rehearsal: --local-nitro --guard-file FILE --record-file FILE)";
const DEFAULT_SEPOLIA_RPC = "https://sepolia-rollup.arbitrum.io/rpc";
const GUARD_B_FILE = `${REPO_ROOT}deployments/421614-B.json`;
const RECORD_FILE = `${REPO_ROOT}deployments/421614-stylus.json`;
const CRATE_DIR = `${REPO_ROOT}stylus/policy-engine`;
const EXPLORER = "https://sepolia.arbiscan.io";
/** Deploy plus activation on Arbitrum Sepolia costs well under 0.001 test ETH (data fee about 0.0001); wide margin. */
export const STYLUS_DEPLOY_BUDGET_WEI = parseEther("0.002");
/** One setEngine call. */
export const SWITCH_BUDGET_WEI = parseEther("0.0002");

const devnode: Chain = defineChain({ id: NITRO_DEVNODE_CHAIN_ID, name: "Nitro dev node", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:8547"] } } });

const link = (local: boolean, kind: "tx" | "address", v: string): string => (local ? v : `${EXPLORER}/${kind}/${v}`);

function readJson(file: string): unknown {
  if (!existsSync(file)) throw new CgError(ERR_ENV_FILE, `${file} not found`);
  return JSON.parse(readFileSync(file, "utf8"));
}

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if ((env.CI ?? "").trim() !== "") throw new CgError(ERR_CI_REFUSED, "CI never deploys or switches an engine (the CI variable is set); CI runs scripts/engine-diff.sh on a local node");
  let values;
  try {
    values = parseArgs({
      args: argv,
      options: {
        check: { type: "boolean" },
        deploy: { type: "boolean" },
        "set-engine": { type: "boolean" },
        "revert-engine": { type: "boolean" },
        rpc: { type: "string" },
        "env-path": { type: "string" },
        "no-docker": { type: "boolean" },
        "local-nitro": { type: "boolean" },
        "guard-file": { type: "string" },
        "record-file": { type: "string" },
        "cache-bid": { type: "boolean" },
        gas: { type: "boolean" },
        "write-readme": { type: "boolean" },
      },
      strict: true,
      allowPositionals: false,
    }).values;
  } catch (err) {
    throw new CgError(ERR_USAGE, `${err instanceof Error ? err.message : String(err)}. ${USAGE}`);
  }
  const action = pickAction(values);
  const local = values["local-nitro"] === true;
  const target: Target = local ? { kind: "local-nitro" } : { kind: "sepolia" };
  if (!local && (values["guard-file"] !== undefined || values["record-file"] !== undefined)) {
    throw new CgError(ERR_USAGE, "--guard-file and --record-file are for the --local-nitro rehearsal only; on Arbitrum Sepolia the guard is always guard B (deployments/421614-B.json)");
  }
  if (local && (values["guard-file"] === undefined || values["record-file"] === undefined)) throw new CgError(ERR_USAGE, `--local-nitro needs --guard-file and --record-file. ${USAGE}`);
  if (values["write-readme"] === true && (action !== "gas" || local)) {
    throw new CgError(ERR_USAGE, "--write-readme goes with --gas on Arbitrum Sepolia only (the README's Sepolia gas block)");
  }
  const guardPath = values["guard-file"] ?? GUARD_B_FILE;
  const recordPath = values["record-file"] ?? RECORD_FILE;

  const envPath = values["env-path"] ?? DEFAULT_ENV_FILE;
  if (!existsSync(envPath)) throw new CgError(ERR_ENV_FILE, `${envPath} not found; run \`make keys\` first`);
  const envText = readFileSync(envPath, "utf8");
  if (action === "set-engine") assertSwitchAllowed(envText); // the owner's OK, before any network call
  const owner = loadSepoliaKeys(envText).owner;
  const rpc = values.rpc ?? (local ? "http://127.0.0.1:8547" : (env.ARBITRUM_SEPOLIA_RPC_URL ?? envValue(envText, "ARBITRUM_SEPOLIA_RPC_URL") ?? DEFAULT_SEPOLIA_RPC));
  const chain = local ? devnode : arbitrumSepolia;
  const client = createPublicClient({ chain, transport: http(rpc) });

  const chainId = await client.getChainId();
  assertStylusChain(chainId, target, rpc);
  if (action === "check" || action === "deploy" || action === "cache-bid") {
    // Before cargo-stylus, before the key file, before any transaction: a paused chain stops here.
    const gas = await client.readContract({ address: ARB_WASM, abi: arbWasmAbi, functionName: "activationGas" }).catch(() => undefined);
    assertActivationsOpen(gas);
  }
  const g = parseGuardFile(readJson(guardPath), guardPath, chainId);
  const [liveOwner, liveEngine, balance] = await Promise.all([
    client.readContract({ address: g.guard, abi: clawGuardAbi, functionName: "owner" }),
    client.readContract({ address: g.guard, abi: clawGuardAbi, functionName: "engine" }),
    client.getBalance({ address: owner.address }),
  ]);
  const isOwner = liveOwner === owner.address;
  log.info(`chain ${chainId}${local ? " (local Nitro dev node, rehearsal)" : " (Arbitrum Sepolia)"}`);
  log.info(`guard B ${link(local, "address", g.guard)}: owner ${liveOwner}${isOwner ? " (OWNER_ADDRESS)" : " (not OWNER_ADDRESS)"}, engine ${liveEngine}${liveEngine === g.engine ? " (PolicyEngineSol from its deploy)" : ""}`);
  log.info(`OWNER_ADDRESS ${owner.address} holds ${formatEther(balance)} test ETH`);

  switch (action) {
    case "check":
      return check(rpc, balance, recordPath, chainId, values["no-docker"] === true || local);
    case "deploy":
      return deploy(rpc, local, owner.key.reveal(), balance, g, recordPath, chainId, values["no-docker"] === true || local);
    case "set-engine":
    case "revert-engine": {
      if (!isOwner) throw new CgError(ERR_NOT_READY, `OWNER_ADDRESS ${owner.address} is not guard B's owner (${liveOwner}); only the owner can set the engine. Nothing was sent.`);
      if (balance < SWITCH_BUDGET_WEI) throw new CgError(ERR_NEEDS_FUNDS, `OWNER_ADDRESS ${owner.address} needs at least ${formatEther(SWITCH_BUDGET_WEI)} test ETH. Nothing was sent.`);
      const record = parseStylusRecord(readJson(recordPath), recordPath, chainId);
      if (record.guard !== g.guard) throw new CgError(ERR_NOT_READY, `${recordPath} was made for guard ${record.guard}, not guard B ${g.guard}. Nothing was sent.`);
      const to = action === "set-engine" ? record.engine : g.engine;
      if (action === "set-engine") {
        log.info(`re-running the shared vectors live before the switch: PolicyEngineSol ${g.engine} vs Stylus ${record.engine}`);
        assertDiffClean(await runDiff(rpc, g.engine, record.engine));
      }
      if (liveEngine === to) {
        log.info(`guard B already uses ${to}; nothing to send`);
        return 0;
      }
      const account = privateKeyToAccount(owner.key.reveal() as Hex);
      const wallet = createWalletClient({ account, chain, transport: http(rpc) });
      const hash = await wallet.writeContract({ address: g.guard, abi: clawGuardAbi, functionName: "setEngine", args: [to] });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new CgError(ERR_NOT_READY, `setEngine reverted: ${link(local, "tx", hash)}`);
      const now = await client.readContract({ address: g.guard, abi: clawGuardAbi, functionName: "engine" });
      if (now !== to) throw new CgError(ERR_NOT_READY, `guard B reports engine ${now} after setEngine, expected ${to}`);
      writeFileSync(recordPath, renderStylusRecord({ ...record, ...(action === "set-engine" ? { setEngineTx: hash } : { revertEngineTx: hash }) }));
      log.info(`guard B now uses ${action === "set-engine" ? "the Stylus engine" : "PolicyEngineSol"} ${link(local, "address", to)} (setEngine ${link(local, "tx", hash)}); ${recordPath} updated`);
      return 0;
    }
    case "cache-bid": {
      const record = parseStylusRecord(readJson(recordPath), recordPath, chainId);
      const manager = await cacheManager(client);
      if (await isCached(client, record.engine)) {
        log.info(`the Stylus engine ${record.engine} is already cached in ArbOS; nothing to send`);
        return 0;
      }
      if (await client.readContract({ address: manager, abi: cacheManagerAbi, functionName: "isPaused" })) throw new CgError(ERR_NOT_READY, "cache bids are paused on this chain's CacheManager. Nothing was sent.");
      const bid = assertCacheBid(BigInt(await client.readContract({ address: manager, abi: cacheManagerAbi, functionName: "getMinBid", args: [record.engine] })));
      if (balance < bid + SWITCH_BUDGET_WEI) throw new CgError(ERR_NEEDS_FUNDS, `OWNER_ADDRESS ${owner.address} needs at least ${formatEther(bid + SWITCH_BUDGET_WEI)} test ETH for the bid and gas. Nothing was sent.`);
      log.info(`CacheManager ${manager}: minimum bid ${formatEther(bid)} ETH for ${record.engine}; bidding exactly that`);
      const res = withKeyFile(owner.key.reveal(), (keyFile) => cargoStylus(["cache", "bid", "-e", rpc, "--private-key-path", keyFile, record.engine, bid.toString()]));
      log.info(res.out.trim());
      if (!res.ok) throw new CgError(ERR_NOT_READY, "cargo stylus cache bid failed; see its output above");
      if (!(await isCached(client, record.engine))) throw new CgError(ERR_NOT_READY, `the bid went out but ArbOS does not report ${record.engine} as cached`);
      const tx = parseCacheBidTx(res.out);
      writeFileSync(recordPath, renderStylusRecord({ ...record, cacheBidWei: bid.toString(), ...(tx === undefined ? {} : { cacheBidTx: tx }) }));
      log.info(`the Stylus engine is cached in ArbOS${tx === undefined ? "" : ` (bid ${link(local, "tx", tx)})`}; ${recordPath} updated. Next: --gas`);
      return 0;
    }
    case "gas": {
      const record = parseStylusRecord(readJson(recordPath), recordPath, chainId);
      const cached = await isCached(client, record.engine).catch(() => false);
      if (!cached) log.info(`note: the Stylus engine ${record.engine} is not cached in ArbOS (run --cache-bid first for the cached figure)`);
      log.info(`measuring L2 gas on ${loadVectors().count} shared vectors (read-only, NodeInterface.gasEstimateComponents)`);
      const engine = await measureEngines(nodeInterfaceEstimator(rpc), g.engine, record.engine, loadVectors());
      const context = `Arbitrum Sepolia: guard B's PolicyEngineSol ${g.engine} and the Stylus engine ${record.engine}, ${cached ? "cached in ArbOS" : "not cached"}, ${new Date().toISOString().slice(0, 10)}.`;
      const source = local ? "from `make stylus-sepolia ARGS='--gas'` on a local Nitro dev node, not Arbitrum Sepolia" : "on Arbitrum Sepolia, from `make stylus-sepolia ARGS='--gas'` (read-only)";
      const table = renderTable(engine, undefined, local ? context.replace("Arbitrum Sepolia", "local Nitro dev node") : context, source);
      log.info(table);
      if (values["write-readme"] === true) {
        writeFileSync(README, replaceBlock(readFileSync(README, "utf8"), table, SEPOLIA_GAS_START, SEPOLIA_GAS_END));
        log.info("README.md updated (Sepolia gas block); commit it with deployments/421614-stylus.json");
      }
      return 0;
    }
  }
}

const ARB_WASM = "0x0000000000000000000000000000000000000071" as const;
const arbWasmAbi = parseAbi(["function activationGas() view returns (uint64)"]);
const ARB_WASM_CACHE = "0x0000000000000000000000000000000000000072" as const;
const arbWasmCacheAbi = parseAbi(["function allCacheManagers() view returns (address[])", "function codehashIsCached(bytes32 codehash) view returns (bool)"]);
const cacheManagerAbi = parseAbi(["function isPaused() view returns (bool)", "function getMinBid(address program) view returns (uint192)"]);
type ReadClient = Pick<PublicClient, "readContract" | "getCode">;

async function cacheManager(client: ReadClient): Promise<Address> {
  const managers = await client.readContract({ address: ARB_WASM_CACHE, abi: arbWasmCacheAbi, functionName: "allCacheManagers" });
  const last = managers.at(-1);
  if (last === undefined) throw new CgError(ERR_NOT_READY, "this chain has no Stylus CacheManager (a local Nitro dev node has none), so the engine cannot be cached here. Nothing was sent.");
  return last;
}

async function isCached(client: ReadClient, program: Address): Promise<boolean> {
  const code = await client.getCode({ address: program });
  if (code === undefined) throw new CgError(ERR_NOT_READY, `no code at ${program}`);
  return client.readContract({ address: ARB_WASM_CACHE, abi: arbWasmCacheAbi, functionName: "codehashIsCached", args: [keccak256(code)] });
}

/** The owner key as a mode-600 file in a private temp dir, deleted right after `run`. */
function withKeyFile<T>(key: string, run: (keyFile: string) => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), "cg-stylus-"));
  try {
    const keyFile = path.join(dir, "key");
    writeFileSync(keyFile, key, { mode: 0o600 });
    return run(keyFile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runDiff(rpc: string, sol: Address, stylus: Address): Promise<DiffSummary> {
  const res = await diff(rpc, sol, stylus, loadVectors());
  for (const m of res.mismatches) log.error(m);
  const summary = { vectors: res.vectors, identical: res.vectors - res.mismatches.length, different: res.mismatches.length };
  log.info(`engine-diff: ${summary.vectors} vectors, ${summary.identical} identical, ${summary.different} different`);
  return summary;
}

function cargoStylus(args: string[]): { ok: boolean; out: string } {
  const run = spawnSync("cargo", ["stylus", ...args], { cwd: CRATE_DIR, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
  const out = stripAnsi(`${run.stdout}${run.stderr}`);
  return { ok: run.status === 0, out };
}

function check(rpc: string, balance: bigint, recordPath: string, chainId: number, noDocker: boolean): number {
  if (existsSync(recordPath)) {
    const r = parseStylusRecord(readJson(recordPath), recordPath, chainId);
    log.info(`already deployed: Stylus engine ${r.engine} (vectors: ${r.diff.identical} of ${r.diff.vectors} identical)`);
  }
  const c = cargoStylus(["check", "-e", rpc]);
  log.info(c.out.trim());
  if (!c.ok) throw new CgError(ERR_NOT_READY, "cargo stylus check failed; see its output above");
  if (balance < STYLUS_DEPLOY_BUDGET_WEI) log.info(`--deploy needs at least ${formatEther(STYLUS_DEPLOY_BUDGET_WEI)} test ETH on OWNER_ADDRESS`);
  log.info(`stylus-sepolia --check: OK. Nothing was sent. --deploy would deploy and activate the engine${noDocker ? "" : " (reproducible Docker build)"}, then compare it with guard B's PolicyEngineSol on every shared vector.`);
  return 0;
}

function deploy(rpc: string, local: boolean, key: string, balance: bigint, g: GuardFile, recordPath: string, chainId: number, noDocker: boolean): Promise<number> {
  if (existsSync(recordPath)) throw new CgError(ERR_NOT_READY, `${recordPath} exists: the engine is already deployed. Move the file away to deploy a new one. Nothing was sent.`);
  if (balance < STYLUS_DEPLOY_BUDGET_WEI) throw new CgError(ERR_NEEDS_FUNDS, `OWNER_ADDRESS needs at least ${formatEther(STYLUS_DEPLOY_BUDGET_WEI)} test ETH on Arbitrum Sepolia (faucet: docs/VERIFY.md). Nothing was sent.`);
  const res = withKeyFile(key, (keyFile) => cargoStylus(["deploy", "-e", rpc, "--private-key-path", keyFile, ...(noDocker ? ["--no-verify"] : [])]));
  log.info(res.out.trim());
  if (!res.ok) throw new CgError(ERR_NOT_READY, "cargo stylus deploy failed; see its output above");
  const out = parseStylusDeploy(res.out);
  log.info(`Stylus engine ${link(local, "address", out.engine)} (deploy ${link(local, "tx", out.deployTx)}${out.activationTx === undefined ? "" : `, activation ${link(local, "tx", out.activationTx)}`})`);
  log.info(`comparing with guard B's PolicyEngineSol ${g.engine} on every shared vector (eth_call, read-only)`);
  return runDiff(rpc, g.engine, out.engine).then((d) => {
    const record: StylusRecord = { chainId, engine: out.engine, deployTx: out.deployTx, activationTx: out.activationTx ?? null, guard: g.guard, solEngine: g.engine, diff: d };
    writeFileSync(recordPath, renderStylusRecord(record));
    log.info(`wrote ${recordPath}. guard B still uses PolicyEngineSol; the switch is a separate step (--set-engine, needs USE_STYLUS_ENGINE=true).`);
    return d.different === 0 ? 0 : 1;
  });
}

if (isMain(import.meta.url)) void runCli(() => main());
