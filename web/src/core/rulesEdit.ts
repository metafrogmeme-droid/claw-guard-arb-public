// SPDX-License-Identifier: MIT
// Rules editor logic (T24): text from the form -> exact bigint / bytes32 / address, or one plain
// refusal; and the old -> new diff with a tighter / looser badge per change. Integers and bigint
// only: no floating point anywhere in this file (an ESLint rule enforces it, test/noFloat.test.ts).
// Units come from the SDK: sizes 8 dp, quote amounts 6 dp, token amounts in the token's decimals.
import { QUOTE_DECIMALS, SIZE_DECIMALS, formatQuote, formatSize } from "@sdk/units";
import { formatUnits, getAddress, isAddress, parseUnits, stringToHex, zeroAddress, type Address, type Hex } from "viem";
import { formatUtc, marketLabel } from "./format";
import type { Limits } from "./reads";

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const no = <T>(reason: string): Parsed<T> => ({ ok: false, reason });

const UINT128_MAX = 2n ** 128n - 1n;
const UINT64_MAX = 2n ** 64n - 1n;
const DECIMAL = /^\d+(\.\d+)?$/;

/** A plain decimal ("0.01", "500") with at most `decimals` places, as an exact bigint. */
export function parseAmount(text: string, decimals: number, what: string): Parsed<bigint> {
  const t = text.trim();
  if (t === "") return no(`Enter the ${what}.`);
  if (!DECIMAL.test(t)) return no(`The ${what} must be a plain number like 0.01 (no sign, no commas, no exponent).`);
  const places = t.split(".")[1]?.length ?? 0;
  if (places > decimals) return no(`The ${what} has more than ${decimals} decimals.`);
  const v = parseUnits(t, decimals);
  if (v > UINT128_MAX) return no(`The ${what} is too large.`);
  return ok(v);
}

export const parseQuoteInput = (text: string, what: string) => parseAmount(text, QUOTE_DECIMALS, what);
export const parseSizeInput = (text: string, what: string) => parseAmount(text, SIZE_DECIMALS, what);

/** A whole number from min to max (uint8 / uint32 fields). */
export function parseWhole(text: string, min: bigint, max: bigint, what: string): Parsed<number> {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return no(`The ${what} must be a whole number.`);
  const v = BigInt(t);
  if (v < min || v > max) return no(`The ${what} must be from ${min} to ${max}.`);
  return ok(Number(v)); // exact: at most 2^32 - 1
}

/** "2026-11-09 12:00" (UTC) -> unix seconds; must be later than now. */
export function parseExpiry(text: string, nowSeconds: bigint): Parsed<bigint> {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim());
  if (m === null) return no("Write the expiry as YYYY-MM-DD HH:MM in UTC, like 2026-11-09 12:00.");
  const [y, mo, d, h, mi] = m.slice(1).map((x) => BigInt(x)) as [bigint, bigint, bigint, bigint, bigint];
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
  const check = new Date(ms);
  if (check.getUTCMonth() !== Number(mo) - 1 || check.getUTCDate() !== Number(d) || h > 23n || mi > 59n) return no("That date does not exist.");
  const seconds = BigInt(ms) / 1000n;
  if (seconds <= nowSeconds) return no("The expiry must be in the future, or every proposal is blocked at once.");
  if (seconds > UINT64_MAX) return no("The expiry is too far away.");
  return ok(seconds);
}

/** Market names are 1-16 letters or digits, stored left-aligned in bytes32 (as the agent sends them). */
export function parseMarketName(text: string): Parsed<Hex> {
  const t = text.trim();
  if (t === "") return no("Enter a market name, like BTC.");
  if (new TextEncoder().encode(t).length > 32) return no("A market name must fit in 32 bytes.");
  if (!/^[A-Za-z0-9]{1,16}$/.test(t)) return no("Use 1 to 16 letters or digits, like BTC.");
  return ok(stringToHex(t, { size: 32 }));
}

