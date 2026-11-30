// SPDX-License-Identifier: MIT
// Offline checks and parsing for `make stylus-sepolia` (M6 6.4): deploy the Stylus policy engine on
// Arbitrum Sepolia from the operator computer, prove it answers like the deployed PolicyEngineSol,
// and (only with the owner's OK) point guard B at it. Reads no network itself.
//
// Hard limits, none of which has an override:
//   - never in CI (ERR_CI_REFUSED);
//   - Arbitrum One and every other mainnet: ERR_MAINNET_REFUSED;
//   - only chain 421614, or 412346 (a local Nitro dev node, for the rehearsal) with a localhost RPC;
//   - the engine switch needs USE_STYLUS_ENGINE=true in .env (default false), and only ever on guard B.
import { type Address, type Hex, getAddress, isAddress, zeroAddress } from "viem";
import { CgError, ERR_ENV_FILE, ERR_NOT_READY, ERR_USAGE } from "./errors.js";
import { envValue } from "./envfile.js";
import { ARBITRUM_SEPOLIA_CHAIN_ID, assertTestChainId } from "./networks.js";

export const NITRO_DEVNODE_CHAIN_ID = 412346;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export type StylusAction = "check" | "deploy" | "set-engine" | "revert-engine" | "cache-bid" | "gas";

export interface StylusFlags {
  readonly check?: boolean | undefined;
  readonly deploy?: boolean | undefined;
  readonly "set-engine"?: boolean | undefined;
  readonly "revert-engine"?: boolean | undefined;
  readonly "cache-bid"?: boolean | undefined;
  readonly gas?: boolean | undefined;
}

/** Exactly one action; none means --check (sends nothing). */
export function pickAction(f: StylusFlags): StylusAction {
  const all = ["check", "deploy", "set-engine", "revert-engine", "cache-bid", "gas"] as const;
  const chosen = all.filter((a) => f[a] === true);
  if (chosen.length > 1) throw new CgError(ERR_USAGE, `pick one of ${all.map((a) => `--${a}`).join(", ")} (got ${chosen.map((a) => `--${a}`).join(", ")})`);
  return chosen[0] ?? "check";
}

export type Target = { readonly kind: "sepolia" } | { readonly kind: "local-nitro" };

/**
 * The RPC's chain must match the target. Mainnets are refused first, in every mode. The local
 * rehearsal accepts only the Nitro dev node's chain on a localhost RPC.
 */
export function assertStylusChain(chainId: number, target: Target, rpc: string): void {
  if (target.kind === "local-nitro") {
    if (chainId !== NITRO_DEVNODE_CHAIN_ID) {
      if (chainId !== ARBITRUM_SEPOLIA_CHAIN_ID) assertTestChainId(chainId); // mainnets: ERR_MAINNET_REFUSED
      throw new CgError(ERR_USAGE, `--local-nitro needs the local Nitro dev node (chain ${NITRO_DEVNODE_CHAIN_ID}), got chain ${chainId}`);
    }
    if (!LOCAL_HOSTS.has(new URL(rpc).hostname)) throw new CgError(ERR_USAGE, "--local-nitro runs against a localhost RPC only");
    return;
  }
  assertTestChainId(chainId); // 42161 and every other mainnet: ERR_MAINNET_REFUSED
  if (chainId !== ARBITRUM_SEPOLIA_CHAIN_ID) {
    throw new CgError(ERR_USAGE, `stylus-sepolia needs an Arbitrum Sepolia RPC (chain ${ARBITRUM_SEPOLIA_CHAIN_ID}), got chain ${chainId}`);
  }
}

/** The owner's OK for the engine switch: USE_STYLUS_ENGINE=true in .env, exactly. Default off. */
export function stylusEngineEnabled(envText: string): boolean {
  return (envValue(envText, "USE_STYLUS_ENGINE") ?? "false").trim() === "true";
}

