/**
 * The Trading 212 client. Every test injects a fake fetch and never waits,
 * so nothing here reaches the network. The key and secret are made up.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { inspect } = require("node:util");
const { ClientError, fetchAccount } = require("../lib/client.js");
const { ShapeError } = require("../lib/shape.js");
const { fakeFetch } = require("./fake-fetch.js");
const summary = require("./fixtures/summary.json");
const positions = require("./fixtures/positions.json");

const KEY = "made-up-key";
const SECRET = "made-up-secret";
const BASIC = Buffer.from(`${KEY}:${SECRET}`).toString("base64");
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);
const SUMMARY_PATH = "/api/v0/equity/account/summary";
const POSITIONS_PATH = "/api/v0/equity/positions";

/**
 * The fixture account's answer for a request.
 * @param {string} url The requested URL.
 * @returns {{status: number, body: any}} The answer.
 */
const accountAnswer = (url) => ({ status: 200, body: url.endsWith("/summary") ? summary : positions });

/**
 * Fetches the account with made-up credentials, a fixed clock and no waiting.
 * @param {object} options What to change, at least the fetch.
 * @returns {Promise<object>} The account.
 */
const account = (options) => fetchAccount({ key: KEY, secret: SECRET, environment: "live", now: () => NOW, wait: async () => {}, ...options });

/**
 * Fetches an account that must fail, and checks that nothing on the error
 * holds the key, the secret or the header.
 * @param {object} options As for `account`.
 * @returns {Promise<Error>} The error.
 */
async function failure (options) {
	const error = await account(options).then(() => assert.fail("the fetch must fail"), (caught) => caught);
	assert.ok(error instanceof ClientError || error instanceof ShapeError, inspect(error));
	// Every own property, hidden ones, the stack and the cause included.
	const everything = `${error.message} ${inspect(error, { showHidden: true, depth: null })} ${JSON.stringify(error)}`;
	for (const secret of [KEY, SECRET, BASIC]) assert.ok(!everything.includes(secret), "the error holds no secret");
	assert.equal(Object.hasOwn(error, "cause"), false);
	return error;
}

/**
 * The error for one answer to every request.
 * @param {number} status The answer's status.
 * @param {any} [body] The answer's body.
 * @param {object} [headers] The answer's headers.
 * @returns {Promise<Error>} The error.
 */
const failureFor = (status, body = "", headers = {}) => failure({ fetch: fakeFetch(() => ({ status, body, headers })) });

test("sends Basic auth to the live base URL", async () => {
	const fetch = fakeFetch(accountAnswer);
	const result = await account({ fetch });
	assert.deepEqual(result, { summary, positions, fetchedAt: NOW });
	assert.deepEqual(fetch.urls, [`https://live.trading212.com${SUMMARY_PATH}`, `https://live.trading212.com${POSITIONS_PATH}`]);
	for (const { init } of fetch.calls) {
		assert.equal(init.headers.Authorization, `Basic ${BASIC}`);
		assert.equal(init.method ?? "GET", "GET");
		assert.equal(init.redirect, "error");
		assert.ok(init.signal instanceof AbortSignal);
	}
});

test("uses the demo base URL for environment demo", async () => {
	const fetch = fakeFetch(accountAnswer);
	await account({ fetch, environment: "demo" });
	assert.deepEqual(fetch.urls, [`https://demo.trading212.com${SUMMARY_PATH}`, `https://demo.trading212.com${POSITIONS_PATH}`]);
});

test("refuses any other environment before sending anything", async () => {
	for (const environment of ["paper", "", undefined, "constructor"]) {
		const fetch = fakeFetch(accountAnswer);
		const error = await failure({ fetch, environment });
		assert.equal(error.code, "BAD_ENVIRONMENT");
		assert.match(error.message, /"live" or "demo"/);
		assert.equal(fetch.calls.length, 0);
	}
});

test("asks for the summary, waits 1 s, then asks for the positions", async () => {
	const events = [];
	const fetch = fakeFetch((url) => {
		events.push(url.split("/").at(-1));
		return accountAnswer(url);
	});
	let time = NOW;
	const wait = async (ms) => {
		events.push(ms);
		time += ms;
	};
	const { fetchedAt } = await account({ fetch, wait, now: () => time });
	assert.deepEqual(events, ["summary", 1000, "positions"]);
	assert.equal(fetchedAt, NOW + 1000);
});

test("uses the global fetch when none is given", async (t) => {
	const fetch = fakeFetch(accountAnswer);
	t.mock.method(globalThis, "fetch", fetch);
	await account({});
	assert.equal(fetch.calls.length, 2);
});

