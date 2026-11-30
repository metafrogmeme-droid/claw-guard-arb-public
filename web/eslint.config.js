// SPDX-License-Identifier: MIT
// ESLint: typescript-eslint strict + type-checked. Extra guards for the browser bundle:
//  - SDK modules that need Node (rules.ts reads files, client.ts uses Buffer) and node:* built-ins
//    are refused in src/;
//  - no dangerouslySetInnerHTML (names and addresses are always rendered as text).
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "coverage/", "node_modules/", "e2e/.dist/", "test-results/", "playwright-report/"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { project: ["./tsconfig.json", "./tsconfig.node.json"], tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      eqeqeq: ["error", "always"],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@sdk/rules", "@sdk/rules.js", "@sdk/client", "@sdk/client.js"], message: "Node-only SDK module (fs / Buffer): not for the browser." },
            { group: ["node:*"], message: "No Node built-ins in the browser bundle." },
            { group: ["**/offchain/**"], message: "Import the SDK through the @sdk alias." },
            { group: ["**/e2e/**"], message: "The e2e test provider never ships in the app (THREAT_MODEL T18)." },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: "Render text only (THREAT_MODEL T26)." },
      ],
    },
  },
  {
    // The rules-editor and dry-run paths are integer and bigint only (THREAT_MODEL T24, M5_BUILD 5.5, 5.9): no float.
    files: ["src/core/rulesEdit.ts", "src/ui/RulesEditor*.tsx", "src/core/dryRun.ts", "src/ui/TryOrderView.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: "Render text only (THREAT_MODEL T26)." },
        { selector: "CallExpression[callee.name=/^(parseFloat|parseInt)$/]", message: "No float in the rules editor: parse with sdk/units or BigInt." },
        { selector: "MemberExpression[property.name=/^(parseFloat|parseInt|toFixed|toPrecision|toExponential)$/]", message: "No float in the rules editor." },
        { selector: "MemberExpression[object.name='Math']", message: "No Math in the rules editor: bigint only." },
        { selector: "Literal[raw=/^[0-9]*[.][0-9]|^[0-9]+[eE]/]", message: "No float literal in the rules editor." },
        { selector: "UnaryExpression[operator='+']", message: "No unary + coercion in the rules editor." },
      ],
    },
  },
  {
    files: ["**/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { sourceType: "module" },
  },
);
