// SPDX-License-Identifier: MIT
// The rules-editor path must stay integer / bigint (T24). This runs the exact no-float rules from
// eslint.config.js and proves they fire; `npm run lint` applies them to the real files.
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import config from "../eslint.config.js";

const block = config.find((c) => c.files?.includes("src/core/rulesEdit.ts"));
const linter = new Linter({ configType: "flat" });
const lint = (code: string) =>
  linter.verify(code, [{ files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, rules: block?.rules ?? {} }], "src/core/rulesEdit.ts").map((m) => m.ruleId);

describe("no float in the rules editor", () => {
  it("covers the editor and dry-run files", () => {
    expect(block?.files).toEqual(["src/core/rulesEdit.ts", "src/ui/RulesEditor*.tsx", "src/core/dryRun.ts", "src/ui/TryOrderView.tsx"]);
  });

  it.each([
    "export const a = parseFloat('1.5');",
    "export const a = Number.parseFloat('1.5');",
    "export const a = parseInt('15', 10);",
    "export const a = (1).toFixed(2);",
    "export const a = Math.round(2);",
    "export const a = 0.1;",
    "export const a = 1e6;",
    "export const a = +'2';",
  ])("refuses %s", (code) => {
    expect(lint(code)).toContain("no-restricted-syntax");
  });

  it("allows bigint and plain strings with dots", () => {
    expect(lint('export const a = 10n ** 6n; export const s = "0.01";')).toEqual([]);
  });
});
