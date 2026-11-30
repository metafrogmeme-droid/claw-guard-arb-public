// demo/rules.json: the brief's demo values, and strict validation that matches
// Deploy.s.sol (a bad file fails before anything is sent).
import { describe, expect, it } from "vitest";
import { DEFAULT_RULES_FILE, RulesError, loadRules, parseRules } from "../src/sdk/rules.js";
import { parseQuote, parseSize } from "../src/sdk/units.js";

const base = () => JSON.parse(JSON.stringify({
  markets: [{ name: "BTC", maxSize: "1000000" }],
  maxOrderNotional: "500000000",
  dailyCap: "1200000000",
  maxOrdersPerDay: 10,
  maxLeverage: 3,
  confirmAbove: "300000000",
  expiresInSeconds: 604800,
  maxPerTransfer: "5000000",
  receivers: ["0x1111111111111111111111111111111111111111"],
  vaultFunding: "100000000",
})) as Record<string, unknown>;

describe("demo/rules.json", () => {
  it("holds the brief's demo rules", () => {
    const r = loadRules(DEFAULT_RULES_FILE);
    expect(r.markets).toEqual([
      { name: "BTC", maxSize: parseSize("0.01") },
      { name: "ETH", maxSize: parseSize("0.1") },
    ]);
    expect(r.maxOrderNotional).toBe(parseQuote("500"));
    expect(r.dailyCap).toBe(parseQuote("1200"));
    expect(r.maxOrdersPerDay).toBe(10);
    expect(r.maxLeverage).toBe(3);
    expect(r.confirmAbove).toBe(parseQuote("300"));
    expect(r.expiresInSeconds).toBe(7 * 24 * 3600);
    expect(r.maxPerTransfer).toBe(5_000_000n);
    expect(r.receivers).toEqual(["0x1111111111111111111111111111111111111111"]);
    expect(r.vaultFunding).toBe(100_000_000n);
  });
});

describe("parseRules validation", () => {
  it.each([
    ["markets", [], /markets: at least one/],
    ["markets", [{ name: "BTC\nOK", maxSize: "1" }], /markets\[0\]\.name/],
    ["markets", [{ name: "BTC", maxSize: "-1" }], /markets\[0\]\.maxSize/],
    ["maxOrderNotional", "1.5", /maxOrderNotional/],
    ["dailyCap", (2n ** 128n).toString(), /dailyCap: .*uint128/],
    ["maxLeverage", 300, /maxLeverage: .*uint8/],
    ["maxOrdersPerDay", -1, /maxOrdersPerDay/],
    ["receivers", ["0x123"], /receivers\[0\]/],
    ["expiresInSeconds", "soon", /expiresInSeconds/],
  ])("rejects a bad %s", (field, value, message) => {
    const r = base();
    r[field] = value;
    expect(() => parseRules(JSON.stringify(r))).toThrow(RulesError);
    expect(() => parseRules(JSON.stringify(r))).toThrow(message);
  });

  it("rejects a missing field and non-JSON", () => {
    const r = base();
    delete r.confirmAbove;
    expect(() => parseRules(JSON.stringify(r))).toThrow(/confirmAbove/);
    expect(() => parseRules("{not json")).toThrow(RulesError);
  });

  it("accepts numbers or digit strings and ignores _comment", () => {
    const r = base();
    r.maxOrderNotional = 500000000;
    r._comment = "anything";
    expect(parseRules(JSON.stringify(r)).maxOrderNotional).toBe(500_000_000n);
  });
});
