// SPDX-License-Identifier: MIT
// App shell: network badge, guard picker, and the pages. Guard and Rules are read-only and need no
// wallet; writes come in later M5 PRs, always signed in the owner's own wallet.
import { useState } from "react";
import { useChainId, useConnect, useConnection, useConnectors, useDisconnect, useSwitchChain } from "wagmi";
import { ACTIVE_CHAIN_NAME, APP_CONFIG, APP_GUARDS } from "./appConfig";
import { selectKnown, type GuardSelection } from "./core/guardRef";
import { networkBadge } from "./network";
import { GuardPicker } from "./ui/GuardPicker";
import { NetworkPrompt } from "./ui/NetworkPrompt";
import { GUARD_CHAIN_ID } from "./ui/useGuardWrite";
import { GuardPage, PendingPage, ReceiptsPage, RulesPage, TryOrderPage } from "./ui/Pages";
import { useProbe } from "./ui/useChainReads";

const TABS = ["Guard", "Rules", "Pending", "Receipts", "Try an order"] as const;
type Tab = (typeof TABS)[number];

const defaultGuard = (): GuardSelection => {
  const d = APP_GUARDS.find((g) => g.label === APP_CONFIG.defaultGuard) ?? APP_GUARDS[0];
  if (d === undefined) throw new Error("no committed guard deployment");
  return selectKnown(d);
};

export function App() {
  const { address, isConnected } = useConnection();
  const chainId = useChainId();
  const connectors = useConnectors();
  const { mutate: connect, isPending } = useConnect();
  const { mutate: disconnect } = useDisconnect();
  const { mutate: switchChain } = useSwitchChain();
  const probe = useProbe();
  const [guard, setGuard] = useState<GuardSelection>(defaultGuard);
  const [tab, setTab] = useState<Tab>("Guard");

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", maxWidth: 960, margin: "0 auto", padding: 24 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0 }}>Claw Guard on Arbitrum</h1>
        <span data-testid="network-badge" style={{ border: "1px solid #999", borderRadius: 999, padding: "4px 10px", fontSize: 14 }}>
          {networkBadge(isConnected ? chainId : undefined)}
        </span>
      </header>
      <p>A signing gate for AI trading agents. Your agent proposes, your on-chain rules decide.</p>
      <section>
        {isConnected ? (
          <p>
            Connected: <code>{address}</code>{" "}
            <button
              type="button"
              onClick={() => {
                disconnect();
              }}
            >
              Disconnect
            </button>
          </p>
        ) : (
          connectors.map((c) => (
            <button
              key={c.uid}
              type="button"
              disabled={isPending}
              onClick={() => {
                connect({ connector: c });
              }}
            >
              Connect {c.name}
            </button>
          ))
        )}
      </section>
      <NetworkPrompt
        chainId={isConnected ? chainId : undefined}
        guardChainId={GUARD_CHAIN_ID}
        guardChainName={ACTIVE_CHAIN_NAME}
        onSwitch={() => {
          switchChain({ chainId: GUARD_CHAIN_ID });
        }}
      />
      <GuardPicker known={APP_GUARDS} probe={probe} selected={guard} onSelect={setGuard} />
      <nav aria-label="Pages" style={{ display: "flex", gap: 8, margin: "16px 0" }}>
        {TABS.map((t) => (
          <button key={t} type="button" aria-current={tab === t ? "page" : undefined} onClick={() => { setTab(t); }}>
            {t}
          </button>
        ))}
      </nav>
      {tab === "Guard" && <GuardPage guard={guard} />}
      {tab === "Rules" && <RulesPage guard={guard} />}
      {tab === "Pending" && <PendingPage guard={guard} />}
      {tab === "Receipts" && <ReceiptsPage guard={guard} />}
      {tab === "Try an order" && <TryOrderPage guard={guard} />}
      <footer style={{ marginTop: 48, fontSize: 13, color: "#555" }}>
        <p>Prototype. Not audited. Test networks only.</p>
      </footer>
    </div>
  );
}
