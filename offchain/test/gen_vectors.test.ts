// SPDX-License-Identifier: MIT
// M6 6.2: the shared engine vectors are reproducible, cover every reason code and every kind of
// invalid proposal, and the committed file is what the model produces now.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VECTORS_FILE, allCases, expected, render } from "../src/cli/gen_vectors.js";
import { REASON_CODE_NAMES } from "../src/sdk/enums.js";

describe("engine vectors (M6 6.2)", () => {
  it("the committed file equals a fresh render (fixed seed)", () => {
    expect(readFileSync(VECTORS_FILE, "utf8")).toBe(render());
    expect(render()).toBe(render());
  });

  it("has at least 200 vectors", () => {
    expect(allCases().length).toBeGreaterThanOrEqual(200);
  });

  it("covers every reason code, both kinds, and invalid proposals of both kinds", () => {
    const reasons = new Set<number>();
    const invalid = new Set<string>();
    for (const c of allCases()) {
      const e = expected(c);
      if (e === "invalid") invalid.add(c.kind);
      else reasons.add(e.reason);
    }
    expect([...reasons].sort((a, b) => a - b)).toEqual(REASON_CODE_NAMES.map((_, i) => i));
    expect([...invalid].sort()).toEqual(["order", "transfer"]);
  });
});
