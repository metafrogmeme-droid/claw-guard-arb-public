// SPDX-License-Identifier: MIT
// Wires the write flow to wagmi: the owner's own wallet signs; the chain id is passed explicitly on
// every call (T22), so a wallet on the wrong chain cannot sign for this guard.
import { clawGuardAbi } from "@sdk/abi";
import { useQueryClient } from "@tanstack/react-query";
import type { Address, Hex } from "viem";
import { useChainId, useConfig, useConnection } from "wagmi";
import { simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { ACTIVE_CHAIN_ID, APP_CONFIG } from "../appConfig";
import type { GuardState, Limits } from "../core/reads";
import { canWrite, type Gate, type WriteAction } from "../core/writeGate";
import type { WriteSteps } from "../core/writeFlow";

/** Every owner-side call the UI can make, typed against the guard's ABI. */
export type GuardCall =
  | { readonly functionName: "pause" | "unpause"; readonly args: readonly [] }
  | { readonly functionName: "setLimits"; readonly args: readonly [Limits] }
  | { readonly functionName: "setMarket"; readonly args: readonly [Hex, { readonly listed: boolean; readonly maxSize: bigint }] }
  | { readonly functionName: "setToken"; readonly args: readonly [Address, { readonly listed: boolean; readonly maxPerTransfer: bigint }] }
  | { readonly functionName: "setReceiver"; readonly args: readonly [Address, boolean] }
  | { readonly functionName: "approvePending" | "rejectPending"; readonly args: readonly [bigint] };

/** The chain the app's guards live on: Arbitrum Sepolia, or the local anvil node in dev/e2e. */
export const GUARD_CHAIN_ID = ACTIVE_CHAIN_ID;

export function useWriteGate(action: WriteAction, guard: GuardState | undefined, rulesExpired?: boolean): Gate {
  const { address, isConnected } = useConnection();
  const chainId = useChainId();
  return canWrite(action, {
    account: isConnected ? address : undefined,
    chainId: isConnected ? chainId : undefined,
    guardChainId: GUARD_CHAIN_ID,
    enableMainnet: APP_CONFIG.enableMainnet,
    guard,
    rulesExpired,
  });
}

/** What a write needs from the app: wagmi's config, the connected account and the query cache. */
export interface WriteDeps {
  readonly config: ReturnType<typeof useConfig>;
  readonly account: Address | undefined;
  readonly queryClient: ReturnType<typeof useQueryClient>;
}

export function useWriteDeps(): WriteDeps {
  return { config: useConfig(), account: useConnection().address, queryClient: useQueryClient() };
}

/** Plain function (not a hook), so forms can build steps for whatever the owner typed. */
export function makeGuardWriteSteps({ config, account, queryClient }: WriteDeps, guardAddress: Address, call: GuardCall): WriteSteps<unknown> {
  return {
    simulate: async () => {
      // GuardCall is typed against the ABI above; wagmi's generic parameter type is too deep to
      // infer through a union, hence the cast at this one boundary.
      const params = { address: guardAddress, abi: clawGuardAbi, chainId: GUARD_CHAIN_ID, account, functionName: call.functionName, args: call.args };
      const { request } = await simulateContract(config, params as never);
      return request;
    },
    write: (request) => writeContract(config, request as never),
    wait: (hash) => waitForTransactionReceipt(config, { hash, chainId: GUARD_CHAIN_ID }),
    refresh: () => queryClient.invalidateQueries(),
  };
}

export function useGuardWriteSteps(guardAddress: Address, call: GuardCall): WriteSteps<unknown> {
  return makeGuardWriteSteps(useWriteDeps(), guardAddress, call);
}
