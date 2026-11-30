// SPDX-License-Identifier: MIT
// `npm --prefix offchain run engine-diff -- --sol <address> --stylus <address> [--rpc <url>]`
// M6 6.3: the differential test. Sends every shared engine vector (contracts/test/fixtures/
// engine_vectors.json) to the deployed PolicyEngineSol and the deployed Stylus engine with eth_call
// on a LOCAL node, and checks that both return byte-identical answers (or both revert with
// InvalidProposal()) and that the answers are the model's. Read-only: no transaction, no key.
// Run by scripts/engine-diff.sh.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { getAddress, type Hex } from "viem";
import { log } from "../log.js";
import { isMain, runCli } from "./common.js";
import { VECTORS_FILE } from "./gen_vectors.js";

const SELECTOR = { order: "0xc860f183", transfer: "0x928495a0" } as const; // = forge inspect PolicyEngineSol methodIdentifiers
const INVALID_PROPOSAL = "0xee032808";
const LOCAL = new Set(["127.0.0.1", "localhost"]);

export interface VectorFile {
  count: number;
  kind: ("order" | "transfer")[];
  note: string[];
  input: Hex[];
  expect: (Hex | "invalid")[];
}

type Answer = { ok: true; data: Hex } | { ok: false; data: Hex };

/** Raw eth_call: returns the bytes on success, the revert bytes on failure. */
async function call(rpc: string, to: Hex, data: Hex): Promise<Answer> {
  const res = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }) });
  const body = (await res.json()) as { result?: Hex; error?: { data?: Hex; message?: string } };
  if (body.result !== undefined) return { ok: true, data: body.result };
  return { ok: false, data: body.error?.data ?? "0x" };
}

export interface DiffResult {
  readonly vectors: number;
  readonly mismatches: string[];
}

/** The shared vectors (contracts/test/fixtures/engine_vectors.json). */
export const loadVectors = (path: string = VECTORS_FILE): VectorFile => JSON.parse(readFileSync(path, "utf8")) as VectorFile;

export async function diff(rpc: string, sol: Hex, stylus: Hex, file: VectorFile): Promise<DiffResult> {
  const mismatches: string[] = [];
  for (let i = 0; i < file.count; i++) {
    const kind = file.kind[i] ?? "order";
    const data = `${SELECTOR[kind]}${(file.input[i] ?? "0x").slice(2)}` as Hex;
    const [a, b] = await Promise.all([call(rpc, sol, data), call(rpc, stylus, data)]);
    const label = `vector ${i} (${kind}: ${file.note[i] ?? ""})`;
    const want = file.expect[i];
    if (a.ok !== b.ok || a.data !== b.data) mismatches.push(`${label}: Solidity ${a.ok ? "returned" : "reverted"} ${a.data}, Stylus ${b.ok ? "returned" : "reverted"} ${b.data}`);
    else if (want === "invalid" ? a.ok || a.data !== INVALID_PROPOSAL : !a.ok || a.data !== want) mismatches.push(`${label}: both engines answered ${a.data}, the model expects ${want ?? "?"}`);
  }
  return { vectors: file.count, mismatches };
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { sol: { type: "string" }, stylus: { type: "string" }, rpc: { type: "string", default: "http://127.0.0.1:8547" } } });
  if (values.sol === undefined || values.stylus === undefined) throw new Error("usage: engine-diff --sol <address> --stylus <address> [--rpc <url>]");
  if (!LOCAL.has(new URL(values.rpc).hostname)) throw new Error("engine-diff runs against a local node only");
  const file = loadVectors();
  const res = await diff(values.rpc, getAddress(values.sol), getAddress(values.stylus), file);
  for (const m of res.mismatches) log.error(m);
  log.info(`engine-diff: ${res.vectors} vectors, ${res.vectors - res.mismatches.length} identical, ${res.mismatches.length} different`);
  return res.mismatches.length === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) void runCli(main);
