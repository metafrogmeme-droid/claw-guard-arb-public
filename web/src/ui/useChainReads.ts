// SPDX-License-Identifier: MIT
// React Query hooks over the read layer. Reads go through the public RPC, so no wallet is needed.
import { useQuery } from "@tanstack/react-query";
import { usePublicClient } from "wagmi";
import { ACTIVE_CHAIN_ID } from "../appConfig";
import type { DryRunClient } from "../core/dryRun";
import type { GuardSelection } from "../core/guardRef";
import { probeFor, readGuard, readHeldOrders, readRules, type ReadClient } from "../core/reads";
import { fetchReceipts } from "../core/receipts";

export function useReadClient(): ReadClient {
  const client = usePublicClient({ chainId: ACTIVE_CHAIN_ID });
  return client;
}

export const useProbe = () => probeFor(useReadClient());

/** The same public client, typed for the dry run (it also needs the latest block). */
export function useDryRunClient(): DryRunClient {
  return usePublicClient({ chainId: ACTIVE_CHAIN_ID });
}

// Query keys hold strings only (bigint is not JSON-serialisable).
const key = (kind: string, g: GuardSelection) => [kind, g.address, g.deployBlock?.toString() ?? "none"];

export function useGuardState(g: GuardSelection) {
  const client = useReadClient();
  return useQuery({ queryKey: key("guard", g), queryFn: () => readGuard(client, g.address) });
}

export function useRulesState(g: GuardSelection) {
  const client = useReadClient();
  return useQuery({ queryKey: key("rules", g), queryFn: () => readRules(client, g.address, g.deployBlock) });
}

/** Receipts from the deploy block on. React Query aborts the signal when the page unmounts. */
export function useReceipts(g: GuardSelection) {
  const client = useReadClient();
  const fromBlock = g.deployBlock;
  return useQuery({
    queryKey: key("receipts", g),
    enabled: fromBlock !== undefined,
    retry: false, // fetchReceipts retries each chunk with backoff itself
    queryFn: ({ signal }) => (fromBlock === undefined ? Promise.reject(new Error("no deploy block")) : fetchReceipts(client, g.address, fromBlock, { signal })),
  });
}

/** The orders the guard still holds for these candidate ids (confirmed with isPending). */
export function useHeldOrders(g: GuardSelection, ids: readonly bigint[]) {
  const client = useReadClient();
  return useQuery({
    queryKey: [...key("held", g), ids.map(String).join(",")],
    queryFn: () => readHeldOrders(client, g.address, ids),
  });
}
