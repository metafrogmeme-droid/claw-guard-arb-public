// SPDX-License-Identifier: MIT
// THREAT_MODEL T18 / T19 / T20 / T26: no key and no signing outside the user's wallet, no server,
// no secret in the bundle, a strict CSP. Source-level checks run here; the bundle scan and the CSP
// check also run on the real build in CI (web job).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildCsp } from "../csp";
import { ALLOWED_HEX, scanText } from "../scripts/scanBundle.mjs";

const WEB = path.resolve(__dirname, "..");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const srcFiles = walk(path.join(WEB, "src")).filter((f) => /\.(ts|tsx)$/.test(f));

describe("T18: no key and no local signing in web/src", () => {
  const FORBIDDEN = /\b(privateKeyToAccount|mnemonicToAccount|hdKeyToAccount|signTransaction|signMessage|signTypedData|localAccount|PRIVATE_KEY|MNEMONIC|privateKey|mnemonic)\b/;

  it.each(srcFiles.map((f) => [path.relative(WEB, f), f]))("%s", (_rel, file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(FORBIDDEN);
  });

  it("the check itself fires", () => {
    expect('import { privateKeyToAccount } from "viem/accounts";').toMatch(FORBIDDEN);
  });
});

describe("T19: no server in web/", () => {
  it("has no api/, server/ or functions/ folders", () => {
    for (const d of ["api", "server", "functions", "src/api", "src/server", "src/functions", "netlify", "vercel"]) expect(existsSync(path.join(WEB, d))).toBe(false);
  });

  it("imports no server framework and starts no HTTP server", () => {
    const SERVER = /from\s+["'](express|fastify|koa|hono|node:http|http)["']|createServer\s*\(/;
    for (const f of srcFiles) expect(readFileSync(f, "utf8")).not.toMatch(SERVER);
    const pkg = JSON.parse(readFileSync(path.join(WEB, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    for (const dep of ["express", "fastify", "koa", "hono", "next"]) expect(pkg.dependencies[dep]).toBeUndefined();
  });
});

describe("T18/T20: bundle scan", () => {
  it("flags a key-shaped value, a secret name and a non-public env name", () => {
    const kinds = (scanText(`const k="0x${"ab".repeat(32)}";const n="PRIVATE_KEY";const e="VITE_SECRET_TOKEN";`) as { kind: string }[]).map((x) => x.kind);
    expect(kinds).toEqual(["64-hex value (key-shaped)", "secret name", "env name not on the public list"]);
  });

  it("does not flag the named public constants, longer hex (bytecode) or the public VITE_* names", () => {
    const text = [...(ALLOWED_HEX).keys()].join(";") + `;"0x${"60".repeat(40)}";VITE_SEPOLIA_RPC_URL;VITE_CHAIN`;
    expect(scanText(text)).toEqual([]);
  });
});

describe("T26: Content-Security-Policy", () => {
  it("allows only our own scripts and the configured RPC", () => {
    const csp = buildCsp({});
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("connect-src 'self' https://sepolia-rollup.arbitrum.io");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    expect(csp).not.toContain("127.0.0.1");
  });

  it("adds the local node only in anvil mode", () => {
    expect(buildCsp({ VITE_CHAIN: "anvil", VITE_ANVIL_RPC_URL: "http://127.0.0.1:8546" })).toContain("connect-src 'self' https://sepolia-rollup.arbitrum.io http://127.0.0.1:8546");
  });
});
