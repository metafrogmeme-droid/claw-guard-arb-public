// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { checkGuardCandidate, parseGuardInput } from "../src/core/guardRef";
import { KNOWN_GUARDS } from "../src/core/deployments";
import { COMMITTED_LABELS, expectedGuard } from "./committedGuards";

describe("parseGuardInput", () => {
  it("picks the committed guards by label, any case", () => {
    expect(parseGuardInput("A", KNOWN_GUARDS)).toMatchObject({ kind: "known", guard: { label: "A" } });
    expect(parseGuardInput(" b ", KNOWN_GUARDS)).toMatchObject({ kind: "known", guard: { label: "B" } });
    expect(parseGuardInput("c", KNOWN_GUARDS)).toMatchObject({ kind: "known", guard: { label: "C" } });
  });

  it.each(COMMITTED_LABELS)("recognises a pasted address of committed guard %s as that guard, in any letter case", (label) => {
    const { guard } = expectedGuard(label);
    for (const pasted of [guard, guard.toLowerCase(), ` ${guard} `]) {
      expect(parseGuardInput(pasted, KNOWN_GUARDS)).toMatchObject({ kind: "known", guard: { label, guard } });
    }
  });

  it("takes another pasted address as a candidate that still has to be checked", () => {
    expect(parseGuardInput("0x1111111111111111111111111111111111111111", KNOWN_GUARDS)).toEqual({
      kind: "pasted",
      address: "0x1111111111111111111111111111111111111111",
    });
  });

  it.each(["", "D", "0x1234", "0x" + "g".repeat(40), "0x0000000000000000000000000000000000000000"])("refuses %j", (input) => {
    expect(parseGuardInput(input, KNOWN_GUARDS).kind).toBe("invalid");
  });
});

describe("checkGuardCandidate (T21: a pasted address must be a contract that answers owner())", () => {
  const addr = "0x1111111111111111111111111111111111111111" as const;
  const owner = "0x2222222222222222222222222222222222222222" as const;

  it("accepts a contract that answers owner()", async () => {
    const res = await checkGuardCandidate({ getCode: () => Promise.resolve("0x6080"), readOwner: () => Promise.resolve(owner) }, addr);
    expect(res).toEqual({ ok: true, owner });
  });

  it("refuses an address with no code", async () => {
    const res = await checkGuardCandidate({ getCode: () => Promise.resolve(undefined), readOwner: () => Promise.resolve(owner) }, addr);
    expect(res).toEqual({ ok: false, reason: "No contract at this address on this network." });
  });

  it("refuses a contract that does not answer owner(), and an unreachable RPC", async () => {
    const noOwner = await checkGuardCandidate({ getCode: () => Promise.resolve("0x60"), readOwner: () => Promise.reject(new Error("revert")) }, addr);
    expect(noOwner).toEqual({ ok: false, reason: "This contract does not answer owner(): not a Claw Guard." });
    const down = await checkGuardCandidate({ getCode: () => Promise.reject(new Error("timeout")), readOwner: () => Promise.resolve(owner) }, addr);
    expect(down).toEqual({ ok: false, reason: "The RPC did not answer. Try again." });
  });
});
