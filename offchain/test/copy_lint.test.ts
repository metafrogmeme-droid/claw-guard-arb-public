// copy-lint (scripts/copy-lint.mjs): banned words, the three allowed verdict
// strings (no AI-help label is required on Markdown), and what counts as user-facing per file type. Fixtures are
// written to a temp folder at run time; banned words are assembled from parts so this file stays
// readable without tripping a text search.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const LINT = fileURLToPath(new URL("../../scripts/copy-lint.mjs", import.meta.url));
const SAFE = ["sa", "fe"].join("");
const SCAM = ["sc", "am"].join("");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cg-copylint-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function lint(files: Record<string, string>, stdin?: string) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  const args = stdin === undefined ? Object.keys(files).map((f) => join(dir, f)) : ["-"];
  return spawnSync(process.execPath, [LINT, ...args], { encoding: "utf8", ...(stdin === undefined ? {} : { input: stdin }) });
}

describe("copy-lint", () => {
  it("passes the repository itself", () => {
    const r = spawnSync(process.execPath, [LINT], { encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it.each([SAFE, SCAM, "Presale", "staking", "price target", "$ARB", "$5", "100 USD"])("flags %j in Markdown", (word) => {
    const r = lint({ "a.md": `# Title\n\nThis is ${word} here.\n` });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/a\.md:3: banned word/);
  });

  it("allows USDC, identifiers like SafeERC20 / unsafe / safety, and leverage like 50x", () => {
    const r = lint({ "a.md": `# Title\nUSDC test token, SafeERC20, unsafe, ${SAFE}ty, 50x leverage.\n` });
    expect(r.stdout + r.stderr).toContain("OK");
    expect(r.status).toBe(0);
  });

  it("skips images and other binary files (screenshots carry no copy)", () => {
    const r = lint({ "docs/shot.png": "\u0089PNG $5 100 USD", "docs/a.md": "# Title\nfine\n" });
    expect(r.stdout + r.stderr).toContain("OK (1 files checked)");
    expect(r.status).toBe(0);
  });

  it("allows exactly the three verdict strings", () => {
    const text = `# Title\nBlocked by your rule: market not listed\nAllowed: within your limits\nNeeds your OK: above 300\n`;
    expect(lint({ "a.md": text }).status).toBe(0);
  });

  it.each(["Allowed: ok", "Blocked: DOGE", "Approved: yes", "Denied: no", "Warning: x"])("flags the verdict %j", (v) => {
    const r = lint({ "a.md": `# Title\n${v}\n` });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("verdict string not allowed");
  });

  it("does not require an AI-help label on Markdown", () => {
    const r = lint({ "a.md": "# Title\n\nPlain text.\n" });
    expect(r.stdout).not.toContain("missing label");
    expect(r.status).toBe(0);
  });

  it("checks TypeScript string literals and JSX text, not identifiers or comments", () => {
    const ok = `// ${SAFE} comment\nconst is${SAFE.toUpperCase()}x = 1;\nexport const a = "fine";\n`;
    expect(lint({ "ok.ts": ok }).status).toBe(0);
    const bad = lint({ "bad.tsx": `export const B = () => <p>Totally ${SAFE}</p>;\nconst s = \`a ${SCAM}\`;\n` });
    expect(bad.status).toBe(1);
    expect(bad.stdout).toMatch(/bad\.tsx:1: banned word/);
    expect(bad.stdout).toMatch(/bad\.tsx:2: banned word/);
  });

  it("checks Solidity and shell string literals only, ignoring comments and $1", () => {
    expect(lint({ "a.sol": `// ${SAFE}\nlibrary ${SAFE}Lib {}\n`, "b.sh": `# ${SCAM}\necho "$1 ok"\n` }).status).toBe(0);
    const r = lint({ "c.sol": `string constant M = "${SAFE}";\n`, "d.sh": `echo "${SCAM} here"\n` });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/c\.sol:1/);
    expect(r.stdout).toMatch(/d\.sh:1/);
  });

  it("checks CLI or demo output from stdin", () => {
    expect(lint({}, "Allowed: within your limits\nOWNER_ADDRESS=0xabc\n").status).toBe(0);
    const r = lint({}, `Blocked: ${SCAM}\n`);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("<stdin>:1");
  });

  it("exits 2 on a missing path", () => {
    expect(spawnSync(process.execPath, [LINT, join(dir, "nope")], { encoding: "utf8" }).status).toBe(2);
  });
});
