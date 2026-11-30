// SPDX-License-Identifier: MIT
// Splits an inclusive block range into chunks, so getLogs stays under public RPC range limits.
export interface BlockRange {
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
}

export function blockRanges(from: bigint, to: bigint, size: bigint): BlockRange[] {
  if (size < 1n) throw new RangeError("chunk size must be at least 1 block");
  const out: BlockRange[] = [];
  for (let start = from; start <= to; start += size) {
    const end = start + size - 1n;
    out.push({ fromBlock: start, toBlock: end < to ? end : to });
  }
  return out;
}
