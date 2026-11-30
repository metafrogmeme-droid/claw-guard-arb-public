// SPDX-License-Identifier: MIT
// Runtime config from VITE_* variables, validated at load (T20: no keyed RPC URL in the bundle).
import { z } from "zod/mini";
import { GUARD_LABELS, type GuardLabel } from "./deployments";

export const PUBLIC_SEPOLIA_RPC = "https://sepolia-rollup.arbitrum.io/rpc";

export class ConfigError extends Error {
  override name = "ConfigError";
}

export const LOCAL_ANVIL_RPC = "http://127.0.0.1:8545";

export interface AppConfig {
  /** "sepolia" (default) or "anvil" (local development and the Playwright tests). */
  readonly chain: "sepolia" | "anvil";
  readonly rpcUrl: string;
  readonly anvilRpcUrl: string;
  readonly defaultGuard: GuardLabel;
  readonly enableMainnet: boolean;
  /** Anvil only: the deployments as JSON (written by the e2e setup from deployments/31337-*.json). */
  readonly localGuards: string | undefined;
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
// Path segments or query values that look like an API key: long runs of letters/digits.
const KEY_LIKE = /[A-Za-z0-9_-]{24,}/;
const KEY_PARAMS = /(api[-_]?key|apikey|key|token|secret|auth)/i;

/** Refuses anything but a public https (or local http) RPC URL without credentials or keys. */
export function checkRpcUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError("VITE_SEPOLIA_RPC_URL is not a valid URL.");
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new ConfigError("VITE_SEPOLIA_RPC_URL must use https (plain http only for a local node).");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigError("VITE_SEPOLIA_RPC_URL must not carry credentials. Use a public RPC URL.");
  }
  const keyInPath = url.pathname.split("/").some((seg) => KEY_LIKE.test(seg));
  const keyInQuery = [...url.searchParams.keys()].some((k) => KEY_PARAMS.test(k));
  if (keyInPath || keyInQuery) {
    throw new ConfigError("VITE_SEPOLIA_RPC_URL looks like it carries an API key. Only public RPC URLs may reach the browser.");
  }
  return raw;
}

const envSchema = z.object({
  VITE_SEPOLIA_RPC_URL: z.optional(z.string()),
  VITE_DEFAULT_GUARD: z.optional(z.string()),
  VITE_ENABLE_MAINNET: z.optional(z.string()),
  VITE_CHAIN: z.optional(z.string()),
  VITE_ANVIL_RPC_URL: z.optional(z.string()),
  VITE_LOCAL_GUARDS: z.optional(z.string()),
});

export function parseConfig(env: Record<string, unknown>): AppConfig {
  const e = envSchema.parse(env);
  const guardText = (e.VITE_DEFAULT_GUARD ?? "A").trim().toUpperCase();
  const guard = GUARD_LABELS.find((l) => l === guardText);
  if (guard === undefined) throw new ConfigError("VITE_DEFAULT_GUARD must be A, B or C.");
  const rpc = e.VITE_SEPOLIA_RPC_URL === undefined || e.VITE_SEPOLIA_RPC_URL === "" ? PUBLIC_SEPOLIA_RPC : e.VITE_SEPOLIA_RPC_URL;
  const chain = (e.VITE_CHAIN ?? "sepolia").trim().toLowerCase();
  if (chain !== "sepolia" && chain !== "anvil") throw new ConfigError("VITE_CHAIN must be sepolia or anvil.");
  const anvilRpcUrl = checkRpcUrl(e.VITE_ANVIL_RPC_URL === undefined || e.VITE_ANVIL_RPC_URL === "" ? LOCAL_ANVIL_RPC : e.VITE_ANVIL_RPC_URL);
  if (chain === "anvil" && !LOCAL_HOSTS.has(new URL(anvilRpcUrl).hostname)) throw new ConfigError("VITE_ANVIL_RPC_URL must point at a local node.");
  if (chain === "anvil" && (e.VITE_LOCAL_GUARDS ?? "") === "") throw new ConfigError("VITE_CHAIN=anvil needs VITE_LOCAL_GUARDS (run npm run dev:anvil).");
  return {
    chain,
    rpcUrl: checkRpcUrl(rpc),
    anvilRpcUrl,
    localGuards: chain === "anvil" ? e.VITE_LOCAL_GUARDS : undefined,
    defaultGuard: guard,
    // Feature flags default off: only the exact string "true" turns one on.
    enableMainnet: e.VITE_ENABLE_MAINNET === "true",
  };
}
