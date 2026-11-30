// SPDX-License-Identifier: MIT
// Guard page, read-only: roles, pause state, receipt counter and today's usage.
import { formatQuote } from "@sdk/units";
import type { Address } from "viem";
import type { GuardState } from "../core/reads";
import { AddressLink } from "./AddressLink";

export function GuardView({ address, state }: { readonly address: Address; readonly state: GuardState }) {
  const rows: [string, React.ReactNode][] = [
    ["Guard contract", <AddressLink key="g" address={address} />],
    ["Owner", <AddressLink key="o" address={state.owner} />],
    ["Pending owner (two-step)", <AddressLink key="p" address={state.pendingOwner} />],
    ["Agent (can only propose)", <AddressLink key="a" address={state.agent} />],
    ["Guardian (can only pause)", <AddressLink key="gu" address={state.guardian} />],
    ["Policy engine", <AddressLink key="e" address={state.engine} />],
    ["Venue (demo)", <AddressLink key="v" address={state.venue} />],
    ["Status", state.paused ? "Paused: every proposal is blocked until the owner unpauses" : "Running"],
    ["Receipts written", String(state.nextId)],
    ["Used today (UTC day)", `${formatQuote(state.today.spent)} quote units in ${state.today.count} decisions`],
  ];
  return (
    <section aria-label="Guard">
      <h2>Guard</h2>
      <table>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <th scope="row" style={{ textAlign: "left", paddingRight: 16 }}>
                {k}
              </th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
