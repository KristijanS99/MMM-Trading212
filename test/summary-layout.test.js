const { test, mock, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const T212Core = require("../lib/t212-core.js");
const { answer, byClass, createInstance, fakeClock, has, hasClass, live, only, textOf, translate } = require("./module-harness.js");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 0, 15, 8, 41);

let clock;
beforeEach(() => { clock = fakeClock(NOW); });
afterEach(() => mock.restoreAll());

/** An instance's DOM after an answer. */
const domOf = (reply, config, mmConfig) => {
	const instance = createInstance(config, mmConfig);
	answer(instance, reply);
	return instance.getDom();
};

test("summary shows total, all-time return and today", () => {
	const root = domOf(live({ today: { abs: -124.6, pct: -0.0072 } }, { total: 48215, returnAbs: 6315, returnPct: 0.151 }));
	assert.equal(root.className, "mmm-trading212 t212-summary");
	assert.equal(textOf(only(root, "t212-label")), "Trading 212");
	assert.equal(textOf(only(root, "t212-total")), "$48,215");
	const back = only(root, "t212-return");
	assert.ok(hasClass(back, "t212-up"));
	assert.equal(textOf(back), "up +$6,315 · 15.1% all time");
	const today = only(root, "t212-today");
	assert.ok(hasClass(today, "t212-down"));
	assert.equal(textOf(today), "down 0.7% today");
});

test("summary hides today when today is null", () => {
	const root = domOf(live({ today: null }));
	assert.ok(!has(root, "t212-today"));
	assert.ok(has(root, "t212-return"));
	assert.doesNotMatch(textOf(root), /today|\b0\.0+%/);
});

test("a percentage that shows as 0.0% is flat, without an arrow's word", () => {
	const root = domOf(live({ today: { abs: 4, pct: 0.0004 } }));
	const today = only(root, "t212-today");
	assert.ok(hasClass(today, "t212-flat"));
	assert.equal(textOf(today), "0.0% today");
	assert.equal(T212Core.shownDirection(0.0004), "flat");
	assert.equal(T212Core.shownDirection(-0.0004), "flat");
	assert.equal(T212Core.shownDirection(null), "flat");
	// 0.05% shows as 0.1%.
	assert.equal(T212Core.formatPct(0.0005, "en-US"), "0.1%");
	assert.equal(T212Core.shownDirection(0.0005), "up");
	assert.equal(T212Core.shownDirection(-0.0005), "down");
});

test("mix bar has one span per holding and a top-3 legend with +N", () => {
	const reply = live();
	const { holdings } = reply.data.figures;
	const root = domOf(reply);
	const spans = only(root, "t212-mix").children;
	assert.equal(spans.length, 20);
	assert.ok(spans.every(({ tag }) => tag === "span"));
	assert.deepEqual(spans.map(({ style }) => Number(style.flex)), holdings.map(({ share }) => share));
	assert.deepEqual(spans.slice(0, 7).map(({ className }) => className), ["t212-r0", "t212-r1", "t212-r2", "t212-r3", "t212-r4", "t212-r5", "t212-r5"]);
	const legend = [...byClass(root, "t212-key"), only(root, "t212-rest")].map(textOf);
	assert.deepEqual(legend, [...holdings.slice(0, 3).map(({ name, share }) => `${name} ${T212Core.formatPct(share, "en-US")}`), "+17"]);
});

test("three holdings or fewer have no +N", () => {
	const { holdings } = live().data.figures;
	const domWith = (count) => domOf(live({}, { holdings: holdings.slice(0, count) }));
	for (const count of [1, 3]) {
		assert.equal(byClass(domWith(count), "t212-key").length, count);
		assert.ok(!has(domWith(count), "t212-rest"));
	}
	assert.equal(byClass(domWith(4), "t212-key").length, 3);
	assert.equal(textOf(only(domWith(4), "t212-rest")), "+1");
});