export function assertSwitchAllowed(envText: string): void {
  if (!stylusEngineEnabled(envText)) {
    throw new CgError(
      ERR_NOT_READY,
      "USE_STYLUS_ENGINE is not true in .env, so guard B keeps PolicyEngineSol. The owner sets USE_STYLUS_ENGINE=true only after deciding to switch. Nothing was sent.",
    );
  }
}

export interface GuardFile {
  readonly chainId: number;
  readonly guard: Address;
  readonly engine: Address;
  readonly owner: Address;
}

const addr = (v: unknown, what: string, file: string): Address => {
  if (typeof v !== "string" || !isAddress(v, { strict: false }) || getAddress(v) === zeroAddress) throw new CgError(ERR_ENV_FILE, `${file}: ${what} is not a valid non-zero address`);
  return getAddress(v);
};

/** Guard B's deployment file (deployments/421614-B.json, or the rehearsal's file). */
export function parseGuardFile(raw: unknown, file: string, chainId: number): GuardFile {
  if (typeof raw !== "object" || raw === null) throw new CgError(ERR_ENV_FILE, `${file} is not a JSON object`);
  const o = raw as Record<string, unknown>;
  if (o.chainId !== chainId) throw new CgError(ERR_ENV_FILE, `${file} is for chain ${String(o.chainId)}, not ${chainId}`);
  return { chainId, guard: addr(o.guard, "guard", file), engine: addr(o.engine, "engine", file), owner: addr(o.owner, "owner", file) };
}

export interface StylusDeployOutput {
  readonly engine: Address;
  readonly deployTx: Hex;
  readonly activationTx: Hex | undefined;
}

// cargo-stylus 0.10.10 prints (colours stripped):
//   deployed code at address: 0x…
//   deployment tx hash: 0x…
//   successfully activated contract 0x… with tx "…"   (64 hex, sometimes without 0x)
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export const stripAnsi = (s: string): string => s.replace(ANSI, "");

export function parseStylusDeploy(stdout: string): StylusDeployOutput {
  const text = stripAnsi(stdout);
  const at = /deployed code at address:\s*(0x[0-9a-fA-F]{40})/.exec(text)?.[1];
  const tx = /deployment tx hash:\s*(0x[0-9a-fA-F]{64})/.exec(text)?.[1];
  if (at === undefined || tx === undefined) throw new CgError(ERR_NOT_READY, "cargo stylus deploy did not print the deployed address and transaction; see its output above");
  const act = /activated contract\s+0x[0-9a-fA-F]{40}\s+with tx\s+"?(?:0x)?([0-9a-fA-F]{64})"?/.exec(text)?.[1];
  return { engine: getAddress(at), deployTx: tx.toLowerCase() as Hex, activationTx: act === undefined ? undefined : (`0x${act.toLowerCase()}`) };
}

export interface DiffSummary {
  readonly vectors: number;
  readonly identical: number;
  readonly different: number;
}

/** deployments/421614-stylus.json: addresses and transaction hashes only, never a key. */
export interface StylusRecord {
  readonly chainId: number;
  readonly engine: Address;
  readonly deployTx: Hex;
  readonly activationTx: Hex | null;
  /** Guard B and the PolicyEngineSol it was deployed with: the reference for the differential check. */
  readonly guard: Address;
  readonly solEngine: Address;
  readonly diff: DiffSummary;
  readonly setEngineTx?: Hex;
  readonly revertEngineTx?: Hex;
  /** M6 6.6: the ArbOS cache bid (wei, as a decimal string) and its transaction. */
  readonly cacheBidWei?: string;
  readonly cacheBidTx?: Hex;
}

