// Units shared with the contracts (owner decision Q17): order sizes have 8
// decimals, prices, notional and caps 6 decimals (quote units). Notional rounds UP, exactly like
// PolicyEngineSol, so the off-chain model never shows an order as cheaper than the guard counts it.
import { formatUnits, parseUnits } from "viem";

export const SIZE_DECIMALS = 8;
export const QUOTE_DECIMALS = 6;
const SIZE_UNIT = 10n ** BigInt(SIZE_DECIMALS);

function parseDecimal(value: string, decimals: number, what: string): bigint {
  if (!/^\d+(\.\d+)?$/.test(value)) throw new RangeError(`invalid ${what} "${value}" (negative or not a plain decimal)`);
  const fraction = value.split(".")[1] ?? "";
  if (fraction.length > decimals) throw new RangeError(`${what} "${value}" has more than ${decimals} decimals`);
  return parseUnits(value, decimals);
}

/** "0.005" -> 500_000n (8 decimals). */
export const parseSize = (v: string): bigint => parseDecimal(v, SIZE_DECIMALS, "size");
/** "50000" -> 50_000_000_000n (6 decimals). */
export const parseQuote = (v: string): bigint => parseDecimal(v, QUOTE_DECIMALS, "quote amount");
export const formatSize = (v: bigint): string => formatUnits(v, SIZE_DECIMALS);
export const formatQuote = (v: bigint): string => formatUnits(v, QUOTE_DECIMALS);

/** size (1e-8) × price (1e-6 quote) / 1e8, rounded up: quote units with 6 decimals. */
export function notional(size: bigint, price: bigint): bigint {
  if (size < 0n || price < 0n) throw new RangeError("size and price cannot be negative");
  const product = size * price;
  return product / SIZE_UNIT + (product % SIZE_UNIT === 0n ? 0n : 1n);
}
