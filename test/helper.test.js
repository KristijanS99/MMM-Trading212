/**
 * The node helper, with stubs for MagicMirror²'s `node_helper` and `logger`.
 * Every test sets all of the helper's deps: a temporary home, an empty
 * environment, a fixed clock, a fake fetch and no waiting. So none can reach
 * the real credentials file or the network. The keys are made up. After every
 * test, all that was sent and logged is searched for them.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const Module = require("node:module");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { inspect } = require("node:util");
const { figures } = require("../lib/t212-core.js");
const { checkPositions, checkSummary } = require("../lib/shape.js");
const { SAMPLE_POSITIONS, SAMPLE_SUMMARY } = require("../lib/sample.js");
const { fakeFetch } = require("./fake-fetch.js");
const summary = require("./fixtures/summary.json");
const positions = require("./fixtures/positions.json");

let logged = [];
const log = (level) => (...args) => logged.push({ level, text: args.map((arg) => (typeof arg === "string" ? arg : inspect(arg))).join(" ") });
const STUBS = {
	node_helper: { create: (definition) => definition },
	logger: { log: log("log"), info: log("info"), warn: log("warn"), error: log("error") }
};
const load = Module._load;
Module._load = (request, ...rest) => STUBS[request] ?? load(request, ...rest);
const definition = require("../node_helper.js");
Module._load = load;

const KEY = "made-up-key";
const SECRET = "made-up-secret";
const OTHER_KEY = "another-made-up-key";
const OTHER_SECRET = "corrected-made-up-secret";
const PRIVATE = [KEY, SECRET, OTHER_KEY, OTHER_SECRET].concat([KEY, OTHER_KEY].flatMap((key) =>
	[SECRET, OTHER_SECRET].map((secret) => Buffer.from(`${key}:${secret}`).toString("base64"))));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);
const FILE = "~/keys/credentials";
const ACCOUNT_ID = createHash("sha256").update(`live:${summary.id}`).digest("hex").slice(0, 16);
const SNAPSHOTS = `snapshots-${ACCOUNT_ID}.json`;

const accountAnswer = (url) => ({ status: 200, body: url.endsWith("/summary") ? summary : positions });
const failing = (status, body = "", headers = {}) => () => ({ status, body, headers });
const unreachable = () => { throw new TypeError(`fetch failed for ${KEY}`); };

/**
 * A started helper in a temporary directory, with a credentials file.
 * @param {object} t The test's context.
 * @param {{root?: string, now?: number}} [options] The directory of an earlier helper, for a restart, and the time.
 * @returns {object} The helper's surroundings: `answer` and `now` can be changed, `ask` sends requests.
 */
function mirror (t, { root, now = NOW } = {}) {
	const own = !root;
	root ??= mkdtempSync(path.join(tmpdir(), "t212-helper-"));
	const world = { root, now, answer: accountAnswer, sent: [], home: path.join(root, "home"), module: path.join(root, "module") };
	world.fetch = fakeFetch((url, init) => world.answer(url, init));
	world.writeCredentials = (text) => writeFileSync(path.join(world.home, "keys", "credentials"), text);
	if (own) {
		mkdirSync(path.join(world.home, "keys"), { recursive: true });
		mkdirSync(world.module);
		world.writeCredentials(`${KEY}\n${SECRET}\n`);
		logged = [];
	}
	const helper = Object.assign(Object.create(definition), {
		name: "MMM-Trading212",
		path: world.module,
		deps: { home: world.home, env: {}, now: () => world.now, fetch: world.fetch, wait: async () => {} },
		sendSocketNotification: (notification, payload) => world.sent.push({ notification, payload })
	});
	helper.start();
	world.helper = helper;
	world.saved = () => Promise.all([...helper.stores.values()].map(({ saving }) => saving));
	// Each request is a module instance's, sent at the same moment.
	world.ask = async (...requests) => {
		const before = world.sent.length;
		await Promise.all(requests.map((request, i) => helper.socketNotificationReceived("T212_REQUEST", {
			identifier: `module_${i}`, credentialsFile: FILE, environment: "live", snapshotDir: "", sampleData: false, sampleState: "live", timeZone: "UTC", configKeys: [], ...request
		})));
		await world.saved();
		return world.sent.slice(before).map(({ notification, payload }) => {
			assert.equal(notification, "T212_DATA");
			// As the browser gets it.
			return JSON.parse(JSON.stringify(payload));
		});
	};
	world.problems = () => logged.filter(({ level }) => level === "warn" || level === "error").map(({ text }) => text);
	world.pointsIn = (dir) => JSON.parse(readFileSync(path.join(dir, SNAPSHOTS), "utf8")).points;
	t.after(async () => {
		await world.saved();
		if (own) rmSync(root, { recursive: true, force: true });
		assertNothingPrivate(world);
	});
	return world;
}

