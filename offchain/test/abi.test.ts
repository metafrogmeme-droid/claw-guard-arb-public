// The generated ABIs (scripts/gen-abi.mjs) carry the receipt format the SDK
// reads: the Decision event layout and the agent / owner entry points.
import { describe, expect, it } from "vitest";
import { clawGuardAbi, mockPerpVenueAbi, testTokenAbi } from "../src/sdk/abi.js";

const item = (abi: readonly { type: string; name?: string }[], type: string, name: string) =>
  abi.find((e) => e.type === type && e.name === name);

describe("generated ABIs", () => {
  it("Decision(id, agent, kind, outcome, reasonCode, payloadHash, ts) with id and agent indexed", () => {
    const ev = item(clawGuardAbi, "event", "Decision") as { inputs: { name: string; indexed: boolean }[] } | undefined;
    expect(ev?.inputs.map((i) => i.name)).toEqual(["id", "agent", "kind", "outcome", "reasonCode", "payloadHash", "ts"]);
    expect(ev?.inputs.filter((i) => i.indexed).map((i) => i.name)).toEqual(["id", "agent"]);
  });

  it.each(["proposeOrder", "proposeTransfer", "approvePending", "rejectPending", "pause", "unpause", "setLimits", "today"])(
    "ClawGuard exposes %s",
    (fn) => {
      expect(item(clawGuardAbi, "function", fn)).toBeDefined();
    },
  );

  it("venue and token ABIs are present", () => {
    expect(item(mockPerpVenueAbi, "event", "OrderAccepted")).toBeDefined();
    expect(item(testTokenAbi, "function", "balanceOf")).toBeDefined();
    expect(item(testTokenAbi, "function", "mint")).toBeDefined();
  });
});
