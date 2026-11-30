// SPDX-License-Identifier: MIT
// The write flow every button uses: simulate first, show the summary, then the wallet signs, then
// wait for the receipt and re-read the chain. Each step is injected, so the flow is tested without a
// wallet; the app passes wagmi's simulateContract / writeContract / waitForTransactionReceipt.
import type { Hex } from "viem";
import { explainWriteError } from "./writeErrors";

export type WritePhase =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "ready" }
  | { readonly kind: "signing" }
  | { readonly kind: "pending"; readonly hash: Hex }
  | { readonly kind: "done"; readonly hash: Hex }
  | { readonly kind: "failed"; readonly message: string };

export interface WriteSteps<Req> {
  readonly simulate: () => Promise<Req>;
  readonly write: (request: Req) => Promise<Hex>;
  readonly wait: (hash: Hex) => Promise<{ readonly status: "success" | "reverted" }>;
  /** Re-read the guard after the change landed. */
  readonly refresh: () => Promise<unknown>;
}

export type Simulated<Req> = { readonly ok: true; readonly request: Req } | { readonly ok: false; readonly phase: WritePhase };

export async function simulateWrite<Req>(steps: WriteSteps<Req>): Promise<Simulated<Req>> {
  try {
    return { ok: true, request: await steps.simulate() };
  } catch (err) {
    return { ok: false, phase: { kind: "failed", message: explainWriteError(err) } };
  }
}

export async function sendWrite<Req>(steps: WriteSteps<Req>, request: Req, onPhase: (p: WritePhase) => void): Promise<WritePhase> {
  let phase: WritePhase = { kind: "signing" };
  onPhase(phase);
  let hash: Hex;
  try {
    hash = await steps.write(request);
  } catch (err) {
    phase = { kind: "failed", message: explainWriteError(err) };
    onPhase(phase);
    return phase;
  }
  onPhase({ kind: "pending", hash });
  try {
    const receipt = await steps.wait(hash);
    phase = receipt.status === "success" ? { kind: "done", hash } : { kind: "failed", message: "The transaction was mined but reverted. Nothing was changed." };
  } catch (err) {
    phase = { kind: "failed", message: explainWriteError(err) };
  }
  // Re-read either way: the chain is the truth, not this flow.
  await steps.refresh().catch(() => undefined);
  onPhase(phase);
  return phase;
}