/** Checks that nothing sent or logged holds a key, a secret or a header. */
function assertNothingPrivate ({ sent }) {
	const everything = JSON.stringify(sent) + inspect(sent, { depth: null, maxStringLength: null, maxArrayLength: null }) + JSON.stringify(logged);
	for (const text of PRIVATE) assert.ok(!everything.includes(text), "nothing sent or logged holds a secret");
}

test("a request gets the account's figures", async (t) => {
	const world = mirror(t);
	const [reply] = await world.ask({ identifier: "module_7" });
	assert.deepEqual(reply, {
		identifier: "module_7",
		state: "live",
		data: { figures: figures(summary, positions), today: null, lines: {}, fetchedAt: NOW }
	});
	assert.deepEqual(world.problems(), []);
});

test("other notifications are ignored", async (t) => {
	const world = mirror(t);
	await world.helper.socketNotificationReceived("SOMETHING_ELSE", {});
	assert.deepEqual(world.sent, []);
});

test("key in config gives KEY_IN_CONFIG and no request", async (t) => {
	const world = mirror(t);
	for (const sampleData of [false, true]) {
		const [reply] = await world.ask({ configKeys: ["apiKey", "apiSecret"], sampleData });
		assert.deepEqual(reply, { identifier: "module_0", state: "error", message: { key: "KEY_IN_CONFIG", values: { names: "apiKey, apiSecret" } } });
	}
	assert.equal(world.fetch.calls.length, 0);
	assert.equal(world.problems().length, 1);
	assert.match(world.problems()[0], /apiKey, apiSecret/);
});

test("only the known names in configKeys count", async (t) => {
	const world = mirror(t);
	const [reply] = await world.ask({ configKeys: ["planted\nname", "key", 7, null, "apiKey", "apiKey"] });
	assert.deepEqual(reply.message, { key: "KEY_IN_CONFIG", values: { names: "apiKey, key" } });
	assert.match(world.problems()[0], /\(found: apiKey, key\)$/);
	for (const configKeys of [["planted"], "apiKey", { length: 1, 0: "apiKey" }, 5, null]) {
		assert.equal((await world.ask({ configKeys }))[0].state, "live", JSON.stringify(configKeys));
	}
});

test("two instances with one key share one fetch", async (t) => {
	const world = mirror(t);
	const replies = await world.ask({}, {});
	assert.deepEqual(replies.map(({ identifier, state }) => [identifier, state]), [["module_0", "live"], ["module_1", "live"]]);
	assert.equal(world.fetch.calls.length, 2, "one summary and one positions");
	assert.equal(world.pointsIn(path.join(world.module, "data")).length, 1);

	world.now += 29 * SECOND;
	const [late] = await world.ask({});
	assert.equal(late.state, "live");
	assert.equal(late.data.fetchedAt, NOW);
	assert.equal(world.fetch.calls.length, 2, "an answer from less than 30 s ago is reused");
	assert.equal(world.pointsIn(path.join(world.module, "data")).length, 1);

	world.now += SECOND;
	const [next] = await world.ask({});
	assert.equal(next.data.fetchedAt, world.now);
	assert.equal(world.fetch.calls.length, 4);
});

test("pages whose timers run apart share one fetch per update interval", async (t) => {
	const world = mirror(t);
	const request = { updateInterval: 5 * MINUTE };
	const fetches = [];
	for (let update = 0; update < 4; update++) {
		world.now = NOW + update * 5 * MINUTE;
		await world.ask(request);
		world.now += 48 * SECOND;
		const [other] = await world.ask(request);
		assert.equal(other.data.fetchedAt, NOW + update * 5 * MINUTE);
		fetches.push(world.fetch.calls.length / 2);
	}
	assert.deepEqual(fetches, [1, 2, 3, 4]);
});

test("a page that updates more often gets figures as new as it asks for", async (t) => {
	const world = mirror(t);
	await world.ask({ updateInterval: HOUR });
	world.now += MINUTE;
	assert.equal((await world.ask({ updateInterval: MINUTE }))[0].data.fetchedAt, world.now);
});

test("the first update after midnight fetches", async (t) => {
	// 23:59 and 00:01 in Prague.
	const world = mirror(t, { now: Date.UTC(2026, 11, 22, 22, 59) });
	const request = { updateInterval: 5 * MINUTE, timeZone: "Europe/Prague" };
	await world.ask(request);
	world.now += 2 * MINUTE;
	const [reply] = await world.ask(request);
	assert.equal(reply.data.fetchedAt, world.now);
	assert.equal(reply.data.today.pct, 0);
});

test("figures from seconds before midnight aren't shared after it, but a failure is", async (t) => {
	const world = mirror(t, { now: Date.UTC(2026, 11, 22, 23, 59, 50) });
	await world.ask({});
	world.now += 20 * SECOND;
	const [reply] = await world.ask({});
	assert.equal(reply.data.fetchedAt, world.now);

	world.now = Date.UTC(2026, 11, 23, 23, 59, 50);
	world.answer = unreachable;
	await world.ask({});
	const before = world.fetch.calls.length;
	world.now += 20 * SECOND;
	await world.ask({});
	assert.equal(world.fetch.calls.length, before);
});

