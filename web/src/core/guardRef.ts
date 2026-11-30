// SPDX-License-Identifier: MIT
// Guard picker logic (T21): a committed guard by label or address, or a pasted address that must be
// a contract answering owner() before the UI uses it.
import { getAddress, isAddress, zeroAddress, type Address, type Hex } from "viem";
import type { Deployment } from "./deployments";

/** The guard the UI shows. Only the committed guards carry a deploy block (for log scans). */
export interface GuardSelection {
  readonly address: Address;
  readonly label: Deployment["label"] | null;
  readonly deployBlock: bigint | undefined;
  readonly owner?: Address;
}

export const selectKnown = (d: Deployment): GuardSelection => ({ address: d.guard, label: d.label, deployBlock: d.deployBlock });

export type GuardInput =
  | { readonly kind: "known"; readonly guard: Deployment }
  | { readonly kind: "pasted"; readonly address: Address }
  | { readonly kind: "invalid"; readonly reason: string };

export function parseGuardInput(raw: string, known: readonly Deployment[]): GuardInput {
  const s = raw.trim();
  const byLabel = known.find((g) => g.label === s.toUpperCase());
  if (byLabel) return { kind: "known", guard: byLabel };
  if (!isAddress(s, { strict: false })) {
    return { kind: "invalid", reason: `Enter ${known.map((g) => g.label).join(", ")} or a 0x… contract address.` };
  }
  const addr = getAddress(s);
  if (addr === zeroAddress) return { kind: "invalid", reason: "The zero address is not a guard." };
  const byAddr = known.find((g) => g.guard === addr);
  return byAddr ? { kind: "known", guard: byAddr } : { kind: "pasted", address: addr };
}

export interface GuardProbe {
  readonly getCode: (address: Address) => Promise<Hex | undefined>;
  readonly readOwner: (address: Address) => Promise<Address>;
}

export type GuardCheck = { readonly ok: true; readonly owner: Address } | { readonly ok: false; readonly reason: string };

export async function checkGuardCandidate(probe: GuardProbe, address: Address): Promise<GuardCheck> {
  let code: Hex | undefined;
  try {
    code = await probe.getCode(address);
  } catch {
    return { ok: false, reason: "The RPC did not answer. Try again." };
  }
  if (code === undefined || code === "0x") return { ok: false, reason: "No contract at this address on this network." };
  try {
    return { ok: true, owner: await probe.readOwner(address) };
  } catch {
    return { ok: false, reason: "This contract does not answer owner(): not a Claw Guard." };
  }
}
