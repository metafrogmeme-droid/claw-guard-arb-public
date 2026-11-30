// SPDX-License-Identifier: MIT
// Content-Security-Policy for the built app (THREAT_MODEL T26), added as a <meta> tag at build
// time: only our own scripts, no inline script, no eval, no plugins, no forms, and network only to
// the configured RPC (plus the local anvil node in anvil mode). frame-ancestors cannot be set in a
// meta tag; it belongs in the host's response headers if the app is ever hosted (T28, U3).
export function buildCsp(env: Record<string, string | undefined>): string {
  const rpc = env.VITE_SEPOLIA_RPC_URL === undefined || env.VITE_SEPOLIA_RPC_URL === "" ? "https://sepolia-rollup.arbitrum.io/rpc" : env.VITE_SEPOLIA_RPC_URL;
  const connect = new Set(["'self'", new URL(rpc).origin]);
  if ((env.VITE_CHAIN ?? "").trim().toLowerCase() === "anvil") {
    connect.add(new URL(env.VITE_ANVIL_RPC_URL === undefined || env.VITE_ANVIL_RPC_URL === "" ? "http://127.0.0.1:8545" : env.VITE_ANVIL_RPC_URL).origin);
  }
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${[...connect].join(" ")}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}