test("an empty account shows its total and cash, no mix bar and no legend", () => {
	const root = domOf(live({ today: null }, { total: 50, cash: 50, invested: 0, returnAbs: 0, returnPct: null, holdings: [] }));
	assert.equal(textOf(only(root, "t212-total")), "$50.00");
	assert.match(textOf(only(root, "t212-foot")), /Cash \$50\.00/);
	assert.ok(!has(root, "t212-mix"));
	assert.ok(!has(root, "t212-legend"));
	const back = only(root, "t212-return");
	assert.ok(hasClass(back, "t212-flat"));
	assert.equal(textOf(back), "$0.00 · – all time");
	assert.doesNotMatch(textOf(root), /NaN|Infinity/);
});

test("the footer shows invested, cash and the update time", () => {
	const reply = live({}, { invested: 41900, cash: 84 });
	assert.deepEqual(only(domOf(reply), "t212-foot").children.map(textOf), ["Invested $41,900 · Cash $84.00", "Updated 08:41"]);
	const inPrague = only(domOf(reply, {}, { language: "en", timeFormat: 12, timezone: "Europe/Prague" }), "t212-foot");
	assert.match(textOf(inPrague), /Updated 9:41\sAM$/);
});

test("money and percentages follow the mirror's locale and the account's currency", () => {
	const root = domOf(live({}, { currency: "EUR", total: 48215, returnAbs: 6315, returnPct: 0.151 }), {}, { language: "de", timezone: "UTC" });
	assert.match(textOf(only(root, "t212-total")), /^48\.215\s€$/);
	assert.match(textOf(only(root, "t212-return")), /\+6\.315\s€ · 15,1\s% /);
});

test("privacy masks money and keeps percentages", () => {
	const root = domOf(live(), { privacy: true });
	assert.ok(hasClass(root, "t212-private"));
	assert.equal(textOf(only(root, "t212-total")), "•••");
	assert.match(textOf(only(root, "t212-return")), /^up ••• · \d+\.\d% all time$/);
	assert.match(textOf(only(root, "t212-today")), /^up \d+\.\d% today$/);
	assert.match(textOf(only(root, "t212-foot")), /^Invested ••• · Cash •••Updated/);
	assert.match(textOf(only(root, "t212-legend")), /\d+\.\d%/);
	assert.doesNotMatch(textOf(root), /\$/);
});

test("mono adds t212-mono", () => {
	assert.equal(domOf(live(), { colors: "mono" }).className, "mmm-trading212 t212-summary t212-mono");
	assert.ok(!hasClass(domOf(live(), { colors: "pink" }), "t212-mono"));
});

test("an unknown layout falls back to summary", () => {
	for (const layout of ["tiles", undefined, "constructor"]) {
		const root = domOf(live(), { layout });
		assert.ok(hasClass(root, "t212-summary"));
		assert.ok(has(root, "t212-total"));
	}
});

test("an empty label hides the header", () => {
	assert.equal(textOf(only(domOf(live(), { label: "<b>Long term</b>" }), "t212-label")), "<b>Long term</b>");
	for (const label of ["", "  ", null]) assert.ok(!has(domOf(live(), { label }), "t212-label"));
});

test("error state shows one sentence from en.json", () => {
	const messages = [
		["KEY_IN_CONFIG", { names: "apiKey, apiSecret" }],
		["NEEDS_KEY", { file: "/keys/t212" }],
		["UNREADABLE", { file: "/keys/t212" }],
		["NO_SECRET", { file: "/keys/t212" }],
		["KEY_REJECTED", {}],
		["SCOPE_MISSING", { scope: "portfolio" }],
		["RATE_LIMITED", {}],
		["NOT_AVAILABLE", {}]
	];
	const instance = createInstance();
	answer(instance, live());
	for (const [key, values] of messages) {
		answer(instance, { state: "error", message: { key, values } });
		const root = instance.getDom();
		const text = textOf(only(root, "t212-msg"));
		assert.equal(text, translate(key, values));
		assert.notEqual(text, key);
		assert.match(text, /^[^{}]+\.$/);
		for (const value of Object.values(values)) assert.ok(text.includes(value), key);
		for (const name of ["t212-total", "t212-foot", "t212-skeleton"]) assert.ok(!has(root, name), name);
	}
});

