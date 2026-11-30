// SPDX-License-Identifier: MIT
// Read-only chain access for the Guard and Rules pages. Takes a minimal client so tests run against
// a fake; the app passes a viem public client. No wallet, no writes.
import { clawGuardAbi, testTokenAbi } from "@sdk/abi";
import type { Address, Hex, PublicClient } from "viem";
import type { GuardProbe } from "./guardRef";
import { blockRanges } from "./logRanges";
import { listedFromLogs, type RulesLog } from "./rulesFromLogs";

export type ReadClient = Pick<PublicClient, "readContract" | "getCode" | "getContractEvents" | "getBlockNumber" | "getLogs">;

export interface GuardState {
  readonly owner: Address;
  readonly pendingOwner: Address;
  readonly agent: Address;
  readonly guardian: Address;
  readonly engine: Address;
  readonly venue: Address;
  readonly paused: boolean;
  readonly nextId: bigint;
  readonly today: { readonly spent: bigint; readonly count: number };
}

export interface Limits {
  readonly maxOrderNotional: bigint;
  readonly dailyCap: bigint;
  readonly maxOrdersPerDay: number;
  readonly maxLeverage: number;
  readonly expiresAt: bigint;
  readonly confirmAbove: bigint;
}

export interface TokenEntry {
  readonly address: Address;
  readonly listed: boolean;
  readonly maxPerTransfer: bigint;
  /** From the token's decimals(); undefined when it does not answer (shown as "not yet available"). */
  readonly decimals: number | undefined;
}

/** Markets, tokens and receivers: found through logs, values re-read from the contract. */
export interface ListedRules {
  readonly markets: readonly { readonly id: Hex; readonly listed: boolean; readonly maxSize: bigint }[];
  readonly tokens: readonly TokenEntry[];
  readonly receivers: readonly Address[];
  /** Last block included in the log scan. */
  readonly scannedTo: bigint;
}

export interface RulesState {
  readonly limits: Limits;
  /** Undefined when the guard's deploy block is unknown (a pasted guard): no blind full-chain scan. */
  readonly lists: ListedRules | undefined;
}

export const probeFor = (client: ReadClient): GuardProbe => ({
  getCode: (address) => client.getCode({ address }),
  readOwner: (address) => client.readContract({ address, abi: clawGuardAbi, functionName: "owner" }),
});

export async function readGuard(client: ReadClient, address: Address): Promise<GuardState> {
  const read = { address, abi: clawGuardAbi } as const;
  const [owner, pendingOwner, agent, guardian, engine, venue, paused, nextId, today] = await Promise.all([
    client.readContract({ ...read, functionName: "owner" }),
    client.readContract({ ...read, functionName: "pendingOwner" }),
    client.readContract({ ...read, functionName: "agent" }),
    client.readContract({ ...read, functionName: "guardian" }),
    client.readContract({ ...read, functionName: "engine" }),
    client.readContract({ ...read, functionName: "venue" }),
    client.readContract({ ...read, functionName: "paused" }),
    client.readContract({ ...read, functionName: "nextId" }),
    client.readContract({ ...read, functionName: "today" }),
  ]);
  return { owner, pendingOwner, agent, guardian, engine, venue, paused, nextId, today: { spent: today.spent, count: today.count } };
}

const RULE_EVENTS = clawGuardAbi.filter(
  (item) => item.type === "event" && (item.name === "MarketSet" || item.name === "TokenSet" || item.name === "ReceiverSet"),
);

/** Default getLogs range: well under the limits of public Arbitrum RPCs. */
export const DEFAULT_LOG_CHUNK = 50_000n;

export async function readRules(client: ReadClient, address: Address, fromBlock: bigint | undefined, chunk: bigint = DEFAULT_LOG_CHUNK): Promise<RulesState> {
  const [limits, lists] = await Promise.all([
    client.readContract({ address, abi: clawGuardAbi, functionName: "limits" }),
    fromBlock === undefined ? Promise.resolve(undefined) : readListed(client, address, fromBlock, chunk),
  ]);
  return { limits, lists };
}

async function readListed(client: ReadClient, address: Address, fromBlock: bigint, chunk: bigint): Promise<ListedRules> {
  const read = { address, abi: clawGuardAbi } as const;
  const head = await client.getBlockNumber({ cacheTime: 0 }); // never a cached head: right after a write the scan must reach the new block (T25)
  const logs: RulesLog[] = [];
  for (const range of blockRanges(fromBlock, head, chunk)) {
    const batch = await client.getContractEvents({ address, abi: RULE_EVENTS, ...range, strict: true });
    logs.push(...(batch as unknown as RulesLog[]));
  }
  const listed = listedFromLogs(logs);
  const [markets, tokens, receivers] = await Promise.all([
    Promise.all(listed.markets.map(async (id) => ({ id, ...(await client.readContract({ ...read, functionName: "market", args: [id] })) }))),
    Promise.all(
      listed.tokens.map(async (t) => {
        const [rule, decimals] = await Promise.all([
          client.readContract({ ...read, functionName: "token", args: [t] }),
          client.readContract({ address: t, abi: testTokenAbi, functionName: "decimals" }).catch(() => undefined),
        ]);
        return { address: t, ...rule, decimals };
      }),
    ),
    Promise.all(listed.receivers.map(async (r) => ((await client.readContract({ ...read, functionName: "isReceiver", args: [r] })) ? r : null))),
  ]);
  return {
    markets: markets.filter((m) => m.listed),
    tokens: tokens.filter((t) => t.listed),
    receivers: receivers.filter((r): r is Address => r !== null),
    scannedTo: head,
  };
}

/** Current rule for one market, token or receiver: the "before" side of an editor diff. */
export async function readMarketRule(client: ReadClient, guard: Address, id: Hex): Promise<{ listed: boolean; maxSize: bigint }> {
  const r = await client.readContract({ address: guard, abi: clawGuardAbi, functionName: "market", args: [id] });
  return { listed: r.listed, maxSize: r.maxSize };
}

export async function readTokenRule(client: ReadClient, guard: Address, token: Address): Promise<{ listed: boolean; maxPerTransfer: bigint; decimals: number | undefined }> {
  const [rule, decimals] = await Promise.all([
    client.readContract({ address: guard, abi: clawGuardAbi, functionName: "token", args: [token] }),
    client.readContract({ address: token, abi: testTokenAbi, functionName: "decimals" }).catch(() => undefined),
  ]);
  return { listed: rule.listed, maxPerTransfer: rule.maxPerTransfer, decimals };
}

export const readReceiverListed = (client: ReadClient, guard: Address, receiver: Address): Promise<boolean> =>
  client.readContract({ address: guard, abi: clawGuardAbi, functionName: "isReceiver", args: [receiver] });

/** The orders the guard still holds, for the given candidate ids (isPending first, then pendingOrder). */
export async function readHeldOrders(client: ReadClient, guard: Address, ids: readonly bigint[]): Promise<Map<bigint, PendingOrder>> {
  const read = { address: guard, abi: clawGuardAbi } as const;
  const rows = await Promise.all(
    ids.map(async (id) => {
      if (!(await client.readContract({ ...read, functionName: "isPending", args: [id] }))) return null;
      const order = await client.readContract({ ...read, functionName: "pendingOrder", args: [id] });
      return [id, order] as const;
    }),
  );
  return new Map(rows.filter((r): r is NonNullable<typeof r> => r !== null));
}

export interface PendingOrder {
  readonly market: Hex;
  readonly isBuy: boolean;
  readonly size: bigint;
  readonly limitPrice: bigint;
  readonly leverage: number;
  readonly ownerOkRequested: boolean;
}
