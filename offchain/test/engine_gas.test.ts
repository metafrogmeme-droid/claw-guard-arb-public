// SPDX-License-Identifier: MIT
// M6 6.5 gas table: which vectors are measured, the L2-only arithmetic, the table and the README block.
// No network: the estimator is a fake.
import { describe, expect, it } from "vitest";
import type { VectorFile } from "../src/cli/engine_diff.js";
import { ENGINE_ROWS, GAS_END, GAS_START, GUARD_ROWS, measureEngines, measureGuards, renderTable, replaceGasBlock } from "../src/cli/engine_gas.js";

const SOL = "0x1111111111111111111111111111111111111111" as const;
const STY = "0x2222222222222222222222222222222222222222" as const;
const AGENT = "0x3333333333333333333333333333333333333333" as const;

function file(n: number): VectorFile {
  return {
    count: n,
    kind: Array.from({ length: n }, (_, i) => (i === 36 || i === 40 ? "transfer" : "order")),
    note: Array.from({ length: n }, (_, i) => `v${i}`),
    input: Array.from({ length: n }, () => "0x00"),
    expect: Array.from({ length: n }, (_, i) => (i === 29 ? "invalid" : "0x00")),
  };
}

describe("engine-gas", () => {
  it("skips invalid vectors, keeps the named rows, and averages the rest", async () => {
    const calls: string[] = [];
    const est = (to: string, data: string) => {
      calls.push(`${to}:${data.slice(0, 10)}`);
      return Promise.resolve(to === SOL ? 50_000n : 80_000n);
    };
    const r = await measureEngines(est, SOL, STY, file(41));
    expect(r.valid).toBe(40); // vector 29 is invalid
    expect(r.rows.map((x) => x.label)).toEqual(ENGINE_ROWS.map((x) => x.label));
    expect(r.mean).toEqual({ label: "mean over all 40 valid vectors", sol: 50_000n, stylus: 80_000n });
    expect(calls).toContain(`${STY}:0x928495a0`); // transfers use checkTransfer's selector
    expect(calls).toContain(`${SOL}:0xc860f183`);
  });

  it("sends each guard proposal from the agent, to both guards", async () => {
    const seen: (string | undefined)[] = [];
    const rows = await measureGuards((to, _d, from) => (seen.push(from), Promise.resolve(to === SOL ? 100n : 130n)), SOL, STY, AGENT);
    expect(rows).toHaveLength(GUARD_ROWS.length);
    expect(new Set(seen)).toEqual(new Set([AGENT]));
  });

  it("renders the table with thousands separators and a signed percentage", () => {
    const t = renderTable(
      { rows: [{ label: "a", sol: 52_327n, stylus: 84_123n }], mean: { label: "mean", sol: 1000n, stylus: 900n } },
      [{ label: "g", sol: 1000n, stylus: 1000n }],
      "ctx",
    );
    expect(t).toContain("| a | 52,327 | 84,123 | +60.7% |");
    expect(t).toContain("| **mean** | **1,000** | **900** | **−10.0%** |");
    expect(t).toContain("| g | 1,000 | 1,000 | ±0.0% |");
    expect(t).toContain("ctx");
  });

  it("replaces only the marked README block, and refuses a README without one", () => {
    const doc = `intro\n${GAS_START}\nold\n${GAS_END}\noutro\n`;
    expect(replaceGasBlock(doc, "new")).toBe(`intro\n${GAS_START}\nnew\n${GAS_END}\noutro\n`);
    expect(() => replaceGasBlock("no markers", "x")).toThrow(/engine-gas:start/);
  });
});
