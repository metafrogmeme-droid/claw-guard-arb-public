// Turns a Decision receipt into one of the only three user-facing strings
// (CLAUDE.md §5 rule 5):
//   "Allowed: within your limits" · "Blocked by your rule: …" · "Needs your OK: …"
// A pair the guard cannot emit (e.g. Allowed with a rule code) throws instead of inventing text.
// Details are optional and only used when they have a strict shape, so agent-supplied text (a
// market name with a newline, a fake address) can never reach the owner's screen.
import { Outcome, ReasonCode, outcomeName, reasonName } from "./enums.js";

export const ALLOWED = "Allowed: within your limits";
export const BLOCKED_PREFIX = "Blocked by your rule: ";
export const NEEDS_OK_PREFIX = "Needs your OK: ";

export interface DecisionDetails {
  /** Market name as listed by the owner, e.g. "BTC" (1-16 ASCII letters or digits). */
  market?: string;
  leverage?: number;
  maxLeverage?: number;
  /** 0x + 40 hex; shown in lowercase. */
  receiver?: string;
  /** The agent itself asked for the owner's OK (ownerOkRequested). */
  ownerAsked?: boolean;
}

export class DecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecodeError";
  }
}

const MARKET = /^[A-Za-z0-9]{1,16}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const isLeverage = (n: number | undefined): n is number => n !== undefined && Number.isInteger(n) && n >= 0 && n <= 255;

function ruleText(reason: number, d: DecisionDetails): string {
  switch (reasonName(reason)) {
    case "PAUSED":
      return "agent is paused";
    case "RULES_EXPIRED":
      return "your rules have expired";
    case "MARKET_NOT_LISTED":
      return d.market !== undefined && MARKET.test(d.market) ? `market ${d.market} is not on your list` : "this market is not on your list";
    case "ABOVE_ORDER_CAP":
      return "order is above your per-order cap";
    case "ABOVE_DAILY_CAP":
      return "this would go over your daily cap";
    case "TOO_MANY_ORDERS_TODAY":
      return "you reached your maximum number of orders for today";
    case "LEVERAGE_ABOVE_LIMIT":
      return isLeverage(d.leverage) && isLeverage(d.maxLeverage)
        ? `leverage ${d.leverage}x is above your limit of ${d.maxLeverage}x`
        : "leverage is above your limit";
    case "RECEIVER_NOT_LISTED":
      return d.receiver !== undefined && ADDRESS.test(d.receiver)
        ? `receiver ${d.receiver.toLowerCase()} is not on your list`
        : "this receiver is not on your list";
    case "TOKEN_NOT_LISTED":
      return "this token is not on your list";
    case "ABOVE_TRANSFER_CAP":
      return "transfer is above your per-transfer cap";
    case "NEEDS_OWNER_OK":
      // Blocked + NEEDS_OWNER_OK is the receipt of an order the owner rejected (Q18).
      return "you did not give your OK";
    case "OK":
      throw new DecodeError("a blocked decision cannot have reason OK");
  }
}

/** The one user-facing string for a Decision receipt. */
export function decode(outcome: number, reason: number, details: DecisionDetails = {}): string {
  let o: string;
  try {
    o = outcomeName(outcome);
    reasonName(reason);
  } catch (err) {
    throw new DecodeError(err instanceof Error ? err.message : String(err));
  }
  if (o === "Allowed") {
    if (reason !== ReasonCode.OK) throw new DecodeError(`Allowed with reason ${reasonName(reason)}`);
    return ALLOWED;
  }
  if (o === "NeedsOwnerOk") {
    if (reason !== ReasonCode.NEEDS_OWNER_OK) throw new DecodeError(`NeedsOwnerOk with reason ${reasonName(reason)}`);
    return NEEDS_OK_PREFIX + (details.ownerAsked === true ? "the agent asked for your OK" : "this order is above your confirm threshold");
  }
  if (outcome !== Outcome.Blocked) throw new DecodeError(`unknown outcome ${outcome}`);
  return BLOCKED_PREFIX + ruleText(reason, details);
}
