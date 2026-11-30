// SPDX-License-Identifier: MIT
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { blockRanges } from "../src/core/logRanges";

describe("blockRanges", () => {
  it("splits an inclusive range into chunks", () => {
    expect(blockRanges(10n, 25n, 10n)).toEqual([
      { fromBlock: 10n, toBlock: 19n },
      { fromBlock: 20n, toBlock: 25n },
    ]);
    expect(blockRanges(5n, 5n, 100n)).toEqual([{ fromBlock: 5n, toBlock: 5n }]);
    expect(blockRanges(6n, 5n, 100n)).toEqual([]);
  });

  it("refuses a chunk size below 1", () => {
    expect(() => blockRanges(0n, 10n, 0n)).toThrow(/chunk/);
  });

  it("property: the chunks cover every block exactly once, in order, each at most `size` long", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 9n }), fc.bigInt({ min: 0n, max: 5000n }), fc.bigInt({ min: 1n, max: 700n }), (from, span, size) => {
        const to = from + span;
        const r = blockRanges(from, to, size);
        expect(r[0]?.fromBlock).toBe(from);
        expect(r.at(-1)?.toBlock).toBe(to);
        r.forEach((c, i) => {
          expect(c.toBlock - c.fromBlock + 1n).toBeLessThanOrEqual(size);
          expect(c.toBlock).toBeGreaterThanOrEqual(c.fromBlock);
          if (i > 0) expect(c.fromBlock).toBe((r[i - 1]?.toBlock ?? 0n) + 1n);
        });
      }),
    );
  });
});
