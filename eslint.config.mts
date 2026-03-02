import { defineConfig } from "eslint/config";
import jsPlugin from "@eslint/js";
import globals from "globals";

export default defineConfig([
  {
    files: ["**/*.{js,ts,tsx}"],
    languageOptions: {
      parser: "@typescript-eslint/parser",
      parserOptions: {
        project: "./tsconfig.json",
        sourceType: "module",
      },
      globals: { ...globals.node, ...globals.es2021 },
    },
    plugins: { js: jsPlugin },
    extends: ["js/recommended"],
    rules: {
      // TypeScript rules
      "@typescript-eslint/no-unused-vars": ["warn"],
      "@typescript-eslint/explicit-function-return-type": "off",
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-expressions": "warn",
      
      // JS rules
      semi: ["error", "always"],
      quotes: ["error", "single"],
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "no-unused-vars": "off", // Use TypeScript version instead
      "no-var": "error",
      "prefer-const": "warn",
      "prefer-arrow-callback": "warn",
    },
  },
  {
    // Ignore build and node_modules
    ignores: ["build/**", "node_modules/**", "dist/**", "coverage/**", "*.config.js", "*.config.mts"],
  },
]);