test("a failure is shared for 30 s, whatever the update interval", async (t) => {
	const world = mirror(t);
	const request = { updateInterval: HOUR };
	await world.ask(request);
	world.now += HOUR;
	world.answer = unreachable;
	assert.equal((await world.ask(request))[0].state, "connection-lost");
	world.now += 30 * SECOND;
	world.answer = accountAnswer;
	const [reply] = await world.ask(request);
	assert.equal(reply.state, "live");
	assert.equal(reply.data.fetchedAt, world.now);
});

test("an unusable update interval shares for 30 s", async (t) => {
	const world = mirror(t);
	for (const updateInterval of ["300000", null, -1, {}]) {
		const before = world.fetch.calls.length;
		await world.ask({ updateInterval });
		world.now += 30 * SECOND;
		assert.equal(world.fetch.calls.length, before + 2, JSON.stringify(updateInterval));
	}
});

test("a failed fetch answers every waiting instance and is shared for 30 s", async (t) => {
	const world = mirror(t);
	world.answer = unreachable;
	const replies = await world.ask({}, {});
	assert.deepEqual(replies, [{ identifier: "module_0", state: "offline" }, { identifier: "module_1", state: "offline" }]);
	world.now += 29 * SECOND;
	await world.ask({});
	assert.equal(world.fetch.calls.length, 1);
	world.now += SECOND;
	await world.ask({});
	assert.equal(world.fetch.calls.length, 2);
	assert.equal(world.problems().length, 1);
});

test("live and demo, and two keys, are separate accounts", async (t) => {
	const world = mirror(t);
	writeFileSync(path.join(world.home, "keys", "second"), `${OTHER_KEY}\n${SECRET}\n`);
	await world.ask({}, { environment: "demo" }, { credentialsFile: "~/keys/second" });
	assert.equal(world.fetch.calls.length, 6);
	assert.equal(readdirSync(path.join(world.module, "data")).length, 2, "both keys are of one live account");
});

test("connection lost keeps the last data", async (t) => {
	const world = mirror(t);
	const [{ data }] = await world.ask({});
	world.now += 5 * MINUTE;
	world.answer = failing(503);
	const [reply] = await world.ask({});
	assert.equal(reply.state, "connection-lost");
	assert.equal(reply.data.fetchedAt, NOW);
	assert.deepEqual(reply.data.figures, data.figures);
	assert.equal(world.pointsIn(path.join(world.module, "data")).length, 1, "old data is not recorded again");
});

test("rate limited keeps last data and waits for reset", async (t) => {
	const world = mirror(t);
	await world.ask({});
	world.now += 5 * MINUTE;
	const reset = world.now + 10 * MINUTE;
	world.answer = failing(429, "", { "x-ratelimit-reset": String(reset / 1000) });
	const message = { key: "RATE_LIMITED", values: {} };
	const [limited] = await world.ask({});
	assert.equal(limited.state, "stale");
	assert.equal(limited.data.fetchedAt, NOW);
	assert.deepEqual(limited.message, message);

	world.answer = accountAnswer;
	const calls = world.fetch.calls.length;
	world.now = reset - 1;
	const [waiting] = await world.ask({});
	assert.equal(waiting.state, "stale");
	assert.deepEqual(waiting.message, message);
	assert.equal(world.fetch.calls.length, calls, "no request before the reset");

	world.now = reset;
	const [back] = await world.ask({});
	assert.equal(back.state, "live");
	assert.equal(back.message, undefined);
	assert.equal(world.problems().length, 1);
});

test("rate limited without data is an error", async (t) => {
	const world = mirror(t);
	world.answer = failing(429);
	const [reply] = await world.ask({});
	assert.deepEqual(reply, { identifier: "module_0", state: "error", message: { key: "RATE_LIMITED", values: {} } });
});

test("a rate limit is waited out for an hour at most", async (t) => {
	const world = mirror(t);
	world.answer = failing(429, "", { "x-ratelimit-reset": String((NOW + 1000 * HOUR) / 1000) });
	await world.ask({});
	world.answer = accountAnswer;
	world.now = NOW + HOUR - 1;
	assert.equal((await world.ask({}))[0].state, "error");
	world.now = NOW + HOUR;
	assert.equal((await world.ask({}))[0].state, "live");
});

test("a clock set back doesn't prolong a wait", async (t) => {
	const world = mirror(t);
	world.answer = failing(429);
	await world.ask({});
	world.answer = accountAnswer;
	world.now -= 24 * HOUR;
	assert.equal((await world.ask({}))[0].state, "live");
});

