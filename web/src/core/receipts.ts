// SPDX-License-Identifier: MIT
// Receipts for the Receipts page: Decision logs read in chunks from the deploy block, with retry and
// backoff, cancellable. Parsing and wording come from the SDK (receipts.ts, decode.ts); this file
// never writes a verdict string of its own.
import { clawGuardAbi } from "@sdk/abi";
import { decode, type DecisionDetails } from "@sdk/decode";
import { kindName } from "@sdk/enums";
import { receiptsFromLogs, type Receipt } from "@sdk/receipts";
import type { Address } from "viem";
import { NOT_YET } from "./format";
import { blockRanges } from "./logRanges";
import { DEFAULT_LOG_CHUNK, type ReadClient } from "./reads";

/**
 * Exactly one of the three verdict strings, or "not yet available" for a pair the guard cannot emit
 * (an unknown code from a newer contract, a corrupt log). Never a fourth string.
 */
export function verdictText(outcome: number, reason: number, details: DecisionDetails = {}): string {
  try {
    return decode(outcome, reason, details);
  } catch {
    return NOT_YET;
  }
}

export function kindText(kind: number): string {
  try {
    return kindName(kind);
  } catch {
    return NOT_YET;
  }
}

const DECISION = clawGuardAbi.find((e) => e.type === "event" && e.name === "Decision");
if (DECISION?.type !== "event") throw new Error("Decision event missing from the ABI");

export interface FetchOptions {
  /** Blocks per getLogs call. */
  readonly chunk?: bigint;
  /** Retries per chunk after the first try. */
  readonly retries?: number;
  /** First backoff delay; doubles on each retry. */
  readonly baseDelayMs?: number;
  readonly signal?: AbortSignal;
  /** Injected for tests. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const abortError = () => new DOMException("receipts read cancelled", "AbortError");

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(abortError());
      return;
    }
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(abortError());
      },
      { once: true },
    );
  });

export interface ReceiptsResult {
  readonly receipts: Receipt[];
  readonly scannedTo: bigint;
}

export async function fetchReceipts(client: ReadClient, guard: Address, fromBlock: bigint, opts: FetchOptions = {}): Promise<ReceiptsResult> {
  const { chunk = DEFAULT_LOG_CHUNK, retries = 3, baseDelayMs = 500, signal, sleep: wait = sleep } = opts;
  const head = await client.getBlockNumber({ cacheTime: 0 }); // never a cached head: right after a write the scan must reach the new block (T25)
  const receipts: Receipt[] = [];
  for (const range of blockRanges(fromBlock, head, chunk)) {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted === true) throw abortError();
      try {
        const logs = await client.getLogs({ address: guard, event: DECISION, ...range });
        receipts.push(...receiptsFromLogs(logs));
        break;
      } catch (err) {
        if (attempt >= retries) throw err;
        await wait(baseDelayMs * 2 ** attempt, signal);
      }
    }
  }
  return { receipts, scannedTo: head };
}