export function parseStylusRecord(raw: unknown, file: string, chainId: number): StylusRecord {
  if (typeof raw !== "object" || raw === null) throw new CgError(ERR_ENV_FILE, `${file} is not a JSON object`);
  const o = raw as Record<string, unknown>;
  if (o.chainId !== chainId) throw new CgError(ERR_ENV_FILE, `${file} is for chain ${String(o.chainId)}, not ${chainId}`);
  const d = o.diff as Partial<DiffSummary> | undefined;
  if (typeof o.deployTx !== "string" || !/^0x[0-9a-f]{64}$/.test(o.deployTx)) throw new CgError(ERR_ENV_FILE, `${file}: deployTx is not a transaction hash`);
  if (d === undefined || typeof d.vectors !== "number" || typeof d.identical !== "number" || typeof d.different !== "number") throw new CgError(ERR_ENV_FILE, `${file}: diff is missing`);
  return {
    chainId,
    engine: addr(o.engine, "engine", file),
    deployTx: o.deployTx as Hex,
    activationTx: typeof o.activationTx === "string" ? (o.activationTx as Hex) : null,
    guard: addr(o.guard, "guard", file),
    solEngine: addr(o.solEngine, "solEngine", file),
    diff: { vectors: d.vectors, identical: d.identical, different: d.different },
    ...(typeof o.setEngineTx === "string" ? { setEngineTx: o.setEngineTx as Hex } : {}),
    ...(typeof o.revertEngineTx === "string" ? { revertEngineTx: o.revertEngineTx as Hex } : {}),
    ...(typeof o.cacheBidWei === "string" && /^\d+$/.test(o.cacheBidWei) ? { cacheBidWei: o.cacheBidWei } : {}),
    ...(typeof o.cacheBidTx === "string" ? { cacheBidTx: o.cacheBidTx as Hex } : {}),
  };
}

export const renderStylusRecord = (r: StylusRecord): string => `${JSON.stringify(r, null, 2)}\n`;

/** The switch only goes ahead when the deployed Stylus engine matched PolicyEngineSol on every vector. */
export function assertDiffClean(d: DiffSummary): void {
  if (d.vectors === 0 || d.different !== 0 || d.identical !== d.vectors) {
    throw new CgError(ERR_NOT_READY, `the Stylus engine differs from PolicyEngineSol on ${d.different} of ${d.vectors} vectors; guard B keeps PolicyEngineSol. Nothing was sent.`);
  }
}

/** The most test ETH a cache bid may spend. The CacheManager's minimum bid is used, never more. */
export const MAX_CACHE_BID_WEI = 1_000_000_000_000_000n; // 0.001 ETH

export function assertCacheBid(minBid: bigint, cap: bigint = MAX_CACHE_BID_WEI): bigint {
  if (minBid > cap) {
    throw new CgError(ERR_NOT_READY, `the CacheManager's minimum bid is ${minBid} wei, above the ${cap} wei cap of this tool. Nothing was sent.`);
  }
  return minBid;
}

/** cargo-stylus 0.10.10: "Sent Stylus cache bid tx with hash: 0x…" (colours stripped; quotes or no 0x tolerated). */
export function parseCacheBidTx(stdout: string): Hex | undefined {
  const m = /cache bid tx with hash:\s*"?(?:0x)?([0-9a-fA-F]{64})"?/.exec(stripAnsi(stdout));
  return m?.[1] === undefined ? undefined : (`0x${m[1].toLowerCase()}`);
}

/**
 * Stylus activations are paused when ArbWasm's activation gas charge is above this (the same rule
 * cargo-stylus 0.10.10 uses). A paused chain sets it to 2^64 - 1, so every activation fails.
 */
export const PAUSED_ACTIVATION_GAS = 30_000_000n;

/** `gas` is ArbWasm.activationGas(), or undefined on a chain without it (ArbOS < 60): not paused. */
export function assertActivationsOpen(gas: bigint | undefined): void {
  if (gas !== undefined && gas > PAUSED_ACTIVATION_GAS) {
    throw new CgError(
      ERR_NOT_READY,
      `Stylus activations are paused on this chain (activation gas charge ${gas}), so a new engine cannot be activated or cached here. Nothing was sent. See docs/VERIFY.md, "The Stylus engine on Arbitrum Sepolia".`,
    );
  }
}
