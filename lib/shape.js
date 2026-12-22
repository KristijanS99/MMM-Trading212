/**
 * Checks that Trading 212's answers have the shape the module was built for.
 * The API is a beta and may change: a changed field must stop with its name in
 * the log, not show a wrong figure. Only the fields the figures use are
 * checked. No error holds a value from an answer, only its type.
 */

const SUMMARY = {
	id: "number",
	currency: "string",
	totalValue: "number",
	cash: { availableToTrade: "number", inPies: "number" },
	investments: { totalCost: "number", unrealizedProfitLoss: "number" }
};

const POSITION = {
	instrument: { ticker: "string", name: "string", currency: "string" },
	quantity: "number",
	currentPrice: "number",
	averagePricePaid: "number",
	walletImpact: { totalCost: "number", currentValue: "number", unrealizedProfitLoss: "number" }
};

const WITH_ARTICLE = { array: "an array", object: "an object", null: "null" };

class ShapeError extends Error {
	/**
	 * @param {string} answer Which answer it is: "summary" or "positions".
	 * @param {string} field The field's path in it, empty for the whole answer.
	 * @param {string} problem What is wrong with it, without its value.
	 */
	constructor (answer, field, problem) {
		super(`Trading 212's ${answer} answer has changed: ${field || "it"} ${problem}`);
		this.name = "ShapeError";
		this.code = "BAD_SHAPE";
		this.field = field;
	}
}

/**
 * The type of a JSON value, telling null and arrays from objects.
 * @param {any} value The value.
 * @returns {string} The type's name.
 */
function typeOf (value) {
	if (value === null) return "null";
	return Array.isArray(value) ? "array" : typeof value;
}

/**
 * Checks the type of one value.
 * @param {string} answer Which answer it is in.
 * @param {string} field Its path, empty for the whole answer.
 * @param {any} value The value.
 * @param {string} expected The type it must have.
 * @throws {ShapeError} When it is missing or has another type.
 */
function checkType (answer, field, value, expected) {
	const words = (type) => WITH_ARTICLE[type] ?? `a ${type}`;
	const found = typeOf(value);
	if (found === "undefined") throw new ShapeError(answer, field, "is missing");
	if (found !== expected) throw new ShapeError(answer, field, `is ${words(found)}, not ${words(expected)}`);
	if (found === "number" && !Number.isFinite(value)) throw new ShapeError(answer, field, "is not a finite number");
}

/**
 * Checks an object and everything in it that a shape names.
 * @param {string} answer Which answer it is in.
 * @param {string} field Its path, empty for the whole answer.
 * @param {any} value The value.
 * @param {object} shape The type, or the nested shape, of each required field.
 * @throws {ShapeError} At the first field that doesn't fit.
 */
function checkObject (answer, field, value, shape) {
	checkType(answer, field, value, "object");
	for (const [name, expected] of Object.entries(shape)) {
		const inner = field ? `${field}.${name}` : name;
		if (typeof expected === "string") checkType(answer, inner, value[name], expected);
		else checkObject(answer, inner, value[name], expected);
	}
}

/**
 * Checks the answer of `/equity/account/summary`.
 * @param {any} body The parsed answer.
 * @returns {object} The same summary.
 * @throws {ShapeError} When a field the figures use is missing or of another type.
 */
function checkSummary (body) {
	checkObject("summary", "", body, SUMMARY);
	return body;
}

/**
 * Checks the answer of `/equity/positions`.
 * @param {any} body The parsed answer.
 * @returns {object[]} The same positions.
 * @throws {ShapeError} When a field the figures use is missing or of another type; its `field` starts with the position's index, as in `[2].quantity`.
 */
function checkPositions (body) {
	checkType("positions", "", body, "array");
	body.forEach((position, index) => checkObject("positions", `[${index}]`, position, POSITION));
	return body;
}

module.exports = { ShapeError, checkPositions, checkSummary };
