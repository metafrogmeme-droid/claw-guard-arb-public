// SPDX-License-Identifier: MIT
// Display helpers. Units come from the SDK; nothing here re-implements them.
import { formatQuote } from "@sdk/units";
import { hexToBytes, type Hex } from "viem";

/** Shown whenever a value is missing or stale. Never shown as zero. */
export const NOT_YET = "not yet available";

const NAME = /^[A-Za-z0-9]{1,16}$/;

/** A bytes32 market id as text, or null when it is not a short left-aligned name. */
export function marketNameFromBytes32(id: Hex): string | null {
  const bytes = hexToBytes(id);
  const end = bytes.indexOf(0);
  const used = end === -1 ? bytes : bytes.slice(0, end);
  if (end !== -1 && bytes.slice(end).some((b) => b !== 0)) return null;
  const text = String.fromCharCode(...used);
  return NAME.test(text) ? text : null;
}

export const marketLabel = (id: Hex): string => marketNameFromBytes32(id) ?? id;

const pad = (n: number) => String(n).padStart(2, "0");

function timeLeft(seconds: number): string {
  const units: [number, string][] = [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    const n = Math.floor(seconds / size);
    if (n >= 1) return `in ${n} ${name}${n === 1 ? "" : "s"}`;
  }
  return "in under a minute";
}

/** Unix seconds as "2027-01-22 08:00 UTC". */
export function formatUtc(seconds: bigint): string {
  const d = new Date(Number(seconds) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** "2027-01-22 08:00 UTC (in 7 days)" or "… (expired)". */
export function formatExpiry(expiresAt: bigint, nowSeconds: number): string {
  const stamp = formatUtc(expiresAt);
  const left = Number(expiresAt) - nowSeconds;
  return `${stamp} (${left <= 0 ? "expired" : timeLeft(left)})`;
}

export const formatQuoteOrNotYet = (v: bigint | undefined): string => (v === undefined ? NOT_YET : formatQuote(v));
