// SPDX-License-Identifier: MIT
// Who may press which write button (T22). Pure: the wallet account and chain, the guard's chain and
// roles in, "enabled" or a plain reason out. Mirrors the contract's own checks so the UI never offers
// a write the guard would refuse; the guard still enforces them on chain.
import { isAddressEqual, type Address } from "viem";

export const WRITE_ACTIONS = ["pause", "unpause", "setLimits", "setMarket", "setToken", "setReceiver", "approvePending", "rejectPending"] as const;
export type WriteAction = (typeof WRITE_ACTIONS)[number];

export const ARBITRUM_ONE = 42161;
const CHAIN_NAMES: Readonly<Record<number, string>> = { 421614: "Arbitrum Sepolia", 31337: "the local anvil node", 42161: "Arbitrum One" };

export interface GateInput {
  readonly account: Address | undefined;
  readonly chainId: number | undefined;
  /** The chain the selected guard lives on. */
  readonly guardChainId: number;
  readonly enableMainnet: boolean;
  /** Undefined until the guard's roles have been read. */
  readonly guard: { readonly owner: Address; readonly guardian: Address; readonly paused: boolean } | undefined;
  /** True when the guard's rules have expired (approve only; undefined = not known yet). */
  readonly rulesExpired?: boolean | undefined;
}

export type Gate = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const no = (reason: string): Gate => ({ ok: false, reason });

export function canWrite(action: WriteAction, i: GateInput): Gate {
  if (i.account === undefined || i.chainId === undefined) return no("Connect your wallet to make changes.");
  if (i.guardChainId === ARBITRUM_ONE && !i.enableMainnet) return no("Arbitrum One is turned off in this build. Use Arbitrum Sepolia.");
  if (i.chainId !== i.guardChainId) {
    return no(`Your wallet is on chain ${i.chainId}. Switch it to ${CHAIN_NAMES[i.guardChainId] ?? `chain ${i.guardChainId}`}, where this guard lives.`);
  }
  if (i.guard === undefined) return no("The guard's roles are not yet available.");
  const isOwner = isAddressEqual(i.account, i.guard.owner);
  if (action === "pause") {
    if (!isOwner && !isAddressEqual(i.account, i.guard.guardian)) return no("Only the owner or the guardian can pause. Your wallet is neither.");
    return i.guard.paused ? no("The guard is already paused.") : { ok: true };
  }
  if (!isOwner) return no("Only the owner of this guard can do this. Your wallet is not the owner.");
  if (action === "unpause" && !i.guard.paused) return no("The guard is not paused.");
  // Approving re-checks every rule; while paused or expired that check fails and the held order is
  // used up for good. Keep the order: unpause or renew the rules first (second-opinion review R5).
  if (action === "approvePending" && i.guard.paused) return no("The guard is paused. Approving now would block this order and use it up; unpause first.");
  if (action === "approvePending" && i.rulesExpired === true) return no("Your rules have expired. Approving now would block this order and use it up; renew the rules first.");
  return { ok: true };
}
