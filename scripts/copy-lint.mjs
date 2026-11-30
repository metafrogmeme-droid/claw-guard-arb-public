#!/usr/bin/env node
// Copy lint (CLAUDE.md §5 rules 5-6). Design ported from the NEAR Claw Guard
// repo (scripts/copy_lint.sh), rewritten as one Node script for this project.
//
// Fails when user-facing text:
//   1. uses a banned word: safe, scam, malicious, secure, presale, staking, airdrop, tokenomics,
//      "token sale", "price target", $ARB, $<digit>, USD (USDC is fine);
//   2. uses a verdict string other than the three allowed ones:
//      "Blocked by your rule: …", "Allowed: within your limits", "Needs your OK: …"
//      (so "Allowed:" must be followed by " within your limits", and "Blocked:", "Denied:",
//      "Rejected:", "Approved:", "Flagged:", "Warning:", "Danger:" are refused).
// No AI-help label is required (rule dropped by the owner on 1 Nov 2026).
//
// Usage: node scripts/copy-lint.mjs [path ... | -]
//   no args  every *.md except CLAUDE.md, docs/, demo/, .env.example, string literals and JSX text
//            in offchain/src, web/src and web/e2e (.ts/.tsx), web/index.html, string literals in
//            contracts/src and contracts/script (.sol), quoted strings in Makefile, scripts/*.sh and .githooks/*.
//   paths    files or folders to check instead (same per-type rules).
//   -        check stdin as plain text (CLI and demo output).
// Exit: 0 clean, 1 findings (printed as file:line), 2 usage or environment error.
// Code identifiers (SafeERC20, `unsafe`, isSafe) are never checked: only literals and prose are.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF = path.join(ROOT, "scripts", "copy-lint.mjs");
const SKIP_DIRS = new Set(["node_modules", ".git", "lib", "out", "cache", "target", "dist", "coverage", "broadcast", "test-results", "playwright-report"]);
const EXCLUDED_FILES = new Set([path.join(ROOT, "CLAUDE.md"), SELF]);

const BANNED =
  /\b(?:safe|scam|scams|scammer|malicious|secure|presale|pre-sale|staking|airdrop|tokenomics)\b|\btoken[\s-]sale\b|\bprice target\b|\$ARB\b|\$[0-9]|\bUSD\b/gi;
// Case-sensitive on purpose: these are verdict labels as a UI or CLI would print them.
const VERDICT = /\bAllowed:(?! within your limits)|\b(?:Blocked|Denied|Rejected|Approved|Flagged|Warning|Danger|Dangerous|Risky):/g;

function walk(dir, out) {
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name) && name !== "test" && name !== "tests") walk(full, out);
    } else if (st.isFile()) out.push(full);
  }
  return out;
}

function defaultFiles() {
  const files = [];
  const add = (p) => existsSync(p) && files.push(p);
  for (const f of walk(ROOT, [])) if (f.endsWith(".md")) files.push(f);
  for (const d of ["docs", "demo"]) if (existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d), files);
  for (const d of ["offchain/src", "web/src", "web/e2e"]) {
    const dir = path.join(ROOT, d);
    if (existsSync(dir)) for (const f of walk(dir, [])) if (/\.(ts|tsx)$/.test(f)) files.push(f);
  }
  for (const d of ["contracts/src", "contracts/script"]) {
    const sol = path.join(ROOT, d);
    if (existsSync(sol)) for (const f of walk(sol, [])) if (f.endsWith(".sol")) files.push(f);
  }
  for (const f of ["Makefile", ".env.example", "web/index.html", "web/.env.example"]) add(path.join(ROOT, f));
  for (const d of ["scripts", ".githooks"]) {
    const dir = path.join(ROOT, d);
    if (existsSync(dir)) for (const f of walk(dir, [])) if (d === ".githooks" || f.endsWith(".sh")) files.push(f);
  }
  return [...new Set(files)].filter((f) => !EXCLUDED_FILES.has(f)).sort();
}

let ts = null;
function typescript() {
  if (ts) return ts;
  for (const pkg of ["offchain", "web"]) {
    try {
      ts = createRequire(path.join(ROOT, pkg, "package.json"))("typescript");
      return ts;
    } catch {
      // try the next package
    }
  }
  console.error("copy-lint: typescript not installed (run `npm ci` in offchain/); cannot check .ts/.tsx files");
  process.exit(2);
}

