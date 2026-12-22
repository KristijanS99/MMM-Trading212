/**
 * The sample portfolio: a made-up account for screenshots, tests and trying
 * the module out, with no network, file or key. Its numbers are the same in
 * every run; only the times follow the clock. The companies are real, but
 * the prices and amounts are not.
 */

const { figures, todayChange } = require("./t212-core.js");

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const LINE_DAYS = 30;
const LINE_POINTS = 120;
const CASH = { availableToTrade: 86.4, reservedForOrders: 0, inPies: 41.25 };
/** Today's change, in dollars. */
const TODAY = 124.6;
/** Dollars per unit of each price currency. */
const RATES = { USD: 1, GBX: 0.0134 };

/** Ticker, name, price currency, quantity, average price paid, price now. */
const HOLDINGS = [
	["MSFT_US_EQ", "Microsoft", "USD", 4.2, 382.1, 468.35],
	["AAPL_US_EQ", "Apple", "USD", 7.5, 188.4, 241.8],
	["NVDA_US_EQ", "Nvidia", "USD", 9.8, 96.25, 171.4],
	["GOOGL_US_EQ", "Alphabet", "USD", 7.1, 148.9, 203.65],
	["AMZN_US_EQ", "Amazon", "USD", 5.6, 171.3, 224.9],
	["V_US_EQ", "Visa", "USD", 3.4, 268.5, 327.2],
	["COST_US_EQ", "Costco", "USD", 1.05, 742.6, 921.5],
	["JPM_US_EQ", "JPMorgan Chase", "USD", 3.3, 194.7, 268.1],
	["ASML_US_EQ", "ASML", "USD", 0.95, 861.2, 798.4],
	["GSKl_EQ", "GSK", "GBX", 38, 1512.5, 1684.5],
	["KO_US_EQ", "Coca-Cola", "USD", 10.6, 61.3, 69.85],
	["PG_US_EQ", "Procter & Gamble", "USD", 4.3, 158.2, 163.7],
	["MCD_US_EQ", "McDonald's", "USD", 2.2, 281.4, 302.6],
	["JNJ_US_EQ", "Johnson & Johnson", "USD", 3.7, 154.8, 172.3],
	["DIS_US_EQ", "Disney", "USD", 5.2, 102.6, 110.45],
	["ADBE_US_EQ", "Adobe", "USD", 1.3, 512.8, 389.6],
	["O_US_EQ", "Realty Income", "USD", 7.9, 56.1, 57.9],
	["PEP_US_EQ", "PepsiCo", "USD", 2.8, 168.9, 146.2],
	["NKE_US_EQ", "Nike", "USD", 4.9, 93.7, 71.35],
	["SBUX_US_EQ", "Starbucks", "USD", 3.1, 88.2, 94.6]
];

const cents = (value) => Math.round(value * 100) / 100;

/** The account's positions, as the API gives them. */
const SAMPLE_POSITIONS = HOLDINGS.map(([ticker, name, currency, quantity, averagePricePaid, currentPrice]) => {
	const totalCost = cents(quantity * averagePricePaid * RATES[currency]);
	const currentValue = cents(quantity * currentPrice * RATES[currency]);
	return {
		instrument: { ticker, name, currency },
		quantity,
		currentPrice,
		averagePricePaid,
		walletImpact: { currency: "USD", totalCost, currentValue, unrealizedProfitLoss: cents(currentValue - totalCost) }
	};
});

const sumOf = (field) => cents(SAMPLE_POSITIONS.reduce((sum, { walletImpact }) => sum + walletImpact[field], 0));

/** The account's summary, as the API gives it. */
const SAMPLE_SUMMARY = {
	id: 1,
	currency: "USD",
	totalValue: cents(sumOf("currentValue") + CASH.availableToTrade + CASH.inPies),
	cash: CASH,
	investments: {
		currentValue: sumOf("currentValue"),
		totalCost: sumOf("totalCost"),
		realizedProfitLoss: 0,
		unrealizedProfitLoss: sumOf("unrealizedProfitLoss")
	}
};

/**
 * A repeatable source of numbers (mulberry32).
 * @param {string} text What the numbers depend on.
 * @returns {() => number} Gives the next number, from 0 up to 1.
 */
function randomFrom (text) {
	let seed = 0;
	for (const char of text) seed = Math.imul(seed, 31) + char.codePointAt(0) | 0;
	return () => {
		seed = seed + 0x6D2B79F5 | 0;
		let mixed = Math.imul(seed ^ seed >>> 15, 1 | seed);
		mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
		return ((mixed ^ mixed >>> 14) >>> 0) / 4294967296;
	};
}

/**
 * A holding's made-up prices over 30 days, ending at its price now.
 * @param {{ticker: string, price: number, returnAbs: number}} holding The holding.
 * @returns {number[]} The prices, oldest first.
 */
function pricesOf ({ ticker, price, returnAbs }) {
	const random = randomFrom(ticker);
	const last = LINE_POINTS - 1;
	// A winner rose over the month and a loser fell, by 2% to 10%.
	const start = price * (1 - Math.sign(returnAbs) * (0.02 + random() * 0.08));
	const walk = [0];
	while (walk.length <= last) walk.push(walk.at(-1) + random() - 0.5);
	// The walk is bent so that it begins and ends on the straight line.
	return walk.map((step, i) => cents(start + (price - start) * i / last + (step - walk[last] * i / last) * price * 0.008));
}

const FIGURES = figures(SAMPLE_SUMMARY, SAMPLE_POSITIONS);
const PRICES = FIGURES.holdings.map((holding) => ({ ...holding, prices: pricesOf(holding) }));

/**
 * The sample data as if fetched at a time.
 * @param {number} fetchedAt The time in ms.
 * @returns {{figures: object, today: object, lines: object, fetchedAt: number}} The data.
 */
function sampleData (fetchedAt) {
	const timeOf = (i) => Math.round(fetchedAt - LINE_DAYS * DAY * (1 - i / (LINE_POINTS - 1)));
	return {
		figures: FIGURES,
		today: todayChange(FIGURES.total, cents(FIGURES.total - TODAY)),
		lines: Object.fromEntries(PRICES.map(({ ticker, priceCurrency, prices }) => [ticker, prices.map((v, i) => ({ t: timeOf(i), v, currency: priceCurrency }))])),
		fetchedAt
	};
}

/**
 * The answer for a `sampleState`, in the form the node helper sends.
 * @param {string} state "live", "loading", "stale", "offline", "connection-lost" or "error"; anything else is "live".
 * @param {number} now The time in ms.
 * @returns {{state: string, data?: object, message?: {key: string, values: object}}|null} The answer, or null for "loading", which never gets one.
 */
function sampleReply (state, now) {
	switch (state) {
		case "loading": return null;
		case "stale": return { state, data: sampleData(now - DAY), message: { key: "RATE_LIMITED", values: {} } };
		case "offline": return { state };
		case "connection-lost": return { state, data: sampleData(now - 10 * MINUTE) };
		case "error": return { state, message: { key: "KEY_REJECTED", values: {} } };
		default: return { state: "live", data: sampleData(now) };
	}
}

module.exports = { SAMPLE_POSITIONS, SAMPLE_SUMMARY, sampleReply };
