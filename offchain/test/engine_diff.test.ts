// SPDX-License-Identifier: MIT
// M6 6.3: the differential check itself (the real run is scripts/engine-diff.sh on a local Nitro
// dev node). Here eth_call is faked, so the comparison logic is tested without any node.
import { afterEach, describe, expect, it, vi } from "vitest";
import { diff } from "../src/cli/engine_diff.js";

const SOL = "0x1111111111111111111111111111111111111111";
const STYLUS = "0x2222222222222222222222222222222222222222";
const OK = `0x${"00".repeat(31)}00${"00".repeat(31)}00${"00".repeat(31)}32` as const;
const file = { count: 2, kind: ["order", "transfer"] as ("order" | "transfer")[], note: ["a", "b"], input: ["0x", "0x"] as `0x${string}`[], expect: [OK, "invalid"] as (`0x${string}` | "invalid")[] };

function fakeRpc(answer: (to: string, i: number) => { result?: string; error?: { data: string } }) {
  let n = 0;
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { params } = JSON.parse(init.body) as { params: [{ to: string }] };
    const body = answer(params[0].to.toLowerCase(), Math.floor(n++ / 2));
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("engine-diff", () => {
  it("passes when both engines give the model's answers", async () => {
    fakeRpc((_to, i) => (i === 0 ? { result: OK } : { error: { data: "0xee032808" } }));
    expect((await diff("http://127.0.0.1:8547", SOL, STYLUS, file)).mismatches).toEqual([]);
  });

  it("fails when the two engines differ", async () => {
    fakeRpc((to, i) => (i === 0 ? { result: to === SOL ? OK : `${OK.slice(0, -2)}33` } : { error: { data: "0xee032808" } }));
    const res = await diff("http://127.0.0.1:8547", SOL, STYLUS, file);
    expect(res.mismatches).toHaveLength(1);
    expect(res.mismatches[0]).toMatch(/^vector 0 \(order: a\): Solidity returned .* Stylus returned/);
  });

  it("fails when both agree but not with the model (e.g. a missing InvalidProposal revert)", async () => {
    fakeRpc(() => ({ result: OK }));
    const res = await diff("http://127.0.0.1:8547", SOL, STYLUS, file);
    expect(res.mismatches).toEqual([`vector 1 (transfer: b): both engines answered ${OK}, the model expects invalid`]);
  });
});
