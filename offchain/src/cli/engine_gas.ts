// SPDX-License-Identifier: MIT
// `npm --prefix offchain run engine-gas -- --sol A --stylus B --guard-sol G1 --guard-stylus G2 --agent X [--write-readme]`
// M6 6.5 (PROPOSALS P7): the L2 gas of the same decisions with PolicyEngineSol and with the Stylus
// engine, on a LOCAL Arbitrum Nitro dev node (run by scripts/engine-gas.sh). Read-only.
//
// Arbitrum's eth_estimateGas includes the parent-chain (L1) data cost, which depends on calldata and
// the L1 price, not on the engine. NodeInterface.gasEstimateComponents (at 0x…C8) returns that part
// separately, so L2 gas = gasEstimate - gasEstimateForL1: execution plus the fixed intrinsic cost,
// which is the same for both engines because both receive the same calldata.
//   1. the engine call alone, for every valid shared vector (contracts/test/fixtures/engine_vectors.json);
//   2. the whole decision through a guard (proposeOrder from the agent), one guard per engine with the
//      same rules: what an agent pays per decision.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { type Address, type Hex, createPublicClient, encodeFunctionData, getAddress, http, parseAbi, stringToHex } from "viem";
import { log } from "../log.js";
import { REPO_ROOT } from "../paths.js";
import { clawGuardAbi } from "../sdk/abi.js";
import { isMain, runCli } from "./common.js";
import { type VectorFile, loadVectors } from "./engine_diff.js";

export const NODE_INTERFACE = "0x00000000000000000000000000000000000000C8" as const;
// Declared view: it is payable on chain, but NodeInterface is virtual and only ever eth_call-ed here.
const nodeInterfaceAbi = parseAbi([
  "function gasEstimateComponents(address to, bool contractCreation, bytes data) view returns (uint64 gasEstimate, uint64 gasEstimateForL1, uint256 baseFee, uint256 l1BaseFeeEstimate)",
]);
const SELECTOR = { order: "0xc860f183", transfer: "0x928495a0" } as const;
const LOCAL = new Set(["127.0.0.1", "localhost"]);
export const README = `${REPO_ROOT}README.md`;
export const GAS_START = "<!-- engine-gas:start -->";
export const GAS_END = "<!-- engine-gas:end -->";
/** The cached-engine table on Arbitrum Sepolia (M6 6.6), written by `make stylus-sepolia ARGS='--gas --write-readme'`. */
export const SEPOLIA_GAS_START = "<!-- engine-gas-sepolia:start -->";
export const SEPOLIA_GAS_END = "<!-- engine-gas-sepolia:end -->";
const LOCAL_SOURCE = "from `scripts/engine-gas.sh` on a local Nitro dev node, not Arbitrum Sepolia";

/** The engine-call rows: vector index and a short label. */
export const ENGINE_ROWS: readonly { readonly i: number; readonly label: string }[] = [
  { i: 0, label: "order within limits (Allowed)" },
  { i: 1, label: "order while paused (Blocked, first rule)" },
  { i: 4, label: "market not listed (Blocked)" },
  { i: 7, label: "leverage 50x (Blocked)" },
  { i: 24, label: "above the confirm threshold (Needs your OK)" },
  { i: 36, label: "transfer within limits (Allowed)" },
  { i: 40, label: "receiver not listed (Blocked)" },
];

/** The guard rows: an order the agent proposes (demo rules: BTC listed, 3x, confirm above 300). */
export const GUARD_ROWS: readonly { readonly label: string; readonly order: { market: string; size: bigint; leverage: number } }[] = [
  { label: "0.005 BTC at 50000, 1x (Allowed)", order: { market: "BTC", size: 500_000n, leverage: 1 } },
  { label: "DOGE: market not listed (blocked)", order: { market: "DOGE", size: 500_000n, leverage: 1 } },
  { label: "0.005 BTC at 50x: leverage above 3x (blocked)", order: { market: "BTC", size: 500_000n, leverage: 50 } },
  { label: "0.007 BTC (Needs your OK: above 300)", order: { market: "BTC", size: 700_000n, leverage: 1 } },
];
const PRICE = 50_000_000_000n; // 50000 quote units, 6 dp

export interface Pair {
  readonly label: string;
  readonly sol: bigint;
  readonly stylus: bigint;
}

type Estimator = (to: Address, data: Hex, from?: Address) => Promise<bigint>;

/** L2 gas of one call: gasEstimate minus its L1 data part. */
export function nodeInterfaceEstimator(rpc: string): Estimator {
  const client = createPublicClient({ transport: http(rpc) });
  return async (to, data, from) => {
    const call = { address: NODE_INTERFACE, abi: nodeInterfaceAbi, functionName: "gasEstimateComponents", args: [to, false, data] } as const;
    const [total, l1] = from === undefined ? await client.readContract(call) : await client.readContract({ ...call, account: from });
    return BigInt(total) - BigInt(l1);
  };
}

