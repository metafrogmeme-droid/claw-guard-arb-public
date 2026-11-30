// SPDX-License-Identifier: MIT
import { ALLOWED, BLOCKED_PREFIX, NEEDS_OK_PREFIX } from "@sdk/decode";
import { receiptsFromLogs, tally } from "@sdk/receipts";
import fc from "fast-check";
import type { Log } from "viem";
import { describe, expect, it, vi } from "vitest";
import demo from "../../deployments/421614-demo.json";
import { NOT_YET } from "../src/core/format";
import { fetchReceipts, kindText, sleep, verdictText } from "../src/core/receipts";
import type { ReadClient } from "../src/core/reads";
import fixture from "./fixtures/demo-decision-logs.json";

type Label = "A" | "B";
const logsOf = (l: Label) =>
  fixture.guards[l].logs.map((x) => ({ ...x, blockNumber: BigInt(x.blockNumber), logIndex: Number(x.logIndex), transactionIndex: Number(x.transactionIndex) })) as unknown as Log[];

/** "guard A 7 allowed, 5 blocked; guard B 2 allowed, 1 blocked, 1 needed your OK." from the Sepolia run. */
function sepoliaCounts(l: Label) {
  const m = new RegExp(`guard ${l} (\\d+) allowed, (\\d+) blocked(?:, (\\d+) needed your OK)?`).exec(demo.receipts);
  if (m === null) throw new Error(`no counts for guard ${l} in deployments/421614-demo.json`);
  return { allowed: Number(m[1]), blocked: Number(m[2]), neededOk: Number(m[3] ?? 0) };
}

const verdictKind = (s: string) => (s === ALLOWED ? "allowed" : s.startsWith(BLOCKED_PREFIX) ? "blocked" : s.startsWith(NEEDS_OK_PREFIX) ? "needs-ok" : "other");

describe("receipts from the demo logs match the Sepolia record (deployments/421614-demo.json)", () => {
  it.each(["A", "B"] as const)("guard %s: same tally", (l) => {
    expect(tally(receiptsFromLogs(logsOf(l)))).toEqual(sepoliaCounts(l));
  });

  it("guard A: 7 allowed, 5 blocked; guard B: 2 allowed, 1 blocked, 1 needed your OK", () => {
    expect(sepoliaCounts("A")).toEqual({ allowed: 7, blocked: 5, neededOk: 0 });
    expect(sepoliaCounts("B")).toEqual({ allowed: 2, blocked: 1, neededOk: 1 });
  });

  it.each(["A", "B"] as const)("guard %s: every receipt, in order, has the same id and verdict kind as the Sepolia step", (l) => {
    const steps = demo.steps.filter((s) => s.title.endsWith(`(guard ${l})`) && s.result.startsWith("#"));
    const fromLogs = receiptsFromLogs(logsOf(l)).map((r) => `#${r.id} ${verdictKind(verdictText(r.outcome, r.reason))}`);
    const fromSepolia = steps.map((s) => {
      const [id, ...rest] = s.result.split(" ");
      return `${id ?? ""} ${verdictKind(rest.join(" "))}`;
    });
    expect(fromLogs).toEqual(fromSepolia);
  });
});

describe("verdictText", () => {
  const VALID = new Set(["0/0", "2/11", ...Array.from({ length: 11 }, (_, i) => `1/${i + 1}`)]);

  it("property: every outcome/reason pair renders as exactly one of the three strings, or 'not yet available' if the guard cannot emit it", () => {
    fc.assert(
      fc.property(fc.integer({ min: -2, max: 300 }), fc.integer({ min: -2, max: 300 }), (o, r) => {
        const text = verdictText(o, r);
        if (VALID.has(`${o}/${r}`)) expect(verdictKind(text)).not.toBe("other");
        else expect(text).toBe(NOT_YET);
      }),
    );
  });

  it("covers every pair the guard can emit", () => {
    for (const pair of VALID) {
      const [o, r] = pair.split("/").map(Number) as [number, number];
      expect(verdictKind(verdictText(o, r))).not.toBe("other");
    }
    expect(verdictText(2, 11)).toBe("Needs your OK: this order is above your confirm threshold");
    expect(verdictText(1, 10)).toBe("Blocked by your rule: agent is paused");
  });

  it("names the kind, or 'not yet available'", () => {
    expect([kindText(0), kindText(1), kindText(7)]).toEqual(["Order", "Transfer", NOT_YET]);
  });
});