test("401 maps to KEY_REJECTED and the log line holds no key", async (t) => {
	const world = mirror(t);
	await world.ask({});
	world.now += 5 * MINUTE;
	world.answer = failing(401, `bad key ${KEY}`);
	const [reply] = await world.ask({});
	assert.deepEqual(reply, { identifier: "module_0", state: "error", message: { key: "KEY_REJECTED", values: {} } }, "no data, although there was some");
	assert.equal(world.problems().length, 1);
	assert.match(world.problems()[0], /^MMM-Trading212: .*rejected the key/);
	assertNothingPrivate(world);
});

test("a fixed credentials file is picked up at the next update after KEY_REJECTED", async (t) => {
	for (const fixed of [`${OTHER_KEY}\n${OTHER_SECRET}\n`, `${KEY}\n${OTHER_SECRET}\n`]) {
		const world = mirror(t);
		const good = Buffer.from(fixed.trim().replace("\n", ":")).toString("base64");
		world.answer = (url, { headers }) => (headers.Authorization === `Basic ${good}` ? accountAnswer(url) : { status: 401, body: "" });
		assert.equal((await world.ask({}))[0].message.key, "KEY_REJECTED");
		world.writeCredentials(fixed);
		// Within the 30 s that a failure is shared for.
		world.now += SECOND;
		assert.equal((await world.ask({}))[0].state, "live");
		// The next pass starts a new log.
		assertNothingPrivate(world);
	}
});

test("an old secret's answer doesn't end a rate limit met meanwhile", async (t) => {
	const world = mirror(t);
	const old = Buffer.from(`${KEY}:${SECRET}`).toString("base64");
	const reset = NOW + 10 * MINUTE;
	const limited = { status: 429, body: "", headers: { "x-ratelimit-reset": String(reset / 1000) } };
	world.answer = (url, { headers }) => (headers.Authorization === `Basic ${old}` ? accountAnswer(url) : limited);
	let finishOld;
	world.helper.deps.wait = () => new Promise((resolve) => { finishOld = resolve; });
	const first = world.ask({ identifier: "old" });
	while (!finishOld) await new Promise(setImmediate);
	world.writeCredentials(`${KEY}\n${OTHER_SECRET}\n`);
	assert.equal((await world.ask({ identifier: "new" }))[0].message.key, "RATE_LIMITED");
	finishOld();
	await first;

	const calls = world.fetch.calls.length;
	world.now = reset - 1;
	await world.ask({});
	assert.equal(world.fetch.calls.length, calls, "no request before the reset");
	world.now = reset;
	await world.ask({});
	assert.ok(world.fetch.calls.length > calls);
});

test("a wrong secret beside a right one is logged once", async (t) => {
	const world = mirror(t);
	writeFileSync(path.join(world.home, "keys", "wrong"), `${KEY}\n${OTHER_SECRET}\n`);
	const good = Buffer.from(`${KEY}:${SECRET}`).toString("base64");
	world.answer = (url, { headers }) => (headers.Authorization === `Basic ${good}` ? accountAnswer(url) : { status: 401, body: "" });
	for (let i = 0; i < 3; i++) {
		assert.equal((await world.ask({}))[0].state, "live");
		assert.equal((await world.ask({ credentialsFile: "~/keys/wrong" }))[0].message.key, "KEY_REJECTED");
		world.now += 5 * MINUTE;
	}
	assert.equal(world.problems().length, 1);
	const everything = JSON.stringify([logged, world.sent]);
	for (const secret of [SECRET, OTHER_SECRET]) {
		assert.ok(!everything.includes(createHash("sha256").update(secret).digest("hex").slice(0, 8)), "nor a secret's hash");
	}
});

test("two keys of one account record each answer once", async (t) => {
	const world = mirror(t);
	const second = { credentialsFile: "~/keys/second" };
	writeFileSync(path.join(world.home, "keys", "second"), `${OTHER_KEY}\n${SECRET}\n`);
	await world.ask({});
	const [entry] = world.helper.stores.values();
	const { record } = entry.store;
	const recorded = [];
	entry.store.record = (what, at) => {
		recorded.push(at);
		record(what, at);
	};
	world.now += 10 * SECOND;
	await world.ask(second);
	world.now += 10 * SECOND;
	for (let i = 0; i < 2; i++) await world.ask({}, second);
	assert.equal(world.helper.stores.size, 1);
	assert.deepEqual(recorded, [NOW + 10 * SECOND]);
});

test("a secret fixed during a fetch doesn't wait for the old one's answer", async (t) => {
	const world = mirror(t);
	const good = Buffer.from(`${KEY}:${OTHER_SECRET}`).toString("base64");
	world.answer = (url, { headers }) => (headers.Authorization === `Basic ${good}` ? accountAnswer(url) : { status: 401, body: "" });
	const first = world.ask({ identifier: "old" });
	world.writeCredentials(`${KEY}\n${OTHER_SECRET}\n`);
	await Promise.all([first, world.ask({ identifier: "new" })]);
	const states = Object.fromEntries(world.sent.map(({ payload }) => [payload.identifier, payload.state]));
	assert.deepEqual(states, { old: "error", new: "live" });
});

