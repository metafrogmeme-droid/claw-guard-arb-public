// SPDX-License-Identifier: MIT
// TEST ONLY. A minimal EIP-1193 provider injected into the page with page.addInitScript: it forwards
// every JSON-RPC call to the local anvil node, where the test accounts are impersonated (unlocked),
// so eth_sendTransaction needs no private key. It lives in web/e2e/ and never in src/ or dist/
// (ESLint refuses e2e imports in src/, and the web-e2e CI job greps dist for the marker below).
export const TEST_PROVIDER_MARKER = "CLAW_GUARD_E2E_TEST_PROVIDER";

/** The script that runs in the page before the app loads. `account` is the wallet the test plays. */
export function testProviderScript(rpcUrl: string, account: string, chainIdHex: string): string {
  return `(() => {
  const marker = ${JSON.stringify(TEST_PROVIDER_MARKER)};
  const rpc = ${JSON.stringify(rpcUrl)};
  const account = ${JSON.stringify(account)};
  const chainId = ${JSON.stringify(chainIdHex)};
  let id = 0;
  const listeners = {};
  async function forward(method, params) {
    const res = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: params ?? [] }) });
    const body = await res.json();
    if (body.error) { const e = new Error(body.error.message); e.code = body.error.code; e.data = body.error.data; throw e; }
    return body.result;
  }
  window.ethereum = {
    isTestProvider: marker,
    async request({ method, params }) {
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts": return [account];
        case "eth_chainId": return chainId;
        case "net_version": return String(parseInt(chainId, 16));
        case "wallet_switchEthereumChain": return null;
        case "wallet_requestPermissions":
        case "wallet_getPermissions": return [{ parentCapability: "eth_accounts" }];
        default: return forward(method, params);
      }
    },
    on(event, fn) { (listeners[event] ??= []).push(fn); },
    removeListener(event, fn) { listeners[event] = (listeners[event] ?? []).filter((f) => f !== fn); },
  };
})();`;
}
