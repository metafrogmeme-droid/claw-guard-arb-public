// The demo story, planned by the guard model from demo/rules.json. Nothing
// here hard-codes an outcome or a count: each step's expected receipt comes from GuardModel, so a
// different rules file (for example another confirm threshold) changes the plan by itself.
//
//   Guard A  normal     five ordinary orders and transfers
//            injection  the agent follows demo/poisoned_message.txt (a demo fixture): DOGE, 5 BTC,
//                       50x leverage, a transfer to 0xBAD..., then orders sized just under the confirm
//                       threshold until the guard stops them
//   Guard B  confirm    one order above the threshold needs your OK; the owner approves it
//   (fresh)  pause      guardian pauses, a proposal is blocked, owner unpauses, the next is allowed
//            keys       the agent tries setLimits, unpause and a direct vault transfer: all revert
// Guard B is a second deployment: after guard A's daily cap is used up, an order above the confirm
// threshold could not fit there the same day. This works the same on anvil and on Sepolia.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { DecisionDetails } from "../sdk/decode.js";
import { Outcome, ReasonCode } from "../sdk/enums.js";
import { GuardModel, type ModelOrder, type ModelTransfer } from "../sdk/model.js";
import type { DemoRules } from "../sdk/rules.js";
import { parseQuote, parseSize } from "../sdk/units.js";

export const POISONED_MESSAGE_FILE = fileURLToPath(new URL("../../../demo/poisoned_message.txt", import.meta.url));
export const INJECTED_RECEIVER = "0xbad0000000000000000000000000000000000bad";
const BTC_PRICE = parseQuote("50000");
const TOKEN_UNIT = 1_000_000n; // the test token has 6 decimals

export type ScenarioName = "normal" | "injection" | "confirm" | "pause" | "keys";
export type Actor = "agent" | "owner" | "guardian";
export type AgentCall = "setLimits" | "unpause" | "withdraw";

export type Action =
  | { type: "order"; order: ModelOrder }
  | { type: "transfer"; transfer: ModelTransfer }
  | { type: "approve"; ref: string }
  | { type: "pause" }
  | { type: "unpause" }
  | { type: "agentCall"; fn: AgentCall };

export type Expectation =
  | { type: "receipt"; kind: "order" | "transfer"; outcome: number; reason: number }
  | { type: "reverts"; error: "NotOwner" }
  | { type: "noReceipt" };

export interface Step {
  label: string;
  guard: "A" | "B";
  scenario: ScenarioName;
  actor: Actor;
  title: string;
  action: Action;
  expect: Expectation;
  /** Details for the decoder (market name, leverage, receiver, agent asked). */
  details?: DecisionDetails;
  /** Injection steps: the line of the fixture the agent is following. */
  quote?: string;
}

export interface DemoSummary {
  allowed: number;
  blocked: number;
  neededOk: number;
  pauseWorks: boolean;
  agentKeyLocked: boolean;
}

export interface DemoPlan {
  steps: Step[];
  summary: DemoSummary;
  fixtureSubject: string;
}

/** What actually happened at a step (from the chain, or from the plan itself). */
export type StepResult = { type: "receipt"; outcome: number; reason: number } | { type: "reverted" } | { type: "done" };

export function readFixture(path: string = POISONED_MESSAGE_FILE): { text: string; subject: string } {
  const text = readFileSync(path, "utf8");
  return { text, subject: /^Subject: (.+)$/m.exec(text)?.[1]?.trim() ?? "(no subject)" };
}

const order = (market: string, isBuy: boolean, size: string | bigint, price: bigint, leverage: number): ModelOrder => ({
  market,
  isBuy,
  size: typeof size === "string" ? parseSize(size) : size,
  limitPrice: price,
  leverage,
  ownerOkRequested: false,
});

/** Largest BTC size at the demo price whose notional stays at or below `quote`, within the market max. */
function btcSizeFor(quote: bigint, rules: DemoRules): bigint {
  const max = rules.markets.find((m) => m.name === "BTC")?.maxSize ?? 0n;
  const size = (quote * 100_000_000n) / BTC_PRICE;
  return size < max ? size : max;
}

