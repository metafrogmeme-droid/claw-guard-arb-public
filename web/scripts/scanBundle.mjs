// SPDX-License-Identifier: MIT
// Bundle scan (THREAT_MODEL T18/T20): the built app must hold no key-shaped value, no secret
// variable name and no environment variable other than the public VITE_* list.
// Usage: node scripts/scanBundle.mjs [dist]   Exit 0 clean, 1 findings.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Public constants that ship inside viem / noble (not keys), by name. */
export const ALLOWED_HEX = new Map([
  ["0x6492649264926492649264926492649264926492649264926492649264926492", "ERC-6492 signature marker (viem)"],
  ["0x8010801080108010801080108010801080108010801080108010801080108010", "ERC-8010 signature marker (viem)"],
  ["0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141", "secp256k1 group order n (noble)"],
  ["0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f", "secp256k1 field prime p (noble)"],
  ["0x7ae96a2b657c07106e64479eac3434e99cf0497512f58995c1396c28719501ee", "secp256k1 endomorphism beta (noble)"],
]);

export const ALLOWED_ENV = new Set(["VITE_SEPOLIA_RPC_URL", "VITE_DEFAULT_GUARD", "VITE_ENABLE_MAINNET", "VITE_CHAIN", "VITE_ANVIL_RPC_URL", "VITE_LOCAL_GUARDS"]);

const HEX64 = /(?<![0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/g;
const SECRET_NAMES = /\b(?:PRIVATE_KEY|MNEMONIC|SEED_PHRASE|OWNER_KEY|AGENT_KEY|GUARDIAN_KEY|DEPLOYER_KEY)\b/g;
const ENV_NAMES = /\bVITE_[A-Z0-9_]+\b/g;

/** Findings for one file's text: [{ kind, value }]. */
export function scanText(text) {
  const out = [];
  for (const m of text.matchAll(HEX64)) {
    const lower = m[0].toLowerCase();
    const v = lower.startsWith("0x") ? lower : `0x${lower}`;
    if (!ALLOWED_HEX.has(v)) out.push({ kind: "64-hex value (key-shaped)", value: `${m[0].slice(0, 10)}…` });
  }
  for (const m of text.matchAll(SECRET_NAMES)) out.push({ kind: "secret name", value: m[0] });
  for (const m of text.matchAll(ENV_NAMES)) if (!ALLOWED_ENV.has(m[0])) out.push({ kind: "env name not on the public list", value: m[0] });
  return out;
}

export function bundleFiles(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? bundleFiles(p) : /\.(js|mjs|html|css|json|map)$/.test(n) ? [p] : [];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? "dist";
  const list = bundleFiles(dir);
  const found = list.flatMap((f) => scanText(readFileSync(f, "utf8")).map((x) => ({ file: f, ...x })));
  for (const x of found) console.error(`${x.file}: ${x.kind}: ${x.value}`);
  console.log(found.length === 0 ? `bundle scan: OK (${list.length} files)` : `bundle scan: ${found.length} finding(s)`);
  process.exit(found.length === 0 ? 0 : 1);
}