test("skeleton before the first data", () => {
	const instance = createInstance({ sampleData: true, sampleState: "loading" });
	const root = instance.getDom();
	assert.ok(has(root, "t212-skeleton"));
	assert.ok(!has(root, "t212-foot"));
	answer(instance, live());
	assert.ok(!has(instance.getDom(), "t212-skeleton"));
	assert.equal(instance.drawn, 1);
});

test("offline before any data says when it tries again", () => {
	const text = (config) => textOf(only(domOf({ state: "offline" }, config), "t212-msg"));
	assert.equal(text(), "Can't reach Trading 212. Trying again in 5 minutes.");
	assert.equal(text({ updateInterval: MINUTE }), "Can't reach Trading 212. Trying again in a minute.");
});

test("connection lost keeps the data and says so, even without the footer", () => {
	const reply = { ...live(), state: "connection-lost" };
	const root = domOf(reply);
	assert.ok(has(root, "t212-total"));
	assert.match(textOf(only(root, "t212-foot")), /^Invested .*No connection · last update 08:41$/);
	assert.ok(!has(root, "t212-stale"));
	assert.equal(textOf(only(domOf(reply, { showFooter: false }), "t212-foot")), "No connection · last update 08:41");
	assert.ok(!has(domOf(live(), { showFooter: false }), "t212-foot"));
});

test("a restarted helper without a connection doesn't clear the data", () => {
	const instance = createInstance();
	answer(instance, live());
	answer(instance, { state: "offline" });
	const root = instance.getDom();
	assert.ok(has(root, "t212-total"));
	assert.match(textOf(only(root, "t212-foot")), /No connection/);
});

test("figures kept from an earlier day have no change for today", () => {
	const zone = { locale: "en-US", timezone: "Europe/Prague" };
	const shown = (instance) => has(instance.getDom(), "t212-today");
	// 23:50 in Prague; UTC's day ends an hour later.
	const evening = Date.UTC(2026, 0, 15, 22, 50);

	clock.tick(evening - NOW);
	const restarted = createInstance({}, zone);
	const silent = createInstance({}, zone);
	answer(restarted, live());
	answer(silent, live());
	clock.tick(5 * MINUTE);
	answer(restarted, { state: "offline" });
	assert.ok(shown(restarted), "still the same day");
	clock.tick(20 * MINUTE);
	answer(restarted, { state: "offline" });
	assert.ok(!shown(restarted), "the helper restarted without a connection");
	assert.ok(has(restarted.getDom(), "t212-total"));
	assert.ok(!shown(silent), "the helper no longer answers");
});

test("the change goes when the first request after midnight gets no answer", () => {
	clock.tick(Date.UTC(2026, 0, 15, 23, 58) - NOW);
	const instance = createInstance();
	answer(instance, live());
	clock.tick(5 * MINUTE);
	assert.ok(has(instance.getDom(), "t212-today"), "00:03: an answer may be on its way");
	clock.tick(5 * MINUTE);
	assert.ok(!has(instance.getDom(), "t212-today"), "00:08: there was none");
	assert.ok(!has(instance.getDom(), "t212-stale"));
});

test("figures that were old before midnight lose their change for today after it", () => {
	const instance = createInstance();
	answer(instance, live());
	clock.tick(HOUR);
	assert.ok(has(instance.getDom(), "t212-today"));
	const { drawn } = instance;
	clock.tick(24 * HOUR);
	assert.ok(!has(instance.getDom(), "t212-today"));
	assert.equal(instance.drawn, drawn + 1);
});

test("the body is dimmed by the data's age, not by the state", () => {
	const message = { key: "RATE_LIMITED", values: {} };
	const stale = (age) => domOf({ ...live({ fetchedAt: Date.now() - age }), state: "stale", message });
	const fresh = stale(15 * MINUTE);
	assert.ok(!has(fresh, "t212-stale"));
	const old = stale(15 * MINUTE + 1);
	assert.ok(hasClass(only(old, "t212-body"), "t212-stale"));
	assert.match(textOf(only(old, "t212-foot")), /Updated 08:25$/);
	assert.ok(!has(old, "t212-msg"));
});

