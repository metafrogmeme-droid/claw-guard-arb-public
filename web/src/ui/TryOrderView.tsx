// SPDX-License-Identifier: MIT
// "Try an order" (5.9): the owner types an order and sees what the guard would say, through the
// guard's own engine with eth_call. Nothing is signed or sent. `run` is injected so tests need no chain.
import { formatQuote } from "@sdk/units";
import { useRef, useState } from "react";
import { describeOrder } from "../core/pending";
import { EMPTY_TRY_ORDER, parseTryOrder, previewValue, type DryRunResult, type ParsedTry, type TryOrderForm } from "../core/dryRun";
import { AddressLink } from "./AddressLink";

type State =
  | { readonly kind: "idle" }
  | { readonly kind: "running" }
  | { readonly kind: "done"; readonly order: string; readonly result: DryRunResult }
  | { readonly kind: "failed"; readonly message: string };

interface Props {
  readonly run: (t: ParsedTry) => Promise<DryRunResult>;
}

const field = { display: "block", margin: "4px 0" } as const;

export function TryOrderView({ run }: Props) {
  const [form, setForm] = useState<TryOrderForm>(EMPTY_TRY_ORDER);
  const [state, setState] = useState<State>({ kind: "idle" });
  const latest = useRef(0);
  const parsed = parseTryOrder(form);
  const set = (patch: Partial<TryOrderForm>) => {
    setForm({ ...form, ...patch });
    setState({ kind: "idle" }); // an old answer never stays next to a changed order
  };

  async function tryIt() {
    if (!parsed.ok) return;
    const mine = ++latest.current;
    const order = describeOrder(parsed.value.order);
    setState({ kind: "running" });
    try {
      const result = await run(parsed.value);
      if (mine === latest.current) setState({ kind: "done", order, result });
    } catch (e) {
      if (mine === latest.current) setState({ kind: "failed", message: e instanceof Error ? e.message : "The dry run did not finish." });
    }
  }

  return (
    <section aria-label="Try an order">
      <h2>Try an order</h2>
      <p>
        See what your guard would say to an order before your agent sends it. This is a dry run: your guard's own policy engine
        answers with today's counters, nothing is signed, no transaction is sent and no receipt is written.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void tryIt();
        }}
      >
        <label style={field}>
          Market{" "}
          <input value={form.market} onChange={(e) => { set({ market: e.target.value }); }} spellCheck={false} />
        </label>
        <label style={field}>
          Side{" "}
          <select value={form.side} onChange={(e) => { set({ side: e.target.value === "sell" ? "sell" : "buy" }); }}>
            <option value="buy">buy</option>
            <option value="sell">sell</option>
          </select>
        </label>
        <label style={field}>
          Size (base units, up to 8 decimals){" "}
          <input value={form.size} onChange={(e) => { set({ size: e.target.value }); }} inputMode="decimal" placeholder="0.005" />
        </label>
        <label style={field}>
          Limit price (quote units, up to 6 decimals){" "}
          <input value={form.limitPrice} onChange={(e) => { set({ limitPrice: e.target.value }); }} inputMode="decimal" placeholder="50000" />
        </label>
        <label style={field}>
          Leverage (x){" "}
          <input value={form.leverage} onChange={(e) => { set({ leverage: e.target.value }); }} inputMode="numeric" />
        </label>
        <label style={field}>
          <input type="checkbox" checked={form.askOwner} onChange={(e) => { set({ askOwner: e.target.checked }); }} /> The agent asks for your OK
        </label>
        <p>{parsed.ok ? `Order value: ${formatQuote(previewValue(parsed.value.order))} quote units.` : parsed.reason}</p>
        <button type="submit" disabled={!parsed.ok || state.kind === "running"}>
          Try it
        </button>
      </form>
      {state.kind === "running" && <p role="status">Asking your guard's engine…</p>}
      {state.kind === "failed" && <p role="alert">{state.message} Nothing was sent.</p>}
      {state.kind === "done" && (
        <div role="status" aria-label="Dry run answer">
          <p>
            <strong>{state.result.verdict}</strong>
          </p>
          <p>
            For: {state.order}. Order value as the guard counts it: {formatQuote(state.result.notional)} quote units.
          </p>
          <p>
            Answered by the guard's engine <AddressLink address={state.result.engine} /> at block {state.result.blockNumber.toString()}.
            Dry run only: nothing was signed or sent. Your agent's real proposal is checked again at its own block, and
            today's counters may have moved by then.
          </p>
        </div>
      )}
    </section>
  );
}
