/**
 * The shape check, against the hand-written fixtures and broken copies of them.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ShapeError, checkPositions, checkSummary } = require("../lib/shape.js");
const summary = require("./fixtures/summary.json");
const positions = require("./fixtures/positions.json");
const mixed = require("./fixtures/positions-mixed-currency.json");

// The fields the figures use, with the type each must have.
const SUMMARY_FIELDS = {
	id: "number",
	currency: "string",
	totalValue: "number",
	"cash.availableToTrade": "number",
	"cash.inPies": "number",
	"investments.totalCost": "number",
	"investments.unrealizedProfitLoss": "number"
};
const POSITION_FIELDS = {
	"instrument.ticker": "string",
	"instrument.name": "string",
	"instrument.currency": "string",
	quantity: "number",
	currentPrice: "number",
	averagePricePaid: "number",
	"walletImpact.totalCost": "number",
	"walletImpact.currentValue": "number",
	"walletImpact.unrealizedProfitLoss": "number"
};

/**
 * A copy of an answer with one field changed.
 * @param {object} body The answer.
 * @param {string} field The field's path, such as "cash.inPies".
 * @param {any} value The new value; undefined removes the field.
 * @returns {object} The changed copy.
 */
function withField (body, field, value) {
	const copy = structuredClone(body);
	const names = field.split(".");
	const last = names.pop();
	const parent = names.reduce((object, name) => object[name], copy);
	if (value === undefined) delete parent[last];
	else parent[last] = value;
	return copy;
}

/**
 * The first fixture positions with one field of the third changed.
 * @param {string} field The field's path inside the position.
 * @param {any} value The new value; undefined removes the field.
 * @returns {object[]} The changed copy.
 */
const withThird = (field, value) => positions.map((position, index) => (index === 2 ? withField(position, field, value) : position));

/**
 * Asserts that a check fails with a ShapeError.
 * @param {Function} check The check to run.
 * @param {any} body The answer to check.
 * @param {string} field The field the error must name.
 * @param {RegExp} message What the message must say.
 */
function assertRejects (check, body, field, message) {
	assert.throws(() => check(body), (error) => {
		assert.ok(error instanceof ShapeError);
		assert.equal(error.code, "BAD_SHAPE");
		assert.equal(error.field, field);
		assert.ok(error.message.includes(field), "the message names the field");
		assert.match(error.message, message);
		return true;
	});
}

test("accepts the probed summary", () => {
	assert.deepEqual(checkSummary(summary), summary);
	assert.deepEqual(checkSummary(mixed.summary), mixed.summary);
});

test("accepts positions with fxImpact null and with a number", () => {
	assert.deepEqual(checkPositions(positions), positions);
	assert.deepEqual(mixed.positions.map((position) => typeof position.walletImpact.fxImpact), ["number", "object"]);
	assert.deepEqual(checkPositions(mixed.positions), mixed.positions);
});

test("accepts no positions, extra fields and missing fields the figures don't use", () => {
	assert.deepEqual(checkPositions([]), []);
	checkSummary(withField(summary, "somethingNew", "text"));
	checkSummary(withField(summary, "cash.reservedForOrders", undefined));
	checkPositions(withThird("walletImpact.fxImpact", undefined));
	checkPositions(withThird("instrument.isin", undefined));
});

test("names the missing field", () => {
	for (const field of Object.keys(SUMMARY_FIELDS)) {
		assertRejects(checkSummary, withField(summary, field, undefined), field, /is missing/);
	}
	for (const field of Object.keys(POSITION_FIELDS)) {
		assertRejects(checkPositions, withThird(field, undefined), `[2].${field}`, /is missing/);
	}
	assertRejects(checkSummary, withField(summary, "cash", undefined), "cash", /is missing/);
	assertRejects(checkPositions, withThird("walletImpact", null), "[2].walletImpact", /is null, not an object/);
});

test("rejects a string where a number belongs", () => {
	// The value stands for an amount that must not reach the log.
	const wrong = { number: "98765.43", string: 98765.43 };
	const found = { number: /is a string, not a number/, string: /is a number, not a string/ };
	const check = (run, body, field, type) => {
		assertRejects(run, body, field, found[type]);
		assert.throws(() => run(body), (error) => !JSON.stringify([error.message, error]).includes("98765"));
	};
	for (const [field, type] of Object.entries(SUMMARY_FIELDS)) {
		check(checkSummary, withField(summary, field, wrong[type]), field, type);
	}
	for (const [field, type] of Object.entries(POSITION_FIELDS)) {
		check(checkPositions, withThird(field, wrong[type]), `[2].${field}`, type);
	}
});

test("rejects null and numbers that aren't finite", () => {
	assertRejects(checkSummary, withField(summary, "totalValue", null), "totalValue", /is null, not a number/);
	// JSON.parse reads a number too large for a double as Infinity.
	for (const value of [JSON.parse("1e999"), NaN]) {
		assertRejects(checkSummary, withField(summary, "totalValue", value), "totalValue", /is not a finite number/);
	}
});

test("rejects an answer of another kind", () => {
	assertRejects(checkSummary, null, "", /is null, not an object/);
	assertRejects(checkSummary, [], "", /is an array, not an object/);
	assertRejects(checkPositions, { items: [] }, "", /is an object, not an array/);
	assertRejects(checkPositions, [positions[0], "text"], "[1]", /is a string, not an object/);
});

test("the fixtures add up", () => {
	const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual}, not ${expected}`);
	for (const account of [{ summary, positions }, mixed]) {
		const sum = (name) => account.positions.reduce((total, position) => total + position.walletImpact[name], 0);
		const { cash, investments, totalValue, currency } = account.summary;
		for (const { instrument, walletImpact } of account.positions) {
			near(walletImpact.unrealizedProfitLoss, walletImpact.currentValue - walletImpact.totalCost, instrument.ticker);
			assert.equal(walletImpact.currency, currency);
		}
		for (const name of ["currentValue", "totalCost", "unrealizedProfitLoss"]) near(investments[name], sum(name), name);
		near(totalValue, investments.currentValue + cash.availableToTrade + cash.reservedForOrders + cash.inPies, "totalValue");
	}
});
