// The network badge text, from the wallet's chain id.
import { ENABLE_MAINNET } from "./flags";

export const ARBITRUM_SEPOLIA_CHAIN_ID = 421614;
export const ANVIL_CHAIN_ID = 31337;

export function networkBadge(chainId: number | undefined): string {
  if (chainId === undefined) return "Arbitrum Sepolia · test network (wallet not connected)";
  if (chainId === ARBITRUM_SEPOLIA_CHAIN_ID) return "Arbitrum Sepolia · test network";
  if (chainId === ANVIL_CHAIN_ID) return "Local anvil · test network";
  if (!ENABLE_MAINNET) return `Chain ${chainId} is not supported. Switch your wallet to Arbitrum Sepolia.`;
  return `Chain ${chainId}`;
}
