const { test, mock, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const T212Core = require("../lib/t212-core.js");
const { sampleReply } = require("../lib/sample.js");
const { answer, byClass, createInstance, fakeClock, textOf } = require("./module-harness.js");

const MINUTE = 60 * 1000;
const NOW = Date.UTC(2026, 0, 15, 8, 41);

beforeEach(() => { fakeClock(NOW); });
afterEach(() => mock.restoreAll());

/** The sample's live answer, with changes to its data and figures. */
const live = (data = {}, figures = {}) => {
	const reply = sampleReply("live", Date.now());
	return { state: "live", data: { ...reply.data, ...data, figures: { ...reply.data.figures, ...figures } } };
};

/** The DOM of the holdings layout after an answer. */
const domOf = (reply, config) => {
	const instance = createInstance({ layout: "holdings", ...config });
	answer(instance, reply);
	return instance.getDom();
};

const only = (root, name) => {
	const found = byClass(root, name);
	assert.equal(found.length, 1, `one .${name}`);
	return found[0];
};
const has = (root, name) => byClass(root, name).length > 0;
const hasClass = (node, name) => node.className.split(" ").includes(name);

test("holdings shows maxHoldings rows and + N more", () => {
	const root = domOf(live({}, { total: 48215, returnPct: 0.151 }));
	assert.equal(root.className, "mmm-trading212 t212-holdings");
	assert.equal(textOf(only(root, "t212-label")), "Trading 212");
	assert.deepEqual(only(root, "t212-top").children.map(textOf), ["$48,215", "up 15.1%"]);
	assert.equal(byClass(root, "t212-row").length, 6);
	assert.equal(textOf(only(root, "t212-more")), "+ 14 more");
	const three = domOf(live(), { maxHoldings: 3 });
	assert.equal(byClass(three, "t212-row").length, 3);
	assert.equal(textOf(only(three, "t212-more")), "+ 17 more");
});

test("a row has the holding's name, value and return, largest first", () => {
	const { holdings } = live().data.figures;
	const changed = holdings.map((holding, i) => (i === 1 ? { ...holding, name: "<b>Long</b>", value: 2459, returnPct: -0.042 } : holding));
	const rows = byClass(domOf(live({}, { holdings: changed })), "t212-row");
	assert.deepEqual(rows[1].children.map(textOf), ["<b>Long</b>", "$2,459", "down 4.2%"]);
	assert.ok(hasClass(rows[1].children[2], "t212-down"));
	assert.deepEqual(rows.map((row) => textOf(row.children[0])), changed.slice(0, 6).map(({ name }) => name));
});

test("holdings without more shows no + line", () => {
	const { holdings } = live().data.figures;
	for (const count of [1, 5, 6]) {
		const root = domOf(live({}, { holdings: holdings.slice(0, count) }));
		assert.equal(byClass(root, "t212-row").length, count);
		assert.ok(!has(root, "t212-more"));
	}
});

test("maxHoldings is a whole number of at least 1, or the default", () => {
	const rows = (maxHoldings) => byClass(domOf(live(), { maxHoldings }), "t212-row").length;
	for (const wrong of ["many", "3", NaN, null, undefined, 0, 0.5, -2]) assert.equal(rows(wrong), 6, String(wrong));
	assert.equal(rows(1), 1);
	assert.equal(rows(3.9), 3);
	assert.equal(rows(100), 20);
	assert.equal(rows(Infinity), 20);
});

test("the footer has today in money and percent, and the update time", () => {
	const foot = only(domOf(live({ today: { abs: -213, pct: -0.0044 } })), "t212-foot");
	assert.deepEqual(foot.children.map(textOf), ["down -$213.00 · 0.4% today", "Updated 08:41"]);
	assert.ok(hasClass(only(foot, "t212-today"), "t212-down"));
	const without = only(domOf(live({ today: null })), "t212-foot");
	assert.deepEqual(without.children.map(textOf), ["", "Updated 08:41"]);
});

test("a lost connection is told, also without the footer", () => {
	const reply = { ...live(), state: "connection-lost" };
	assert.match(textOf(only(domOf(reply), "t212-foot")), /today.*No connection · last update 08:41$/);
	assert.equal(textOf(only(domOf(reply, { showFooter: false }), "t212-foot")), "No connection · last update 08:41");
	assert.ok(!has(domOf(live(), { showFooter: false }), "t212-foot"));
});

test("privacy masks every amount and keeps names and percentages", () => {
	const root = domOf(live({ today: { abs: 213, pct: 0.0044 } }), { privacy: true });
	assert.doesNotMatch(textOf(root), /\$/);
	assert.match(textOf(only(root, "t212-top")), /^•••up \d+\.\d%$/);
	const { name, returnPct } = live().data.figures.holdings[0];
	assert.deepEqual(byClass(root, "t212-row")[0].children.map(textOf), [name, "•••", `up ${T212Core.formatPct(returnPct, "en-US")}`]);
	assert.equal(textOf(only(root, "t212-today")), "up ••• · 0.4% today");
});

test("an empty account shows its total and no rows", () => {
	const root = domOf(live({ today: null }, { total: 50, cash: 50, invested: 0, returnAbs: 0, returnPct: null, holdings: [] }));
	assert.deepEqual(only(root, "t212-top").children.map(textOf), ["$50.00", "–"]);
	for (const name of ["t212-rows", "t212-row", "t212-more"]) assert.ok(!has(root, name), name);
	assert.doesNotMatch(textOf(root), /NaN|Infinity/);
});

test("old data is dimmed", () => {
	const root = domOf(live({ fetchedAt: Date.now() - 16 * MINUTE }));
	assert.ok(hasClass(only(root, "t212-body"), "t212-stale"));
});
