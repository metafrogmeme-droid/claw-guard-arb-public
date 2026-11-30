// SPDX-License-Identifier: MIT
import { clawGuardAbi } from "@sdk/abi";
import { ContractFunctionExecutionError, ContractFunctionRevertedError, UserRejectedRequestError, encodeErrorResult, stringToHex, type Abi, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";
import { GENERIC_FAILURE, explainWriteError } from "../src/core/writeErrors";
import { sendWrite, simulateWrite, type WritePhase, type WriteSteps } from "../src/core/writeFlow";

// The same ABI, typed loosely so a test can encode any of its errors with arguments built at runtime.
const guardErrors: Abi = clawGuardAbi;
const HASH: Hex = `0x${"ab".repeat(32)}`;
const GUARD = "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC" as const;

type GuardError = "NotOwner" | "NotPending" | "NotGuardianOrOwner" | "TooManyHeld" | "HeldByFormerAgent" | "TokenNotSixDecimals" | "NotPaused";
const errorData = (errorName: GuardError): Hex => {
  if (errorName === "NotPending" || errorName === "HeldByFormerAgent") return encodeErrorResult({ abi: clawGuardAbi, errorName, args: [3n] });
  if (errorName === "TokenNotSixDecimals") return encodeErrorResult({ abi: clawGuardAbi, errorName, args: ["0x00000000000000000000000000000000000000aa"] });
  return encodeErrorResult({ abi: clawGuardAbi, errorName });
};

const reverted = (errorName: GuardError) =>
  new ContractFunctionExecutionError(new ContractFunctionRevertedError({ abi: clawGuardAbi, functionName: "pause", data: errorData(errorName) }), {
    abi: clawGuardAbi,
    functionName: "pause",
    args: [],
    contractAddress: GUARD,
  });

describe("explainWriteError", () => {
  it("maps the guard's custom errors to one plain sentence", () => {
    expect(explainWriteError(reverted("NotOwner"))).toBe("Only the owner of this guard can do this.");
    expect(explainWriteError(reverted("NotGuardianOrOwner"))).toBe("Only the owner or the guardian can pause.");
    expect(explainWriteError(reverted("NotPending"))).toBe("This order is no longer waiting for your OK.");
    // owner decision U12 (R3, R4, R6, R9)
    expect(explainWriteError(reverted("TooManyHeld"))).toBe("The most orders that can wait for your OK are already waiting. Approve or reject some first.");
    expect(explainWriteError(reverted("HeldByFormerAgent"))).toBe("This order came from an agent key you have since replaced. You can only reject it.");
    expect(explainWriteError(reverted("TokenNotSixDecimals"))).toBe("Only tokens with 6 decimals can be listed.");
    expect(explainWriteError(reverted("NotPaused"))).toBe("Giving up ownership needs a paused guard.");
  });

  // owner decision U17
  it("explains why the guard refused limits that do not fit together", () => {
    const refused = (errorName: "LimitIsZero" | "OrderCapAboveDailyCap" | "ExpiryNotInFuture", args: readonly unknown[]) =>
      new ContractFunctionExecutionError(
        new ContractFunctionRevertedError({ abi: clawGuardAbi, functionName: "setLimits", data: encodeErrorResult({ abi: guardErrors, errorName, args }) }),
        { abi: clawGuardAbi, functionName: "setLimits", args: [], contractAddress: GUARD },
      );
    expect(explainWriteError(refused("LimitIsZero", [stringToHex("dailyCap", { size: 32 })]))).toBe(
      "A cap, decisions per day or max leverage of 0 blocks every proposal. Use Pause on the Guard page to stop every proposal.",
    );
    expect(explainWriteError(refused("OrderCapAboveDailyCap", [1201_000000n, 1200_000000n]))).toBe("The per-order cap cannot be above the daily cap.");
    expect(explainWriteError(refused("ExpiryNotInFuture", [1_800_000_000n, 1_800_000_000n]))).toBe(
      "The expiry must be in the future, or every proposal is blocked at once.",
    );
  });

  // review Z2 (owner decision U25)
  it("explains why the guard refused the agent as a receiver", () => {
    const data = encodeErrorResult({ abi: guardErrors, errorName: "AgentIsReceiver", args: ["0x00000000000000000000000000000000000000aa"] });
    const err = new ContractFunctionExecutionError(new ContractFunctionRevertedError({ abi: clawGuardAbi, functionName: "setReceiver", data }), {
      abi: clawGuardAbi,
      functionName: "setReceiver",
      args: [],
      contractAddress: GUARD,
    });
    expect(explainWriteError(err)).toBe("The agent key cannot also be a listed receiver. Take the address off the receiver list first, or use another agent key.");
  });

  // A guard error without a sentence would fall back to the generic one without anyone noticing.
  it("has a sentence for every custom error in the guard's ABI", () => {
    const dummy = (type: string): unknown => {
      if (type === "address") return "0x00000000000000000000000000000000000000aa";
      if (type === "bytes32") return `0x${"00".repeat(32)}`;
      if (type.startsWith("uint")) return 1n;
      throw new Error(`no dummy value for ${type}`);
    };
    const errors = clawGuardAbi.filter((item) => item.type === "error");
    expect(errors.length).toBeGreaterThanOrEqual(20);
    for (const item of errors) {
      const data = encodeErrorResult({ abi: guardErrors, errorName: item.name, args: item.inputs.map((i) => dummy(i.type)) });
      const err = new ContractFunctionExecutionError(new ContractFunctionRevertedError({ abi: clawGuardAbi, functionName: "pause", data }), {
        abi: clawGuardAbi,
        functionName: "pause",
        args: [],
        contractAddress: GUARD,
      });
      expect(explainWriteError(err), item.name).not.toBe(GENERIC_FAILURE);
    }
  });

  it("says when the owner cancelled in the wallet", () => {
    expect(explainWriteError(new UserRejectedRequestError(new Error("User denied")))).toBe("You cancelled this in your wallet. Nothing was sent.");
  });

  it("never shows raw RPC or wallet text", () => {
    expect(explainWriteError(new Error("<script>alert(1)</script> internal json-rpc error"))).toBe(GENERIC_FAILURE);
    expect(explainWriteError("weird")).toBe(GENERIC_FAILURE);
  });
});

function steps(over: Partial<WriteSteps<string>> = {}) {
  return {
    simulate: vi.fn(() => Promise.resolve("request")),
    write: vi.fn(() => Promise.resolve(HASH)),
    wait: vi.fn(() => Promise.resolve({ status: "success" as const })),
    refresh: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

describe("write flow", () => {
  it("simulate -> sign -> pending -> done, then re-reads the chain", async () => {
    const s = steps();
    const sim = await simulateWrite(s);
    expect(sim).toEqual({ ok: true, request: "request" });
    const phases: WritePhase[] = [];
    const end = await sendWrite(s, "request", (p) => phases.push(p));
    expect(phases.map((p) => p.kind)).toEqual(["signing", "pending", "done"]);
    expect(end).toEqual({ kind: "done", hash: HASH });
    expect(s.write).toHaveBeenCalledWith("request");
    expect(s.refresh).toHaveBeenCalledTimes(1);
  });

  it("a failed simulation never reaches the wallet", async () => {
    const s = steps({ simulate: () => Promise.reject(reverted("NotOwner")) });
    expect(await simulateWrite(s)).toEqual({ ok: false, phase: { kind: "failed", message: "Only the owner of this guard can do this." } });
    expect(s.write).not.toHaveBeenCalled();
  });

  it("a cancel in the wallet ends the flow without waiting", async () => {
    const s = steps({ write: () => Promise.reject(new UserRejectedRequestError(new Error("no"))) });
    const end = await sendWrite(s, "request", () => undefined);
    expect(end).toEqual({ kind: "failed", message: "You cancelled this in your wallet. Nothing was sent." });
    expect(s.wait).not.toHaveBeenCalled();
  });

  it("a reverted or lost transaction is reported, and the chain is still re-read", async () => {
    const s = steps({ wait: () => Promise.resolve({ status: "reverted" as const }) });
    expect(await sendWrite(s, "request", () => undefined)).toEqual({ kind: "failed", message: "The transaction was mined but reverted. Nothing was changed." });
    const t = steps({ wait: () => Promise.reject(new Error("timeout")), refresh: vi.fn(() => Promise.reject(new Error("rpc down"))) });
    expect(await sendWrite(t, "request", () => undefined)).toEqual({ kind: "failed", message: GENERIC_FAILURE });
    expect(s.refresh).toHaveBeenCalledTimes(1);
    expect(t.refresh).toHaveBeenCalledTimes(1);
  });
});
