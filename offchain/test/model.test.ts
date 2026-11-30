// The TypeScript copy of the guard (sdk/model.ts) must decide exactly like
// PolicyEngineSol + ClawGuard: same rule order, same boundaries, same counters. These cases mirror
// contracts/test/PolicyEngineSol.t.sol and ClawGuard.t.sol; the anvil demo (M3d) then compares the
// model with the real chain receipt by receipt.
import { describe, expect, it } from "vitest";
import { Outcome, ReasonCode } from "../src/sdk/enums.js";
import { GuardModel, InvalidProposalError, type ModelOrder, checkOrder } from "../src/sdk/model.js";
import type { DemoRules } from "../src/sdk/rules.js";
import { parseQuote, parseSize } from "../src/sdk/units.js";

const T0 = 1_800_000_000;
const RULES: DemoRules = {
  markets: [
    { name: "BTC", maxSize: parseSize("0.01") },
    { name: "ETH", maxSize: parseSize("0.1") },
  ],
  maxOrderNotional: parseQuote("500"),
  dailyCap: parseQuote("1200"),
  maxOrdersPerDay: 10,
  maxLeverage: 3,
  confirmAbove: parseQuote("300"),
  expiresInSeconds: 7 * 24 * 3600,
  maxPerTransfer: 5_000_000n,
  receivers: ["0x1111111111111111111111111111111111111111"],
  vaultFunding: 100_000_000n,
};
const RECEIVER = "0x1111111111111111111111111111111111111111";
const btc = (price: string, size = "0.005", extra: Partial<ModelOrder> = {}): ModelOrder => ({
  market: "BTC",
  isBuy: true,
  size: parseSize(size),
  limitPrice: parseQuote(price),
  leverage: 2,
  ownerOkRequested: false,
  ...extra,
});
const ctx = (over: Partial<{ paused: boolean; timestamp: number; spent: bigint; count: number }> = {}) => ({
  paused: false,
  timestamp: T0,
  expiresAt: T0 + RULES.expiresInSeconds,
  spent: 0n,
  count: 0,
  ...over,
});
const reason = (o: ModelOrder, c = ctx(), r = RULES) => checkOrder(o, r, c).reason;

describe("checkOrder (mirrors PolicyEngineSol)", () => {
  it("allows an order within every limit and computes the notional rounded up", () => {
    expect(checkOrder(btc("50000"), RULES, ctx())).toEqual({ outcome: Outcome.Allowed, reason: ReasonCode.OK, spend: parseQuote("250") });
  });

  it("boundaries: expiry, leverage, size, notional, count, daily cap, confirm threshold", () => {
    expect(reason(btc("50000"), ctx({ timestamp: T0 + RULES.expiresInSeconds }))).toBe(ReasonCode.OK);
    expect(reason(btc("50000"), ctx({ timestamp: T0 + RULES.expiresInSeconds + 1 }))).toBe(ReasonCode.RULES_EXPIRED);
    expect(reason(btc("50000", "0.005", { leverage: 3 }))).toBe(ReasonCode.OK);
    expect(reason(btc("50000", "0.005", { leverage: 4 }))).toBe(ReasonCode.LEVERAGE_ABOVE_LIMIT);
    expect(reason(btc("1", "0.01"))).toBe(ReasonCode.OK);
    expect(reason(btc("1", "0.01000001"))).toBe(ReasonCode.ABOVE_ORDER_CAP);
    const big = { ...RULES, confirmAbove: parseQuote("10000") };
    expect(reason(btc("50000", "0.01"), ctx(), big)).toBe(ReasonCode.OK); // exactly 500
    expect(reason(btc("50000.000001", "0.01"), ctx(), big)).toBe(ReasonCode.ABOVE_ORDER_CAP); // rounds up over 500
    expect(reason(btc("50000"), ctx({ count: 9 }))).toBe(ReasonCode.OK);
    expect(reason(btc("50000"), ctx({ count: 10 }))).toBe(ReasonCode.TOO_MANY_ORDERS_TODAY);
    expect(reason(btc("50000"), ctx({ spent: parseQuote("950") }))).toBe(ReasonCode.OK);
    expect(reason(btc("50000"), ctx({ spent: parseQuote("950") + 1n }))).toBe(ReasonCode.ABOVE_DAILY_CAP);
    expect(reason(btc("60000"))).toBe(ReasonCode.OK); // exactly 300: no OK needed
    expect(checkOrder(btc("60000.000001"), RULES, ctx()).outcome).toBe(Outcome.NeedsOwnerOk);
    expect(checkOrder(btc("50000", "0.005", { ownerOkRequested: true }), RULES, ctx()).outcome).toBe(Outcome.NeedsOwnerOk);
  });

  it("first failure wins, in the documented order", () => {
    const o = btc("50000", "1", { market: "DOGE", leverage: 50, ownerOkRequested: true });
    const c = ctx({ paused: true, timestamp: T0 + RULES.expiresInSeconds + 1, spent: parseQuote("1200"), count: 10 });
    expect(reason(o, c)).toBe(ReasonCode.PAUSED);
    expect(reason(o, { ...c, paused: false })).toBe(ReasonCode.RULES_EXPIRED);
    expect(reason(o, { ...c, paused: false, timestamp: T0 })).toBe(ReasonCode.MARKET_NOT_LISTED);
    expect(reason({ ...o, market: "BTC" }, { ...c, paused: false, timestamp: T0 })).toBe(ReasonCode.LEVERAGE_ABOVE_LIMIT);
  });

  it("refuses input that is not a proposal (like InvalidProposal)", () => {
    expect(() => checkOrder(btc("50000", "0.005", { leverage: 0 }), RULES, ctx())).toThrow(InvalidProposalError);
    expect(() => checkOrder({ ...btc("50000"), size: 0n }, RULES, ctx())).toThrow(InvalidProposalError);
  });
});