test("a missing scope is named", async (t) => {
	const world = mirror(t);
	world.answer = failing(403, "Scope(portfolio) missing for API key");
	assert.deepEqual((await world.ask({}))[0].message, { key: "SCOPE_MISSING", values: { scope: "portfolio" } });
	world.now += MINUTE;
	world.answer = failing(403);
	const [reply] = await world.ask({});
	assert.equal(reply.state, "error");
	assert.deepEqual(reply.message, { key: "SCOPE_MISSING", values: { scope: "account, portfolio" } });
});

test("credentials problems name the file as configured, also after data", async (t) => {
	const world = mirror(t);
	await world.ask({});
	const calls = world.fetch.calls.length;
	mkdirSync(path.join(world.home, "keys", "folder"));
	const cases = [
		["~/keys/nothing", "NEEDS_KEY"],
		["~/keys/folder", "UNREADABLE"],
		[FILE, "NO_SECRET"]
	];
	world.writeCredentials(`${KEY}\n`);
	for (const [credentialsFile, key] of cases) {
		const [reply] = await world.ask({ credentialsFile });
		assert.deepEqual(reply, { identifier: "module_0", state: "error", message: { key, values: { file: credentialsFile } } });
	}
	await world.ask({ credentialsFile: FILE });
	assert.equal(world.fetch.calls.length, calls);
	assert.equal(world.problems().length, 3, "each is logged once");
});

test("without a credentialsFile the default path is used", async (t) => {
	const world = mirror(t);
	const [reply] = await world.ask({ credentialsFile: "" });
	assert.deepEqual(reply.message, { key: "NEEDS_KEY", values: { file: "~/.config/trading212/credentials" } });
	const folder = path.join(world.home, ".config", "trading212");
	mkdirSync(folder, { recursive: true });
	writeFileSync(path.join(folder, "credentials"), `${KEY}\n${SECRET}\n`);
	assert.equal((await world.ask({ credentialsFile: undefined }))[0].state, "live");
});

test("the environment's key is used when there is no file", async (t) => {
	const world = mirror(t);
	Object.assign(world.helper.deps.env, { T212_API_KEY: KEY, T212_API_SECRET: SECRET });
	assert.equal((await world.ask({ credentialsFile: "~/keys/nothing" }))[0].state, "live");
});

test("an answer of another shape is NOT_AVAILABLE, and the log names the field", async (t) => {
	const world = mirror(t);
	const changed = (url) => (url.endsWith("/summary") ? { status: 200, body: { ...summary, totalValue: "a lot" } } : accountAnswer(url));
	const message = { key: "NOT_AVAILABLE", values: {} };
	world.answer = changed;
	assert.deepEqual((await world.ask({}))[0], { identifier: "module_0", state: "error", message });
	assert.match(world.problems()[0], /totalValue/);

	world.now += MINUTE;
	world.answer = accountAnswer;
	await world.ask({});
	const fetchedAt = world.now;
	for (const answer of [changed, failing(404)]) {
		world.now += MINUTE;
		world.answer = answer;
		const [reply] = await world.ask({});
		assert.equal(reply.state, "stale");
		assert.equal(reply.data.fetchedAt, fetchedAt);
		assert.deepEqual(reply.message, message);
	}
});

test("an unknown environment is NOT_AVAILABLE without a request", async (t) => {
	const world = mirror(t);
	const [reply] = await world.ask({ environment: "paper" });
	assert.deepEqual(reply, { identifier: "module_0", state: "error", message: { key: "NOT_AVAILABLE", values: {} } });
	assert.equal(world.fetch.calls.length, 0);
	assert.match(world.problems()[0], /"live" or "demo"/);
});

test("a problem is logged once, and again when it comes back after a success", async (t) => {
	const world = mirror(t);
	const update = async (answer) => {
		world.answer = answer;
		world.now += 5 * MINUTE;
		await world.ask({}, {});
	};
	await update(unreachable);
	await update(unreachable);
	assert.equal(world.problems().length, 1);
	await update(accountAnswer);
	await update(unreachable);
	assert.equal(world.problems().length, 2);

	world.writeCredentials("");
	await update(accountAnswer);
	await update(accountAnswer);
	assert.equal(world.problems().length, 3);
	world.writeCredentials(`${KEY}\n${SECRET}\n`);
	await update(accountAnswer);
	world.writeCredentials("");
	await update(accountAnswer);
	assert.equal(world.problems().length, 4);
});