export async function measureEngines(est: Estimator, sol: Address, stylus: Address, file: VectorFile): Promise<{ rows: Pair[]; mean: Pair; valid: number }> {
  const rows: Pair[] = [];
  let sumSol = 0n;
  let sumSty = 0n;
  let valid = 0;
  for (let i = 0; i < file.count; i++) {
    if (file.expect[i] === "invalid") continue; // a revert has no gas to compare
    const data = `${SELECTOR[file.kind[i] ?? "order"]}${(file.input[i] ?? "0x").slice(2)}` as Hex;
    const [a, b] = await Promise.all([est(sol, data), est(stylus, data)]);
    sumSol += a;
    sumSty += b;
    valid += 1;
    const row = ENGINE_ROWS.find((r) => r.i === i);
    if (row) rows.push({ label: row.label, sol: a, stylus: b });
  }
  if (valid === 0) throw new Error("no valid vectors");
  return { rows, mean: { label: `mean over all ${valid} valid vectors`, sol: sumSol / BigInt(valid), stylus: sumSty / BigInt(valid) }, valid };
}

export async function measureGuards(est: Estimator, guardSol: Address, guardStylus: Address, agent: Address): Promise<Pair[]> {
  const out: Pair[] = [];
  for (const r of GUARD_ROWS) {
    const order = { market: stringToHex(r.order.market, { size: 32 }), isBuy: true, size: r.order.size, limitPrice: PRICE, leverage: r.order.leverage, ownerOkRequested: false };
    const data = encodeFunctionData({ abi: clawGuardAbi, functionName: "proposeOrder", args: [order] });
    const [a, b] = await Promise.all([est(guardSol, data, agent), est(guardStylus, data, agent)]);
    out.push({ label: r.label, sol: a, stylus: b });
  }
  return out;
}

const pct = (p: Pair): string => {
  const d = ((p.stylus - p.sol) * 1000n) / p.sol; // per mille, integer
  const sign = d > 0n ? "+" : d < 0n ? "−" : "±";
  const abs = d < 0n ? -d : d;
  return `${sign}${abs / 10n}.${abs % 10n}%`;
};
const fmt = (n: bigint): string => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const line = (p: Pair): string => `| ${p.label} | ${fmt(p.sol)} | ${fmt(p.stylus)} | ${pct(p)} |`;

export function renderTable(engine: { rows: Pair[]; mean: Pair }, guard: Pair[] | undefined, context: string, source: string = LOCAL_SOURCE): string {
  return [
    `L2 gas per call (\`NodeInterface.gasEstimateComponents\`, L1 data cost removed), ${source}.`,
    context,
    "",
    "| The engine call alone | PolicyEngineSol | Stylus engine | Stylus vs Sol |",
    "|---|---:|---:|---:|",
    ...engine.rows.map(line),
    `| **${engine.mean.label}** | **${fmt(engine.mean.sol)}** | **${fmt(engine.mean.stylus)}** | **${pct(engine.mean)}** |`,
    ...(guard === undefined
      ? []
      : ["", "| A whole decision: `proposeOrder` through a guard | guard + PolicyEngineSol | guard + Stylus engine | Stylus vs Sol |", "|---|---:|---:|---:|", ...guard.map(line)]),
  ].join("\n");
}

export function replaceBlock(doc: string, block: string, startMark: string, endMark: string): string {
  const start = doc.indexOf(startMark);
  const end = doc.indexOf(endMark);
  if (start < 0 || end < start) throw new Error(`README.md has no ${startMark} … ${endMark} block`);
  return `${doc.slice(0, start + startMark.length)}\n${block.trim()}\n${doc.slice(end)}`;
}

export const replaceGasBlock = (doc: string, block: string): string => replaceBlock(doc, block, GAS_START, GAS_END);

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      sol: { type: "string" },
      stylus: { type: "string" },
      "guard-sol": { type: "string" },
      "guard-stylus": { type: "string" },
      agent: { type: "string" },
      rpc: { type: "string", default: "http://127.0.0.1:8547" },
      context: { type: "string", default: "" },
      "write-readme": { type: "boolean" },
    },
  });
  const need = ["sol", "stylus", "guard-sol", "guard-stylus", "agent"] as const;
  for (const k of need) if (values[k] === undefined) throw new Error(`usage: engine-gas --${need.join(" --")} [--rpc URL] [--write-readme]`);
  if (!LOCAL.has(new URL(values.rpc).hostname)) throw new Error("engine-gas runs against a local node only");
  const a = (k: (typeof need)[number]): Address => getAddress(values[k] as string);
  const est = nodeInterfaceEstimator(values.rpc);
  const engine = await measureEngines(est, a("sol"), a("stylus"), loadVectors());
  const guard = await measureGuards(est, a("guard-sol"), a("guard-stylus"), a("agent"));
  const table = renderTable(engine, guard, values.context);
  log.info(table);
  if (values["write-readme"] === true) {
    writeFileSync(README, replaceGasBlock(readFileSync(README, "utf8"), table));
    log.info("engine-gas: README.md updated");
  }
  return 0;
}

if (isMain(import.meta.url)) void runCli(main);