describe("GuardModel (mirrors ClawGuard)", () => {
  it("counts allowed orders and transfers in one daily budget, resets on a new UTC day", () => {
    const g = new GuardModel(RULES, T0);
    expect(g.proposeOrder(btc("60000")).outcome).toBe(Outcome.Allowed); // 300
    expect(g.proposeTransfer({ to: RECEIVER, amount: 5_000_000n }).outcome).toBe(Outcome.Allowed); // 5
    expect(g.today()).toEqual({ spent: parseQuote("305"), count: 2 });
    g.advance(24 * 3600);
    expect(g.today()).toEqual({ spent: 0n, count: 0 });
  });

  it("transfer rules: receiver, token, cap", () => {
    const g = new GuardModel(RULES, T0);
    expect(g.proposeTransfer({ to: "0xbad0000000000000000000000000000000000bad", amount: 1n }).reason).toBe(ReasonCode.RECEIVER_NOT_LISTED);
    expect(g.proposeTransfer({ to: RECEIVER, amount: 1n, token: "unlisted" }).reason).toBe(ReasonCode.TOKEN_NOT_LISTED);
    expect(g.proposeTransfer({ to: RECEIVER, amount: 5_000_001n }).reason).toBe(ReasonCode.ABOVE_TRANSFER_CAP);
    expect(g.proposeTransfer({ to: RECEIVER.toUpperCase().replace("0X", "0x"), amount: 1n }).outcome).toBe(Outcome.Allowed);
  });

  it("held orders: approval re-checks every other rule (Q19), rejection writes Blocked + NEEDS_OWNER_OK (Q18)", () => {
    const g = new GuardModel(RULES, T0);
    const held = g.proposeOrder(btc("80000")); // 400
    expect(held.outcome).toBe(Outcome.NeedsOwnerOk);
    expect(g.today().spent).toBe(0n);
    expect(g.approve(held.id)).toEqual({ outcome: Outcome.Allowed, reason: ReasonCode.OK, spend: parseQuote("400") });
    expect(g.today().spent).toBe(parseQuote("400"));

    const again = g.proposeOrder(btc("80000"));
    g.pause();
    expect(g.approve(again.id).reason).toBe(ReasonCode.PAUSED);
    expect(() => g.approve(again.id)).toThrow(/not held/);

    g.unpause();
    const third = g.proposeOrder(btc("80000"));
    expect(g.reject(third.id)).toEqual({ outcome: Outcome.Blocked, reason: ReasonCode.NEEDS_OWNER_OK, spend: 0n });
  });

  it("ids increase across orders, transfers and held orders; invalid input uses no id", () => {
    const g = new GuardModel(RULES, T0);
    expect(g.proposeOrder(btc("50000")).id).toBe(0);
    expect(() => g.proposeOrder({ ...btc("50000"), limitPrice: 0n })).toThrow(InvalidProposalError);
    expect(g.proposeTransfer({ to: RECEIVER, amount: 1n }).id).toBe(1);
  });
});