/** Only an exactly checksummed, non-zero address: a typo in a mixed-case address fails the checksum. */
export function parseChecksummedAddress(text: string, what: string): Parsed<Address> {
  const t = text.trim();
  if (!isAddress(t, { strict: false })) return no(`The ${what} is not an address.`);
  if (getAddress(t) === zeroAddress) return no(`The ${what} cannot be the zero address.`);
  if (t !== getAddress(t)) return no(`Paste the ${what} with its checksum (mixed case, as Arbiscan shows it), so a typo cannot slip through.`);
  return ok(getAddress(t));
}

export interface LimitsForm {
  readonly maxOrderNotional: string;
  readonly dailyCap: string;
  readonly maxOrdersPerDay: string;
  readonly maxLeverage: string;
  readonly expiresAt: string;
  readonly confirmAbove: string;
}

export const limitsToForm = (l: Limits): LimitsForm => ({
  maxOrderNotional: formatQuote(l.maxOrderNotional),
  dailyCap: formatQuote(l.dailyCap),
  maxOrdersPerDay: String(l.maxOrdersPerDay),
  maxLeverage: String(l.maxLeverage),
  expiresAt: formatUtc(l.expiresAt).replace(" UTC", ""),
  confirmAbove: formatQuote(l.confirmAbove),
});

const STOP_EVERYTHING = "Use Pause on the Guard page to stop every proposal.";

/**
 * `current`: the limits on chain. The form shows the expiry to the minute; when the owner leaves
 * that field as shown, the exact on-chain value (seconds included) is kept, so saving another
 * field never shortens the expiry by a few seconds.
 */
export function buildLimits(
  f: LimitsForm,
  nowSeconds: bigint,
  current?: Limits,
): { ok: true; limits: Limits } | { ok: false; errors: Partial<Record<keyof LimitsForm, string>> } {
  const errors: Partial<Record<keyof LimitsForm, string>> = {};
  const nonZero = (p: Parsed<bigint>, key: keyof LimitsForm, what: string): bigint => {
    if (!p.ok) errors[key] = p.reason;
    else if (p.value === 0n) errors[key] = `A ${what} of 0 blocks every proposal. ${STOP_EVERYTHING}`;
    return p.ok ? p.value : 0n;
  };
  const take = <T>(p: Parsed<T>, key: keyof LimitsForm, fallback: T): T => {
    if (!p.ok) errors[key] = p.reason;
    return p.ok ? p.value : fallback;
  };
  const limits: Limits = {
    maxOrderNotional: nonZero(parseQuoteInput(f.maxOrderNotional, "per-order cap"), "maxOrderNotional", "per-order cap"),
    dailyCap: nonZero(parseQuoteInput(f.dailyCap, "daily cap"), "dailyCap", "daily cap"),
    maxOrdersPerDay: take(parseWhole(f.maxOrdersPerDay, 1n, 2n ** 32n - 1n, "number of decisions per day"), "maxOrdersPerDay", 0),
    maxLeverage: take(parseWhole(f.maxLeverage, 1n, 255n, "max leverage"), "maxLeverage", 0),
    expiresAt: take(
      current !== undefined && f.expiresAt.trim() === limitsToForm(current).expiresAt
        ? current.expiresAt > nowSeconds
          ? ok(current.expiresAt)
          : no("Your rules have expired. Set a new expiry in the future.")
        : parseExpiry(f.expiresAt, nowSeconds),
      "expiresAt",
      0n,
    ),
    confirmAbove: take(parseQuoteInput(f.confirmAbove, "confirm threshold"), "confirmAbove", 0n),
  };
  return Object.keys(errors).length === 0 ? { ok: true, limits } : { ok: false, errors };
}

// ---- Diff and badges -------------------------------------------------------------------------

export type Badge = "tighter" | "looser" | "no change";

/** For a limit where a smaller value allows less (every cap, the confirm threshold, the expiry). */
export const badgeForLimit = (before: bigint, after: bigint): Badge => (after === before ? "no change" : after < before ? "tighter" : "looser");
/** Listing something lets the agent do more; unlisting lets it do less. */
export const badgeForListing = (before: boolean, after: boolean): Badge => (after === before ? "no change" : after ? "looser" : "tighter");

export interface DiffRow {
  readonly label: string;
  readonly before: string;
  readonly after: string;
  readonly badge: Badge;
}

const quote = (v: bigint) => `${formatQuote(v)} quote units`;

