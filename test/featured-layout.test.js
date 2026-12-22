const { test, mock, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const T212Core = require("../lib/t212-core.js");
const { sampleReply } = require("../lib/sample.js");
const { answer, byClass, createInstance, fakeClock, textOf } = require("./module-harness.js");

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const NOW = Date.UTC(2026, 0, 15, 8, 41);
const LONGEST_TIMER = 2 ** 31 - 1;

let clock;
beforeEach(() => { clock = fakeClock(NOW); });
afterEach(() => mock.restoreAll());

/** The sample's live answer, with changes to its data and figures. */
const live = (data = {}, figures = {}) => {
	const reply = sampleReply("live", Date.now());
	return { state: "live", data: { ...reply.data, ...data, figures: { ...reply.data.figures, ...figures } } };
};

const HOLDINGS = sampleReply("live", NOW).data.figures.holdings;
/** The sample's largest three holdings. */
const [A, B, C] = HOLDINGS;
/** An answer with these holdings. */
const withHoldings = (...holdings) => live({}, { holdings });

/** A featured instance after an answer. */
const featured = (reply, config) => {
	const instance = createInstance({ layout: "featured", ...config });
	answer(instance, reply);
	return instance;
};
const domOf = (reply, config) => featured(reply, config).getDom();

const only = (root, name) => {
	const found = byClass(root, name);
	assert.equal(found.length, 1, `one .${name}`);
	return found[0];
};
const has = (root, name) => byClass(root, name).length > 0;
const hasClass = (node, name) => node.className.split(" ").includes(name);
/** The name of the holding in front. */
const front = (instance) => textOf(only(only(instance.getDom(), "t212-front"), "t212-name"));

test("featured shows the total in the header and the largest holding in front", () => {
	const holding = { ...A, name: "NVIDIA", share: 0.098, value: 4725, returnAbs: 1790, returnPct: 0.61, quantity: 12.4, avgPrice: 233.1, price: 381.05 };
	const root = domOf(live({}, { total: 48215, returnPct: 0.151, holdings: [holding, B, C] }));
	assert.equal(root.className, "mmm-trading212 t212-featured");
	const header = only(root, "t212-label");
	assert.deepEqual(header.children.map(textOf), ["Trading 212", "$48,215 up 15.1%"]);
	const shown = only(root, "t212-front");
	assert.equal(textOf(only(shown, "t212-position")), "1 of 3 · 9.8% of the portfolio");
	assert.equal(textOf(only(shown, "t212-name")), "NVIDIA");
	assert.equal(textOf(only(shown, "t212-value")), "$4,725");
	assert.equal(textOf(only(shown, "t212-return")), "up +$1,790 · 61.0%");
	assert.equal(textOf(only(shown, "t212-paid")), "12.4 shares · paid $233.10 · now $381.05");
	assert.deepEqual(only(root, "t212-foot").children.map(textOf), ["", "Updated 08:41"]);
});

test("without a label the header still has the total", () => {
	const header = only(domOf(live({}, { total: 48215, returnPct: 0.151 }), { label: "" }), "t212-label");
	assert.equal(textOf(header), "$48,215 up 15.1%");
});

test("the header has only the label while there is no data", () => {
	const instance = createInstance({ layout: "featured" });
	assert.equal(textOf(only(instance.getDom(), "t212-label")), "Trading 212");
	assert.ok(has(instance.getDom(), "t212-skeleton"));
});

test("featured rotates by rotateInterval and wraps", () => {
	const instance = featured(withHoldings(A, B, C));
	const speeds = [];
	instance.updateDom = (speed) => speeds.push(speed);
	assert.equal(front(instance), A.name);
	clock.tick(15 * SECOND - 1);
	assert.equal(front(instance), A.name);
	clock.tick(1);
	assert.equal(front(instance), B.name);
	assert.match(textOf(only(instance.getDom(), "t212-position")), /^2 of 3 · /);
	assert.deepEqual(speeds, [600]);
	clock.tick(15 * SECOND);
	assert.equal(front(instance), C.name);
	clock.tick(15 * SECOND);
	assert.equal(front(instance), A.name);
});

test("featured keeps its holding across an update", () => {
	const instance = featured(withHoldings(A, B, C));
	clock.tick(15 * SECOND);
	answer(instance, withHoldings(B, C, A));
	assert.equal(front(instance), B.name);
	assert.match(textOf(only(instance.getDom(), "t212-position")), /^1 of 3 · /);
	clock.tick(15 * SECOND);
	assert.equal(front(instance), C.name);
});

test("a data update doesn't reset the rotation clock", () => {
	const instance = featured(withHoldings(A, B, C));
	clock.tick(10 * SECOND);
	answer(instance, withHoldings(A, B, C));
	clock.tick(5 * SECOND);
	assert.equal(front(instance), B.name);
});

test("a sold holding gives way to the one at its position, or the first", () => {
	const instance = featured(withHoldings(A, B, C));
	clock.tick(15 * SECOND);
	answer(instance, withHoldings(A, C));
	assert.equal(front(instance), C.name);
	answer(instance, withHoldings(A));
	assert.equal(front(instance), A.name);
	assert.match(textOf(only(instance.getDom(), "t212-position")), /^1 of 1 · /);
});

test("without rotation the largest holding is in front", () => {
	for (const rotateInterval of [0, -1, NaN, "fast", null]) {
		const instance = featured(withHoldings(A, B, C), { rotateInterval });
		clock.tick(10 * MINUTE);
		assert.equal(front(instance), A.name);
		answer(instance, withHoldings(B, A, C));
		assert.equal(front(instance), B.name);
		instance.suspend();
	}
});

test("the timers stay between their shortest and longest interval", () => {
	const intervals = (config) => {
		const instance = featured(live(), config);
		const running = clock.intervals();
		instance.suspend();
		return running;
	};
	assert.deepEqual(intervals({}), [5 * MINUTE, 15 * SECOND]);
	assert.deepEqual(intervals({ rotateInterval: 1 }), [5 * MINUTE, 5 * SECOND]);
	assert.deepEqual(intervals({ rotateInterval: 1e12, updateInterval: 1e12 }), [LONGEST_TIMER, LONGEST_TIMER]);
	assert.deepEqual(intervals({ rotateInterval: 0 }), [5 * MINUTE]);
});

test("only featured with more than one holding rotates", () => {
	for (const layout of ["summary", "holdings"]) {
		const instance = featured(live(), { layout });
		assert.deepEqual(clock.intervals(), [5 * MINUTE], layout);
		instance.suspend();
	}
	const instance = featured(withHoldings(A));
	assert.equal(clock.intervals().length, 1);
	answer(instance, withHoldings(A, B));
	assert.equal(clock.intervals().length, 2);
	answer(instance, withHoldings());
	assert.equal(clock.intervals().length, 1);
	answer(instance, withHoldings(A, B));
	answer(instance, { state: "error", message: { key: "KEY_REJECTED", values: {} } });
	assert.equal(clock.intervals().length, 1);
});

test("the rotation stops on suspend and never piles up", () => {
	const instance = featured(withHoldings(A, B, C));
	clock.tick(15 * SECOND);
	instance.suspend();
	assert.deepEqual(clock.intervals(), []);
	answer(instance, withHoldings(A, B, C));
	assert.deepEqual(clock.intervals(), []);
	clock.tick(MINUTE);
	for (let i = 0; i < 3; i++) instance.resume();
	assert.equal(front(instance), B.name);
	assert.equal(clock.intervals().length, 2);
	clock.tick(15 * SECOND);
	assert.equal(front(instance), C.name);
});

test("featured with no holdings says so", () => {
	const root = domOf(live({ today: null, lines: {} }, { total: 50, cash: 50, invested: 0, returnAbs: 0, returnPct: null, holdings: [] }));
	assert.equal(textOf(only(root, "t212-msg")), "There are no holdings in this account.");
	assert.match(textOf(only(root, "t212-label")), /\$50\.00 –$/);
	for (const name of ["t212-front", "t212-dots"]) assert.ok(!has(root, name), name);
	assert.doesNotMatch(textOf(root), /NaN|Infinity/);
});

test("featured price in GBX shows pence", () => {
	const gsk = HOLDINGS.find(({ priceCurrency }) => priceCurrency === "GBX");
	const root = domOf(withHoldings({ ...gsk, quantity: 38, avgPrice: 1512.5, price: 1684.5 }));
	assert.equal(textOf(only(root, "t212-paid")), "38 shares · paid 1,512.5p · now 1,684.5p");
	assert.match(textOf(only(root, "t212-value")), /^\$/);
});

test("the number of shares has at most 4 decimals, and one is singular", () => {
	const paid = (quantity) => textOf(only(domOf(withHoldings({ ...A, quantity })), "t212-paid")).split(" · ")[0];
	assert.equal(paid(1), "1 share");
	assert.equal(paid(1.00000001), "1 share");
	assert.equal(paid(0.123456), "0.1235 shares");
	assert.equal(paid(1234.5), "1,234.5 shares");
	assert.equal(T212Core.formatQuantity(1234.5, "de"), "1.234,5");
	assert.equal(T212Core.formatQuantity(undefined, "de"), "–");
});

test("featured hides quantity and prices in privacy", () => {
	const root = domOf(live(), { privacy: true });
	assert.ok(!has(root, "t212-paid"));
	assert.doesNotMatch(textOf(root), /\$|shares|paid/);
	assert.match(textOf(only(root, "t212-label")), /••• up \d+\.\d%$/);
	assert.equal(textOf(only(root, "t212-value")), "•••");
	assert.match(textOf(only(only(root, "t212-front"), "t212-return")), /^up ••• · \d+\.\d%$/);
	assert.match(textOf(only(root, "t212-position")), /\d+\.\d% of the portfolio$/);
	assert.ok(has(root, "t212-spark"));
});

/** The front's DOM with a price line of these values, a day apart. */
const withLine = (...values) => domOf(live({ lines: { [A.ticker]: values.map((v, i) => ({ t: i * 24 * 60 * MINUTE, v, currency: "USD" })) } }, { holdings: [A] }));

test("no spark under 2 points", () => {
	assert.ok(!has(domOf(live({ lines: {} })), "t212-spark"));
	assert.ok(!has(withLine(), "t212-spark"));
	assert.ok(!has(withLine(100), "t212-spark"));
	assert.ok(has(withLine(100, 101), "t212-spark"));
});

test("the spark has a line and an area, coloured by its own change", () => {
	const spark = only(withLine(100, 90, 110), "t212-spark");
	assert.ok(hasClass(spark, "t212-up"));
	assert.equal(spark.attributes["aria-hidden"], "true");
	const line = only(spark, "t212-line").attributes;
	assert.equal(line.d, "M0 25L150 48L300 2");
	assert.equal(line["vector-effect"], "non-scaling-stroke");
	assert.equal(only(spark, "t212-area").attributes.d, "M0 25L150 48L300 2L300 50L0 50Z");
	assert.ok(hasClass(only(withLine(110, 120, 100), "t212-spark"), "t212-down"));
	assert.ok(hasClass(only(withLine(100, 120, 100), "t212-spark"), "t212-flat"));
});

test("sparkPath places points by time and never gives a number that isn't one", () => {
	const { sparkPath } = T212Core;
	const points = (...pairs) => pairs.map(([t, v]) => ({ t, v }));
	assert.equal(sparkPath(points([1000, 1], [1100, 3], [2000, 2]), 100, 20), "M0 18L10 2L100 10");
	assert.equal(sparkPath(points([0, 5], [10, 5]), 100, 20), "M0 10L100 10");
	assert.equal(sparkPath(points([0, 1], [5, NaN], [NaN, 9], [7, Infinity], [10, 2]), 100, 20), "M0 18L100 2");
	for (const none of [undefined, [], points([0, 1]), points([5, 1], [5, 2]), points([0, 1], [1, null])]) {
		assert.equal(sparkPath(none, 100, 20), "");
	}
});

test("one dot per holding with the current one marked, from 2 to 30", () => {
	const many = (count) => Array.from({ length: count }, (_, i) => ({ ...A, ticker: `T${i}` }));
	const instance = featured(withHoldings(A, B, C));
	clock.tick(15 * SECOND);
	assert.deepEqual(only(instance.getDom(), "t212-dots").children.map(({ className }) => className), ["", "t212-on", ""]);
	assert.equal(only(domOf(withHoldings(...many(30))), "t212-dots").children.length, 30);
	for (const count of [1, 31]) assert.ok(!has(domOf(withHoldings(...many(count))), "t212-dots"), String(count));
});

test("old data is dimmed, the header's total too", () => {
	const root = domOf(live({ fetchedAt: Date.now() - 16 * MINUTE }));
	assert.ok(hasClass(only(root, "t212-body"), "t212-stale"));
	assert.ok(hasClass(only(root, "t212-headline"), "t212-stale"));
	assert.ok(!has(domOf(live()), "t212-stale"));
});

test("a lost connection is told, also without the footer", () => {
	const reply = { ...live(), state: "connection-lost" };
	assert.equal(textOf(only(domOf(reply), "t212-foot")), "No connection · last update 08:41");
	assert.equal(textOf(only(domOf(reply, { showFooter: false }), "t212-foot")), "No connection · last update 08:41");
	assert.ok(!has(domOf(live(), { showFooter: false }), "t212-foot"));
});
