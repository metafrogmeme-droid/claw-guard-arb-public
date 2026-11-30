// A TypeScript copy of the guard's decisions: PolicyEngineSol's rule order and
// ClawGuard's counters, held orders and pause. The demo plans every expected receipt with it (so the
// counts come from demo/rules.json, never from hard-coded numbers) and then checks the real chain
// against it receipt by receipt. test/model.test.ts mirrors the Solidity tests.
import { Outcome, ReasonCode } from "./enums.js";
import type { DemoRules } from "./rules.js";
import { notional } from "./units.js";

export interface ModelOrder {
  market: string;
  isBuy: boolean;
  size: bigint;
  limitPrice: bigint;
  leverage: number;
  ownerOkRequested: boolean;
}

export interface ModelTransfer {
  to: string;
  amount: bigint;
  /** The guard's listed test token (default) or some other token. */
  token?: "listed" | "unlisted";
}

export interface ModelContext {
  paused: boolean;
  timestamp: number;
  expiresAt: number;
  spent: bigint;
  count: number;
}

export interface Check {
  outcome: number;
  reason: number;
  /** What an Allowed decision adds to today's spend (notional for orders, amount for transfers). */
  spend: bigint;
}

/** Like IPolicyEngine.InvalidProposal: not a proposal at all, no decision and no receipt. */
export class InvalidProposalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidProposalError";
  }
}

const blocked = (reason: number, spend: bigint): Check => ({ outcome: Outcome.Blocked, reason, spend });

function common(c: ModelContext): number {
  if (c.paused) return ReasonCode.PAUSED;
  if (c.timestamp > c.expiresAt) return ReasonCode.RULES_EXPIRED;
  return ReasonCode.OK;
}

function daily(spend: bigint, rules: DemoRules, c: ModelContext): number {
  if (c.count >= rules.maxOrdersPerDay) return ReasonCode.TOO_MANY_ORDERS_TODAY;
  if (c.spent + spend > rules.dailyCap) return ReasonCode.ABOVE_DAILY_CAP;
  return ReasonCode.OK;
}

/** Same order of checks as PolicyEngineSol.checkOrder. */
export function checkOrder(o: ModelOrder, rules: DemoRules, c: ModelContext): Check {
  if (o.size <= 0n || o.limitPrice <= 0n || o.leverage <= 0) throw new InvalidProposalError("zero size, price or leverage");
  const n = notional(o.size, o.limitPrice);
  const first = common(c);
  if (first !== ReasonCode.OK) return blocked(first, n);
  const market = rules.markets.find((m) => m.name === o.market);
  if (market === undefined) return blocked(ReasonCode.MARKET_NOT_LISTED, n);
  if (o.leverage > rules.maxLeverage) return blocked(ReasonCode.LEVERAGE_ABOVE_LIMIT, n);
  if (o.size > market.maxSize || n > rules.maxOrderNotional) return blocked(ReasonCode.ABOVE_ORDER_CAP, n);
  const d = daily(n, rules, c);
  if (d !== ReasonCode.OK) return blocked(d, n);
  if (o.ownerOkRequested || n > rules.confirmAbove) return { outcome: Outcome.NeedsOwnerOk, reason: ReasonCode.NEEDS_OWNER_OK, spend: n };
  return { outcome: Outcome.Allowed, reason: ReasonCode.OK, spend: n };
}

/** Same order of checks as PolicyEngineSol.checkTransfer. */
export function checkTransfer(t: ModelTransfer, rules: DemoRules, c: ModelContext): Check {
  if (t.amount <= 0n || /^0x0{40}$/i.test(t.to)) throw new InvalidProposalError("zero amount or receiver");
  const first = common(c);
  if (first !== ReasonCode.OK) return blocked(first, t.amount);
  if ((t.token ?? "listed") !== "listed") return blocked(ReasonCode.TOKEN_NOT_LISTED, t.amount);
  if (!rules.receivers.some((r) => r.toLowerCase() === t.to.toLowerCase())) return blocked(ReasonCode.RECEIVER_NOT_LISTED, t.amount);
  if (t.amount > rules.maxPerTransfer) return blocked(ReasonCode.ABOVE_TRANSFER_CAP, t.amount);
  const d = daily(t.amount, rules, c);
  if (d !== ReasonCode.OK) return blocked(d, t.amount);
  return { outcome: Outcome.Allowed, reason: ReasonCode.OK, spend: t.amount };
}

const DAY = 24 * 3600;

/** One guard: ids, today's counters, held orders and pause, like ClawGuard. */
export class GuardModel {
  readonly expiresAt: number;
  paused = false;
  timestamp: number;
  nextId = 0;
  #day: number;
  #spent = 0n;
  #count = 0;
  readonly #held = new Map<number, ModelOrder>();

  constructor(readonly rules: DemoRules, deployTimestamp: number) {
    this.timestamp = deployTimestamp;
    this.expiresAt = deployTimestamp + rules.expiresInSeconds;
    this.#day = Math.floor(deployTimestamp / DAY);
  }

  today(): { spent: bigint; count: number } {
    return Math.floor(this.timestamp / DAY) === this.#day ? { spent: this.#spent, count: this.#count } : { spent: 0n, count: 0 };
  }

  #ctx(): ModelContext {
    const t = this.today();
    return { paused: this.paused, timestamp: this.timestamp, expiresAt: this.expiresAt, spent: t.spent, count: t.count };
  }

  #record(spend: bigint): void {
    const t = this.today();
    this.#day = Math.floor(this.timestamp / DAY);
    this.#spent = t.spent + spend;
    this.#count = t.count + 1;
  }

  proposeOrder(o: ModelOrder): Check & { id: number } {
    const res = checkOrder(o, this.rules, this.#ctx()); // throws before an id is used
    const id = this.nextId++;
    if (res.outcome === Outcome.Allowed) this.#record(res.spend);
    else if (res.outcome === Outcome.NeedsOwnerOk) this.#held.set(id, o);
    return { ...res, id };
  }

  proposeTransfer(t: ModelTransfer): Check & { id: number } {
    const res = checkTransfer(t, this.rules, this.#ctx());
    const id = this.nextId++;
    if (res.outcome === Outcome.Allowed) this.#record(res.spend);
    return { ...res, id };
  }

  /** The owner's OK: every other rule is checked again as of now (Q19). */
  approve(id: number): Check {
    const o = this.#take(id);
    const res = checkOrder({ ...o, ownerOkRequested: false }, this.rules, this.#ctx());
    const final = res.outcome === Outcome.NeedsOwnerOk ? { outcome: Outcome.Allowed, reason: ReasonCode.OK, spend: res.spend } : res;
    if (final.outcome === Outcome.Allowed) this.#record(final.spend);
    return final;
  }

  /** The owner says no: Blocked + NEEDS_OWNER_OK (Q18). */
  reject(id: number): Check {
    this.#take(id);
    return { outcome: Outcome.Blocked, reason: ReasonCode.NEEDS_OWNER_OK, spend: 0n };
  }

  pause(): void {
    this.paused = true;
  }

  unpause(): void {
    this.paused = false;
  }

  advance(seconds: number): void {
    this.timestamp += seconds;
  }

  #take(id: number): ModelOrder {
    const o = this.#held.get(id);
    if (o === undefined) throw new Error(`order ${id} is not held`);
    this.#held.delete(id);
    return o;
  }
}
