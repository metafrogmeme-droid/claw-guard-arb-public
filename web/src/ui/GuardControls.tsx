// SPDX-License-Identifier: MIT
// Guard page writes: pause (owner or guardian) and unpause (owner only). Buttons stay disabled with
// the reason unless canWrite says yes; the owner signs in their own wallet.
import type { Address } from "viem";
import { pauseSummary, type PauseAction } from "../core/guardChanges";
import type { GuardState } from "../core/reads";
import type { Gate } from "../core/writeGate";
import type { WriteSteps } from "../core/writeFlow";
import { WriteButton } from "./WriteButton";
import { useGuardWriteSteps, useWriteGate } from "./useGuardWrite";

interface ViewProps {
  readonly state: GuardState;
  readonly gates: Readonly<Record<PauseAction, Gate>>;
  readonly steps: Readonly<Record<PauseAction, WriteSteps<unknown>>>;
}

export function GuardControlsView({ state, gates, steps }: ViewProps) {
  return (
    <section aria-label="Guard controls">
      <h3>Pause and unpause</h3>
      <WriteButton label="Pause the guard" gate={gates.pause} summary={pauseSummary("pause", state.paused)} steps={steps.pause} />
      <WriteButton label="Unpause the guard" gate={gates.unpause} summary={pauseSummary("unpause", state.paused)} steps={steps.unpause} />
    </section>
  );
}

export function GuardControls({ address, state }: { readonly address: Address; readonly state: GuardState }) {
  const gates = { pause: useWriteGate("pause", state), unpause: useWriteGate("unpause", state) };
  const steps = {
    pause: useGuardWriteSteps(address, { functionName: "pause", args: [] }),
    unpause: useGuardWriteSteps(address, { functionName: "unpause", args: [] }),
  };
  return <GuardControlsView state={state} gates={gates} steps={steps} />;
}
