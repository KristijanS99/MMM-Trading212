/**
 * This module in a real MagicMirror², in Chromium: no console errors, no
 * failed requests, nothing sent to Trading 212, and every instance of
 * test-e2e/config.js shows what it should and looks like its reference
 * image in test-e2e/screenshots/.
 *
 * Determinism: the sample portfolio's numbers and lines are the same in
 * every run, the time zone is UTC, and the featured layout does not rotate
 * (test-e2e/config.js). Only the update time follows the clock of
 * MagicMirror²'s server, which is not fixed, so the test checks its form and
 * then writes a fixed one in its place.
 */
const { existsSync } = require("node:fs");
const { test, expect } = require("@playwright/test");
const texts = require("../translations/en.json");

// NOW must stay in the past: the sample carries the server's real time, and
// looks fresh only because its age (browser time minus that time) is
// negative (T212Core.isStale).
const NOW = new Date("2026-01-05T12:00:00Z");
const NO_KEY_LABEL = "Without a key";
/** An amount: a digit beside a currency symbol, with at most spaces or a sign between. */
const AMOUNT = /\p{Sc}[\s+−-]*\d|\d\s*\p{Sc}/u;

let problems;

/**
 * The instances of test-e2e/config.js, by the name of their reference image.
 * @param {import("@playwright/test").Page} page The page.
 * @returns {Record<string, import("@playwright/test").Locator>} Their root elements.
 */
function instancesOf (page) {
	return {
		summary: page.locator(".mmm-trading212.t212-summary:not(.t212-private)").filter({ hasNotText: NO_KEY_LABEL }),
		holdings: page.locator(".mmm-trading212.t212-holdings"),
		featured: page.locator(".mmm-trading212.t212-featured"),
		privacy: page.locator(".mmm-trading212.t212-summary.t212-private"),
		noKey: page.locator(".mmm-trading212.t212-summary").filter({ hasText: NO_KEY_LABEL })
	};
}

/**
 * Compares an element with its reference image in test-e2e/screenshots/.
 * A missing reference image fails too: Playwright writes the new one there
 * and would pass. E2E_SKIP_SCREENSHOTS=1 skips the comparison (the newest
 * MagicMirror² job).
 * @param {import("@playwright/test").Locator} locator The element.
 * @param {string} name The image's file name.
 */
async function matchesReference (locator, name) {
	if (process.env.E2E_SKIP_SCREENSHOTS) return;
	const file = test.info().snapshotPath(name, { kind: "screenshot" });
	const existed = existsSync(file);
	await expect(locator).toHaveScreenshot(name);
	expect(existed, `test-e2e/screenshots/${name} is missing; the new image is in this run's e2e-screenshots artifact`).toBe(true);
}

/**
 * Checks that the footer ends with the update time, and fixes that time.
 * @param {import("@playwright/test").Locator} module The instance.
 */
async function fixUpdateTime (module) {
	const updated = module.locator(".t212-foot > :last-child");
	await expect(updated).toHaveText(/^Updated \d\d:\d\d$/);
	await updated.evaluate((node) => { node.textContent = "Updated 12:00"; });
}

/**
 * The places in a JSON value whose text looks like an API key or secret: 12
 * or more letters and digits in a row, or 30 or more with signs between, with
 * a digit among them. The module's own name doesn't count.
 * @param {any} value The value.
 * @param {string} [at] Where it is.
 * @returns {string[]} The places, never the texts.
 */
function keyShaped (value, at = "config") {
	if (typeof value === "string") {
		const text = value.replace(/trading212/gi, "");
		return /(?=[A-Za-z]*\d)[A-Za-z0-9]{12,}|(?=[\w+/-]*\d)[\w+/-]{30,}/.test(text) ? [at] : [];
	}
	if (value === null || typeof value !== "object") return [];
	return Object.entries(value).flatMap(([name, inner]) => keyShaped(inner, `${at}.${name}`));
}

