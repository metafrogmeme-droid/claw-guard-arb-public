// The demo's result check (cli/demo.ts): a chain result matches the plan, or a
// one-line reason says how it differs. The full run on anvil is CI's demo job (make demo).
import { describe, expect, it } from "vitest";
import { planDemo, type Step } from "../src/agent/scenarios.js";
import { checkResult } from "../src/cli/demo.js";
import { Outcome, ReasonCode } from "../src/sdk/enums.js";
import { loadRules } from "../src/sdk/rules.js";

const plan = planDemo(loadRules(), 1_800_000_000);
const step = (pred: (s: Step) => boolean) => plan.steps.find(pred) as Step;

describe("checkResult", () => {
  it("accepts the planned result", () => {
    const doge = step((s) => s.label === "6");
    expect(checkResult(doge, { type: "receipt", outcome: Outcome.Blocked, reason: ReasonCode.MARKET_NOT_LISTED })).toBeUndefined();
    expect(checkResult(step((s) => s.scenario === "keys"), { type: "reverted" })).toBeUndefined();
    expect(checkResult(step((s) => s.action.type === "pause"), { type: "done" })).toBeUndefined();
  });

  it("names the difference in the three-string wording", () => {
    const doge = step((s) => s.label === "6");
    expect(checkResult(doge, { type: "receipt", outcome: Outcome.Allowed, reason: ReasonCode.OK })).toBe(
      'expected "Blocked by your rule: market DOGE is not on your list", got "Allowed: within your limits"',
    );
    expect(checkResult(step((s) => s.scenario === "keys"), { type: "done" })).toBe("expected the guard to refuse the call");
    expect(checkResult(doge, { type: "reverted" })).toBe("expected a receipt, got reverted");
  });
});
