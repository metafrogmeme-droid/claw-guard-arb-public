// SPDX-License-Identifier: MIT
// Rules editor (5.5): limits, markets, tokens and receivers. Text -> exact bigint through
// core/rulesEdit (no float in this file either: ESLint rule), the old -> new diff with tighter /
// looser badges before signing, and the shared WriteButton so only the owner on the guard's chain
// can sign. The "before" side is always read from the chain, never from what the form shows.
import { useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import type { Limits } from "../core/reads";
import {
  buildLimits,
  diffText,
  editGate,
  limitsDiff,
  limitsToForm,
  marketDiff,
  parseAmount,
  parseChecksummedAddress,
  parseMarketName,
  parseSizeInput,
  receiverDiff,
  tokenDiff,
  type DiffRow,
  type LimitsForm,
  type MarketRuleValue,
} from "../core/rulesEdit";
import type { Gate } from "../core/writeGate";
import type { WriteSteps } from "../core/writeFlow";
import type { GuardCall } from "./useGuardWrite";
import { WriteButton } from "./WriteButton";

export type StepsFor = (call: GuardCall) => WriteSteps<unknown>;

// ---- shared bits ----------------------------------------------------------------------------

function DiffList({ rows }: { readonly rows: readonly DiffRow[] }) {
  if (rows.length === 0) return null;
  return (
    <ul aria-label="Changes">
      {rows.map((r) => (
        <li key={r.label}>
          {r.label}: {r.before} → {r.after} <strong>({r.badge})</strong>
        </li>
      ))}
    </ul>
  );
}

function Field(props: { readonly label: string; readonly value: string; readonly onChange: (v: string) => void; readonly error?: string | undefined; readonly placeholder?: string }) {
  return (
    <label style={{ display: "block", margin: "4px 0" }}>
      {props.label}{" "}
      <input
        value={props.value}
        placeholder={props.placeholder}
        spellCheck={false}
        aria-invalid={props.error !== undefined}
        onChange={(e) => {
          props.onChange(e.target.value);
        }}
      />
      {props.error !== undefined && <span role="note"> {props.error}</span>}
    </label>
  );
}

function Listed({ value, onChange }: { readonly value: boolean; readonly onChange: (v: boolean) => void }) {
  return (
    <label style={{ display: "block", margin: "4px 0" }}>
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />{" "}
      Listed
    </label>
  );
}

type Lookup<V> = { readonly status: "idle" | "loading" | "error" } | { readonly status: "ready"; readonly value: V };

/** Reads the current on-chain value for a key; stale answers for an older key are dropped. */
function useLookup<K extends string, V>(key: K | null, read: (k: K) => Promise<V>): Lookup<V> {
  const [state, setState] = useState<{ key: K | null; lookup: Lookup<V> }>({ key: null, lookup: { status: "idle" } });
  useEffect(() => {
    if (key === null) return;
    let live = true;
    setState({ key, lookup: { status: "loading" } });
    read(key).then(
      (value) => {
        if (live) setState({ key, lookup: { status: "ready", value } });
      },
      () => {
        if (live) setState({ key, lookup: { status: "error" } });
      },
    );
    return () => {
      live = false;
    };
  }, [key]);
  return key === null || state.key !== key ? { status: key === null ? "idle" : "loading" } : state.lookup;
}

const lookupRefusal = (l: Lookup<unknown>, what: string): string | undefined => (l.status === "error" ? `The current ${what} could not be read. Try again.` : undefined);

// ---- limits ---------------------------------------------------------------------------------

export function LimitsEditorView({ current, nowSeconds, wallet, stepsFor }: { readonly current: Limits; readonly nowSeconds: bigint; readonly wallet: Gate; readonly stepsFor: StepsFor }) {
  const [form, setForm] = useState<LimitsForm>(() => limitsToForm(current));
  const built = buildLimits(form, nowSeconds, current);
  const next = built.ok ? built.limits : current;
  const rows = built.ok ? limitsDiff(current, next) : [];
  const set = (k: keyof LimitsForm) => (v: string) => {
    setForm({ ...form, [k]: v });
  };
  const err = (k: keyof LimitsForm) => (built.ok ? undefined : built.errors[k]);
  const summary = diffText(rows);
  return (
    <section aria-label="Edit limits">
      <h3>Limits</h3>
      <Field label="Per-order cap (quote units)" value={form.maxOrderNotional} onChange={set("maxOrderNotional")} error={err("maxOrderNotional")} />
      <Field label="Daily cap (quote units)" value={form.dailyCap} onChange={set("dailyCap")} error={err("dailyCap")} />
      <Field label="Max decisions per day" value={form.maxOrdersPerDay} onChange={set("maxOrdersPerDay")} error={err("maxOrdersPerDay")} />
      <Field label="Max leverage" value={form.maxLeverage} onChange={set("maxLeverage")} error={err("maxLeverage")} />
      <Field label="Needs your OK above (quote units)" value={form.confirmAbove} onChange={set("confirmAbove")} error={err("confirmAbove")} />
      <Field label="Rules expire (UTC, YYYY-MM-DD HH:MM)" value={form.expiresAt} onChange={set("expiresAt")} error={err("expiresAt")} />
      <DiffList rows={rows} />
      <WriteButton
        label="Save limits"
        gate={editGate(wallet, { refusal: built.ok ? undefined : "Fix the fields marked above.", changes: rows.length })}
        summary={summary}
        steps={stepsFor({ functionName: "setLimits", args: [next] })}
      />
    </section>
  );
}

// ---- markets --------------------------------------------------------------------------------

export function MarketEditorView({ wallet, readMarket, stepsFor }: { readonly wallet: Gate; readonly readMarket: (id: Hex) => Promise<MarketRuleValue>; readonly stepsFor: StepsFor }) {
  const [name, setName] = useState("");
  const [listed, setListed] = useState(true);
  const [size, setSize] = useState("");
  const id = parseMarketName(name);
  const before = useLookup(id.ok ? id.value : null, readMarket);
  const maxSize = listed ? parseSizeInput(size, "max size") : ({ ok: true, value: 0n } as const);
  const after: MarketRuleValue = { listed, maxSize: maxSize.ok ? maxSize.value : 0n };
  const rows = id.ok && before.status === "ready" && maxSize.ok ? marketDiff(id.value, before.value, after) : [];
  const refusal = name === "" ? "Enter a market name, like BTC." : !id.ok ? id.reason : !maxSize.ok ? maxSize.reason : lookupRefusal(before, "market rule");
  const summary = diffText(rows);
  return (
    <section aria-label="Edit a market">
      <h3>Markets</h3>
      <Field label="Market" value={name} onChange={setName} placeholder="BTC" error={name !== "" && !id.ok ? id.reason : undefined} />
      {before.status === "ready" && <p>Now: {before.value.listed ? "listed" : "not listed"}</p>}
      <Listed value={listed} onChange={setListed} />
      {listed && <Field label="Max size per order" value={size} onChange={setSize} placeholder="0.01" error={size !== "" && !maxSize.ok ? maxSize.reason : undefined} />}
      <DiffList rows={rows} />
      <WriteButton
        label="Save market"
        gate={editGate(wallet, { refusal, loading: before.status === "loading", changes: rows.length })}
        summary={summary}
        steps={stepsFor({ functionName: "setMarket", args: [id.ok ? id.value : `0x${"00".repeat(32)}`, after] })}
      />
    </section>
  );
}

// ---- tokens ---------------------------------------------------------------------------------

export interface TokenRuleValue {
  readonly listed: boolean;
  readonly maxPerTransfer: bigint;
  readonly decimals: number | undefined;
}

export function TokenEditorView({ wallet, readToken, stepsFor }: { readonly wallet: Gate; readonly readToken: (a: Address) => Promise<TokenRuleValue>; readonly stepsFor: StepsFor }) {
  const [text, setText] = useState("");
  const [listed, setListed] = useState(true);
  const [amount, setAmount] = useState("");
  const addr = parseChecksummedAddress(text, "token address");
  const before = useLookup(addr.ok ? addr.value : null, readToken);
  const decimals = before.status === "ready" ? before.value.decimals : undefined;
  const max = !listed ? ({ ok: true, value: 0n } as const) : decimals === undefined ? ({ ok: false, reason: "The token's decimals are not yet available." } as const) : parseAmount(amount, decimals, "max per transfer");
  const after = { listed, maxPerTransfer: max.ok ? max.value : 0n };
  const rows = addr.ok && before.status === "ready" && max.ok ? tokenDiff(addr.value, decimals ?? 0, before.value, after) : [];
  const refusal = text === "" ? "Paste the token address." : !addr.ok ? addr.reason : before.status === "ready" && !max.ok ? max.reason : lookupRefusal(before, "token rule");
  const summary = diffText(rows);
  return (
    <section aria-label="Edit a token">
      <h3>Tokens</h3>
      <Field label="Token address" value={text} onChange={setText} placeholder="0x…" error={text !== "" && !addr.ok ? addr.reason : undefined} />
      {before.status === "ready" && <p>Now: {before.value.listed ? "listed" : "not listed"}</p>}
      <Listed value={listed} onChange={setListed} />
      {listed && <Field label="Max per transfer" value={amount} onChange={setAmount} placeholder="5" error={amount !== "" && !max.ok ? max.reason : undefined} />}
      <DiffList rows={rows} />
      <WriteButton
        label="Save token"
        gate={editGate(wallet, { refusal, loading: before.status === "loading", changes: rows.length })}
        summary={summary}
        steps={stepsFor({ functionName: "setToken", args: [addr.ok ? addr.value : "0x0000000000000000000000000000000000000000", after] })}
      />
    </section>
  );
}

// ---- receivers ------------------------------------------------------------------------------

export function ReceiverEditorView({ wallet, readReceiver, stepsFor }: { readonly wallet: Gate; readonly readReceiver: (a: Address) => Promise<boolean>; readonly stepsFor: StepsFor }) {
  const [text, setText] = useState("");
  const [listed, setListed] = useState(true);
  const addr = parseChecksummedAddress(text, "receiver");
  const before = useLookup(addr.ok ? addr.value : null, readReceiver);
  const rows = addr.ok && before.status === "ready" ? receiverDiff(addr.value, before.value, listed) : [];
  const refusal = text === "" ? "Paste the receiver address." : !addr.ok ? addr.reason : lookupRefusal(before, "receiver list");
  const summary = diffText(rows);
  return (
    <section aria-label="Edit a receiver">
      <h3>Receivers</h3>
      <Field label="Receiver address" value={text} onChange={setText} placeholder="0x…" error={text !== "" && !addr.ok ? addr.reason : undefined} />
      {before.status === "ready" && <p>Now: {before.value ? "listed" : "not listed"}</p>}
      <Listed value={listed} onChange={setListed} />
      <DiffList rows={rows} />
      <WriteButton
        label="Save receiver"
        gate={editGate(wallet, { refusal, loading: before.status === "loading", changes: rows.length })}
        summary={summary}
        steps={stepsFor({ functionName: "setReceiver", args: [addr.ok ? addr.value : "0x0000000000000000000000000000000000000000", listed] })}
      />
    </section>
  );
}

// ---- wired to the chain and the wallet ------------------------------------------------------

export interface RulesEditorProps {
  readonly guardAddress: Address;
  readonly current: Limits;
  readonly nowSeconds: bigint;
  readonly gates: { readonly setLimits: Gate; readonly setMarket: Gate; readonly setToken: Gate; readonly setReceiver: Gate };
  readonly stepsFor: StepsFor;
  readonly reads: {
    readonly market: (id: Hex) => Promise<MarketRuleValue>;
    readonly token: (a: Address) => Promise<TokenRuleValue>;
    readonly receiver: (a: Address) => Promise<boolean>;
  };
}

export function RulesEditorView(p: RulesEditorProps) {
  return (
    <section aria-label="Rules editor">
      <h2>Change your rules</h2>
      <p>Every change is checked with the guard first, shown as before → after, and signed in your own wallet.</p>
      <LimitsEditorView current={p.current} nowSeconds={p.nowSeconds} wallet={p.gates.setLimits} stepsFor={p.stepsFor} />
      <MarketEditorView wallet={p.gates.setMarket} readMarket={p.reads.market} stepsFor={p.stepsFor} />
      <TokenEditorView wallet={p.gates.setToken} readToken={p.reads.token} stepsFor={p.stepsFor} />
      <ReceiverEditorView wallet={p.gates.setReceiver} readReceiver={p.reads.receiver} stepsFor={p.stepsFor} />
    </section>
  );
}