test.beforeEach(async ({ page }) => {
	problems = [];
	page.on("console", (message) => {
		if (message.type() === "error") problems.push(`console error: ${message.text()}`);
	});
	page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
	page.on("request", (request) => {
		if (/(^|\.)trading212\.com$/.test(new URL(request.url()).hostname)) problems.push(`request to Trading 212: ${request.url()}`);
	});
	page.on("requestfailed", (request) => problems.push(`failed request: ${request.url()} (${request.failure()?.errorText})`));
	page.on("response", (response) => {
		if (response.status() >= 400) problems.push(`failed request: ${response.url()} (HTTP ${response.status()})`);
	});

	await page.clock.setFixedTime(NOW);
	await page.goto("/");
	// Every instance has its answer (no skeleton left), and the fonts are in.
	const { noKey, ...withData } = instancesOf(page);
	for (const module of Object.values(withData)) await expect(module.locator(".t212-body")).toHaveCount(1);
	await expect(noKey.locator(".t212-msg")).toHaveCount(1);
	await expect(page.locator(".mmm-trading212")).toHaveCount(5);
	await page.evaluate(() => document.fonts.ready);
});

test.afterEach(() => {
	expect(problems, "no console errors, no failed requests and no request to Trading 212").toEqual([]);
});

test("summary", async ({ page }) => {
	const module = instancesOf(page).summary;
	await expect(module.locator(".t212-label")).toHaveText("Trading 212");
	// In the mirror's locale.
	await expect(module.locator(".t212-total")).toHaveText(/^\$\d\d,\d{3}$/);
	await expect(module.locator(".t212-changes .t212-chg")).toHaveCount(2);
	await expect(module.locator(".t212-mix span")).toHaveCount(20);
	await expect(module.locator(".t212-key .t212-name")).toHaveText(["Microsoft", "Apple", "Nvidia"]);
	await expect(module.locator(".t212-stale")).toHaveCount(0);
	await fixUpdateTime(module);
	await matchesReference(module, "summary.png");
});

test("holdings", async ({ page }) => {
	const module = instancesOf(page).holdings;
	await expect(module.locator(".t212-row")).toHaveCount(6);
	await expect(module.locator(".t212-row .t212-name").first()).toHaveText("Microsoft");
	await expect(module.locator(".t212-more")).toHaveText("+ 14 more");
	await expect(module.locator(".t212-stale")).toHaveCount(0);
	await fixUpdateTime(module);
	await matchesReference(module, "holdings.png");
});

test("featured", async ({ page }) => {
	const module = instancesOf(page).featured;
	// The largest holding stays in front.
	await expect(module.locator(".t212-front .t212-name")).toHaveText("Microsoft");
	await expect(module.locator(".t212-position")).toHaveText(/^1 of 20 · /);
	await expect(module.locator(".t212-spark path.t212-line")).toHaveCount(1);
	await expect(module.locator(".t212-dots i")).toHaveCount(20);
	await expect(module.locator(".t212-stale")).toHaveCount(0);
	await fixUpdateTime(module);
	await matchesReference(module, "featured.png");
});

test("summary with privacy, in mono: no amount is shown", async ({ page }) => {
	const { privacy: module, summary } = instancesOf(page);
	await expect(module).toHaveClass(/(^| )t212-mono( |$)/);
	await expect(module.locator(".t212-total")).toHaveText("•••");
	// The same layout without privacy has amounts, so the pattern finds them.
	expect(await summary.textContent()).toMatch(AMOUNT);
	expect(await module.textContent()).not.toMatch(AMOUNT);
	await fixUpdateTime(module);
	await matchesReference(module, "privacy.png");
});

test("without a key: the node helper asks for one", async ({ page }) => {
	const module = instancesOf(page).noKey;
	await expect(module.locator(".t212-msg")).toHaveText(texts.NEEDS_KEY.replace("{file}", "/nonexistent/credentials"));
	await matchesReference(module, "no-key.png");
});

test("the config served to the browser holds no key", async ({ page }) => {
	const response = await page.request.get("/config/");
	expect(response.ok()).toBe(true);
	const served = await response.json();
	expect(served.modules.filter(({ module }) => module === "MMM-Trading212")).toHaveLength(5);
	// Built at run time, so that this file holds nothing that looks like a key.
	const planted = ["abcd1234".repeat(2), "Ab3-dEf_6h".repeat(3)];
	expect(keyShaped({ ...served, planted }), "a planted key is found").toEqual(["config.planted.0", "config.planted.1"]);
	expect(keyShaped(served), "places in the config that look like a key").toEqual([]);
});