const findings = [];
function lineOfFactory(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === "\n") starts.push(i + 1);
  return (pos) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

function scan(shown, text, lines, lineOf, start, end) {
  const segment = text.slice(start, end);
  for (const [re, kind] of [[BANNED, "banned word"], [VERDICT, "verdict string not allowed"]]) {
    for (const m of segment.matchAll(re)) {
      const line = lineOf(start + m.index);
      const src = (lines[line - 1] ?? "").trim();
      findings.push(`${shown}:${line}: ${kind} "${m[0]}": ${src.length > 140 ? `${src.slice(0, 137)}...` : src}`);
    }
  }
}

const QUOTED = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;
/** Check only quoted strings on lines that are not comments. In shell, "$1" / "${2}" is a parameter, not text. */
function scanQuoted(shown, text, lines, lineOf, commentRe, maskShellParams) {
  const masked = maskShellParams ? text.replace(/\$\{?[0-9]/g, (m) => " ".repeat(m.length)) : text;
  let offset = 0;
  for (const line of masked.split("\n")) {
    if (!commentRe.test(line)) {
      for (const q of line.matchAll(QUOTED)) scan(shown, masked, lines, lineOf, offset + q.index, offset + q.index + q[0].length);
    }
    offset += line.length + 1;
  }
}

function checkText(shown, text, kind) {
  const lines = text.split("\n");
  const lineOf = lineOfFactory(text);
  if (kind === "ts" || kind === "tsx") {
    const t = typescript();
    const sf = t.createSourceFile(shown, text, t.ScriptTarget.Latest, true, kind === "tsx" ? t.ScriptKind.TSX : t.ScriptKind.TS);
    const literal = new Set([
      t.SyntaxKind.StringLiteral,
      t.SyntaxKind.NoSubstitutionTemplateLiteral,
      t.SyntaxKind.TemplateHead,
      t.SyntaxKind.TemplateMiddle,
      t.SyntaxKind.TemplateTail,
      t.SyntaxKind.JsxText,
    ]);
    const visit = (node) => {
      // Import specifiers are module names, not copy.
      if (t.isImportDeclaration(node) || t.isExportDeclaration(node)) return;
      if (literal.has(node.kind)) scan(shown, text, lines, lineOf, node.getStart(sf), node.getEnd());
      t.forEachChild(node, visit);
    };
    visit(sf);
  } else if (kind === "sol") {
    scanQuoted(shown, text, lines, lineOf, /^\s*(\/\/|\*|\/\*)/, false);
  } else if (kind === "shell") {
    scanQuoted(shown, text, lines, lineOf, /^\s*#/, true);
  } else {
    scan(shown, text, lines, lineOf, 0, text.length);
  }
}

function kindOf(file) {
  const base = path.basename(file);
  if (file.endsWith(".tsx")) return "tsx";
  if (file.endsWith(".ts")) return "ts";
  if (file.endsWith(".sol")) return "sol";
  if (file.endsWith(".md")) return "md";
  if (base === "Makefile" || file.endsWith(".sh") || file.split(path.sep).includes(".githooks")) return "shell";
  return "text";
}

const args = process.argv.slice(2);
let files;
if (args.length === 1 && args[0] === "-") {
  checkText("<stdin>", readFileSync(0, "utf8"), "text");
  files = [];
} else if (args.length > 0) {
  files = [];
  for (const a of args) {
    if (!existsSync(a)) {
      console.error(`copy-lint: no such file or directory: ${a}`);
      process.exit(2);
    }
    if (statSync(a).isDirectory()) walk(path.resolve(a), files);
    else files.push(path.resolve(a));
  }
} else {
  files = defaultFiles();
}
// Images and other binary files carry no copy (docs/screenshots/*.png): skip them.
const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|zip|woff2?|ttf)$/i;
files = files.filter((f) => !BINARY.test(f));
for (const f of files) {
  const shown = f.startsWith(ROOT + path.sep) ? path.relative(ROOT, f) : f;
  checkText(shown, readFileSync(f, "utf8"), kindOf(f));
}

if (findings.length > 0) {
  for (const f of findings) console.log(f);
  console.error(`copy-lint: ${findings.length} finding(s) (CLAUDE.md §5 rules 5-6)`);
  process.exit(1);
}
console.log(`copy-lint: OK (${args[0] === "-" ? "stdin" : `${files.length} files`} checked)`);
