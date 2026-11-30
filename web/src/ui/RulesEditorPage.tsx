// SPDX-License-Identifier: MIT
// Hooks for the rules editor: the guard's roles (for the wallet gate), wagmi write deps and the
// single-entry reads that give each form its "before" value.
import type { GuardSelection } from "../core/guardRef";
import { readMarketRule, readReceiverListed, readTokenRule, type Limits } from "../core/reads";
import { RulesEditorView } from "./RulesEditorView";
import { useGuardState, useReadClient } from "./useChainReads";
import { makeGuardWriteSteps, useWriteDeps, useWriteGate } from "./useGuardWrite";

export function RulesEditor({ guard, current }: { readonly guard: GuardSelection; readonly current: Limits }) {
  const client = useReadClient();
  const deps = useWriteDeps();
  const state = useGuardState(guard).data;
  const gates = {
    setLimits: useWriteGate("setLimits", state),
    setMarket: useWriteGate("setMarket", state),
    setToken: useWriteGate("setToken", state),
    setReceiver: useWriteGate("setReceiver", state),
  };
  return (
    <RulesEditorView
      guardAddress={guard.address}
      current={current}
      nowSeconds={BigInt(Date.now()) / 1000n}
      gates={gates}
      stepsFor={(call) => makeGuardWriteSteps(deps, guard.address, call)}
      reads={{
        market: (id) => readMarketRule(client, guard.address, id),
        token: (a) => readTokenRule(client, guard.address, a),
        receiver: (a) => readReceiverListed(client, guard.address, a),
      }}
    />
  );
}
