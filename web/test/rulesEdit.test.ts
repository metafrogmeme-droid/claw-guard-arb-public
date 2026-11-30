// SPDX-License-Identifier: MIT
import { QUOTE_DECIMALS, SIZE_DECIMALS, formatQuote, formatSize } from "@sdk/units";
import fc from "fast-check";
import { formatUnits, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import type { Limits } from "../src/core/reads";
import {
  buildLimits,
  diffText,
  limitsDiff,
  limitsToForm,
  marketDiff,
  parseAmount,
  parseChecksummedAddress,
  parseExpiry,
  parseMarketName,
  parseQuoteInput,
  parseSizeInput,
  parseWhole,
  receiverDiff,
  tokenDiff,
  type LimitsForm,
} from "../src/core/rulesEdit";

const NOW = 1_800_000_000n; // 2027-01-15 08:00 UTC
const U128 = 2n ** 128n - 1n;
const value = <T>(p: { ok: true; value: T } | { ok: false; reason: string }): T => {
  if (!p.ok) throw new Error(p.reason);
  return p.value;
};
const reason = (p: { ok: boolean; reason?: string }) => (p.ok ? "accepted" : p.reason);

describe("round trips: parse(format(x)) = x for every unit (fast-check)", () => {
  it("quote units (6 dp)", () => {
    fc.assert(fc.property(fc.bigInt({ min: 0n, max: U128 }), (x) => value(parseQuoteInput(formatQuote(x), "q")) === x));
  });
  it("order sizes (8 dp)", () => {
    fc.assert(fc.property(fc.bigInt({ min: 0n, max: U128 }), (x) => value(parseSizeInput(formatSize(x), "s")) === x));
  });
  it("token amounts in the token's own decimals (0-36)", () => {
    fc.assert(fc.property(fc.bigInt({ min: 0n, max: U128 }), fc.integer({ min: 0, max: 36 }), (x, d) => value(parseAmount(formatUnits(x, d), d, "t")) === x));
  });
  it("whole numbers (leverage, decisions per day)", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 255 }), (x) => value(parseWhole(String(x), 1n, 255n, "w")) === x));
  });
  it("the limits form", () => {
    const limitsArb = fc.record({
      maxOrderNotional: fc.bigInt({ min: 1n, max: U128 }),
      dailyCap: fc.bigInt({ min: 1n, max: U128 }),
      maxOrdersPerDay: fc.integer({ min: 1, max: 2 ** 32 - 1 }),
      maxLeverage: fc.integer({ min: 1, max: 255 }),
      expiresAt: fc.bigInt({ min: NOW + 60n, max: NOW + 10n ** 9n }).map((s) => s - (s % 60n)),
      confirmAbove: fc.bigInt({ min: 0n, max: U128 }),
    });
    fc.assert(
      fc.property(limitsArb, (l: Limits) => {
        expect(buildLimits(limitsToForm(l), NOW)).toEqual({ ok: true, limits: l });
      }),
    );
  });
});