test("maps 401, 403 with scope, 429 with reset, 503 and a rejection", async () => {
	assert.equal((await failureFor(401)).code, "KEY_REJECTED");

	const scope = await failureFor(403, "Scope(portfolio) missing for API key");
	assert.equal(scope.code, "SCOPE_MISSING");
	assert.equal(scope.scope, "portfolio");

	const limited = await failureFor(429, "", { "x-ratelimit-reset": String(NOW / 1000 + 5) });
	assert.equal(limited.code, "RATE_LIMITED");
	assert.equal(limited.resetAt, NOW + 5000);

	for (const status of [408, 500, 503]) assert.equal((await failureFor(status)).code, "NETWORK", String(status));

	const rejected = await failure({ fetch: async () => {
		throw new TypeError("fetch failed", { cause: new Error(`with ${BASIC}`) });
	} });
	assert.equal(rejected.code, "NETWORK");
});

test("a 403 without a scope in it has a null scope", async () => {
	for (const body of ["", "Forbidden", { message: "no" }]) {
		const error = await failureFor(403, body);
		assert.equal(error.code, "SCOPE_MISSING");
		assert.equal(error.scope, null);
	}
});

test("a missing, unreadable or past reset time means a minute from now", async () => {
	const past = String(NOW / 1000 - 5);
	for (const headers of [{}, ...["", "soon", "Infinity", past].map((reset) => ({ "x-ratelimit-reset": reset }))]) {
		assert.equal((await failureFor(429, "", headers)).resetAt, NOW + 60000, JSON.stringify(headers));
	}
});

test("any other status is UNEXPECTED, with the status", async () => {
	for (const status of [304, 400, 404, 418]) {
		const error = await failureFor(status);
		assert.equal(error.code, "UNEXPECTED");
		assert.equal(error.status, status);
	}
});

test("a request that takes 20 s is given up as NETWORK", async (t) => {
	const controller = new AbortController();
	const timeout = t.mock.method(AbortSignal, "timeout", () => controller.signal);
	const fetch = (url, { signal }) => new Promise((resolve, reject) => {
		signal.addEventListener("abort", () => reject(signal.reason));
		controller.abort(new DOMException("timed out", "TimeoutError"));
	});
	assert.equal((await failure({ fetch })).code, "NETWORK");
	assert.deepEqual(timeout.mock.calls.map((call) => call.arguments), [[20000]]);
});

test("a connection lost while the answer is read is NETWORK", async () => {
	const fetch = async () => ({ status: 200, ok: true, headers: new Headers(), text: async () => {
		throw new TypeError("terminated");
	} });
	assert.equal((await failure({ fetch })).code, "NETWORK");
});

test("an answer that isn't JSON is BAD_SHAPE and isn't quoted", async () => {
	for (const body of ["", "<html>98765.43</html>"]) {
		const error = await failureFor(200, body);
		assert.equal(error.code, "BAD_SHAPE");
		assert.ok(!error.message.includes("98765"));
		assert.match(error.message, /summary answer can't be read/);
		assert.doesNotMatch(error.message, /changed/);
	}
});

test("a changed field is passed through as BAD_SHAPE", async () => {
	const { totalValue, ...withoutTotal } = summary;
	assert.equal(typeof totalValue, "number");
	const first = await failureFor(200, withoutTotal);
	assert.equal(first.code, "BAD_SHAPE");
	assert.equal(first.field, "totalValue");

	const second = await failure({ fetch: fakeFetch((url) => (url.endsWith("/summary") ? accountAnswer(url) : { status: 200, body: [{}] })) });
	assert.equal(second.code, "BAD_SHAPE");
	assert.equal(second.field, "[0].instrument");
});

test("a failed summary asks for nothing more, a failed positions call fails the whole", async () => {
	const fetch = fakeFetch(() => ({ status: 401, body: "" }));
	await failure({ fetch });
	assert.equal(fetch.calls.length, 1);

	const half = fakeFetch((url) => (url.endsWith("/summary") ? accountAnswer(url) : { status: 403, body: "Scope(portfolio) missing for API key" }));
	assert.equal((await failure({ fetch: half })).scope, "portfolio");
});

test("error objects do not contain the key or secret", async () => {
	// `failure` checks the whole error. Here the answers themselves hold them.
	const echo = `${KEY} ${SECRET} Basic ${BASIC}`;
	const codes = [];
	for (const status of [200, 401, 403, 404, 429, 503]) codes.push((await failureFor(status, echo, { "x-ratelimit-reset": echo })).code);
	codes.push((await failure({ fetch: async () => {
		throw Object.assign(new Error(echo), { code: echo, request: { headers: echo } });
	} })).code);
	assert.deepEqual(codes, ["BAD_SHAPE", "KEY_REJECTED", "SCOPE_MISSING", "UNEXPECTED", "RATE_LIMITED", "NETWORK", "NETWORK"]);
});
