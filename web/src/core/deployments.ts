// SPDX-License-Identifier: MIT
// The committed Sepolia deployments (guards A, B and C), validated at load. The JSON files are the
// source of truth, deploy block included: `make redeploy-sepolia` writes each guard's creation block
// into its file (owner decisions U7, U1, U11).
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { z } from "zod/mini";
import fileA from "../../../deployments/421614-A.json";
import fileB from "../../../deployments/421614-B.json";
import fileC from "../../../deployments/421614-C.json";

export const SEPOLIA_CHAIN_ID = 421614;
export const ANVIL_CHAIN_ID = 31337;
export const SEPOLIA_EXPLORER = "https://sepolia.arbiscan.io";

export type GuardLabel = "A" | "B" | "C";
export const GUARD_LABELS: readonly GuardLabel[] = ["A", "B", "C"];

export interface Deployment {
  readonly label: GuardLabel;
  readonly chainId: typeof SEPOLIA_CHAIN_ID | typeof ANVIL_CHAIN_ID;
  readonly owner: Address;
  readonly guard: Address;
  readonly engine: Address;
  readonly venue: Address;
  readonly token: Address;
  /** First block to scan for this guard's logs. */
  readonly deployBlock: bigint;
}

export class DeploymentError extends Error {
  override name = "DeploymentError";
}

const address = z.pipe(
  z.string().check(z.refine((s) => isAddress(s, { strict: false }), "not an address")),
  z.transform((s: string) => getAddress(s)),
);
const fileSchema = (chainId: number) => z.object({
  chainId: z.literal(chainId),
  owner: address,
  guard: address,
  engine: address,
  venue: address,
  token: address,
});

const committedBlock = z.object({ deployBlock: z.number().check(z.int(), z.nonnegative()) });

/** A committed Sepolia file: its own `deployBlock` (the guard's creation block) is required. */
export function parseCommitted(label: GuardLabel, raw: unknown): Deployment {
  const res = committedBlock.safeParse(raw);
  if (!res.success) throw new DeploymentError(`deployments/${SEPOLIA_CHAIN_ID}-${label}.json has no valid deployBlock (run make redeploy-sepolia, or add the guard's creation block)`);
  return parseDeployment(label, raw, BigInt(res.data.deployBlock));
}

export function parseDeployment(label: GuardLabel, raw: unknown, deployBlock: bigint, chainId: Deployment["chainId"] = SEPOLIA_CHAIN_ID): Deployment {
  const res = fileSchema(chainId).safeParse(raw);
  if (!res.success) {
    const where = res.error.issues.map((i) => i.path.join(".") || "(root)").join(", ");
    throw new DeploymentError(`deployments/${chainId}-${label}.json is invalid at: ${where}`);
  }
  return { label, ...res.data, chainId, deployBlock };
}

/**
 * Anvil only (local development, Playwright): VITE_LOCAL_GUARDS = {"A": <deployments/31337-A.json>,
 * "B": ...}, validated like the committed files. Logs are scanned from block 0 on a local node.
 */
export function parseLocalGuards(json: string): Deployment[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new DeploymentError("VITE_LOCAL_GUARDS is not valid JSON.");
  }
  if (typeof raw !== "object" || raw === null) throw new DeploymentError("VITE_LOCAL_GUARDS must be an object with A and/or B.");
  const out: Deployment[] = [];
  for (const label of ["A", "B"] as const) {
    const file = (raw as Record<string, unknown>)[label];
    if (file !== undefined) out.push(parseDeployment(label, file, 0n, ANVIL_CHAIN_ID));
  }
  if (out.length === 0) throw new DeploymentError("VITE_LOCAL_GUARDS has no guard A or B.");
  return out;
}

export const KNOWN_GUARDS: readonly Deployment[] = [
  parseCommitted("A", fileA),
  parseCommitted("B", fileB),
  // Guard C (U1): `owner` in the file is the deployer; the live owner is read on chain (two-step move).
  parseCommitted("C", fileC),
];

export const explorerAddress = (a: Address): string => `${SEPOLIA_EXPLORER}/address/${a}`;
export const explorerTx = (hash: Hex): string => `${SEPOLIA_EXPLORER}/tx/${hash}`;