test("an unexpected exception is NOT_AVAILABLE, logged once without its message", async (t) => {
	const world = mirror(t);
	const message = { key: "NOT_AVAILABLE", values: {} };
	// During a fetch, and outside one.
	for (const name of ["wait", "now"]) {
		const whole = world.helper.deps[name];
		world.helper.deps[name] = () => { throw new Error(`broken by ${SECRET}`); };
		for (let i = 0; i < 2; i++) {
			assert.deepEqual((await world.ask({}))[0], { identifier: "module_0", state: "error", message });
			world.now += MINUTE;
		}
		world.helper.deps[name] = whole;
	}
	assert.equal(world.problems().length, 2);
	assert.ok(world.problems().every((text) => !text.includes("broken by")));
	assert.equal((await world.ask({}))[0].state, "live");
});

test("a malformed request is answered, and a failing socket doesn't crash", async (t) => {
	const world = mirror(t);
	await world.helper.socketNotificationReceived("T212_REQUEST", null);
	assert.equal(world.sent[0].payload.state, "error");
	world.helper.sendSocketNotification = () => { throw new Error(`socket closed, ${KEY}`); };
	await world.helper.socketNotificationReceived("T212_REQUEST", { sampleData: true });
	assert.match(world.problems().at(-1), /could not be sent/);
});

test("a request with fields of another type or length is answered", async (t) => {
	const world = mirror(t);
	const long = "x".repeat(100000);
	// An object that can't become a string, which JSON can bring.
	const odd = [5, true, ["live"], { toString: 1, valueOf: 1 }, long];
	const { identifier } = (await world.ask({}))[0];
	for (const value of odd) {
		for (const field of ["credentialsFile", "snapshotDir", "environment"]) {
			const [reply] = await world.ask({ [field]: value });
			assert.deepEqual(reply, { identifier, state: "error", message: { key: "NOT_AVAILABLE", values: {} } }, field);
		}
		for (const field of ["timeZone", "sampleState", "configKeys"]) {
			assert.equal((await world.ask({ [field]: value }))[0].state, "live", field);
		}
		assert.equal((await world.ask({ identifier: value }))[0].state, "live");
		await world.helper.socketNotificationReceived("T212_REQUEST", value);
	}
	assert.ok(world.problems().some((text) => /credentialsFile must be a text/.test(text)));
	assert.ok(world.problems().some((text) => /snapshotDir must be a text/.test(text)));
	assert.ok(logged.every(({ text }) => text.length < 1000), "no log line holds the long text");
	assert.ok(world.sent.every(({ payload }) => JSON.stringify(payload).length < 50000), "nor does an answer");
});

test("a path can't forge a log line", async (t) => {
	const world = mirror(t);
	const forged = "\r\n[ERROR] forged\u001b[2J\u0085\u2028line";
	await world.ask({ credentialsFile: `~/keys/nothing${forged}` });
	await world.ask({ credentialsFile: `~/keys${forged}\0` });
	const blocked = path.join(world.root, "a-file");
	writeFileSync(blocked, "");
	await world.ask({ snapshotDir: `${blocked}/${forged}` });
	const corrupt = path.join(world.root, `corrupt${forged}`);
	mkdirSync(corrupt);
	writeFileSync(path.join(corrupt, SNAPSHOTS), "{");
	await world.ask({ snapshotDir: corrupt });
	assert.equal(world.problems().length, 4);
	for (const text of world.problems()) {
		assert.match(text, /^MMM-Trading212: .*forged/);
		assert.doesNotMatch(text, /[\p{Cc}\u2028\u2029]/u);
	}
});

test("the memory of what was logged is limited, and drops the oldest", async (t) => {
	const world = mirror(t);
	const ask = (i) => world.ask({ credentialsFile: `~/keys/nothing-${i}` });
	for (let i = 0; i < 1000; i++) await ask(i);
	assert.ok(world.helper.reported.size <= 500, `${world.helper.reported.size} entries`);
	assert.equal(world.problems().length, 1000);
	await ask(999);
	assert.equal(world.problems().length, 1000, "the newest is still known");
	await ask(0);
	assert.equal(world.problems().length, 1001, "the oldest is not");
});

test("today and the lines come from the snapshots after a restart", async (t) => {
	const before = mirror(t, { now: NOW - 11 * HOUR });
	await before.ask({});
	const world = mirror(t, { root: before.root });
	world.answer = (url) => (url.endsWith("/summary") ? { status: 200, body: { ...summary, totalValue: summary.totalValue * 1.1 } } : accountAnswer(url));
	const [first] = await world.ask({});
	assert.ok(Math.abs(first.data.today.pct - 0.1) < 1e-9);
	assert.deepEqual(first.data.lines.AAPL_US_EQ, [{ t: NOW - 11 * HOUR, v: 225.5, currency: "USD" }, { t: NOW, v: 225.5, currency: "USD" }]);
	assert.equal(Object.keys(first.data.lines).length, positions.length);
	world.now += 5 * MINUTE;
	const [second] = await world.ask({});
	assert.deepEqual(second.data.today, first.data.today);
});