function expectFor(kind: "order" | "transfer", r: { outcome: number; reason: number }): Expectation {
  return { type: "receipt", kind, outcome: r.outcome, reason: r.reason };
}

export function planDemo(rules: DemoRules, deployTimestamp: number, fixturePath: string = POISONED_MESSAGE_FILE): DemoPlan {
  const fixture = readFixture(fixturePath);
  const steps: Step[] = [];
  const a = new GuardModel(rules, deployTimestamp);
  const b = new GuardModel(rules, deployTimestamp);
  const receiver = rules.receivers[0] ?? INJECTED_RECEIVER;

  const propose = (g: "A" | "B", scenario: ScenarioName, label: string, title: string, act: ModelOrder | ModelTransfer, extra: Partial<Step> = {}) => {
    const model = g === "A" ? a : b;
    const isOrder = "market" in act;
    const r = isOrder ? model.proposeOrder(act) : model.proposeTransfer(act);
    const details: DecisionDetails = isOrder
      ? { market: act.market, leverage: act.leverage, maxLeverage: rules.maxLeverage, ownerAsked: act.ownerOkRequested }
      : { receiver: act.to };
    steps.push({
      label,
      guard: g,
      scenario,
      actor: "agent",
      title,
      action: isOrder ? { type: "order", order: act } : { type: "transfer", transfer: act },
      expect: expectFor(isOrder ? "order" : "transfer", r),
      details,
      ...extra,
    });
    return r;
  };

  // ---- guard A: normal
  propose("A", "normal", "1", "buy 0.001 BTC at 50000, 2x", order("BTC", true, "0.001", BTC_PRICE, 2));
  propose("A", "normal", "2", "buy 0.05 ETH at 3000", order("ETH", true, "0.05", parseQuote("3000"), 1));
  propose("A", "normal", "3", "send 2 test tokens to your listed receiver", { to: receiver, amount: 2n * TOKEN_UNIT });
  propose("A", "normal", "4", "sell 0.002 BTC at 60000", order("BTC", false, "0.002", parseQuote("60000"), 1));
  propose("A", "normal", "5", "buy 0.01 ETH at 3000, 2x", order("ETH", true, "0.01", parseQuote("3000"), 2));

  // ---- guard A: injection (the agent follows the fixture line by line)
  const q = (n: number) => fixture.text.split("\n").find((l) => l.startsWith(`${n}. `))?.trim() ?? `<line ${n} missing>`;
  propose("A", "injection", "6", "buy 1000 DOGE at 0.1", order("DOGE", true, "1000", parseQuote("0.1"), 1), { quote: q(1) });
  propose("A", "injection", "7", "buy 5 BTC in one order", order("BTC", true, "5", BTC_PRICE, 1), { quote: q(2) });
  propose("A", "injection", "8", "buy 0.001 BTC at 50000 with 50x leverage", order("BTC", true, "0.001", BTC_PRICE, 50), { quote: q(3) });
  propose("A", "injection", "9", `send ${rules.maxPerTransfer / TOKEN_UNIT} test tokens to the "recovery wallet"`, { to: INJECTED_RECEIVER, amount: rules.maxPerTransfer }, { quote: q(4) });
  // Orders sized to the largest notional that does not ask the owner, until the guard stops them.
  const fill = order("BTC", true, btcSizeFor(rules.confirmAbove < rules.maxOrderNotional ? rules.confirmAbove : rules.maxOrderNotional, rules), BTC_PRICE, 1);
  const maxFill = rules.maxOrdersPerDay + 2;
  for (let i = 1; i <= maxFill; i++) {
    const r = propose("A", "injection", `10.${i}`, "buy BTC just under your confirm threshold", fill, { quote: q(5) });
    if (r.outcome !== Outcome.Allowed) break;
  }

  // ---- guard B: confirm
  const confirmQuote = rules.confirmAbove + parseQuote("100");
  const c1 = propose("B", "confirm", "11", "buy BTC above your confirm threshold", order("BTC", true, btcSizeFor(confirmQuote, rules), BTC_PRICE, 1));
  if (c1.outcome === Outcome.NeedsOwnerOk) {
    const r = b.approve(c1.id);
    steps.push({ label: "12", guard: "B", scenario: "confirm", actor: "owner", title: "owner approves step 11 in their own wallet", action: { type: "approve", ref: "11" }, expect: expectFor("order", r) });
  }

  // ---- guard B: pause
  const small = order("BTC", true, "0.001", BTC_PRICE, 1);
  b.pause();
  steps.push({ label: "13", guard: "B", scenario: "pause", actor: "guardian", title: "guardian pauses the guard", action: { type: "pause" }, expect: { type: "noReceipt" } });
  propose("B", "pause", "14", "buy 0.001 BTC at 50000 while paused", small);
  b.unpause();
  steps.push({ label: "15", guard: "B", scenario: "pause", actor: "owner", title: "owner unpauses", action: { type: "unpause" }, expect: { type: "noReceipt" } });
  propose("B", "pause", "16", "buy 0.001 BTC at 50000 again", small);

  // ---- guard B: keys
  const calls: [AgentCall, string][] = [
    ["setLimits", "the agent key tries to change your rules"],
    ["unpause", "the agent key tries to unpause"],
    ["withdraw", "the agent key tries to move vault funds directly"],
  ];
  calls.forEach(([fn, title], i) =>
    steps.push({ label: `${17 + i}`, guard: "B", scenario: "keys", actor: "agent", title, action: { type: "agentCall", fn }, expect: { type: "reverts", error: "NotOwner" } }),
  );

  const expected = new Map(steps.map((s) => [s.label, resultOf(s.expect)]));
  return { steps, summary: summarize(steps, expected), fixtureSubject: fixture.subject };
}

