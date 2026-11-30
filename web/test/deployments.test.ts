// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { DeploymentError, KNOWN_GUARDS, parseCommitted, parseDeployment } from "../src/core/deployments";
import { COMMITTED_LABELS, expectedGuard, fileProblems, fileProblemsOf } from "./committedGuards";

describe("deployments", () => {
  it("loads guards A, B and C exactly as deployments/421614-{A,B,C}.json say, deploy blocks as bigint", () => {
    expect(KNOWN_GUARDS.map((g) => g.label)).toEqual([...COMMITTED_LABELS]);
    for (const label of COMMITTED_LABELS) {
      expect(KNOWN_GUARDS.find((g) => g.label === label)).toEqual(expectedGuard(label));
    }
  });

  it("the committed files are well formed: chain 421614, checksummed addresses, a positive deploy block", () => {
    expect(COMMITTED_LABELS.flatMap(fileProblems)).toEqual([]);
    for (const g of KNOWN_GUARDS) {
      expect(typeof g.deployBlock).toBe("bigint");
      expect(g.deployBlock > 0n).toBe(true);
    }
    // the three guards are separate contracts
    expect(new Set(KNOWN_GUARDS.map((g) => g.guard)).size).toBe(KNOWN_GUARDS.length);
  });

  it("the shape check itself catches a bad file", () => {
    const bad = { chainId: 1, owner: "0x123", guard: "0x9048994f2d5a9ce044334cbc71654cd668b23bdc", engine: 5, venue: "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC", token: "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC", deployBlock: 0 };
    expect(fileProblemsOf("A", bad)).toEqual([
      "A: chainId is 1, not 421614",
      "A: owner is not an address",
      "A: guard is not in checksum form",
      "A: engine is not an address",
      "A: deployBlock is not a positive integer",
    ]);
  });

  it("refuses a file for another chain, a bad address or a missing field", () => {
    const good = { chainId: 421614, owner: "0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a", engine: "0x4Bd07dA8A12c448c9ECDC3FbB525D94cFF0EeB0d", guard: "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC", venue: "0xb6CF3b2ab26214D95D860cFEc0E85Ff8AFC91360", token: "0x15346167db7995373830Df3A762edC4D0F9F2F15" };
    expect(parseDeployment("A", good, 1n).guard).toBe(good.guard);
    expect(() => parseDeployment("A", { ...good, chainId: 42161 }, 1n)).toThrow(DeploymentError);
    expect(() => parseDeployment("A", { ...good, guard: "0x1234" }, 1n)).toThrow(/guard/);
    const noToken: Partial<typeof good> = { ...good };
    delete noToken.token;
    expect(() => parseDeployment("A", noToken, 1n)).toThrow(/token/);
  });

  it("takes a committed guard's deploy block from its own file, and refuses a file without a valid one", () => {
    const good = { chainId: 421614, owner: "0xeD212C94E16F3C603d4eF20D9f7ab9d8C779763a", engine: "0x4Bd07dA8A12c448c9ECDC3FbB525D94cFF0EeB0d", guard: "0x9048994F2d5A9cE044334CBC71654Cd668B23BdC", venue: "0xb6CF3b2ab26214D95D860cFEc0E85Ff8AFC91360", token: "0x15346167db7995373830Df3A762edC4D0F9F2F15" };
    expect(parseCommitted("A", { ...good, deployBlock: 325085952 }).deployBlock).toBe(325085952n);
    expect(() => parseCommitted("A", good)).toThrow(/no valid deployBlock/);
    expect(() => parseCommitted("A", { ...good, deployBlock: -1 })).toThrow(/no valid deployBlock/);
    expect(() => parseCommitted("A", { ...good, deployBlock: 1.5 })).toThrow(/no valid deployBlock/);
    expect(() => parseCommitted("A", { ...good, deployBlock: "325085952" })).toThrow(/no valid deployBlock/);
  });

  it("returns checksummed addresses even if the file is lowercase", () => {
    const lower = { chainId: 421614, owner: "0xed212c94e16f3c603d4ef20d9f7ab9d8c779763a", engine: "0x4bd07da8a12c448c9ecdc3fbb525d94cff0eeb0d", guard: "0x9048994f2d5a9ce044334cbc71654cd668b23bdc", venue: "0xb6cf3b2ab26214d95d860cfec0e85ff8afc91360", token: "0x15346167db7995373830df3a762edc4d0f9f2f15" };
    expect(parseDeployment("A", lower, 1n).guard).toBe("0x9048994F2d5A9cE044334CBC71654Cd668B23BdC");
  });
});

describe("parseLocalGuards (anvil only)", () => {
  const a = { chainId: 31337, owner: "0xCFF82E84f1F66d8c446F38BE1e4dD6e26e09D191", engine: "0x4436563fE0Ac40a285c9e0C06D52B9320cD4cd85", guard: "0xC718e6F3FD77DA3652bfBa00e4Db05A4b2B1FD7E", venue: "0x6C787d8F5FdBfbB1a1F272b84cF03BfcBc1748f1", token: "0xFc3604283ECd00E3FD127c2Df76CA704c1412d2d" };

  it("reads the anvil deployments, scanned from block 0", async () => {
    const { parseLocalGuards } = await import("../src/core/deployments");
    expect(parseLocalGuards(JSON.stringify({ A: a }))).toEqual([{ label: "A", ...a, deployBlock: 0n }]);
  });

  it("refuses bad JSON, an empty object, and a Sepolia file posing as anvil", async () => {
    const { parseLocalGuards } = await import("../src/core/deployments");
    expect(() => parseLocalGuards("{")).toThrow(/not valid JSON/);
    expect(() => parseLocalGuards("null")).toThrow(/object/);
    expect(() => parseLocalGuards("{}")).toThrow(/no guard A or B/);
    expect(() => parseLocalGuards(JSON.stringify({ A: { ...a, chainId: 421614 } }))).toThrow(/chainId/);
  });
});