test("no change today when the connection was lost before midnight", async (t) => {
	// Sunday 23:50, Monday 10:00 and Tuesday 08:00 in Prague.
	const world = mirror(t, { now: Date.UTC(2026, 11, 20, 22, 50) });
	const request = { timeZone: "Europe/Prague" };
	await world.ask(request);
	world.now = Date.UTC(2026, 11, 21, 9, 0);
	world.answer = (url) => (url.endsWith("/summary") ? { status: 200, body: { ...summary, totalValue: summary.totalValue * 1.05 } } : accountAnswer(url));
	const [monday] = await world.ask(request);
	assert.ok(Math.abs(monday.data.today.pct - 0.05) < 1e-9);

	world.answer = unreachable;
	world.now = Date.UTC(2026, 11, 21, 22, 59);
	const [late] = await world.ask(request);
	assert.equal(late.state, "connection-lost");
	assert.deepEqual(late.data.today, monday.data.today, "still Monday");
	world.now = Date.UTC(2026, 11, 22, 7, 0);
	const [tuesday] = await world.ask(request);
	assert.equal(tuesday.state, "connection-lost");
	assert.deepEqual(tuesday.data.figures, monday.data.figures);
	assert.equal(tuesday.data.today, null);
});

test("no change today after the account's currency changed", async (t) => {
	const world = mirror(t, { now: NOW - 11 * HOUR });
	await world.ask({});
	world.now = NOW;
	world.answer = (url) => (url.endsWith("/summary") ? { status: 200, body: { ...summary, currency: "CZK", totalValue: summary.totalValue * 20 } } : accountAnswer(url));
	assert.equal((await world.ask({}))[0].data.today, null);
	assert.deepEqual(world.pointsIn(path.join(world.module, "data")).map(({ currency }) => currency), [summary.currency, "CZK"]);
});

test("the first instance's time zone counts for a shared store", async (t) => {
	// 23:00 on the 21st in UTC is already the 22nd in Prague.
	const world = mirror(t, { now: NOW - 11 * HOUR });
	await world.ask({ timeZone: "Europe/Prague" });
	world.now = NOW;
	const replies = await world.ask({ timeZone: "UTC" }, { timeZone: "Europe/Prague" });
	assert.deepEqual(replies.map(({ data }) => data.today), [null, null]);
	assert.equal(world.helper.stores.size, 1);
});

test("a ticker named __proto__ keeps its line", async (t) => {
	const world = mirror(t);
	const odd = positions.map((position, i) => (i ? position : { ...position, instrument: { ...position.instrument, ticker: "__proto__" } }));
	world.answer = (url) => (url.endsWith("/summary") ? accountAnswer(url) : { status: 200, body: odd });
	await world.ask({});
	world.now += 5 * MINUTE;
	const [{ data }] = await world.ask({});
	assert.ok(Object.hasOwn(data.lines, "__proto__"));
	assert.equal(Object.getOwnPropertyDescriptor(data.lines, "__proto__").value.length, 2);
});

test("snapshotDir can be in the home folder, relative or absolute, each with one point per fetch", async (t) => {
	const world = mirror(t);
	const absolute = path.join(world.root, "elsewhere");
	const requests = ["", "~/history", "history", "./history/", absolute].map((snapshotDir) => ({ snapshotDir }));
	const replies = await world.ask(...requests);
	assert.ok(replies.every(({ state }) => state === "live"));
	assert.equal(world.fetch.calls.length, 2);
	assert.equal(world.helper.stores.size, 4);
	for (const dir of [path.join(world.module, "data"), path.join(world.home, "history"), path.join(world.module, "history"), absolute]) {
		assert.deepEqual(readdirSync(dir), [SNAPSHOTS]);
		assert.equal(world.pointsIn(dir).length, 1);
		const text = readFileSync(path.join(dir, SNAPSHOTS), "utf8");
		assert.ok(PRIVATE.every((secret) => !text.includes(secret)));
	}
});