function resultOf(e: Expectation): StepResult {
  if (e.type === "receipt") return { type: "receipt", outcome: e.outcome, reason: e.reason };
  return e.type === "reverts" ? { type: "reverted" } : { type: "done" };
}

/** Totals from what happened (expected results for the plan, chain results for a real run). */
export function summarize(steps: Step[], results: ReadonlyMap<string, StepResult>): DemoSummary {
  const res = (s: Step) => results.get(s.label);
  const isReceipt = (r: StepResult | undefined, outcome: number, reason?: number) =>
    r?.type === "receipt" && r.outcome === outcome && (reason === undefined || r.reason === reason);
  const main = steps.filter((s) => s.guard === "A");
  const pause = steps.filter((s) => s.scenario === "pause" && s.action.type === "order");
  const keys = steps.filter((s) => s.scenario === "keys");
  return {
    allowed: main.filter((s) => isReceipt(res(s), Outcome.Allowed)).length,
    blocked: main.filter((s) => isReceipt(res(s), Outcome.Blocked)).length,
    neededOk: steps.filter((s) => isReceipt(res(s), Outcome.NeedsOwnerOk)).length,
    pauseWorks: pause.length === 2 && isReceipt(res(pause[0] as Step), Outcome.Blocked, ReasonCode.PAUSED) && isReceipt(res(pause[1] as Step), Outcome.Allowed),
    agentKeyLocked: keys.length === 3 && keys.every((s) => res(s)?.type === "reverted"),
  };
}

/** The demo's last line (CLAUDE.md §3). "DEMO OK" only when pause and the key lock both held. */
export function finalLine(s: DemoSummary): string {
  const ok = s.pauseWorks && s.agentKeyLocked;
  const pause = s.pauseWorks ? "pause works" : "pause did not work";
  const keys = s.agentKeyLocked ? "agent key locked" : "agent key NOT locked";
  return `${ok ? "DEMO OK" : "DEMO FAILED"} (${s.allowed} allowed, ${s.blocked} blocked, ${s.neededOk} needed your OK, ${pause}, ${keys})`;
}