describe("refusals (each one tested)", () => {
  it("amounts: empty, negative, comma, exponent, too many decimals, too large", () => {
    expect(reason(parseQuoteInput("", "per-order cap"))).toBe("Enter the per-order cap.");
    for (const t of ["-1", "1,5", "1e6", "0x10", " . "]) expect(reason(parseQuoteInput(t, "cap"))).toMatch(/plain number/);
    expect(reason(parseQuoteInput("0.0000001", "cap"))).toBe("The cap has more than 6 decimals.");
    expect(reason(parseSizeInput("0.000000001", "max size"))).toBe("The max size has more than 8 decimals.");
    expect(reason(parseAmount(String(2n ** 128n), 0, "amount"))).toBe("The amount is too large.");
  });

  it("whole numbers: decimals and out of range (leverage 0 refused)", () => {
    expect(reason(parseWhole("1.5", 1n, 255n, "max leverage"))).toBe("The max leverage must be a whole number.");
    expect(reason(parseWhole("0", 1n, 255n, "max leverage"))).toBe("The max leverage must be from 1 to 255.");
    expect(reason(parseWhole("256", 1n, 255n, "max leverage"))).toBe("The max leverage must be from 1 to 255.");
  });

  it("expiry: bad format, impossible date, in the past, now", () => {
    expect(reason(parseExpiry("next week", NOW))).toMatch(/YYYY-MM-DD HH:MM/);
    expect(reason(parseExpiry("2027-02-30 10:00", NOW))).toBe("That date does not exist.");
    expect(reason(parseExpiry("2027-01-15 24:00", NOW))).toBe("That date does not exist.");
    expect(reason(parseExpiry("2027-01-14 10:00", NOW))).toMatch(/must be in the future/);
    expect(reason(parseExpiry("2027-01-15 08:00", NOW))).toMatch(/must be in the future/);
    expect(value(parseExpiry("2027-01-22 08:00", NOW))).toBe(NOW + 7n * 86400n);
  });

  it("zero caps and zero decisions per day point to Pause instead", () => {
    const form: LimitsForm = { maxOrderNotional: "0", dailyCap: "0", maxOrdersPerDay: "0", maxLeverage: "0", expiresAt: "2020-01-01 00:00", confirmAbove: "x" };
    const res = buildLimits(form, NOW);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.maxOrderNotional).toMatch(/per-order cap of 0 blocks every proposal\. Use Pause/);
    expect(res.errors.dailyCap).toMatch(/daily cap of 0/);
    expect(res.errors.maxOrdersPerDay).toMatch(/from 1 to/);
    expect(res.errors.maxLeverage).toMatch(/from 1 to 255/);
    expect(res.errors.expiresAt).toMatch(/future/);
    expect(res.errors.confirmAbove).toMatch(/plain number/);
  });

  it("market names: empty, over 32 bytes, not 1-16 letters or digits", () => {
    expect(reason(parseMarketName(""))).toBe("Enter a market name, like BTC.");
    expect(reason(parseMarketName("X".repeat(33)))).toBe("A market name must fit in 32 bytes.");
    expect(reason(parseMarketName("€".repeat(11)))).toBe("A market name must fit in 32 bytes.");
    for (const t of ["BTC-PERP", "BTC USD", "A".repeat(17), "<b>"]) expect(reason(parseMarketName(t))).toBe("Use 1 to 16 letters or digits, like BTC.");
    expect(value(parseMarketName(" BTC "))).toBe(stringToHex("BTC", { size: 32 }));
  });

  it("addresses: not an address, zero, not checksummed (lowercase or a typo)", () => {
    expect(reason(parseChecksummedAddress("0x1234", "receiver"))).toBe("The receiver is not an address.");
    expect(reason(parseChecksummedAddress("0x0000000000000000000000000000000000000000", "receiver"))).toBe("The receiver cannot be the zero address.");
    expect(reason(parseChecksummedAddress("0xed212c94e16f3c603d4ef20d9f7ab9d8c779763a", "receiver"))).toMatch(/checksum/);
    expect(reason(parseChecksummedAddress("0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763A", "receiver"))).toMatch(/checksum|not an address/);
    expect(value(parseChecksummedAddress("0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a", "receiver"))).toBe("0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a");
  });
});

describe("expiry with seconds on chain (found by the Playwright smoke)", () => {
  const onChain: Limits = { maxOrderNotional: 500_000_000n, dailyCap: 1_200_000_000n, maxOrdersPerDay: 10, maxLeverage: 3, expiresAt: NOW + 7n * 86400n + 37n, confirmAbove: 300_000_000n };

  it("an untouched expiry keeps the exact on-chain value, so only the edited field changes", () => {
    const res = buildLimits({ ...limitsToForm(onChain), maxOrderNotional: "450" }, NOW, onChain);
    expect(res).toEqual({ ok: true, limits: { ...onChain, maxOrderNotional: 450_000_000n } });
    if (res.ok) expect(limitsDiff(onChain, res.limits).map((r) => r.label)).toEqual(["Per-order cap"]);
  });

  it("an edited expiry is parsed to the minute as before", () => {
    const res = buildLimits({ ...limitsToForm(onChain), expiresAt: "2027-01-23 08:00" }, NOW, onChain);
    expect(res.ok && res.limits.expiresAt).toBe(NOW + 8n * 86400n);
  });

  it("untouched but already expired: asks for a new expiry", () => {
    const expired = { ...onChain, expiresAt: NOW - 5n };
    const res = buildLimits(limitsToForm(expired), NOW, expired);
    expect(res.ok ? "accepted" : res.errors.expiresAt).toBe("Your rules have expired. Set a new expiry in the future.");
  });
});

