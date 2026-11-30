// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { listedFromLogs } from "../src/core/rulesFromLogs";

const BTC = `0x425443${"00".repeat(29)}` as const;
const ETH = `0x455448${"00".repeat(29)}` as const;
const R1 = "0x1111111111111111111111111111111111111111" as const;
const R2 = "0x2222222222222222222222222222222222222222" as const;
const T1 = "0x3333333333333333333333333333333333333333" as const;

describe("listedFromLogs", () => {
  it("keeps every market, token and receiver ever set, latest event wins for receivers", () => {
    const res = listedFromLogs([
      { eventName: "MarketSet", args: { market: BTC } },
      { eventName: "MarketSet", args: { market: ETH } },
      { eventName: "MarketSet", args: { market: BTC } },
      { eventName: "TokenSet", args: { token: T1 } },
      { eventName: "ReceiverSet", args: { receiver: R1, listed: true } },
      { eventName: "ReceiverSet", args: { receiver: R2, listed: true } },
      { eventName: "ReceiverSet", args: { receiver: R2, listed: false } },
    ]);
    expect(res.markets).toEqual([BTC, ETH]);
    expect(res.tokens).toEqual([T1]);
    expect(res.receivers).toEqual([R1]);
  });

  it("is empty for no logs", () => {
    expect(listedFromLogs([])).toEqual({ markets: [], tokens: [], receivers: [] });
  });
});
