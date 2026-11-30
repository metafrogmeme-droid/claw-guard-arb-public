// The networks this project may use: Arbitrum Sepolia and a local anvil node.
// Everything else is refused. Arbitrum One (42161) and every other mainnet name or chain id give
// ERR_MAINNET_REFUSED; there is no override in this module. A mainnet deploy is a separate,
// owner-approved step (CLAUDE.md §5 rule 1) and never goes through these tools.
import { CgError, ERR_NETWORK_UNKNOWN, MainnetRefusedError } from "./errors.js";

export const ARBITRUM_SEPOLIA_CHAIN_ID = 421614;
export const ANVIL_CHAIN_ID = 31337;
export const ARBITRUM_ONE_CHAIN_ID = 42161;

export interface TestNetwork {
  readonly name: "arbitrum-sepolia" | "anvil";
  readonly chainId: number;
  readonly label: string;
  readonly explorer: string | undefined;
}

export const TEST_NETWORKS: Readonly<Record<TestNetwork["name"], TestNetwork>> = {
  "arbitrum-sepolia": {
    name: "arbitrum-sepolia",
    chainId: ARBITRUM_SEPOLIA_CHAIN_ID,
    label: "Arbitrum Sepolia · test network",
    explorer: "https://sepolia.arbiscan.io",
  },
  anvil: { name: "anvil", chainId: ANVIL_CHAIN_ID, label: "local anvil · test network", explorer: undefined },
};

export const DEFAULT_NETWORK: TestNetwork["name"] = "arbitrum-sepolia";

/** Chain ids of public mainnets we know by number (Arbitrum One, Nova, Ethereum). */
const MAINNET_CHAIN_IDS = new Set([ARBITRUM_ONE_CHAIN_ID, 42170, 1]);
const MAINNET_NAMES = new Set(["mainnet", "arbitrum", "arbitrum-one", "arbitrumone", "arb1", "arb-one", "one", "nova", "arbitrum-nova", "ethereum", "eth"]);

/**
 * Resolve a network name or chain id to a test network. Mainnet-looking values throw
 * MainnetRefusedError; anything else that is not a known test network throws ERR_NETWORK_UNKNOWN.
 */
export function resolveNetwork(value: string, source = "--network"): TestNetwork {
  const v = value.trim().toLowerCase();
  if (v === "arbitrum-sepolia" || v === "sepolia" || v === String(ARBITRUM_SEPOLIA_CHAIN_ID)) return TEST_NETWORKS["arbitrum-sepolia"];
  if (v === "anvil" || v === "local" || v === String(ANVIL_CHAIN_ID)) return TEST_NETWORKS.anvil;
  if (MAINNET_NAMES.has(v) || v.includes("mainnet") || (/^\d+$/.test(v) && MAINNET_CHAIN_IDS.has(Number(v)))) {
    throw new MainnetRefusedError(`${source} "${value}" is a mainnet; this tool works on Arbitrum Sepolia and local anvil only`);
  }
  throw new CgError(ERR_NETWORK_UNKNOWN, `${source} "${value}" is not a known test network (use arbitrum-sepolia or anvil)`);
}

/** Refuse any chain id that is not Arbitrum Sepolia or anvil (for RPC answers from M3 on). */
export function assertTestChainId(chainId: number, source = "RPC eth_chainId"): TestNetwork {
  if (chainId === ARBITRUM_SEPOLIA_CHAIN_ID) return TEST_NETWORKS["arbitrum-sepolia"];
  if (chainId === ANVIL_CHAIN_ID) return TEST_NETWORKS.anvil;
  if (MAINNET_CHAIN_IDS.has(chainId)) {
    throw new MainnetRefusedError(`${source} reports chain id ${chainId}, a mainnet`);
  }
  throw new MainnetRefusedError(`${source} reports chain id ${chainId}; only ${ARBITRUM_SEPOLIA_CHAIN_ID} and ${ANVIL_CHAIN_ID} are allowed`);
}
