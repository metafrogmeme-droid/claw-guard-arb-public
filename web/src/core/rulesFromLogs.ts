// SPDX-License-Identifier: MIT
// Which markets, tokens and receivers to re-read, from the guard's MarketSet / TokenSet / ReceiverSet
// logs. The current values always come from market() / token() / isReceiver(), never from the logs.
import type { Address, Hex } from "viem";

export type RulesLog =
  | { readonly eventName: "MarketSet"; readonly args: { readonly market: Hex } }
  | { readonly eventName: "TokenSet"; readonly args: { readonly token: Address } }
  | { readonly eventName: "ReceiverSet"; readonly args: { readonly receiver: Address; readonly listed: boolean } };

export interface Listed {
  readonly markets: Hex[];
  readonly tokens: Address[];
  readonly receivers: Address[];
}

export function listedFromLogs(logs: readonly RulesLog[]): Listed {
  const markets = new Set<Hex>();
  const tokens = new Set<Address>();
  const receivers = new Map<Address, boolean>();
  for (const log of logs) {
    if (log.eventName === "MarketSet") markets.add(log.args.market);
    else if (log.eventName === "TokenSet") tokens.add(log.args.token);
    else receivers.set(log.args.receiver, log.args.listed);
  }
  return {
    markets: [...markets],
    tokens: [...tokens],
    receivers: [...receivers].filter(([, listed]) => listed).map(([r]) => r),
  };
}
