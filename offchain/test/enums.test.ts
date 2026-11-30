// The TypeScript enums must match contracts/src/ClawGuardTypes.sol member for
// member, in order: their numbers are the receipt format.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { KIND_NAMES, Kind, OUTCOME_NAMES, Outcome, REASON_CODE_NAMES, ReasonCode, kindName, outcomeName, reasonName } from "../src/sdk/enums.js";

const SOL = readFileSync(fileURLToPath(new URL("../../contracts/src/ClawGuardTypes.sol", import.meta.url)), "utf8");

function solidityEnum(name: string): string[] {
  const m = new RegExp(`enum\\s+${name}\\s*\\{([^}]*)\\}`).exec(SOL);
  if (!m?.[1]) throw new Error(`enum ${name} not found in ClawGuardTypes.sol`);
  return m[1]
    .split(",")
    .map((s) => s.replace(/\/\/.*$/gm, "").trim())
    .filter(Boolean);
}

describe("enums match the Solidity source", () => {
  it.each([
    ["Kind", KIND_NAMES],
    ["Outcome", OUTCOME_NAMES],
    ["ReasonCode", REASON_CODE_NAMES],
  ] as const)("%s has the same members in the same order", (name, ts) => {
    expect([...ts]).toEqual(solidityEnum(name));
  });

  it("numbers follow the member order", () => {
    expect(Kind.Transfer).toBe(1);
    expect(Outcome.NeedsOwnerOk).toBe(2);
    expect(ReasonCode.OK).toBe(0);
    expect(ReasonCode.NEEDS_OWNER_OK).toBe(11);
    REASON_CODE_NAMES.forEach((n, i) => expect(ReasonCode[n]).toBe(i));
  });

  it("names from numbers, and unknown numbers are refused", () => {
    expect(reasonName(4)).toBe("TOO_MANY_ORDERS_TODAY");
    expect(outcomeName(1)).toBe("Blocked");
    expect(kindName(0)).toBe("Order");
    expect(() => reasonName(12)).toThrow(/unknown reason code 12/);
    expect(() => outcomeName(-1)).toThrow(/unknown outcome/);
    expect(() => kindName(1.5)).toThrow(/unknown kind/);
  });
});
