// SPDX-License-Identifier: MIT
// Pending page: orders that need the owner's OK, with approve (only if the held order matches its
// receipt, T23) and reject, then the outcome of each held order once decided (its second receipt).
import { explorerTx } from "../core/deployments";
import { approveSummary, rejectSummary, type HeldItem, type ResolvedItem } from "../core/pending";
import { editGate } from "../core/rulesEdit";
import type { Gate } from "../core/writeGate";
import type { StepsFor } from "./RulesEditorView";
import { WriteButton } from "./WriteButton";

interface Props {
  readonly held: readonly HeldItem[];
  readonly resolved: readonly ResolvedItem[];
  readonly gates: { readonly approve: Gate; readonly reject: Gate };
  readonly stepsFor: StepsFor;
}

export function PendingView({ held, resolved, gates, stepsFor }: Props) {
  return (
    <section aria-label="Pending">
      <h2>Pending</h2>
      {held.length === 0 ? (
        <p>No order is waiting for your OK.</p>
      ) : (
        held.map((item) => (
          <article key={String(item.id)} aria-label={`Held order ${item.id}`} style={{ border: "1px solid #ccc", padding: 12, margin: "8px 0" }}>
            <p>
              <strong>#{String(item.id)}</strong> {item.verdict}
            </p>
            <p>{item.description}</p>
            {item.mismatch !== undefined && <p role="alert">{item.mismatch}</p>}
            <WriteButton
              label={`Approve #${item.id}`}
              gate={editGate(gates.approve, { refusal: item.mismatch, changes: 1 })}
              summary={approveSummary(item)}
              steps={stepsFor({ functionName: "approvePending", args: [item.id] })}
            />
            <WriteButton label={`Reject #${item.id}`} gate={gates.reject} summary={rejectSummary(item)} steps={stepsFor({ functionName: "rejectPending", args: [item.id] })} />
          </article>
        ))
      )}
      {resolved.length > 0 && (
        <>
          <h3>Decided</h3>
          <ul aria-label="Decided held orders">
            {resolved.map((r) => (
              <li key={`${r.id}-${r.txHash}`}>
                #{String(r.id)} {r.held} → {r.outcome}{" "}
                <a href={explorerTx(r.txHash)} target="_blank" rel="noopener noreferrer">
                  Arbiscan
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
