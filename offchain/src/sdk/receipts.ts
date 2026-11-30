// Receipts reader: Decision events straight from logs (eth_getLogs), no
// indexer. Each receipt formats as "#<id> " + exactly one of the three user-facing strings.
import { type Address, type Hex, type Log, type PublicClient, parseEventLogs } from "viem";
import { clawGuardAbi } from "./abi.js";
import { type DecisionDetails, decode } from "./decode.js";
import { Outcome } from "./enums.js";

export interface Receipt {
  id: bigint;
  agent: Address;
  kind: number;
  outcome: number;
  reason: number;
  payloadHash: Hex;
  ts: bigint;
  blockNumber: bigint;
  txHash: Hex;
  logIndex: number;
}

/** Decision receipts in `logs` (other events are ignored), in log order. */
export function receiptsFromLogs(logs: Log[]): Receipt[] {
  return parseEventLogs({ abi: clawGuardAbi, eventName: "Decision", logs }).map((l) => ({
    id: l.args.id,
    agent: l.args.agent,
    kind: l.args.kind,
    outcome: l.args.outcome,
    reason: l.args.reasonCode,
    payloadHash: l.args.payloadHash,
    ts: l.args.ts,
    blockNumber: l.blockNumber ?? 0n,
    txHash: l.transactionHash ?? "0x",
    logIndex: l.logIndex ?? 0,
  }));
}

/** Every receipt one guard wrote, from `fromBlock` on. */
export async function readReceipts(client: Pick<PublicClient, "getLogs">, guard: Address, fromBlock = 0n): Promise<Receipt[]> {
  const logs = await client.getLogs({
    address: guard,
    event: clawGuardAbi.find((e) => e.type === "event" && e.name === "Decision") as Extract<
      (typeof clawGuardAbi)[number],
      { type: "event"; name: "Decision" }
    >,
    fromBlock,
  });
  return receiptsFromLogs(logs);
}

/** "#<id> Allowed: within your limits" (or Blocked by your rule / Needs your OK). */
export function formatReceipt(r: Receipt, details: DecisionDetails = {}): string {
  return `#${r.id} ${decode(r.outcome, r.reason, details)}`;
}

/** Totals over receipts; a held order that was approved later counts once in each column. */
export function tally(receipts: Receipt[]): { allowed: number; blocked: number; neededOk: number } {
  return {
    allowed: receipts.filter((r) => r.outcome === Outcome.Allowed).length,
    blocked: receipts.filter((r) => r.outcome === Outcome.Blocked).length,
    neededOk: receipts.filter((r) => r.outcome === Outcome.NeedsOwnerOk).length,
  };
}
