// SPDX-License-Identifier: MIT
// Read-only Guard and Rules pages for the selected guard: loading, error and data states.
import { dryRunOrder } from "../core/dryRun";
import type { GuardSelection } from "../core/guardRef";
import { NOT_YET } from "../core/format";
import { heldCandidateIds, pendingItems } from "../core/pending";
import { GuardControls } from "./GuardControls";
import { PendingView } from "./PendingView";
import { GuardView } from "./GuardView";
import { ReceiptsView } from "./ReceiptsView";
import { RulesEditor } from "./RulesEditorPage";
import { RulesView } from "./RulesView";
import { TryOrderView } from "./TryOrderView";
import { useDryRunClient, useGuardState, useHeldOrders, useReceipts, useRulesState } from "./useChainReads";
import { makeGuardWriteSteps, useWriteDeps, useWriteGate } from "./useGuardWrite";

function Problem({ what, onRetry }: { readonly what: string; readonly onRetry: () => void }) {
  return (
    <p role="alert">
      {what}: {NOT_YET}. The RPC did not answer.{" "}
      <button type="button" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}

export function GuardPage({ guard }: { readonly guard: GuardSelection }) {
  const q = useGuardState(guard);
  if (q.isPending) return <p>Reading the guard…</p>;
  if (q.isError) return <Problem what="Guard" onRetry={() => void q.refetch()} />;
  return (
    <>
      <GuardView address={guard.address} state={q.data} />
      <GuardControls address={guard.address} state={q.data} />
    </>
  );
}

export function RulesPage({ guard }: { readonly guard: GuardSelection }) {
  const q = useRulesState(guard);
  if (q.isPending) return <p>Reading the rules…</p>;
  if (q.isError) return <Problem what="Rules" onRetry={() => void q.refetch()} />;
  return (
    <>
      <RulesView rules={q.data} nowSeconds={Math.floor(Date.now() / 1000)} />
      <RulesEditor guard={guard} current={q.data.limits} />
    </>
  );
}

export function ReceiptsPage({ guard }: { readonly guard: GuardSelection }) {
  const q = useReceipts(guard);
  if (guard.deployBlock === undefined) {
    return <p>Receipts: {NOT_YET}. They are read from the guard's logs, which needs its deploy block; only the committed guards A, B and C have one.</p>;
  }
  if (q.isPending) return <p>Reading the receipts…</p>;
  if (q.isError) return <Problem what="Receipts" onRetry={() => void q.refetch()} />;
  return <ReceiptsView receipts={q.data.receipts} scannedTo={q.data.scannedTo} />;
}

export function PendingPage({ guard }: { readonly guard: GuardSelection }) {
  const receipts = useReceipts(guard);
  const list = receipts.data?.receipts ?? [];
  const heldQ = useHeldOrders(guard, heldCandidateIds(list));
  const state = useGuardState(guard).data;
  const expiresAt = useRulesState(guard).data?.limits.expiresAt;
  const rulesExpired = expiresAt === undefined ? undefined : BigInt(Math.floor(Date.now() / 1000)) > expiresAt;
  const gates = { approve: useWriteGate("approvePending", state, rulesExpired), reject: useWriteGate("rejectPending", state) };
  const deps = useWriteDeps();
  if (guard.deployBlock === undefined) {
    return <p>Pending orders: {NOT_YET}. They are found from the guard's logs, which needs its deploy block; only the committed guards A, B and C have one.</p>;
  }
  if (receipts.isPending || heldQ.isPending) return <p>Reading the orders that need your OK…</p>;
  if (receipts.isError) return <Problem what="Pending orders" onRetry={() => void receipts.refetch()} />;
  if (heldQ.isError) return <Problem what="Pending orders" onRetry={() => void heldQ.refetch()} />;
  const { held, resolved } = pendingItems(list, heldQ.data, state?.agent);
  return <PendingView held={held} resolved={resolved} gates={gates} stepsFor={(call) => makeGuardWriteSteps(deps, guard.address, call)} />;
}

/** Read-only dry run through the guard's own engine; works for any guard, pasted ones too. */
export function TryOrderPage({ guard }: { readonly guard: GuardSelection }) {
  const client = useDryRunClient();
  return <TryOrderView key={guard.address} run={(t) => dryRunOrder(client, guard.address, t)} />;
}
