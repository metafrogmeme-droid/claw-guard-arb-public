// The receipts reader reads Decision events from logs (no indexer) and
// turns them into typed receipts and the three user-facing strings. A mocked RPC serves real
// ABI-encoded logs, so no chain is needed.
import { createPublicClient, custom, encodeAbiParameters, encodeEventTopics, getAddress, type Hex, padHex } from "viem";
import { describe, expect, it } from "vitest";
import { clawGuardAbi } from "../src/sdk/abi.js";
import { Kind, Outcome, ReasonCode } from "../src/sdk/enums.js";
import { formatReceipt, readReceipts, receiptsFromLogs, tally } from "../src/sdk/receipts.js";

const GUARD = "0x00000000000000000000000000000000000c1a10" as const;
const AGENT = "0x000000000000000000000000000000000000a11e" as const;

function decisionLog(id: number, outcome: number, reason: number, kind = Kind.Order, block = 10) {
  const topics = encodeEventTopics({ abi: clawGuardAbi, eventName: "Decision", args: { id: BigInt(id), agent: AGENT } });
  const data = encodeAbiParameters(
    [{ type: "uint8" }, { type: "uint8" }, { type: "uint8" }, { type: "bytes32" }, { type: "uint64" }],
    [kind, outcome, reason, padHex(`0x${id.toString(16)}`, { size: 32 }), 1_800_000_000n + BigInt(id)],
  );
  return {
    address: GUARD,
    topics,
    data,
    blockNumber: `0x${block.toString(16)}`,
    blockHash: padHex("0xb1", { size: 32 }),
    transactionHash: padHex(`0x${(id + 1).toString(16)}`, { size: 32 }),
    transactionIndex: "0x0",
    logIndex: `0x${id.toString(16)}`,
    removed: false,
  };
}

function mockClient(logs: unknown[], seen: { params?: unknown } = {}) {
  return createPublicClient({
    transport: custom({
      request: ({ method, params }: { method: string; params?: unknown }) => {
        if (method === "eth_getLogs") {
          seen.params = params;
          return Promise.resolve(logs);
        }
        if (method === "eth_chainId") return Promise.resolve("0x7a69");
        return Promise.reject(new Error(`unexpected ${method}`));
      },
    }),
  });
}

describe("receipts reader", () => {
  const logs = [
    decisionLog(0, Outcome.Allowed, ReasonCode.OK),
    decisionLog(1, Outcome.Blocked, ReasonCode.MARKET_NOT_LISTED),
    decisionLog(2, Outcome.NeedsOwnerOk, ReasonCode.NEEDS_OWNER_OK),
    decisionLog(2, Outcome.Allowed, ReasonCode.OK, Kind.Order, 11), // second receipt after approval
    decisionLog(3, Outcome.Blocked, ReasonCode.RECEIVER_NOT_LISTED, Kind.Transfer, 11),
  ];

  it("reads Decision events from logs for one guard, from a given block", async () => {
    const seen: { params?: unknown } = {};
    const receipts = await readReceipts(mockClient(logs, seen), GUARD, 5n);
    expect(receipts).toHaveLength(5);
    const filter = (seen.params as [{ address: string; fromBlock: Hex }])[0];
    expect(filter.address.toLowerCase()).toBe(GUARD);
    expect(filter.fromBlock).toBe("0x5");
  });

  it("decodes every field", () => {
    const [first] = receiptsFromLogs(logs as never);
    expect(first).toMatchObject({
      id: 0n,
      agent: getAddress(AGENT),
      kind: Kind.Order,
      outcome: Outcome.Allowed,
      reason: ReasonCode.OK,
      ts: 1_800_000_000n,
      blockNumber: 10n,
    });
    expect(first?.payloadHash).toBe(padHex("0x0", { size: 32 }));
  });

  it("formats each receipt as #id plus exactly one of the three strings", () => {
    const lines = receiptsFromLogs(logs as never).map((r) => formatReceipt(r));
    expect(lines).toEqual([
      "#0 Allowed: within your limits",
      "#1 Blocked by your rule: this market is not on your list",
      "#2 Needs your OK: this order is above your confirm threshold",
      "#2 Allowed: within your limits",
      "#3 Blocked by your rule: this receiver is not on your list",
    ]);
    expect(formatReceipt(receiptsFromLogs(logs as never)[1] as never, { market: "DOGE" })).toBe(
      "#1 Blocked by your rule: market DOGE is not on your list",
    );
  });

  it("tallies outcomes (a held order approved later counts as needed your OK and allowed)", () => {
    expect(tally(receiptsFromLogs(logs as never))).toEqual({ allowed: 2, blocked: 2, neededOk: 1 });
  });

  it("ignores logs from other events or other contracts", () => {
    const other = { ...decisionLog(9, Outcome.Allowed, ReasonCode.OK), topics: [padHex("0xdead", { size: 32 })] };
    expect(receiptsFromLogs([other] as never)).toEqual([]);
  });
});
