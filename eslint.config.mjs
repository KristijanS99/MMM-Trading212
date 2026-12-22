import { defineConfig } from "eslint/config";
import globals from "globals";
import js from "@eslint/js";

export default defineConfig([
	{ ignores: ["node_modules/**", "test-results/**", "playwright-report/**"] },
	{
		files: ["**/*.js"],
		languageOptions: {
			ecmaVersion: "latest",
			sourceType: "commonjs",
			globals: { ...globals.node }
		},
		extends: [js.configs.recommended],
		rules: {
			"no-console": "error",
			"prefer-const": "error",
			"no-var": "error",
			eqeqeq: "error"
		}
	},
	{
		files: ["MMM-Trading212.js"],
		languageOptions: {
			sourceType: "script",
			globals: { ...globals.browser, Module: "readonly", Log: "readonly", T212Core: "readonly" }
		}
	},
	{
		files: ["lib/t212-core.js"],
		languageOptions: {
			sourceType: "script",
			globals: { ...globals.browser, module: "readonly" }
		}
	},
	{
		// Callbacks of page.evaluate() run in the browser.
		files: ["test-e2e/**/*.js"],
		languageOptions: { globals: { ...globals.node, ...globals.browser } }
	},
	{
		files: ["**/*.mjs"],
		languageOptions: { ecmaVersion: "latest", sourceType: "module" },
		extends: [js.configs.recommended]
	}
]);
