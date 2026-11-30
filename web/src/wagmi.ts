// Wallet connection: the owner's own injected wallet. Test networks only
// (Arbitrum Sepolia, local anvil). WalletConnect only if the owner says yes (U2).
// Reads use the validated public RPC from APP_CONFIG (T20). Nothing here signs on a server.
import { http, createConfig } from "wagmi";
import { arbitrumSepolia, foundry } from "wagmi/chains";
import { injected } from "wagmi/connectors";
import { APP_CONFIG } from "./appConfig";

export const config = createConfig({
  chains: [arbitrumSepolia, foundry],
  connectors: [injected()],
  transports: {
    [arbitrumSepolia.id]: http(APP_CONFIG.rpcUrl),
    [foundry.id]: http(APP_CONFIG.anvilRpcUrl),
  },
});

declare module "wagmi" {
  interface Register {
    config: typeof config;
  }
}
