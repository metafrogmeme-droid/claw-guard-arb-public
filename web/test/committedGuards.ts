// SPDX-License-Identifier: MIT
// The committed Arbitrum Sepolia guards, read from the same deployments/421614-{A,B,C}.json files the
// app imports. Tests take the expected guard, engine, token and deploy block from here, never from
// literals, so `make redeploy-sepolia` (which rewrites those files) cannot break them.
import { getAddress, isAddress, type Address } from "viem";
import fileA from "../../deployments/421614-A.json";
import fileB from "../../deployments/421614-B.json";
import fileC from "../../deployments/421614-C.json";
import type { GuardLabel } from "../src/core/deployments";

export const COMMITTED_FILES: Readonly<Record<GuardLabel, unknown>> = { A: fileA, B: fileB, C: fileC };
export const COMMITTED_LABELS: readonly GuardLabel[] = ["A", "B", "C"];
const ROLE_FIELDS = ["owner", "guard", "engine", "venue", "token"] as const;

export interface ExpectedGuard {
  readonly label: GuardLabel;
  readonly chainId: 421614;
  readonly owner: Address;
  readonly guard: Address;
  readonly engine: Address;
  readonly venue: Address;
  readonly token: Address;
  readonly deployBlock: bigint;
}

/** What KNOWN_GUARDS must hold for `label`, worked out from the committed file itself. */
export function expectedGuard(label: GuardLabel): ExpectedGuard {
  const f = COMMITTED_FILES[label] as Record<string, unknown>;
  const addr = (k: (typeof ROLE_FIELDS)[number]): Address => getAddress(String(f[k]));
  return {
    label,
    chainId: 421614,
    owner: addr("owner"),
    guard: addr("guard"),
    engine: addr("engine"),
    venue: addr("venue"),
    token: addr("token"),
    deployBlock: BigInt(Number(f.deployBlock)),
  };
}

/** Shape problems in one committed file (empty when it is well formed). */
export const fileProblems = (label: GuardLabel): string[] => fileProblemsOf(label, COMMITTED_FILES[label]);

export function fileProblemsOf(label: GuardLabel, raw: unknown): string[] {
  const f = raw as Record<string, unknown>;
  const out: string[] = [];
  if (f.chainId !== 421614) out.push(`${label}: chainId is ${String(f.chainId)}, not 421614`);
  for (const k of ROLE_FIELDS) {
    const v = f[k];
    if (typeof v !== "string" || !isAddress(v, { strict: false })) out.push(`${label}: ${k} is not an address`);
    else if (v !== getAddress(v)) out.push(`${label}: ${k} is not in checksum form`);
  }
  const b = f.deployBlock;
  if (typeof b !== "number" || !Number.isSafeInteger(b) || b <= 0) out.push(`${label}: deployBlock is not a positive integer`);
  return out;
}
