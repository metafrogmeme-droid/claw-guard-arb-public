// SPDX-License-Identifier: MIT
// Read-only checks `make demo-mainnet` runs after the offline preflight and before anything is sent
// (runbook review MR7, MR8): the RPC must be Arbitrum One (chain 42161), and each role key must hold
// enough ETH for its part of the run. Pure: the CLI passes in what it read from the RPC.
import { formatEther } from "viem";
import { CgError, ERR_NEEDS_FUNDS, ERR_USAGE } from "./errors.js";

export const ARBITRUM_ONE_CHAIN_ID = 42161;
export const DEFAULT_ARBITRUM_ONE_RPC = "https://arb1.arbitrum.io/rpc";

/**
 * Gas units each role spends in the M8 run, with room. The owner deploys guards A and B, each with
 * its engine, venue and test token, rules and the ownership move: 4.46M gas for one Deploy.s.sol run
 * on a local anvil node, so about 9M for both, plus confirming one held order and unpausing. The
 * agent sends the 13 demo proposals (at most about 250k each); the guardian pauses in the demo and
 * once per guard afterwards (pause-mainnet). Arbitrum counts the parent-chain data cost in gas units
 * too, so these are estimates, and MARGIN multiplies them.
 */
export const MAINNET_GAS_UNITS = { owner: 16_000_000n, agent: 6_000_000n, guardian: 300_000n } as const;
export const MARGIN = 3n;
export type MainnetRole = keyof typeof MAINNET_GAS_UNITS;

/** MR8: only Arbitrum One. A test network or any other chain is refused before any other read. */
export function assertArbitrumOne(chainId: number, what = "demo-mainnet"): void {
  if (chainId === ARBITRUM_ONE_CHAIN_ID) return;
  const hint = chainId === 421614 ? " (that is Arbitrum Sepolia: use `make demo-sepolia`)" : chainId === 31337 ? " (that is a local anvil node: use `make demo`)" : "";
  throw new CgError(ERR_USAGE, `${what} needs an Arbitrum One RPC (chain ${ARBITRUM_ONE_CHAIN_ID}), got chain ${chainId}${hint}. Nothing was sent`);
}

/** Wei each role needs at this gas price: gas units × gas price × MARGIN. */
export function neededWei(gasPrice: bigint): Record<MainnetRole, bigint> {
  if (gasPrice <= 0n) throw new CgError(ERR_USAGE, "the RPC reported a gas price of 0; use another Arbitrum One RPC");
  return {
    owner: MAINNET_GAS_UNITS.owner * gasPrice * MARGIN,
    agent: MAINNET_GAS_UNITS.agent * gasPrice * MARGIN,
    guardian: MAINNET_GAS_UNITS.guardian * gasPrice * MARGIN,
  };
}

/** MR7: refuses (ERR_NEEDS_FUNDS) naming every role that holds less than it needs. */
export function assertFunded(balances: Record<MainnetRole, bigint>, gasPrice: bigint): Record<MainnetRole, bigint> {
  const need = neededWei(gasPrice);
  const short = (Object.keys(need) as MainnetRole[]).filter((r) => balances[r] < need[r]);
  if (short.length > 0) {
    const lines = short.map((r) => `${r.toUpperCase()}_ADDRESS holds ${formatEther(balances[r])} ETH, needs about ${formatEther(need[r])} ETH`);
    throw new CgError(ERR_NEEDS_FUNDS, `${lines.join("; ")} (estimate at the current gas price, ×${MARGIN}). Nothing was sent`);
  }
  return need;
}
