// SPDX-License-Identifier: MIT
// Receipts page, read-only: every Decision receipt with its verdict, agent and transaction, newest
// first, and the tally line. Verdict text comes only from the SDK decoder (via verdictText).
import { tally, type Receipt } from "@sdk/receipts";
import { explorerTx } from "../core/deployments";
import { formatUtc } from "../core/format";
import { kindText, verdictText } from "../core/receipts";
import { AddressLink } from "./AddressLink";

export function ReceiptsView({ receipts, scannedTo }: { readonly receipts: readonly Receipt[]; readonly scannedTo: bigint }) {
  const t = tally([...receipts]);
  const newestFirst = [...receipts].reverse();
  return (
    <section aria-label="Receipts">
      <h2>Receipts</h2>
      <p data-testid="tally">
        {receipts.length} {receipts.length === 1 ? "receipt" : "receipts"}: {t.allowed} allowed, {t.blocked} blocked, {t.neededOk} needed your OK.
      </p>
      {receipts.length === 0 ? (
        <p>No receipt yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Kind</th>
              <th scope="col">Decision</th>
              <th scope="col">Agent</th>
              <th scope="col">Time</th>
              <th scope="col">Transaction</th>
            </tr>
          </thead>
          <tbody>
            {newestFirst.map((r) => (
              <tr key={`${r.txHash}-${r.logIndex}`}>
                <td>{String(r.id)}</td>
                <td>{kindText(r.kind)}</td>
                <td>{verdictText(r.outcome, r.reason)}</td>
                <td>
                  <AddressLink address={r.agent} />
                </td>
                <td>{formatUtc(r.ts)}</td>
                <td>
                  <a href={explorerTx(r.txHash)} target="_blank" rel="noopener noreferrer">
                    {`${r.txHash.slice(0, 10)}…`}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p style={{ fontSize: 13 }}>Logs read up to block {String(scannedTo)}. A held order that you approved or rejected later has a second receipt with the same number.</p>
    </section>
  );
}