describe("fetchReceipts", () => {
  const GUARD = "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC" as const;
  const logs = logsOf("A");

  function client(getLogs: (a: { fromBlock: bigint; toBlock: bigint }) => Promise<Log[]>) {
    return { getBlockNumber: () => Promise.resolve(119n), getLogs: vi.fn(getLogs) } as unknown as ReadClient & { getLogs: ReturnType<typeof vi.fn> };
  }

  it("reads the range in chunks from the deploy block and keeps log order", async () => {
    const c = client(({ fromBlock }) => Promise.resolve(fromBlock === 100n ? logs.slice(0, 5) : logs.slice(5)));
    const res = await fetchReceipts(c, GUARD, 100n, { chunk: 10n });
    expect(c.getLogs.mock.calls.map((call) => {
      const a = call[0] as { fromBlock: bigint; toBlock: bigint };
      return [a.fromBlock, a.toBlock];
    })).toEqual([[100n, 109n], [110n, 119n]]);
    expect(res.receipts.map((r) => r.id)).toEqual(Array.from({ length: 12 }, (_, i) => BigInt(i)));
    expect(res.scannedTo).toBe(119n);
  });

  it("reads the chain head uncached, so a scan right after a write reaches the new receipt", async () => {
    const getBlockNumber = vi.fn(() => Promise.resolve(119n));
    const c = { getBlockNumber, getLogs: () => Promise.resolve([]) } as unknown as ReadClient;
    await fetchReceipts(c, GUARD, 100n);
    expect(getBlockNumber).toHaveBeenCalledWith({ cacheTime: 0 });
  });

  it("retries a failing chunk with doubling backoff, then succeeds", async () => {
    let calls = 0;
    const c = client(() => (++calls < 3 ? Promise.reject(new Error("429 too many requests")) : Promise.resolve(logs)));
    const waits: number[] = [];
    const res = await fetchReceipts(c, GUARD, 100n, { chunk: 1000n, sleep: (ms) => { waits.push(ms); return Promise.resolve(); } });
    expect(waits).toEqual([500, 1000]);
    expect(res.receipts).toHaveLength(12);
  });

  it("gives up after the last retry with the RPC error", async () => {
    const c = client(() => Promise.reject(new Error("rpc down")));
    await expect(fetchReceipts(c, GUARD, 100n, { retries: 2, sleep: () => Promise.resolve() })).rejects.toThrow("rpc down");
    expect(c.getLogs).toHaveBeenCalledTimes(3);
  });

  it("stops when cancelled (page unmounted): no further getLogs call", async () => {
    const ctrl = new AbortController();
    const c = client(() => {
      ctrl.abort();
      return Promise.resolve([]);
    });
    await expect(fetchReceipts(c, GUARD, 100n, { chunk: 5n, signal: ctrl.signal })).rejects.toThrow(/cancelled/);
    expect(c.getLogs).toHaveBeenCalledTimes(1);
  });

  it("sleep resolves after the delay and rejects at once when aborted", async () => {
    vi.useFakeTimers();
    const done = sleep(500);
    vi.advanceTimersByTime(500);
    await expect(done).resolves.toBeUndefined();
    const ctrl = new AbortController();
    const pending = sleep(10_000, ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toThrow(/cancelled/);
    ctrl.abort();
    await expect(sleep(1, ctrl.signal)).rejects.toThrow(/cancelled/);
    vi.useRealTimers();
  });
});
