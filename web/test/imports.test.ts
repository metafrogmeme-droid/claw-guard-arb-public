// SPDX-License-Identifier: MIT
// The browser bundle must never pull in Node-only SDK modules (rules.ts reads files, client.ts uses
// Buffer), Node built-ins or the offchain tree by path. This test runs the exact rules from
// eslint.config.js for src/** and proves they fire.
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import config from "../eslint.config.js";

const srcBlock = config.find((c) => c.files?.includes("src/**/*.{ts,tsx}"));
const rules = srcBlock?.rules ?? {};
const linter = new Linter({ configType: "flat" });
const lint = (code: string) =>
  linter.verify(code, [{ files: ["**/*.tsx"], languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } }, rules }], "src/core/probe.tsx");

describe("browser import guard", () => {
  it("has the guard rules configured for src/**", () => {
    expect(Object.keys(rules).sort()).toEqual(["no-restricted-imports", "no-restricted-syntax"]);
  });

  it.each(['import { loadRules } from "@sdk/rules";', 'import { GuardClient } from "@sdk/client.js";', 'import { readFileSync } from "node:fs";', `import { decode } from "../../../offchain/src/sdk/decode";`, 'import { testProviderScript } from "../../e2e/testProvider";'])(
    "refuses %s",
    (code) => {
      expect(lint(code).map((m) => m.ruleId)).toEqual(["no-restricted-imports"]);
    },
  );

  it("allows the browser-ready SDK modules", () => {
    expect(lint('import { decode } from "@sdk/decode";\nexport const d = decode;')).toEqual([]);
  });

  it("refuses dangerouslySetInnerHTML (T26)", () => {
    expect(lint('export const X = () => <div dangerouslySetInnerHTML={{ __html: "x" }} />;').map((m) => m.ruleId)).toEqual(["no-restricted-syntax"]);
  });
});
