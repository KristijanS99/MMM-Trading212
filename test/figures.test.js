/**
 * The portfolio's figures, from the hand-written fixtures, and the checks the
 * browser side makes on them.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../lib/t212-core.js");
const summary = require("./fixtures/summary.json");
const positions = require("./fixtures/positions.json");
const mixed = require("./fixtures/positions-mixed-currency.json");

const EMPTY_SUMMARY = {
	id: 10000003,
	currency: "EUR",
	totalValue: 0,
	cash: { availableToTrade: 0, inPies: 0 },
	investments: { totalCost: 0, unrealizedProfitLoss: 0 }
};

/**
 * A position with only the fields the shape check requires.
 * @param {string} ticker The ticker.
 * @param {number} currentValue Its value now.
 * @param {number} totalCost What it cost.
 * @returns {object} The position.
 */
const position = (ticker, currentValue, totalCost) => ({
	instrument: { ticker, name: ticker, currency: "EUR" },
	quantity: 1,
	currentPrice: currentValue,
	averagePricePaid: totalCost,
	walletImpact: { totalCost, currentValue, unrealizedProfitLoss: currentValue - totalCost }
});

test("figures from the probed summary", () => {
	const { holdings, ...account } = core.figures(summary, positions);
	assert.deepEqual(account, {
		currency: "USD",
		total: 6125,
		invested: 5371,
		cash: 119,
		returnAbs: 610,
		returnPct: 610 / 5371
	});
	assert.equal(holdings.length, 4);
});

test("holdings sorted by value with shares summing to 1", () => {
	const before = structuredClone(positions);
	const { holdings } = core.figures(summary, positions);
	assert.deepEqual(holdings.map((h) => h.value), [2255, 1721, 1230, 775]);
	assert.ok(Math.abs(holdings.reduce((sum, h) => sum + h.share, 0) - 1) < 1e-12);
	assert.deepEqual(holdings[0], {
		ticker: "AAPL_US_EQ",
		name: "Apple",
		value: 2255,
		returnAbs: 455,
		returnPct: 455 / 1800,
		share: 2255 / 5981,
		quantity: 10,
		avgPrice: 180,
		price: 225.5,
		priceCurrency: "USD"
	});
	assert.deepEqual(positions, before, "the answer itself is not reordered");
});

test("holdings of equal value are in ticker order, whatever order they came in", () => {
	const equal = ["B", "C", "A"].map((ticker) => position(ticker, 10, 5));
	for (const list of [equal, equal.toReversed()]) {
		assert.deepEqual(core.figures(EMPTY_SUMMARY, list).holdings.map((h) => h.ticker), ["A", "B", "C"]);
	}
});

test("prices keep the instrument's currency, values the account's", () => {
	const { currency, holdings } = core.figures(mixed.summary, mixed.positions);
	assert.equal(currency, "GBP");
	assert.deepEqual(holdings.map((h) => [h.name, h.value, h.price, h.priceCurrency]), [
		["Apple", 1800, 300, "USD"],
		["Vodafone", 1234.5, 1234.5, "GBX"]
	]);
});

test("empty account gives zero holdings and null percentages", () => {
	assert.deepEqual(core.figures(EMPTY_SUMMARY, []), {
		currency: "EUR", total: 0, invested: 0, cash: 0, returnAbs: 0, returnPct: null, holdings: []
	});
	assert.deepEqual(core.mixBar([]), []);
});

test("free and worthless holdings give no NaN or Infinity", () => {
	const free = core.figures(EMPTY_SUMMARY, [position("FREE", 10, 0), position("GONE", 0, 10)]).holdings;
	assert.deepEqual(free.map((h) => [h.returnPct, h.share]), [[null, 1], [-1, 0]]);
	const worthless = core.figures(EMPTY_SUMMARY, [position("A", 0, 0), position("B", 0, 0)]).holdings;
	assert.deepEqual(worthless.map((h) => [h.returnPct, h.share]), [[null, 0], [null, 0]]);
});

test("todayChange is null without a baseline", () => {
	assert.equal(core.todayChange(100, null), null);
	assert.equal(core.todayChange(100, undefined), null);
	assert.equal(core.todayChange(100, 0), null);
});

test("todayChange is null without a total", () => {
	for (const total of [NaN, Infinity, undefined, null]) assert.equal(core.todayChange(total, 100), null);
});

test("todayChange is in money and as a fraction of the baseline", () => {
	assert.deepEqual(core.todayChange(110, 100), { abs: 10, pct: 0.1 });
	assert.deepEqual(core.todayChange(75, 100), { abs: -25, pct: -0.25 });
	assert.deepEqual(core.todayChange(100, 100), { abs: 0, pct: 0 });
});

test("mixBar ranks top 5", () => {
	const { holdings } = core.figures(EMPTY_SUMMARY, [70, 60, 50, 40, 30, 20, 10].map((value, i) => position(`T${i}`, value, 1)));
	const bar = core.mixBar(holdings);
	assert.deepEqual(bar.map((part) => part.rank), [0, 1, 2, 3, 4, 5, 5]);
	assert.deepEqual(bar[0], { ticker: "T0", name: "T0", share: 0.25, rank: 0 });
	assert.deepEqual(core.mixBar(holdings, 2).map((part) => part.rank), [0, 1, 2, 2, 2, 2, 2]);
});

test("isStale after more than 3 update intervals", () => {
	assert.equal(core.isStale(1000, 1000, 100), false);
	assert.equal(core.isStale(1000, 1300, 100), false);
	assert.equal(core.isStale(1000, 1301, 100), true);
	assert.equal(core.isStale(null, 1000, 100), true);
});

test("keysInConfig lists apiKey and apiSecret, ignores empty ones", () => {
	assert.deepEqual(core.keysInConfig({ apiKey: "made-up", apiSecret: "made-up", label: "x" }), ["apiKey", "apiSecret"]);
	assert.deepEqual(core.keysInConfig({ key: "made-up" }), ["key"]);
	assert.deepEqual(core.keysInConfig({ apiKey: "", apiSecret: " \t", key: null }), []);
	assert.deepEqual(core.keysInConfig({ apiKey: undefined }), []);
	assert.deepEqual(core.keysInConfig({ apiKey: 0, key: {} }), ["apiKey", "key"]);
	assert.deepEqual(core.keysInConfig({}), []);
	assert.deepEqual(core.keysInConfig(undefined), []);
});

test("loaded as a plain script, it is the global T212Core", () => {
	const page = vm.createContext({});
	vm.runInContext(readFileSync(path.join(__dirname, "../lib/t212-core.js"), "utf8"), page);
	assert.deepEqual(Object.keys(page.T212Core), Object.keys(core));
});
