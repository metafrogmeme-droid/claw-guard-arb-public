// SPDX-License-Identifier: MIT
// The only write button in the app. Disabled, with the reason shown, unless canWrite says yes (T22).
// Click -> simulate -> plain summary -> the owner signs in their own wallet -> wait -> re-read.
import { useState } from "react";
import type { Gate } from "../core/writeGate";
import { explorerTx } from "../core/deployments";
import { sendWrite, simulateWrite, type WritePhase, type WriteSteps } from "../core/writeFlow";

interface Props<Req> {
  readonly label: string;
  readonly gate: Gate;
  /** What will change, in plain words, e.g. "Pause the guard: every proposal is held back." */
  readonly summary: string;
  readonly steps: WriteSteps<Req>;
}

export function WriteButton<Req>({ label, gate, summary, steps }: Props<Req>) {
  const [phase, setPhase] = useState<WritePhase>({ kind: "idle" });
  // The request is tied to the summary it was checked for: if the form changes while the owner is
  // on the confirm step, that request is stale and can no longer be signed. A finished write
  // ("Done", or a failure) stays on screen when the page re-reads and the summary changes.
  const [request, setRequest] = useState<{ value: Req; summary: string } | null>(null);
  const stale = phase.kind === "ready" && request?.summary !== summary;
  const shown: WritePhase = stale ? { kind: "idle" } : phase;
  const busy = shown.kind === "checking" || shown.kind === "signing" || shown.kind === "pending";

  async function check() {
    setPhase({ kind: "checking" });
    const sim = await simulateWrite(steps);
    if (sim.ok) {
      setRequest({ value: sim.request, summary });
      setPhase({ kind: "ready" });
    } else {
      setPhase(sim.phase);
    }
  }

  async function sign() {
    if (request === null || stale) return;
    setRequest(null);
    await sendWrite(steps, request.value, setPhase);
  }

  return (
    <div>
      <button type="button" disabled={!gate.ok || busy || shown.kind === "ready"} onClick={() => void check()}>
        {label}
      </button>
      {!gate.ok && <span role="note"> {gate.reason}</span>}
      {shown.kind === "checking" && <p role="status">Checking this change with the guard…</p>}
      {shown.kind === "ready" && (
        <div role="dialog" aria-label={`${label}: confirm`}>
          <p style={{ whiteSpace: "pre-line" }}>{summary}</p>
          <button type="button" onClick={() => void sign()}>
            Sign in your wallet
          </button>{" "}
          <button
            type="button"
            onClick={() => {
              setRequest(null);
              setPhase({ kind: "idle" });
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {shown.kind === "signing" && <p role="status">Waiting for your wallet…</p>}
      {shown.kind === "pending" && <p role="status">Sent. Waiting for the block… <TxLink hash={shown.hash} /></p>}
      {shown.kind === "done" && <p role="status">Done. The page shows the new state. <TxLink hash={shown.hash} /></p>}
      {shown.kind === "failed" && <p role="alert">{shown.message}</p>}
    </div>
  );
}

function TxLink({ hash }: { readonly hash: `0x${string}` }) {
  return (
    <a href={explorerTx(hash)} target="_blank" rel="noopener noreferrer">
      View on Arbiscan
    </a>
  );
}
