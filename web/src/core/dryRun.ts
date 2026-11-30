// SPDX-License-Identifier: MIT
// "Try an order" (5.9, owner decision U6): what would the guard say to this order right now?
// Read-only: the guard's rules and today's counters are read at one block, then the guard's own
// policy engine answers checkOrder through eth_call at that same block. No wallet, no transaction,
// no receipt. The wording comes from the SDK decoder, so the answer is always one of the three
// verdict strings (or "not yet available").
import { clawGuardAbi, policyEngineAbi } from "@sdk/abi";
import type { DecisionDetails } from "@sdk/decode";
import { notional as orderValue } from "@sdk/units";
import type { Address, PublicClient } from "viem";
import type { Order } from "./pending";
import { verdictText } from "./receipts";
import { parseMarketName, parseQuoteInput, parseSizeInput, parseWhole, type Parsed } from "./rulesEdit";

export type DryRunClient = Pick<PublicClient, "readContract" | "getBlock">;

export interface TryOrderForm {
  readonly market: string;
  readonly side: "buy" | "sell";
  readonly size: string;
  readonly limitPrice: string;
  readonly leverage: string;
  readonly askOwner: boolean;
}

export const EMPTY_TRY_ORDER: TryOrderForm = { market: "BTC", side: "buy", size: "", limitPrice: "", leverage: "1", askOwner: false };

export interface ParsedTry {
  readonly order: Order;
  /** The market name as typed (already checked: 1-16 letters or digits), for the verdict text. */
  readonly marketName: string;
}

/** The form as an Order, or the first problem in plain words. Zero size or price is refused here, as the engine would. */
export function parseTryOrder(f: TryOrderForm): Parsed<ParsedTry> {
  const market = parseMarketName(f.market);
  if (!market.ok) return market;
  const size = parseSizeInput(f.size, "size");
  if (!size.ok) return size;
  if (size.value === 0n) return { ok: false, reason: "The size must be more than 0." };
  const price = parseQuoteInput(f.limitPrice, "limit price");
  if (!price.ok) return price;
  if (price.value === 0n) return { ok: false, reason: "The limit price must be more than 0." };
  const leverage = parseWhole(f.leverage, 1n, 255n, "leverage");
  if (!leverage.ok) return leverage;
  return {
    ok: true,
    value: {
      order: { market: market.value, isBuy: f.side === "buy", size: size.value, limitPrice: price.value, leverage: leverage.value, ownerOkRequested: f.askOwner },
      marketName: f.market.trim(),
    },
  };
}

export interface DryRunResult {
  /** One of the three verdict strings, or "not yet available" for a pair the guard cannot emit. */
  readonly verdict: string;
  readonly outcome: number;
  readonly reason: number;
  /** Order value (size × limit price, rounded up), quote units, 6 dp. */
  readonly notional: bigint;
  /** The engine that answered: the one the guard points at (Solidity or Stylus). */
  readonly engine: Address;
  /** Every read and the engine call used this block. */
  readonly blockNumber: bigint;
}

export class DryRunError extends Error {
  override name = "DryRunError";
}

/**
 * Reads the guard's engine, limits, the order's market rule, today's counters and the pause flag at the
 * latest block, then asks that engine checkOrder with the same Context the guard would build
 * (paused, the block's timestamp, today). The guard's own proposeOrder adds nothing to this answer
 * except the venue check, which a deployed guard always passes.
 */
export async function dryRunOrder(client: DryRunClient, guard: Address, t: ParsedTry): Promise<DryRunResult> {
  const block = await client.getBlock({ blockTag: "latest" });
  const at = { address: guard, abi: clawGuardAbi, blockNumber: block.number } as const;
  const [engine, paused, limits, market, today] = await Promise.all([
    client.readContract({ ...at, functionName: "engine" }),
    client.readContract({ ...at, functionName: "paused" }),
    client.readContract({ ...at, functionName: "limits" }),
    client.readContract({ ...at, functionName: "market", args: [t.order.market] }),
    client.readContract({ ...at, functionName: "today" }),
  ]);
  let answer: readonly [number, number, bigint];
  try {
    answer = await client.readContract({
      address: engine,
      abi: policyEngineAbi,
      functionName: "checkOrder",
      args: [t.order, market, limits, { paused, timestamp: block.timestamp, today }],
      blockNumber: block.number,
    });
  } catch {
    throw new DryRunError("The guard's engine did not answer this order.");
  }
  const [outcome, reason, notional] = answer;
  const details: DecisionDetails = { market: t.marketName, leverage: t.order.leverage, maxLeverage: limits.maxLeverage };
  return { verdict: verdictText(outcome, reason, details), outcome, reason, notional, engine, blockNumber: block.number };
}

/** Order value as the guard counts it, for the form preview before the dry run. */
export const previewValue = (o: Order): bigint => orderValue(o.size, o.limitPrice);
