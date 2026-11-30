// Mirrors of the Solidity enums in contracts/src/ClawGuardTypes.sol.
// Append-only: the numbers are the receipt format. test/enums.test.ts checks these lists against
// the Solidity source, member for member.

export const KIND_NAMES = ["Order", "Transfer"] as const;
export const OUTCOME_NAMES = ["Allowed", "Blocked", "NeedsOwnerOk"] as const;
export const REASON_CODE_NAMES = [
  "OK",
  "MARKET_NOT_LISTED",
  "ABOVE_ORDER_CAP",
  "ABOVE_DAILY_CAP",
  "TOO_MANY_ORDERS_TODAY",
  "LEVERAGE_ABOVE_LIMIT",
  "RECEIVER_NOT_LISTED",
  "TOKEN_NOT_LISTED",
  "ABOVE_TRANSFER_CAP",
  "RULES_EXPIRED",
  "PAUSED",
  "NEEDS_OWNER_OK",
] as const;

export type KindName = (typeof KIND_NAMES)[number];
export type OutcomeName = (typeof OUTCOME_NAMES)[number];
export type ReasonCodeName = (typeof REASON_CODE_NAMES)[number];

function indexMap<const T extends readonly string[]>(names: T): { readonly [K in T[number]]: number } {
  return Object.freeze(Object.fromEntries(names.map((n, i) => [n, i]))) as { readonly [K in T[number]]: number };
}

export const Kind = indexMap(KIND_NAMES);
export const Outcome = indexMap(OUTCOME_NAMES);
export const ReasonCode = indexMap(REASON_CODE_NAMES);

function nameOf<T extends readonly string[]>(names: T, value: number, what: string): T[number] {
  const name = Number.isInteger(value) ? names[value] : undefined;
  if (name === undefined) throw new RangeError(`unknown ${what} ${value}`);
  return name;
}

export const kindName = (v: number): KindName => nameOf(KIND_NAMES, v, "kind");
export const outcomeName = (v: number): OutcomeName => nameOf(OUTCOME_NAMES, v, "outcome");
export const reasonName = (v: number): ReasonCodeName => nameOf(REASON_CODE_NAMES, v, "reason code");
