// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from "vitest";
import { checkGuardCandidate } from "../src/core/guardRef";
import { probeFor, readGuard, readMarketRule, readReceiverListed, readRules, readTokenRule, type ReadClient } from "../src/core/reads";

const GUARD = "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC" as const;
const OWNER = "0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a" as const;
const ZERO = "0x0000000000000000000000000000000000000000" as const;
const R1 = "0x1111111111111111111111111111111111111111" as const;
const R2 = "0x2222222222222222222222222222222222222222" as const;
const TOKEN = "0x15346167db7995373830Df3A762edC4D0F9F2F15" as const;
const BTC = `0x425443${"00".repeat(29)}` as const;
const DOGE = `0x444f4745${"00".repeat(28)}` as const;

const limits = { maxOrderNotional: 500_000_000n, dailyCap: 1_200_000_000n, maxOrdersPerDay: 10, maxLeverage: 3, expiresAt: 1_800_000_000n, confirmAbove: 300_000_000n };

function fakeClient(over: Partial<Record<string, unknown>> = {}) {
  const views: Record<string, unknown> = {
    owner: OWNER, pendingOwner: ZERO, agent: R1, guardian: R2, engine: R1, venue: R2, paused: false, nextId: 13n,
    today: { spent: 1_000_000_000n, count: 7 }, limits, ...over,
  };
  const readContract = vi.fn(({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
    if (functionName === "market") return Promise.resolve({ listed: args?.[0] === BTC, maxSize: args?.[0] === BTC ? 1_000_000n : 0n });
    if (functionName === "token") return Promise.resolve({ listed: true, maxPerTransfer: 5_000_000n });
    if (functionName === "isReceiver") return Promise.resolve(args?.[0] === R1);
    if (functionName === "decimals") return over.decimals === "revert" ? Promise.reject(new Error("revert")) : Promise.resolve(6);
    return Promise.resolve(views[functionName]);
  });
  const getContractEvents = vi.fn(({ fromBlock }: { fromBlock: bigint }) =>
    Promise.resolve(
      fromBlock === 100n
        ? [
            { eventName: "MarketSet", args: { market: BTC } },
            { eventName: "MarketSet", args: { market: DOGE } },
            { eventName: "ReceiverSet", args: { receiver: R1, listed: true } },
          ]
        : [
            { eventName: "TokenSet", args: { token: TOKEN } },
            { eventName: "ReceiverSet", args: { receiver: R2, listed: true } },
          ],
    ),
  );
  const client = {
    readContract,
    getContractEvents,
    getCode: vi.fn(() => Promise.resolve("0x6080" as const)),
    getBlockNumber: vi.fn(() => Promise.resolve(149n)),
  };
  return { client: client as unknown as ReadClient, readContract, getContractEvents };
}

describe("readGuard", () => {
  it("reads every role, the pause flag, the next id and today's counters", async () => {
    const { client } = fakeClient({ paused: true });
    expect(await readGuard(client, GUARD)).toEqual({
      owner: OWNER, pendingOwner: ZERO, agent: R1, guardian: R2, engine: R1, venue: R2, paused: true, nextId: 13n,
      today: { spent: 1_000_000_000n, count: 7 },
    });
  });
});

describe("readRules", () => {
  it("scans the logs in chunks from the deploy block and re-reads every entry from the contract", async () => {
    const { client, getContractEvents } = fakeClient();
    const rules = await readRules(client, GUARD, 100n, 25n);
    expect(getContractEvents.mock.calls.map(([a]) => [a.fromBlock, (a as unknown as { toBlock: bigint }).toBlock])).toEqual([
      [100n, 124n],
      [125n, 149n],
    ]);
    expect(rules.limits).toEqual(limits);
    // DOGE was set once but market() says it is not listed now; R2 has a log but isReceiver() is false.
    expect(rules.lists?.markets).toEqual([{ id: BTC, listed: true, maxSize: 1_000_000n }]);
    expect(rules.lists?.tokens).toEqual([{ address: TOKEN, listed: true, maxPerTransfer: 5_000_000n, decimals: 6 }]);
    expect(rules.lists?.receivers).toEqual([R1]);
    expect(rules.lists?.scannedTo).toBe(149n);
    expect((client as unknown as { getBlockNumber: ReturnType<typeof vi.fn> }).getBlockNumber).toHaveBeenCalledWith({ cacheTime: 0 });
  });

  it("keeps a token whose decimals() fails, with decimals unknown", async () => {
    const { client } = fakeClient({ decimals: "revert" });
    expect((await readRules(client, GUARD, 100n, 25n)).lists?.tokens[0]?.decimals).toBeUndefined();
  });

  it("reads only the limits when the deploy block is unknown (no full-chain scan)", async () => {
    const { client, getContractEvents } = fakeClient();
    expect(await readRules(client, GUARD, undefined)).toEqual({ limits, lists: undefined });
    expect(getContractEvents).not.toHaveBeenCalled();
  });
});

describe("probeFor", () => {
  it("lets the picker check code and owner() through the read client", async () => {
    const { client } = fakeClient();
    expect(await checkGuardCandidate(probeFor(client), GUARD)).toEqual({ ok: true, owner: OWNER });
  });
});

describe("single-entry reads for the editor", () => {
  it("reads one market, one token (with its decimals) and one receiver", async () => {
    const { client } = fakeClient();
    expect(await readMarketRule(client, GUARD, BTC)).toEqual({ listed: true, maxSize: 1_000_000n });
    expect(await readMarketRule(client, GUARD, DOGE)).toEqual({ listed: false, maxSize: 0n });
    expect(await readTokenRule(client, GUARD, TOKEN)).toEqual({ listed: true, maxPerTransfer: 5_000_000n, decimals: 6 });
    expect(await readReceiverListed(client, GUARD, R1)).toBe(true);
    expect(await readReceiverListed(client, GUARD, R2)).toBe(false);
  });

  it("a token without decimals() reads as decimals unknown", async () => {
    const { client } = fakeClient({ decimals: "revert" });
    expect((await readTokenRule(client, GUARD, TOKEN)).decimals).toBeUndefined();
  });
});
