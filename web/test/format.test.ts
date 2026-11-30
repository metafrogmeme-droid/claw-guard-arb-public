// SPDX-License-Identifier: MIT
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NOT_YET, formatExpiry, formatQuoteOrNotYet, marketLabel, marketNameFromBytes32 } from "../src/core/format";

const bytes32 = (s: string) => `0x${Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, "0")).join("").padEnd(64, "0")}` as const;

describe("marketNameFromBytes32", () => {
  it("decodes a left-aligned ASCII market name", () => {
    expect(marketNameFromBytes32(bytes32("BTC"))).toBe("BTC");
    expect(marketNameFromBytes32(bytes32("ETH2"))).toBe("ETH2");
  });

  it("returns null for anything that is not 1-16 letters or digits (shown as hex instead)", () => {
    expect(marketNameFromBytes32(bytes32(""))).toBeNull();
    expect(marketNameFromBytes32(bytes32("BTC\nOK"))).toBeNull();
    expect(marketNameFromBytes32(bytes32("A".repeat(17)))).toBeNull();
    expect(marketNameFromBytes32(`0x41${"00".repeat(30)}42`)).toBeNull(); // bytes after the padding
    expect(marketLabel(bytes32("BTC\nOK"))).toMatch(/^0x/);
    expect(marketLabel(bytes32("BTC"))).toBe("BTC");
  });

  it("property: every valid name round-trips", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9]{1,16}$/), (name) => {
        expect(marketNameFromBytes32(bytes32(name))).toBe(name);
      }),
    );
  });
});

describe("formatExpiry", () => {
  const now = 1_800_000_000;
  it("shows the UTC date and the time left", () => {
    expect(formatExpiry(BigInt(now + 7 * 86400), now)).toBe("2027-01-22 08:00 UTC (in 7 days)");
    expect(formatExpiry(BigInt(now + 3 * 3600), now)).toBe("2027-01-15 11:00 UTC (in 3 hours)");
  });
  it("says when the rules have expired", () => {
    expect(formatExpiry(BigInt(now - 60), now)).toBe("2027-01-15 07:59 UTC (expired)");
  });
});

describe("formatQuoteOrNotYet", () => {
  it("formats quote units and never shows a missing value as zero", () => {
    expect(formatQuoteOrNotYet(1_200_000_000n)).toBe("1200");
    expect(formatQuoteOrNotYet(undefined)).toBe(NOT_YET);
    expect(NOT_YET).toBe("not yet available");
  });
});
