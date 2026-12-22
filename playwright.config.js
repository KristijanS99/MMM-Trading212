/**
 * The browser test (test-e2e/): this module in a real MagicMirror²,
 * opened in Chromium. Runs in CI only (.github/workflows/e2e.yml), where
 * test-e2e/setup-magicmirror.sh installs MagicMirror² into MM_DIR.
 */
const { defineConfig } = require("@playwright/test");

const mmDir = process.env.MM_DIR;
// Without it the test would run against whatever listens on port 8080.
if (!mmDir) {
	throw new Error("MM_DIR is not set: the browser test runs in CI only, against the MagicMirror² that test-e2e/setup-magicmirror.sh installs there.");
}

// MagicMirror² inherits this environment. One instance of test-e2e/config.js
// has no key, and none may come from here.
for (const name of Object.keys(process.env)) {
	if (name.toUpperCase().startsWith("T212_")) delete process.env[name];
}

module.exports = defineConfig({
	testDir: "test-e2e",
	// The reference images, one per instance, generated in CI.
	snapshotPathTemplate: "{testDir}/screenshots/{arg}{ext}",
	// A missing or changed reference image fails the test (a missing one
	// through test-e2e/mirror.spec.js). A missing one is written to
	// test-e2e/screenshots/, a changed one to test-results/ as
	// <name>-actual.png (with -expected and -diff).
	updateSnapshots: "missing",
	forbidOnly: true,
	retries: 0,
	workers: 1,
	timeout: 60 * 1000,
	reporter: [["list"]],
	expect: {
		toHaveScreenshot: { animations: "disabled", caret: "hide" }
	},
	use: {
		baseURL: "http://localhost:8080",
		browserName: "chromium",
		viewport: { width: 1280, height: 1000 },
		deviceScaleFactor: 1,
		locale: "en-US",
		timezoneId: "UTC",
		colorScheme: "dark",
		trace: "retain-on-failure"
	},
	webServer: {
		command: "node serveronly",
		cwd: mmDir,
		url: "http://localhost:8080",
		reuseExistingServer: false,
		timeout: 60 * 1000,
		stdout: "pipe",
		stderr: "pipe"
	}
});
