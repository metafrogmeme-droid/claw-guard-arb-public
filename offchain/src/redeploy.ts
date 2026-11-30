// SPDX-License-Identifier: MIT
// Offline parts of `make redeploy-sepolia` (owner decision U11): the new owner, the superseded
// archive, each guard's creation transaction, and the VERIFY.md block. Reads no network.
import { type Address, type Hex, getAddress, isAddress, zeroAddress } from "viem";
import { CgError, ERR_USAGE } from "./errors.js";
import type { BroadcastTx } from "./sepolia_record.js";

export const GUARD_LABELS = ["A", "B", "C"] as const;
export type GuardLabel = (typeof GUARD_LABELS)[number];

/**
 * The address the three guards are handed to (step 1 of the two-step move; it accepts in its own
 * wallet). Required, a real non-zero address, and never one of the demo keys: the point of the move
 * is that the throwaway test owner key stops being the owner.
 */
export function parseNewOwner(raw: string | undefined, demoKeys: readonly Address[]): Address {
  if (raw === undefined || raw.trim() === "") throw new CgError(ERR_USAGE, "--new-owner is required: the address that takes over guards A, B and C (it accepts in its own wallet)");
  const t = raw.trim();
  if (!isAddress(t, { strict: false })) throw new CgError(ERR_USAGE, `--new-owner ${t} is not an address`);
  const a = getAddress(t);
  if (a === zeroAddress) throw new CgError(ERR_USAGE, "--new-owner cannot be the zero address");
  if (t !== a && t !== t.toLowerCase()) throw new CgError(ERR_USAGE, `--new-owner ${t} has a wrong checksum; paste it exactly as your wallet shows it`);
  if (demoKeys.includes(a)) throw new CgError(ERR_USAGE, `--new-owner ${a} is one of the .env demo keys; use your own wallet's address`);
  return a;
}

/** deployments/superseded/<YYYY-MM-DD>[-n]: the first name not taken yet. */
export function supersededDir(now: Date, exists: (name: string) => boolean): string {
  const day = now.toISOString().slice(0, 10);
  if (!exists(day)) return day;
  for (let n = 2; ; n++) if (!exists(`${day}-${n}`)) return `${day}-${n}`;
}

/** The ClawGuard CREATE transaction in a Deploy.s.sol broadcast. */
export function guardCreation(txs: readonly BroadcastTx[], label: string): Hex {
  const t = txs.find((x) => x.type === "CREATE" && x.contractName === "ClawGuard");
  if (t === undefined) throw new Error(`no ClawGuard creation in the broadcast for guard ${label}`);
  return t.hash;
}

export interface GuardRow {
  readonly label: GuardLabel;
  readonly guard: Address;
  readonly deployBlock: bigint;
  readonly creationTx: Hex;
  readonly pendingOwner: Address;
}

const EXPLORER = "https://sepolia.arbiscan.io";
export const GUARDS_START = "<!-- sepolia-guards:start -->";
export const GUARDS_END = "<!-- sepolia-guards:end -->";
export const SUPERSEDED_START = "<!-- sepolia-superseded:start -->";
export const SUPERSEDED_END = "<!-- sepolia-superseded:end -->";

export function renderGuards(rows: readonly GuardRow[], when: string, newOwner: Address): string {
  return [
    `Redeployed on ${when} with \`make redeploy-sepolia\` (U11 and U12 hardening). Ownership step 1 sent to`,
    `[\`${newOwner}\`](${EXPLORER}/address/${newOwner}); it accepts with \`acceptOwnership()\` in its own wallet.`,
    "",
    "| Guard | Address | Deploy block | Creation tx | Pending owner |",
    "|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.label} | [\`${r.guard}\`](${EXPLORER}/address/${r.guard}) | ${r.deployBlock} | [\`${r.creationTx.slice(0, 10)}…\`](${EXPLORER}/tx/${r.creationTx}) | \`${r.pendingOwner}\` |`,
    ),
  ].join("\n");
}

/** One line per superseded guard, appended to what the block already lists. */
export function supersededLines(old: readonly { label: string; guard: Address }[], archive: string): string[] {
  return old.map((o) => `- Guard ${o.label} [\`${o.guard}\`](${EXPLORER}/address/${o.guard}), superseded; files in \`deployments/superseded/${archive}/\``);
}

export function replaceBetween(doc: string, start: string, end: string, block: string): string {
  const i = doc.indexOf(start);
  const j = doc.indexOf(end);
  if (i < 0 || j < i) throw new Error(`docs/VERIFY.md has no ${start} … ${end} block`);
  return `${doc.slice(0, i + start.length)}\n${block.trim()}\n${doc.slice(j)}`;
}

/** Appends lines inside a marked block, keeping what is there (a first "none yet" line is dropped). */
export function appendBetween(doc: string, start: string, end: string, lines: readonly string[]): string {
  const i = doc.indexOf(start);
  const j = doc.indexOf(end);
  if (i < 0 || j < i) throw new Error(`docs/VERIFY.md has no ${start} … ${end} block`);
  const kept = doc
    .slice(i + start.length, j)
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l !== "" && !/^none yet/i.test(l));
  return `${doc.slice(0, i + start.length)}\n${[...kept, ...lines].join("\n")}\n${doc.slice(j)}`;
}
