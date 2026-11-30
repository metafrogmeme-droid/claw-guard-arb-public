#!/usr/bin/env bash
# Self-test for .gitleaks.toml, .gitleaks-dir.toml and .githooks/pre-commit.
# Every key-shaped value is random and made at run time in a temp folder: nothing key-shaped is
# committed (it would fail the history scan).
# Checks:
#   1. each project rule fires on its format (EVM key assignment incl. --private-key, mnemonic,
#      RPC URL with key, explorer API key) and bare hashes / addresses do not;
#   2. a history scan reports secrets in force-added files under build folders (contracts/out/,
#      web/dist/). gitleaks' default config always skips node_modules/, even in history;
#   3. the working-tree config skips those folders but keeps every rule;
#   4. the pre-commit hook blocks a staged key and a staged .env, and lets a clean commit through.
# Usage: bash scripts/gitleaks-selftest.sh   (GITLEAKS=/path/to/gitleaks to pick the binary)
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
gitleaks=${GITLEAKS:-gitleaks}
command -v "$gitleaks" >/dev/null || { echo "gitleaks-selftest: gitleaks not found (set GITLEAKS)" >&2; exit 2; }
gitleaks=$(command -v "$gitleaks")
command -v node >/dev/null || { echo "gitleaks-selftest: node not found" >&2; exit 2; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

node - "$work" <<'JS'
const { randomBytes, randomInt } = require("node:crypto");
const { mkdirSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const work = process.argv[2];
const hex = (n) => randomBytes(n).toString("hex");
const pick = (alphabet, n) => Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join("");
const WORDS = ["apple", "brick", "cloud", "delta", "eagle", "flame", "grape", "house", "ivory", "joker", "kite", "lemon", "mango", "noble", "ocean", "piano"];
const write = (p, text) => {
  const full = path.join(work, p);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text + "\n");
};
const evmKey = () => "0x" + hex(32);
// 1. one file per rule, plus negatives
write("dir/env.txt", `OWNER_PRIVATE_KEY=${evmKey()}`);
write("dir/config.ts", `const privateKey = "${evmKey()}";`);
write("dir/deploy.sh", `forge script script/Deploy.s.sol --private-key ${evmKey()} --broadcast`);
write("dir/mnemonic.txt", `MNEMONIC="${Array.from({ length: 12 }, () => WORDS[randomInt(WORDS.length)]).join(" ")}"`);
write("dir/rpc.txt", `ARBITRUM_SEPOLIA_RPC_URL=https://arb-sepolia.g.alchemy.com/v2/${pick("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-", 32)}`);
write("dir/explorer.txt", `ARBISCAN_API_KEY=${pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 34)}`);
write("dir/negatives.txt", [
  `txHash: 0x${hex(32)}`,
  `payloadHash = 0x${hex(32)}`,
  `storage slot 0x${hex(32)}`,
  `OWNER_ADDRESS=0x${hex(20)}`,
  `MOCK_USDC=0x${hex(20)}`,
].join("\n"));
// 2./3. force-added files in ignored build folders
write("repo/web/dist/leak.txt", `AGENT_PRIVATE_KEY=${evmKey()}`);
write("repo/contracts/out/Guard.json", `{"secret": "${evmKey()}"}`);
write("repo/notes.md", `GUARDIAN_PRIVATE_KEY=${evmKey()}`);
// 4. hook probes
write("hook/staged_key.txt", `OWNER_PRIVATE_KEY=${evmKey()}`);
write("hook/env_file", `CG_NETWORK=anvil`);
JS

findings() { # one "RuleID file" line per finding; generic-api-key (a default rule) may add duplicates
  node -e '
    const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")) || [];
    for (const f of r) if (f.RuleID !== "generic-api-key") console.log(f.RuleID, f.File.split("/dir/").pop().split("/repo/").pop().replace(/^\.\//, ""));
  ' "$1" | sort -u
}
anyfinding() { # files with any finding at all (every rule, default ones included)
  node -e '
    const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")) || [];
    for (const f of r) console.log(f.File.split("/").pop());
  ' "$1" | sort -u
}

fail=0
expect() { # expect <description> <actual> <expected>
  if [[ "$2" == "$3" ]]; then echo "gitleaks-selftest: ok   $1"; else
    echo "gitleaks-selftest: FAIL $1"
    echo "  expected: $(echo "$3" | tr '\n' ';')"
    echo "  actual:   $(echo "$2" | tr '\n' ';')"
    fail=1
  fi
}

# 1. Rules on their formats (working-tree scan of the probe folder, history config: no path allowlist).
cd "$root"
"$gitleaks" dir --config .gitleaks.toml --no-banner --redact --exit-code 0 \
  --report-format json --report-path "$work/dir.json" "$work/dir" >/dev/null 2>&1
expect "each project rule fires; hashes and addresses do not" "$(findings "$work/dir.json")" "$(printf '%s\n' \
  "evm-private-key-assignment config.ts" \
  "evm-private-key-assignment env.txt" \
  "evm-private-key-assignment deploy.sh" \
  "explorer-api-key explorer.txt" \
  "mnemonic-assignment mnemonic.txt" \
  "rpc-url-with-key rpc.txt" | sort)"

expect "no rule at all fires on bare hashes and addresses" "$(anyfinding "$work/dir.json" | grep -c '^negatives.txt$' || true)" "0"

# 2. History scan reports force-added files in ignored folders.
cp .gitleaks.toml .gitleaks-dir.toml .gitignore "$work/repo/"
git -C "$work/repo" init -q
git -C "$work/repo" add -f .
git -C "$work/repo" -c user.name=selftest -c user.email=selftest@example.invalid -c commit.gpgsign=false commit -q -m selftest
(cd "$work/repo" && "$gitleaks" git --config .gitleaks.toml --no-banner --redact --exit-code 0 \
  --report-format json --report-path "$work/git.json" . >/dev/null 2>&1)
expect "history scan reports force-added files under contracts/out/ and web/dist/" "$(findings "$work/git.json")" "$(printf '%s\n' \
  "evm-private-key-assignment contracts/out/Guard.json" \
  "evm-private-key-assignment web/dist/leak.txt" \
  "evm-private-key-assignment notes.md" | sort)"

# 3. Working-tree config skips build folders, keeps the rules.
(cd "$work/repo" && "$gitleaks" dir --config .gitleaks-dir.toml --no-banner --redact --exit-code 0 \
  --report-format json --report-path "$work/tree.json" . >/dev/null 2>&1)
expect "working-tree config skips contracts/out/ and dist/, keeps the rules" "$(findings "$work/tree.json")" \
  "evm-private-key-assignment notes.md"

# 4. The pre-commit hook.
hookrepo="$work/hookrepo"
git init -q "$hookrepo"
cp .gitleaks.toml "$hookrepo/"
mkdir -p "$hookrepo/.githooks"
cp .githooks/pre-commit "$hookrepo/.githooks/"
git -C "$hookrepo" config core.hooksPath .githooks
gitc() { GITLEAKS="$gitleaks" git -C "$hookrepo" -c user.name=selftest -c user.email=selftest@example.invalid -c commit.gpgsign=false "$@"; }
gitc add .gitleaks.toml .githooks && gitc commit -q -m base >/dev/null 2>&1 || true
cp "$work/hook/staged_key.txt" "$hookrepo/config.txt"
gitc add config.txt
if gitc commit -q -m leak >/dev/null 2>&1; then r=committed; else r=blocked; fi
expect "pre-commit blocks a staged key" "$r" "blocked"
gitc rm -q --cached config.txt && rm "$hookrepo/config.txt"
cp "$work/hook/env_file" "$hookrepo/.env.local"
gitc add -f .env.local
if gitc commit -q -m env >/dev/null 2>&1; then r=committed; else r=blocked; fi
expect "pre-commit blocks a staged .env file" "$r" "blocked"
gitc rm -q --cached .env.local && rm "$hookrepo/.env.local"
echo "clean" >"$hookrepo/README.txt"
gitc add README.txt
if gitc commit -q -m clean >/dev/null 2>&1; then r=committed; else r=blocked; fi
expect "pre-commit lets a clean commit through" "$r" "committed"

if [[ $fail -ne 0 ]]; then echo "gitleaks-selftest: FAILED" >&2; exit 1; fi
echo "gitleaks-selftest: OK"