test("the body is dimmed even when no answer arrives, with one redraw", () => {
	const instance = createInstance();
	answer(instance, live());
	clock.tick(15 * MINUTE);
	assert.equal(instance.drawn, 1);
	assert.ok(!has(instance.getDom(), "t212-stale"));
	clock.tick(30 * MINUTE);
	assert.equal(instance.drawn, 2);
	assert.ok(has(instance.getDom(), "t212-stale"));
	answer(instance, live());
	assert.ok(!has(instance.getDom(), "t212-stale"));
});

test("answers for another instance are ignored", () => {
	const instance = createInstance();
	instance.socketNotificationReceived("T212_DATA", { identifier: "module_2", ...live() });
	instance.socketNotificationReceived("OTHER", { identifier: "module_1", ...live() });
	instance.socketNotificationReceived("T212_DATA");
	assert.equal(instance.drawn, 0);
	assert.ok(has(instance.getDom(), "t212-skeleton"));
});

test("the request holds what the helper needs, and a key's name but never its value", () => {
	const instance = createInstance({ apiKey: "made-up-value" });
	assert.equal(instance.sent.length, 1);
	assert.equal(instance.sent[0].notification, "T212_REQUEST");
	assert.deepEqual({ ...instance.sent[0].payload }, {
		identifier: "module_1",
		credentialsFile: "~/.config/trading212/credentials",
		environment: "live",
		snapshotDir: "data",
		sampleData: false,
		sampleState: "live",
		timeZone: "UTC",
		updateInterval: 300000,
		configKeys: ["apiKey"]
	});
	assert.deepEqual(instance.log, ["Starting module: MMM-Trading212"]);
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	assert.equal(createInstance({}, {}).sent[0].payload.timeZone, zone);
});

test("updateInterval below 60000 is raised to 60000", () => {
	const instance = createInstance({ updateInterval: 1000 });
	clock.tick(MINUTE - 1);
	assert.equal(instance.sent.length, 1);
	clock.tick(1);
	assert.equal(instance.sent.length, 2);
});

test("an updateInterval that isn't a number falls back to the default", () => {
	for (const updateInterval of ["often", NaN, null, undefined]) {
		const instance = createInstance({ updateInterval });
		clock.tick(5 * MINUTE - 1);
		assert.equal(instance.sent.length, 1);
		clock.tick(1);
		assert.equal(instance.sent.length, 2);
	}
});

test("suspend stops the requests; resume asks at once only when one is due", () => {
	const instance = createInstance();
	clock.tick(MINUTE);
	instance.suspend();
	instance.resume();
	assert.equal(instance.sent.length, 1);
	instance.suspend();
	clock.tick(60 * MINUTE);
	assert.equal(instance.sent.length, 1);
	instance.resume();
	assert.equal(instance.sent.length, 2);
});

test("repeated resumes leave one timer", () => {
	const instance = createInstance();
	for (let i = 0; i < 5; i++) instance.resume();
	clock.tick(5 * MINUTE);
	assert.equal(instance.sent.length, 2);
	instance.suspend();
	clock.tick(20 * MINUTE);
	assert.equal(instance.sent.length, 2);
});

test("resuming with data that got old dims it at once", () => {
	const instance = createInstance();
	answer(instance, live());
	instance.suspend();
	clock.tick(60 * MINUTE);
	instance.resume();
	assert.ok(has(instance.getDom(), "t212-stale"));
	assert.equal(instance.drawn, 2);
});

test("the defaults are the documented ones", () => {
	assert.deepEqual({ ...createInstance().defaults }, {
		layout: "summary",
		colors: "soft",
		privacy: false,
		environment: "live",
		credentialsFile: "~/.config/trading212/credentials",
		label: "Trading 212",
		updateInterval: 300000,
		maxHoldings: 6,
		rotateInterval: 15000,
		showFooter: true,
		sampleData: false,
		sampleState: "live",
		snapshotDir: "data"
	});
});

test("a time is formatted in any mirror's settings", () => {
	assert.equal(T212Core.formatTime(Date.UTC(2026, 0, 15, 0, 5), "en-US", { timeZone: "UTC" }), "00:05");
	assert.match(T212Core.formatTime(NOW, "not a locale", { timeZone: "Not/AZone" }), /^\d{2}.\d{2}/);
});