export function limitsDiff(a: Limits, b: Limits): DiffRow[] {
  const rows: DiffRow[] = [
    { label: "Per-order cap", before: quote(a.maxOrderNotional), after: quote(b.maxOrderNotional), badge: badgeForLimit(a.maxOrderNotional, b.maxOrderNotional) },
    { label: "Daily cap", before: quote(a.dailyCap), after: quote(b.dailyCap), badge: badgeForLimit(a.dailyCap, b.dailyCap) },
    { label: "Max decisions per day", before: String(a.maxOrdersPerDay), after: String(b.maxOrdersPerDay), badge: badgeForLimit(BigInt(a.maxOrdersPerDay), BigInt(b.maxOrdersPerDay)) },
    { label: "Max leverage", before: `${a.maxLeverage}x`, after: `${b.maxLeverage}x`, badge: badgeForLimit(BigInt(a.maxLeverage), BigInt(b.maxLeverage)) },
    { label: "Needs your OK above", before: quote(a.confirmAbove), after: quote(b.confirmAbove), badge: badgeForLimit(a.confirmAbove, b.confirmAbove) },
    { label: "Rules expire", before: formatUtc(a.expiresAt), after: formatUtc(b.expiresAt), badge: badgeForLimit(a.expiresAt, b.expiresAt) },
  ];
  return rows.filter((r) => r.badge !== "no change");
}

export interface MarketRuleValue {
  readonly listed: boolean;
  readonly maxSize: bigint;
}

export function marketDiff(id: Hex, a: MarketRuleValue, b: MarketRuleValue): DiffRow[] {
  const name = marketLabel(id);
  const rows: DiffRow[] = [
    { label: `Market ${name}`, before: a.listed ? "listed" : "not listed", after: b.listed ? "listed" : "not listed", badge: badgeForListing(a.listed, b.listed) },
  ];
  if (b.listed) rows.push({ label: `Market ${name}: max size`, before: formatSize(a.maxSize), after: formatSize(b.maxSize), badge: badgeForLimit(a.maxSize, b.maxSize) });
  return rows.filter((r) => r.badge !== "no change");
}

export function tokenDiff(token: Address, decimals: number, a: { listed: boolean; maxPerTransfer: bigint }, b: { listed: boolean; maxPerTransfer: bigint }): DiffRow[] {
  const rows: DiffRow[] = [
    { label: `Token ${token}`, before: a.listed ? "listed" : "not listed", after: b.listed ? "listed" : "not listed", badge: badgeForListing(a.listed, b.listed) },
  ];
  if (b.listed) {
    rows.push({ label: `Token ${token}: max per transfer`, before: formatUnits(a.maxPerTransfer, decimals), after: formatUnits(b.maxPerTransfer, decimals), badge: badgeForLimit(a.maxPerTransfer, b.maxPerTransfer) });
  }
  return rows.filter((r) => r.badge !== "no change");
}

export function receiverDiff(receiver: Address, before: boolean, after: boolean): DiffRow[] {
  const badge = badgeForListing(before, after);
  return badge === "no change" ? [] : [{ label: `Receiver ${receiver}`, before: before ? "listed" : "not listed", after: after ? "listed" : "not listed", badge }];
}

/** One line per change, for the summary shown before the owner signs. */
export const diffText = (rows: readonly DiffRow[]): string =>
  rows.length === 0 ? "Nothing changes." : rows.map((r) => `${r.label}: ${r.before} -> ${r.after} (${r.badge})`).join("\n");

/**
 * The write button's gate for an editor form: the wallet gate first (who and which chain), then the
 * form itself (a refusal, the current value still loading, or nothing to change).
 */
export function editGate(wallet: { readonly ok: true } | { readonly ok: false; readonly reason: string }, form: { readonly refusal?: string | undefined; readonly loading?: boolean; readonly changes: number }): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (!wallet.ok) return wallet;
  if (form.refusal !== undefined) return { ok: false, reason: form.refusal };
  if (form.loading === true) return { ok: false, reason: "Reading the current value from the guard…" };
  if (form.changes === 0) return { ok: false, reason: "Nothing changes yet." };
  return { ok: true };
}