test("a failed save is logged once and doesn't change the answer", async (t) => {
	const world = mirror(t);
	const blocked = path.join(world.root, "a-file");
	writeFileSync(blocked, "");
	for (let i = 0; i < 2; i++) {
		assert.equal((await world.ask({ snapshotDir: blocked }))[0].state, "live");
		world.now += 5 * MINUTE;
	}
	assert.equal(world.problems().length, 1);
	assert.match(world.problems()[0], /can't be saved/);
	rmSync(blocked);
	await world.ask({ snapshotDir: blocked });
	assert.equal(world.pointsIn(blocked).length, 3);
});

test("a corrupt snapshot file is logged once", async (t) => {
	const world = mirror(t);
	const dir = path.join(world.module, "data");
	mkdirSync(dir);
	writeFileSync(path.join(dir, SNAPSHOTS), "{");
	assert.equal((await world.ask({}, {}))[0].state, "live");
	world.now += 5 * MINUTE;
	await world.ask({});
	assert.equal(world.problems().length, 1);
	assert.match(world.problems()[0], /is corrupt/);
});

test("a snapshot problem found later is logged once too", async (t) => {
	const world = mirror(t);
	await world.ask({});
	const [entry] = world.helper.stores.values();
	entry.store = { ...entry.store, warning: "A made-up warning" };
	for (let i = 0; i < 2; i++) {
		world.now += 5 * MINUTE;
		await world.ask({});
	}
	assert.deepEqual(world.problems(), ["MMM-Trading212: A made-up warning"]);
});

test("payload never carries the key", async (t) => {
	const world = mirror(t);
	const echo = (status) => (url, { headers }) => ({ status, body: `${KEY} ${SECRET} ${headers.Authorization}` });
	for (const answer of [accountAnswer, unreachable, echo(200), echo(401), echo(403), echo(404), echo(429), echo(500)]) {
		world.answer = answer;
		await world.ask({});
		world.now += 5 * MINUTE;
	}
	world.writeCredentials(KEY);
	await world.ask({});
	assert.equal(world.sent.length, 9);
	assert.ok(world.problems().length >= 6);
	assertNothingPrivate(world);
});

test("sample data needs no file and no network", async (t) => {
	const world = mirror(t);
	rmSync(world.home, { recursive: true });
	rmSync(world.module, { recursive: true });
	const [reply] = await world.ask({ sampleData: true });
	const { figures: sample, today, lines, fetchedAt } = reply.data;
	assert.equal(reply.state, "live");
	assert.equal(fetchedAt, NOW);
	assert.equal(sample.currency, "USD");
	assert.equal(sample.holdings.length, 20);
	assert.equal(new Set(sample.holdings.map(({ ticker }) => ticker)).size, 20);
	assert.ok(sample.holdings.some(({ returnAbs }) => returnAbs < 0));
	assert.equal(sample.holdings.filter(({ priceCurrency }) => priceCurrency === "GBX").length, 1);
	assert.ok(today.abs > 0 && today.pct > 0);
	for (const { ticker, price, priceCurrency } of sample.holdings) {
		const line = lines[ticker];
		assert.ok(line.length > 100 && line.length <= 120);
		assert.equal(line[0].t, NOW - 30 * 24 * HOUR);
		assert.deepEqual(line.at(-1), { t: NOW, v: price, currency: priceCurrency });
		assert.ok(line.every(({ t: at, v, currency }, i) => v > 0 && currency === priceCurrency && (i === 0 || at > line[i - 1].t)));
	}
	assert.equal(world.fetch.calls.length, 0);
	assert.equal(world.helper.stores.size, 0);
	assert.deepEqual(readdirSync(world.root), []);
	assert.deepEqual(world.problems(), []);
});

test("the sample account has the API's shape and adds up", () => {
	checkSummary(SAMPLE_SUMMARY);
	checkPositions(SAMPLE_POSITIONS);
	const { total, invested, cash, returnAbs, holdings } = figures(SAMPLE_SUMMARY, SAMPLE_POSITIONS);
	const near = (a, b) => assert.ok(Math.abs(a - b) < 0.005, `${a} is not ${b}`);
	const sum = (field) => holdings.reduce((all, holding) => all + holding[field], 0);
	near(total, sum("value") + cash);
	near(returnAbs, sum("returnAbs"));
	near(invested + returnAbs, sum("value"));
});

test("sample numbers are the same at any time", async (t) => {
	const world = mirror(t);
	const [first] = await world.ask({ sampleData: true });
	world.now += 100 * HOUR;
	const [later] = await world.ask({ sampleData: true });
	const numbers = ({ data }) => ({ ...data, fetchedAt: 0, lines: Object.entries(data.lines).map(([ticker, line]) => [ticker, line.map(({ v }) => v)]) });
	assert.deepEqual(numbers(later), numbers(first));
	assert.equal(later.data.fetchedAt, world.now);
});

test("sampleState gives every state", async (t) => {
	const world = mirror(t);
	const sample = async (sampleState) => (await world.ask({ sampleData: true, sampleState }))[0];
	const live = await sample("live");
	for (const other of ["nonsense", "constructor", undefined]) assert.deepEqual(await sample(other), live);
	const stale = await sample("stale");
	assert.equal(stale.state, "stale");
	assert.ok(stale.data.fetchedAt <= NOW - 24 * HOUR);
	assert.deepEqual(stale.data.figures, live.data.figures);
	const lost = await sample("connection-lost");
	assert.equal(lost.state, "connection-lost");
	assert.deepEqual(lost.data.figures, live.data.figures);
	assert.deepEqual(await sample("offline"), { identifier: "module_0", state: "offline" });
	assert.deepEqual(await sample("error"), { identifier: "module_0", state: "error", message: { key: "KEY_REJECTED", values: {} } });
	assert.equal(await sample("loading"), undefined, "loading is never answered");
	assert.equal(world.fetch.calls.length, 0);
});
