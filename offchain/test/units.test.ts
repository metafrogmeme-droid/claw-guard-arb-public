// Units: sizes 8 decimals, quote 6 decimals, notional rounded up (Q17).
import { describe, expect, it } from "vitest";
import { formatQuote, formatSize, notional, parseQuote, parseSize } from "../src/sdk/units.js";

describe("units", () => {
  it("parses and formats sizes (8 dp) and quote amounts (6 dp)", () => {
    expect(parseSize("0.005")).toBe(500_000n);
    expect(parseQuote("50000")).toBe(50_000_000_000n);
    expect(formatSize(1_000_000n)).toBe("0.01");
    expect(formatQuote(1_200_000_000n)).toBe("1200");
    expect(formatQuote(250_000_001n)).toBe("250.000001");
  });

  it("computes notional = size × price, rounded up, like the contract", () => {
    expect(notional(parseSize("0.005"), parseQuote("50000"))).toBe(parseQuote("250"));
    expect(notional(1n, 1n)).toBe(1n); // 1e-14 rounds up to 1e-6
    expect(notional(100_000_000n, 3n)).toBe(3n); // exact: no rounding
    expect(notional(50_000_000_000_000_001n, 1n)).toBe(500_000_001n); // just over 500 -> 500.000001
  });

  it("refuses negative or malformed amounts", () => {
    expect(() => notional(-1n, 1n)).toThrow(/negative/);
    expect(() => parseSize("1e3")).toThrow();
    expect(() => parseSize("-1")).toThrow(/negative|invalid/);
    expect(() => parseSize("0.000000001")).toThrow(/decimals/);
  });
});