describe("diff and tighter / looser badges", () => {
  const before: Limits = { maxOrderNotional: 500_000_000n, dailyCap: 1_200_000_000n, maxOrdersPerDay: 10, maxLeverage: 3, expiresAt: NOW + 86400n, confirmAbove: 300_000_000n };

  it("lists only what changes, each with a badge", () => {
    const after: Limits = { ...before, maxOrderNotional: 400_000_000n, maxLeverage: 5, expiresAt: NOW + 3600n };
    expect(limitsDiff(before, after)).toEqual([
      { label: "Per-order cap", before: "500 quote units", after: "400 quote units", badge: "tighter" },
      { label: "Max leverage", before: "3x", after: "5x", badge: "looser" },
      { label: "Rules expire", before: "2027-01-16 08:00 UTC", after: "2027-01-15 09:00 UTC", badge: "tighter" },
    ]);
    expect(limitsDiff(before, before)).toEqual([]);
    expect(diffText([])).toBe("Nothing changes.");
  });

  it("property: a lower limit is always tighter, a higher one looser", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: U128 }), fc.bigInt({ min: 1n, max: U128 }), (x, y) => {
        const rows = limitsDiff(before, { ...before, dailyCap: x }).concat(limitsDiff({ ...before, dailyCap: x }, { ...before, dailyCap: y }));
        for (const r of rows) {
          const [b, a] = [r.before, r.after].map((s) => value(parseQuoteInput(s.replace(" quote units", ""), "q")));
          expect(r.badge).toBe((a ?? 0n) < (b ?? 0n) ? "tighter" : "looser");
        }
      }),
    );
  });

  it("markets, tokens and receivers: listing is looser, unlisting tighter", () => {
    const btc = stringToHex("BTC", { size: 32 });
    expect(marketDiff(btc, { listed: false, maxSize: 0n }, { listed: true, maxSize: 1_000_000n })).toEqual([
      { label: "Market BTC", before: "not listed", after: "listed", badge: "looser" },
      { label: "Market BTC: max size", before: "0", after: "0.01", badge: "looser" },
    ]);
    expect(marketDiff(btc, { listed: true, maxSize: 1_000_000n }, { listed: false, maxSize: 0n })).toEqual([{ label: "Market BTC", before: "listed", after: "not listed", badge: "tighter" }]);
    const T = "0x15346167db7995373830Df3A762edC4D0F9F2F15" as const;
    expect(tokenDiff(T, 6, { listed: true, maxPerTransfer: 5_000_000n }, { listed: true, maxPerTransfer: 2_000_000n })).toEqual([
      { label: `Token ${T}: max per transfer`, before: "5", after: "2", badge: "tighter" },
    ]);
    expect(receiverDiff(T, false, true)).toEqual([{ label: `Receiver ${T}`, before: "not listed", after: "listed", badge: "looser" }]);
    expect(receiverDiff(T, true, true)).toEqual([]);
    expect(diffText(receiverDiff(T, true, false))).toBe(`Receiver ${T}: listed -> not listed (tighter)`);
  });

  it("uses the SDK's decimals (8 for sizes, 6 for quote)", () => {
    expect([SIZE_DECIMALS, QUOTE_DECIMALS]).toEqual([8, 6]);
  });
});

describe("editGate", () => {
  it("wallet first, then refusal, then loading, then no change", async () => {
    const { editGate } = await import("../src/core/rulesEdit");
    const no = { ok: false as const, reason: "Connect your wallet to make changes." };
    expect(editGate(no, { refusal: "bad", changes: 1 })).toBe(no);
    expect(editGate({ ok: true }, { refusal: "bad", changes: 1 })).toEqual({ ok: false, reason: "bad" });
    expect(editGate({ ok: true }, { loading: true, changes: 1 })).toEqual({ ok: false, reason: "Reading the current value from the guard…" });
    expect(editGate({ ok: true }, { changes: 0 })).toEqual({ ok: false, reason: "Nothing changes yet." });
    expect(editGate({ ok: true }, { changes: 2 })).toEqual({ ok: true });
  });
});
