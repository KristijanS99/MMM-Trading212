/**
 * A guard against committing a real Trading 212 API key or secret. GitHub's
 * secret scanning has no pattern for them, so this test looks for them itself.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");

/*
 * The rule, in three forms (any case):
 * - a key name (`T212_API_KEY`, `T212_API_SECRET`, `apiKey`, `apiSecret`),
 *   an optional closing quote, `:` or `=`, optional spaces or tabs and an
 *   opening quote, then a value of letters, digits and `_-+/` that holds 12
 *   or more letters and digits in a row, at least one of them a digit;
 * - the same names, then 30 or more of letters, digits and `_-+/` in a row, at
 *   least one of them a digit, however short the runs between the signs are;
 * - `Authorization`, then `Basic ` and 20 or more base64 characters.
 *
 * Spaces never include a line break, so an empty `T212_API_KEY=` does not read
 * the next line. Placeholders pass because they are empty, start with `$` or
 * `…`, hold no digit, or are shorter than 30 characters with a sign that
 * breaks the run (`your-api-key`, `test-key-123`). From 30 characters on,
 * signs don't help: a placeholder with a digit is flagged. A run starting with
 * `trading212` or `t212` passes the first form: the module's own name has
 * digits, so its identifiers would look like keys.
 */
const KEY_NEXT_TO_NAME = /(?:T212_API_KEY|T212_API_SECRET|apiKey|apiSecret)["'`]?[ \t]*[:=][ \t]*["'`]?[\w+/-]*?(?<![A-Za-z0-9])(?!trading212|t212)(?=[A-Za-z]*\d)[A-Za-z0-9]{12,}/i;
const LONG_VALUE_NEXT_TO_NAME = /(?:T212_API_KEY|T212_API_SECRET|apiKey|apiSecret)["'`]?[ \t]*[:=][ \t]*["'`]?(?=[\w+/-]*\d)[\w+/-]{30,}/i;
const BASIC_AUTH = /Authorization["'`]?[ \t]*[:=,][ \t]*["'`]?Basic[ \t]+[A-Za-z0-9+/]{20,}/i;

/**
 * Whether a text holds a key-shaped value next to a key's name.
 * @param {string} text The text to search.
 * @returns {boolean} True when it looks like a key was committed.
 */
const holdsKey = (text) => KEY_NEXT_TO_NAME.test(text) || LONG_VALUE_NEXT_TO_NAME.test(text) || BASIC_AUTH.test(text);

// Planted secrets are built at run time, so this file itself stays clean.
const keyLike = "abcd1234efgh5678";
const secretLike = `x_9-${"Ab3dEf6hIj".repeat(4)}`;
const brokenUp = "Ab3-dEf_6h".repeat(3);
const basicLike = Buffer.from(`${keyLike}:${secretLike}`).toString("base64");

test("a key-shaped value next to a key's name is found", () => {
	for (const text of [
		`T212_API_SECRET=${keyLike}`,
		`T212_API_KEY=${keyLike}`,
		`export T212_API_KEY="${keyLike}"`,
		`T212_API_SECRET: '${secretLike}'`,
		`-e T212_API_SECRET=${secretLike}`,
		`apiKey: "${keyLike}",`,
		`"apiSecret": "${secretLike}"`,
		`const apiSecret = \`${keyLike}\`;`,
		`APIKEY=${keyLike}`,
		`T212_API_SECRET=${brokenUp}`,
		`"apiSecret": "${brokenUp}"`,
		`Authorization: Basic ${basicLike}`,
		`"Authorization": "Basic ${basicLike}"`,
		`headers.set("Authorization", "Basic ${basicLike}")`,
		`-H 'authorization: basic ${basicLike}'`
	]) {
		assert.equal(holdsKey(text), true, text);
	}
});

test("placeholders and mentions pass", () => {
	for (const text of [
		"apiKey: \"your-api-key\",",
		"apiSecret: \"your-trading212-secret\"",
		"apiKey: \"…\"",
		"apiKey: \"\",",
		"T212_API_KEY=",
		`T212_API_KEY=\n${keyLike}`,
		"T212_API_KEY: ${{ secrets.T212_API_KEY }}",
		"T212_API_SECRET=${SECRET}",
		"T212_API_KEY=YOURTRADINGAPIKEY",
		"apiKey: \"test-key-123\"",
		`apiKey=${brokenUp.slice(1)}`,
		`apiKey: "${"your-secret-goes-here-".repeat(2)}"`,
		"apiKey: process.env.T212_API_KEY,",
		"apiSecret: secretFromCredentials",
		"apiKey: trading212ApiKey",
		"set T212_API_KEY and T212_API_SECRET (see the README)",
		"apiKey?: string, apiSecret?: string",
		"Authorization: Basic base64(key:secret)",
		"Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString(\"base64\")}`",
		`uses: actions/checkout@${"0123456789abcdef".repeat(3).slice(0, 40)} # v7`
	]) {
		assert.equal(holdsKey(text), false, text);
	}
});

test("no tracked file holds a key", () => {
	const root = path.join(__dirname, "..");
	const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
	assert.ok(files.length > 0, "git ls-files listed no files");
	// A tracked file deleted in the working tree has nothing to read. Only
	// names are reported, never the matching text.
	const offenders = files
		.map((file) => path.join(root, file))
		.filter((file) => existsSync(file) && holdsKey(readFileSync(file, "latin1")))
		.map((file) => path.relative(root, file));
	assert.deepEqual(offenders, [], `These files look like they hold an API key or secret: ${offenders.join(", ")}`);
});
