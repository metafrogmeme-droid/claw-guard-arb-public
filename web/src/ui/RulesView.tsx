// SPDX-License-Identifier: MIT
// Rules page, read-only: limits from limits(), lists found through logs and re-read from the contract.
import { formatQuote, formatSize } from "@sdk/units";
import { formatUnits } from "viem";
import { NOT_YET, formatExpiry, marketLabel } from "../core/format";
import type { RulesState } from "../core/reads";
import { AddressLink } from "./AddressLink";

export function RulesView({ rules, nowSeconds }: { readonly rules: RulesState; readonly nowSeconds: number }) {
  const { limits, lists } = rules;
  return (
    <section aria-label="Rules">
      <h2>Rules</h2>
      <table>
        <tbody>
          <Row k="Per-order cap" v={`${formatQuote(limits.maxOrderNotional)} quote units`} />
          <Row k="Daily cap (orders and transfers)" v={`${formatQuote(limits.dailyCap)} quote units`} />
          <Row k="Max decisions per day" v={String(limits.maxOrdersPerDay)} />
          <Row k="Max leverage" v={`${limits.maxLeverage}x`} />
          <Row k="Needs your OK above" v={`${formatQuote(limits.confirmAbove)} quote units`} />
          <Row k="Rules expire" v={formatExpiry(limits.expiresAt, nowSeconds)} />
        </tbody>
      </table>

      {lists === undefined ? (
        <p>
          Markets, tokens and receivers: {NOT_YET}. They are found from the guard's logs, which needs its deploy block;
          only the committed guards A, B and C have one.
        </p>
      ) : (
        <>
          <h3>Markets</h3>
          {lists.markets.length === 0 ? (
            <p>No market is listed.</p>
          ) : (
            <ul>
              {lists.markets.map((m) => (
                <li key={m.id}>
                  <code>{marketLabel(m.id)}</code>: max size {formatSize(m.maxSize)}
                </li>
              ))}
            </ul>
          )}
          <h3>Tokens</h3>
          {lists.tokens.length === 0 ? (
            <p>No token is listed.</p>
          ) : (
            <ul>
              {lists.tokens.map((t) => (
                <li key={t.address}>
                  <AddressLink address={t.address} />: max per transfer{" "}
                  {t.decimals === undefined ? NOT_YET : formatUnits(t.maxPerTransfer, t.decimals)}
                </li>
              ))}
            </ul>
          )}
          <h3>Receivers</h3>
          {lists.receivers.length === 0 ? (
            <p>No receiver is listed.</p>
          ) : (
            <ul>
              {lists.receivers.map((r) => (
                <li key={r}>
                  <AddressLink address={r} />
                </li>
              ))}
            </ul>
          )}
          <p style={{ fontSize: 13 }}>Logs read up to block {String(lists.scannedTo)}.</p>
        </>
      )}
    </section>
  );
}

function Row({ k, v }: { readonly k: string; readonly v: string }) {
  return (
    <tr>
      <th scope="row" style={{ textAlign: "left", paddingRight: 16 }}>
        {k}
      </th>
      <td>{v}</td>
    </tr>
  );
}
