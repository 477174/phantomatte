import js from "@eslint/js";
import globals from "globals";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import importPlugin from "eslint-plugin-import";

export default [
  { ignores: ["dist/**", "node_modules/**", "playwright-report/**", "src/phantomatte/**", "tests/**/*.py"] },
  js.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}"],
    languageOptions: {
      parser: tsparser,
      parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node, ...globals.worker },
    },
    plugins: { "@typescript-eslint": tseslint, import: importPlugin },
    rules: {
      // TS already checks these; the ambient globals vary by env (browser+node+worker).
      "no-undef": "off",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
    },
  },
  // HEXAGON BOUNDARY (§7.9): domain must stay pure — no DOM/fetch/SDK.
  {
    files: ["src/domain/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "window", message: "domain must be pure (no DOM)" },
        { name: "document", message: "domain must be pure (no DOM)" },
        { name: "fetch", message: "domain must be pure (no network)" },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "openai", message: "domain must not import SDKs" },
            { name: "@google/genai", message: "domain must not import SDKs" },
            { name: "react", message: "domain must not import UI" },
          ],
          patterns: [
            { group: ["@/adapters/*", "@/application/*", "@/ui/*"], message: "domain imports only domain" },
          ],
        },
      ],
    },
  },
];
