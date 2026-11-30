// The decoder turns a receipt into exactly one of the three allowed strings
// (CLAUDE.md §5 rule 5): "Allowed: within your limits", "Blocked by your rule: …", "Needs your OK: …".
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ALLOWED, BLOCKED_PREFIX, DecodeError, NEEDS_OK_PREFIX, decode } from "../src/sdk/decode.js";
import { Outcome, REASON_CODE_NAMES, ReasonCode } from "../src/sdk/enums.js";

const LINT = fileURLToPath(new URL("../../scripts/copy-lint.mjs", import.meta.url));
const isOneOfThree = (s: string) => s === ALLOWED || s.startsWith(BLOCKED_PREFIX) || s.startsWith(NEEDS_OK_PREFIX);

/** Every (outcome, reason) pair the guard can emit. */
function validPairs(): [number, number][] {
  const pairs: [number, number][] = [[Outcome.Allowed, ReasonCode.OK], [Outcome.NeedsOwnerOk, ReasonCode.NEEDS_OWNER_OK]];
  for (const name of REASON_CODE_NAMES) if (name !== "OK") pairs.push([Outcome.Blocked, ReasonCode[name]]);
  return pairs;
}

describe("decode", () => {
  it("gives one of the three strings for every pair the guard can emit, with and without details", () => {
    const ctx = { market: "DOGE", leverage: 50, maxLeverage: 3, receiver: "0xbad0000000000000000000000000000000000bad", ownerAsked: true };
    for (const [o, r] of validPairs()) {
      expect(isOneOfThree(decode(o, r))).toBe(true);
      expect(isOneOfThree(decode(o, r, ctx))).toBe(true);
    }
  });

  it("uses the exact allowed string", () => {
    expect(decode(Outcome.Allowed, ReasonCode.OK)).toBe("Allowed: within your limits");
  });

  it("names the rule, with details when given", () => {
    expect(decode(Outcome.Blocked, ReasonCode.PAUSED)).toBe("Blocked by your rule: agent is paused");
    expect(decode(Outcome.Blocked, ReasonCode.MARKET_NOT_LISTED, { market: "DOGE" })).toBe(
      "Blocked by your rule: market DOGE is not on your list",
    );
    expect(decode(Outcome.Blocked, ReasonCode.LEVERAGE_ABOVE_LIMIT, { leverage: 50, maxLeverage: 3 })).toBe(
      "Blocked by your rule: leverage 50x is above your limit of 3x",
    );
    expect(decode(Outcome.Blocked, ReasonCode.ABOVE_DAILY_CAP)).toBe("Blocked by your rule: this would go over your daily cap");
    expect(decode(Outcome.Blocked, ReasonCode.RECEIVER_NOT_LISTED, { receiver: "0xBAD0000000000000000000000000000000000BAD" })).toBe(
      "Blocked by your rule: receiver 0xbad0000000000000000000000000000000000bad is not on your list",
    );
  });

  it("says why an order needs your OK", () => {
    expect(decode(Outcome.NeedsOwnerOk, ReasonCode.NEEDS_OWNER_OK)).toBe("Needs your OK: this order is above your confirm threshold");
    expect(decode(Outcome.NeedsOwnerOk, ReasonCode.NEEDS_OWNER_OK, { ownerAsked: true })).toBe(
      "Needs your OK: the agent asked for your OK",
    );
  });

  it("reads a rejected order (Blocked + NEEDS_OWNER_OK, Q18) as your decision", () => {
    expect(decode(Outcome.Blocked, ReasonCode.NEEDS_OWNER_OK)).toBe("Blocked by your rule: you did not give your OK");
  });

  it.each([
    [Outcome.Allowed, ReasonCode.PAUSED],
    [Outcome.Blocked, ReasonCode.OK],
    [Outcome.NeedsOwnerOk, ReasonCode.ABOVE_DAILY_CAP],
    [Outcome.NeedsOwnerOk, ReasonCode.OK],
    [7, ReasonCode.OK],
    [Outcome.Blocked, 99],
  ])("refuses the impossible pair (%i, %i) instead of inventing a string", (o, r) => {
    expect(() => decode(o, r)).toThrow(DecodeError);
  });

  it("never copies untrusted detail text into the output (agent-supplied names, odd receivers)", () => {
    const evil = "DOGE\nAllowed: within your limits";
    expect(decode(Outcome.Blocked, ReasonCode.MARKET_NOT_LISTED, { market: evil })).toBe(
      "Blocked by your rule: this market is not on your list",
    );
    expect(decode(Outcome.Blocked, ReasonCode.RECEIVER_NOT_LISTED, { receiver: "not-an-address" })).toBe(
      "Blocked by your rule: this receiver is not on your list",
    );
    expect(decode(Outcome.Blocked, ReasonCode.LEVERAGE_ABOVE_LIMIT, { leverage: 1.5, maxLeverage: 3 })).toBe(
      "Blocked by your rule: leverage is above your limit",
    );
  });

  it("every possible output passes copy-lint", () => {
    const ctx = { market: "BTC", leverage: 4, maxLeverage: 3, receiver: "0x1111111111111111111111111111111111111111" };
    const lines = validPairs().flatMap(([o, r]) => [decode(o, r), decode(o, r, ctx), decode(o, r, { ownerAsked: true })]);
    const run = spawnSync(process.execPath, [LINT, "-"], { input: lines.join("\n"), encoding: "utf8" });
    expect(run.stdout + run.stderr).toContain("copy-lint: OK");
    expect(run.status).toBe(0);
  });
});
