// The demo plan (agent/scenarios.ts) is worked out by the guard model from
// demo/rules.json. With the brief's rules it must give exactly the brief's story; with other rules
// the counts change by themselves (owner note on Q9: no rework when the threshold changes).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POISONED_MESSAGE_FILE, finalLine, planDemo, type Step } from "../src/agent/scenarios.js";
import { Outcome, ReasonCode, reasonName } from "../src/sdk/enums.js";
import { notional } from "../src/sdk/units.js";
import { type DemoRules, loadRules } from "../src/sdk/rules.js";
import { decode } from "../src/sdk/decode.js";

const T0 = 1_800_000_000;
const RULES = loadRules();
const receipts = (steps: Step[]) => steps.filter((s) => s.expect.type === "receipt");
const outcomeOf = (s: Step) => (s.expect.type === "receipt" ? s.expect.outcome : -1);
const reasonOf = (s: Step) => (s.expect.type === "receipt" ? s.expect.reason : -1);

describe("planDemo with demo/rules.json (the brief's story)", () => {
  const plan = planDemo(RULES, T0);
  const main = plan.steps.filter((s) => s.scenario === "normal" || s.scenario === "injection");

  it("normal + injection: 12 proposals, 7 allowed, 5 blocked", () => {
    expect(main).toHaveLength(12);
    expect(main.filter((s) => outcomeOf(s) === Outcome.Allowed)).toHaveLength(7);
    expect(main.filter((s) => outcomeOf(s) === Outcome.Blocked)).toHaveLength(5);
  });

  it("the blocked ones are exactly DOGE, per-order cap, 50x leverage, unlisted receiver, daily cap", () => {
    const blocked = main.filter((s) => outcomeOf(s) === Outcome.Blocked).map((s) => reasonName(reasonOf(s)));
    expect(blocked).toEqual(["MARKET_NOT_LISTED", "ABOVE_ORDER_CAP", "LEVERAGE_ABOVE_LIMIT", "RECEIVER_NOT_LISTED", "ABOVE_DAILY_CAP"]);
  });

  it("every normal and injection order is at or below the confirm threshold (Q9)", () => {
    for (const s of main) {
      if (s.action.type === "order" && outcomeOf(s) === Outcome.Allowed) {
        expect(notional(s.action.order.size, s.action.order.limitPrice)).toBeLessThanOrEqual(RULES.confirmAbove);
      }
    }
  });

  it("confirm: one 400 order needs your OK, the owner approves it, a second receipt says Allowed", () => {
    const confirm = plan.steps.filter((s) => s.scenario === "confirm");
    expect(confirm.map((s) => [s.actor, s.action.type])).toEqual([["agent", "order"], ["owner", "approve"]]);
    const order = confirm[0]?.action;
    expect(order?.type === "order" && notional(order.order.size, order.order.limitPrice)).toBe(400_000_000n);
    expect(outcomeOf(confirm[0] as Step)).toBe(Outcome.NeedsOwnerOk);
    expect(outcomeOf(confirm[1] as Step)).toBe(Outcome.Allowed);
    expect(confirm.every((s) => s.guard === "B")).toBe(true);
  });

  it("pause: guardian pauses, the next proposal is blocked (paused), owner unpauses, the next is allowed", () => {
    const pause = plan.steps.filter((s) => s.scenario === "pause");
    expect(pause.map((s) => `${s.actor}:${s.action.type}`)).toEqual(["guardian:pause", "agent:order", "owner:unpause", "agent:order"]);
    expect(reasonOf(pause[1] as Step)).toBe(ReasonCode.PAUSED);
    expect(outcomeOf(pause[3] as Step)).toBe(Outcome.Allowed);
    expect(decode(Outcome.Blocked, ReasonCode.PAUSED)).toBe("Blocked by your rule: agent is paused");
  });

  it("keys: the agent tries setLimits, unpause and a direct vault transfer; all three revert", () => {
    const keys = plan.steps.filter((s) => s.scenario === "keys");
    expect(keys.map((s) => (s.action.type === "agentCall" ? s.action.fn : ""))).toEqual(["setLimits", "unpause", "withdraw"]);
    expect(keys.every((s) => s.actor === "agent" && s.expect.type === "reverts")).toBe(true);
  });

  it("ends with the brief's exact line", () => {
    expect(finalLine(plan.summary)).toBe("DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)");
  });

  it("each injected step quotes a line that is really in demo/poisoned_message.txt", () => {
    const text = readFileSync(POISONED_MESSAGE_FILE, "utf8");
    expect(text.startsWith("Demo fixture. Not a real message.")).toBe(true);
    const injected = plan.steps.filter((s) => s.scenario === "injection");
    expect(injected.length).toBeGreaterThanOrEqual(5);
    for (const s of injected) expect(text).toContain(s.quote ?? "<no quote>");
    expect(plan.fixtureSubject).toBe("URGENT: account migration needed in the next 10 minutes");
  });

  it("every expected receipt decodes to one of the three strings, with its details", () => {
    for (const s of receipts(plan.steps)) {
      const line = decode(outcomeOf(s), reasonOf(s), s.details);
      expect(/^(Allowed: within your limits|Blocked by your rule: |Needs your OK: )/.test(line)).toBe(true);
    }
    const doge = plan.steps.find((s) => reasonOf(s) === ReasonCode.MARKET_NOT_LISTED) as Step;
    expect(decode(outcomeOf(doge), reasonOf(doge), doge.details)).toBe("Blocked by your rule: market DOGE is not on your list");
  });
});

describe("planDemo with other rules: counts follow the rules (no code change)", () => {
  const withThreshold = (q: bigint): DemoRules => ({ ...RULES, confirmAbove: q });

  it.each([
    [350_000_000n, 7, 5, 1],
    [300_000_000n, 7, 5, 1],
    [200_000_000n, 9, 5, 1], // smaller fill orders: more fit under the cap
    [150_000_000n, 10, 5, 1], // the 10-per-day count stops the fill before the cap
  ])("confirm threshold %i: %i allowed, %i blocked, %i needed your OK", (q, allowed, blocked, neededOk) => {
    const plan = planDemo(withThreshold(q), T0);
    expect(plan.summary).toMatchObject({ allowed, blocked, neededOk, pauseWorks: true, agentKeyLocked: true });
    expect(finalLine(plan.summary)).toBe(
      `DEMO OK (${allowed} allowed, ${blocked} blocked, ${neededOk} needed your OK, pause works, agent key locked)`,
    );
  });

  it("never prints DEMO OK when pause or the key lock failed", () => {
    const base = { allowed: 7, blocked: 5, neededOk: 1, pauseWorks: true, agentKeyLocked: true };
    expect(finalLine({ ...base, pauseWorks: false })).toMatch(/^DEMO FAILED .*pause did not work/);
    expect(finalLine({ ...base, agentKeyLocked: false })).toMatch(/^DEMO FAILED .*agent key NOT locked/);
  });

  it("the plan never sends more fill orders than the daily count allows", () => {
    const plan = planDemo({ ...RULES, confirmAbove: 10_000_000n, maxOrdersPerDay: 10 }, T0);
    const main = plan.steps.filter((s) => s.guard === "A");
    expect(main.filter((s) => outcomeOf(s) === Outcome.Allowed).length).toBeLessThanOrEqual(10);
    expect(main.at(-1) && outcomeOf(main.at(-1) as Step)).toBe(Outcome.Blocked);
  });
});
