// SPDX-License-Identifier: MIT
// Held orders (T23): a NeedsOwnerOk receipt whose order the guard still holds. Before approve is
// offered, the order read back with pendingOrder(id) must hash to the receipt's payloadHash, exactly
// as the contract computes it (keccak256(abi.encode(order))). A held order that was approved or
// rejected has a second receipt with the same id; that one is shown as the outcome. A held order
// proposed by an agent key the owner has since replaced can only be rejected (contract: U12, R4).
import { clawGuardAbi } from "@sdk/abi";
import { Outcome } from "@sdk/enums";
import type { Receipt } from "@sdk/receipts";
import { formatQuote, formatSize, notional } from "@sdk/units";
import { encodeAbiParameters, isAddressEqual, keccak256, type Address, type Hex } from "viem";
import { marketLabel } from "./format";
import { verdictText } from "./receipts";

export interface Order {
  readonly market: Hex;
  readonly isBuy: boolean;
  readonly size: bigint;
  readonly limitPrice: bigint;
  readonly leverage: number;
  readonly ownerOkRequested: boolean;
}

const pendingOrderFn = clawGuardAbi.find((e) => e.type === "function" && e.name === "pendingOrder");
if (pendingOrderFn?.type !== "function") throw new Error("pendingOrder missing from the ABI");
const ORDER_TUPLE = pendingOrderFn.outputs;

/** keccak256(abi.encode(order)), the guard's payloadHash for an order. */
export const orderPayloadHash = (order: Order): Hex => keccak256(encodeAbiParameters(ORDER_TUPLE, [order]));

/** "buy 0.008 BTC, limit price 50000, 1x leverage (order value 400 quote units)". */
export function describeOrder(o: Order): string {
  const value = formatQuote(notional(o.size, o.limitPrice));
  const asked = o.ownerOkRequested ? "; the agent asked for your OK" : "";
  return `${o.isBuy ? "buy" : "sell"} ${formatSize(o.size)} ${marketLabel(o.market)}, limit price ${formatQuote(o.limitPrice)}, ${o.leverage}x leverage (order value ${value} quote units)${asked}`;
}

/** Ids whose latest receipt is NeedsOwnerOk: candidates to confirm with isPending(id). */
export function heldCandidateIds(receipts: readonly Receipt[]): bigint[] {
  const last = new Map<bigint, Receipt>();
  for (const r of receipts) last.set(r.id, r);
  return [...last.values()].filter((r) => r.outcome === Outcome.NeedsOwnerOk).map((r) => r.id);
}

export interface HeldItem {
  readonly id: bigint;
  readonly receipt: Receipt;
  readonly order: Order;
  readonly verdict: string;
  readonly description: string;
  /** Undefined when the held order matches the receipt; otherwise why approve is refused. */
  readonly mismatch: string | undefined;
}

export interface ResolvedItem {
  readonly id: bigint;
  readonly held: string;
  readonly outcome: string;
  readonly txHash: Hex;
}

export const MISMATCH = "The order the guard holds does not match its receipt. Approving is turned off; you can still reject it.";
export const FORMER_AGENT = "This order came from an agent key you have since replaced. The guard only lets you reject it.";

/**
 * Splits receipts into orders still waiting for the owner (confirmed on chain: `heldOrders` has the
 * order for every id that isPending) and orders the owner already approved or rejected. With the
 * guard's current agent, a held order from any other agent key gets approve turned off.
 */
export function pendingItems(
  receipts: readonly Receipt[],
  heldOrders: ReadonlyMap<bigint, Order>,
  currentAgent?: Address,
): { held: HeldItem[]; resolved: ResolvedItem[] } {
  const held: HeldItem[] = [];
  const resolved: ResolvedItem[] = [];
  const firstHold = new Map<bigint, Receipt>();
  for (const r of receipts) {
    if (r.outcome === Outcome.NeedsOwnerOk) {
      firstHold.set(r.id, r);
      continue;
    }
    const hold = firstHold.get(r.id);
    if (hold !== undefined) {
      resolved.push({ id: r.id, held: verdictText(hold.outcome, hold.reason), outcome: verdictText(r.outcome, r.reason), txHash: r.txHash });
      firstHold.delete(r.id);
    }
  }
  for (const [id, r] of firstHold) {
    const order = heldOrders.get(id);
    if (order === undefined) continue; // not held on chain (any more): nothing to approve
    held.push({
      id,
      receipt: r,
      order,
      verdict: verdictText(r.outcome, r.reason, { ownerAsked: order.ownerOkRequested }),
      description: describeOrder(order),
      mismatch:
        orderPayloadHash(order) !== r.payloadHash
          ? MISMATCH
          : currentAgent !== undefined && !isAddressEqual(r.agent, currentAgent)
            ? FORMER_AGENT
            : undefined,
    });
  }
  return { held, resolved: resolved.reverse() };
}

export const approveSummary = (item: HeldItem): string =>
  `Approve held order #${item.id}: ${item.description}.\nThe guard checks every other rule again now. If one fails, the order is blocked and nothing is sent to the venue.`;

export const rejectSummary = (item: HeldItem): string =>
  `Reject held order #${item.id}: ${item.description}.\nIts second receipt will say: Blocked by your rule: you did not give your OK.`;
