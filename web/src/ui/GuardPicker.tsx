// SPDX-License-Identifier: MIT
// Guard picker (T21): the committed guards A, B and C, or a pasted address that must be a contract
// answering owner() before the UI shows it.
import { useState } from "react";
import type { Deployment } from "../core/deployments";
import { checkGuardCandidate, parseGuardInput, selectKnown, type GuardProbe, type GuardSelection } from "../core/guardRef";

interface Props {
  readonly known: readonly Deployment[];
  readonly probe: GuardProbe;
  readonly selected: GuardSelection;
  readonly onSelect: (s: GuardSelection) => void;
}

export function GuardPicker({ known, probe, selected, onSelect }: Props) {
  const [text, setText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  async function usePasted() {
    const input = parseGuardInput(text, known);
    if (input.kind === "invalid") {
      setMessage(input.reason);
      return;
    }
    if (input.kind === "known") {
      setMessage(null);
      onSelect(selectKnown(input.guard));
      return;
    }
    setChecking(true);
    setMessage("Checking the address on chain…");
    const res = await checkGuardCandidate(probe, input.address);
    setChecking(false);
    if (!res.ok) {
      setMessage(res.reason);
      return;
    }
    setMessage(null);
    onSelect({ address: input.address, label: null, deployBlock: undefined, owner: res.owner });
  }

  return (
    <section aria-label="Pick a guard">
      <span>Guard: </span>
      {known.map((d) => (
        <button key={d.label} type="button" aria-pressed={selected.label === d.label} onClick={() => { setMessage(null); onSelect(selectKnown(d)); }}>
          {d.label}
        </button>
      ))}
      <form
        style={{ display: "inline" }}
        onSubmit={(e) => {
          e.preventDefault();
          void usePasted();
        }}
      >
        <label>
          {" "}or paste a guard address{" "}
          <input value={text} onChange={(e) => { setText(e.target.value); }} placeholder="0x…" spellCheck={false} />
        </label>
        <button type="submit" disabled={checking}>
          Open
        </button>
      </form>
      {message !== null && <p role="status">{message}</p>}
    </section>
  );
}
