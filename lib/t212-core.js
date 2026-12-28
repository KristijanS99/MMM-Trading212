/**
 * MMM-Trading212: pure logic shared by the node helper, the browser side and
 * the tests. No DOM, no network. Loaded as a plain script in MagicMirror²
 * (global `T212Core`) and with `require` in Node.
 */
(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) {
		module.exports = api;
	} else {
		root.T212Core = api;
	}
}(typeof globalThis === "undefined" ? this : globalThis, function () {
	const DASH = "–";
	const MASK = "•••";

	/** Config options that would hold a secret, which `config.js` must not. */
	const KEY_OPTIONS = ["apiKey", "apiSecret", "key"];

	/** How the API writes pence; "GBP" is pounds, so case matters. */
	const PENCE = ["GBX", "GBp"];

	/**
	 * The figures the module shows, from the API's two answers. Values are in
	 * the account's currency; a holding's prices are in its own currency.
	 * @param {object} summary The account summary, as `checkSummary` accepts it.
	 * @param {object[]} positions The positions, as `checkPositions` accepts them.
	 * @returns {{currency: string, total: number, invested: number, cash: number, returnAbs: number, returnPct: number|null, holdings: {ticker: string, name: string, value: number, returnAbs: number, returnPct: number|null, share: number, quantity: number, avgPrice: number, price: number, priceCurrency: string}[]}} The figures. Percentages and shares are fractions; a percentage is null when nothing was paid. Holdings are largest first, those of equal value by ticker.
	 */
	function figures (summary, positions) {
		const { cash, investments } = summary;
		const sum = positions.reduce((total, { walletImpact }) => total + walletImpact.currentValue, 0);
		const holdings = positions.map(({ instrument, walletImpact, quantity, averagePricePaid, currentPrice }) => ({
			ticker: instrument.ticker,
			name: instrument.name,
			value: walletImpact.currentValue,
			returnAbs: walletImpact.unrealizedProfitLoss,
			returnPct: returnOn(walletImpact),
			share: sum === 0 ? 0 : walletImpact.currentValue / sum,
			quantity,
			avgPrice: averagePricePaid,
			price: currentPrice,
			priceCurrency: instrument.currency
		}));
		holdings.sort((a, b) => b.value - a.value || (a.ticker < b.ticker ? -1 : 1));
		return {
			currency: summary.currency,
			total: summary.totalValue,
			invested: investments.totalCost,
			cash: cash.availableToTrade + cash.inPies,
			returnAbs: investments.unrealizedProfitLoss,
			returnPct: returnOn(investments),
			holdings
		};
	}

	/**
	 * The return as a fraction of what was paid.
	 * @param {{totalCost: number, unrealizedProfitLoss: number}} amounts The cost and the profit.
	 * @returns {number|null} The fraction, or null when nothing was paid.
	 */
	function returnOn ({ totalCost, unrealizedProfitLoss }) {
		return totalCost === 0 ? null : unrealizedProfitLoss / totalCost;
	}

	/**
	 * Today's change of the total.
	 * @param {number} total The total now.
	 * @param {number|null} baseline The total at the end of the previous day.
	 * @returns {{abs: number, pct: number}|null} The change in money and as a fraction, or null without a total or a baseline to compare with.
	 */
	function todayChange (total, baseline) {
		if (!Number.isFinite(total) || !Number.isFinite(baseline) || baseline === 0) return null;
		const abs = total - baseline;
		return { abs, pct: abs / baseline };
	}

	/**
	 * A locale `Intl` accepts.
	 * @param {string} [locale] The mirror's locale.
	 * @returns {string|undefined} The locale, or undefined (the runtime's default) when it is missing or invalid.
	 */
	function usableLocale (locale) {
		try {
			Intl.getCanonicalLocales(locale);
			return locale;
		} catch {
			return undefined;
		}
	}

	/**
	 * Formats an amount in a currency. A code `Intl` rejects is written after
	 * the number instead.
	 * @param {number} value The amount.
	 * @param {string} currency The currency code.
	 * @param {string} [locale] The mirror's locale.
	 * @param {object} [options] More `Intl.NumberFormat` options.
	 * @returns {string} The text.
	 */
	function formatCurrency (value, currency, locale, options = {}) {
		const usable = usableLocale(locale);
		try {
			return new Intl.NumberFormat(usable, { style: "currency", currency, ...options }).format(value);
		} catch {
			const number = new Intl.NumberFormat(usable, { minimumFractionDigits: 2, maximumFractionDigits: 2, ...options }).format(value);
			return currency ? `${number} ${currency}` : number;
		}
	}

	/**
	 * Formats an amount of money: whole units from 1,000 (either sign), the
	 * currency's own decimals below. An amount that rounds to zero has no sign.
	 * @param {number} value The amount.
	 * @param {string} currency The account's currency.
	 * @param {string} [locale] The mirror's locale.
	 * @param {{privacy?: boolean, signed?: boolean}} [options] Whether to mask the amount, and whether to put a plus before a gain.
	 * @returns {string} The text, "•••" with privacy, or "–" when there is no amount.
	 */
	function formatMoney (value, currency, locale, { privacy = false, signed = false } = {}) {
		if (privacy) return MASK;
		if (!Number.isFinite(value)) return DASH;
		const digits = Math.abs(value) >= 1000 ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {};
		return formatCurrency(value, currency, locale, { signDisplay: signed ? "exceptZero" : "negative", ...digits });
	}

	/**
	 * Formats an instrument's price in its own currency. London prices come in
	 * pence and stay in pence: "1,234.5p".
	 * @param {number} value The price.
	 * @param {string} currency The instrument's currency.
	 * @param {string} [locale] The mirror's locale.
	 * @param {{privacy?: boolean}} [options] Whether to mask the price.
	 * @returns {string} The text, "•••" with privacy, or "–" when there is no price.
	 */
	function formatPrice (value, currency, locale, { privacy = false } = {}) {
		if (privacy) return MASK;
		if (!Number.isFinite(value)) return DASH;
		if (PENCE.includes(currency)) {
			return `${new Intl.NumberFormat(usableLocale(locale), { maximumFractionDigits: 2 }).format(value)}p`;
		}
		return formatCurrency(value, currency, locale);
	}

	/**
	 * Formats a fraction as a percentage with one decimal and no sign: the
	 * arrow beside it shows the direction.
	 * @param {number|null} fraction The fraction, 0.151 for 15.1%.
	 * @param {string} [locale] The mirror's locale.
	 * @returns {string} The text, or "–" when there is no percentage.
	 */
	function formatPct (fraction, locale) {
		if (!Number.isFinite(fraction)) return DASH;
		return new Intl.NumberFormat(usableLocale(locale), { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.abs(fraction));
	}

	/**
	 * Formats a number of shares, with at most 4 decimals.
	 * @param {number} quantity The number of shares.
	 * @param {string} [locale] The mirror's locale.
	 * @returns {string} The text, or "–" when there is no number.
	 */
	function formatQuantity (quantity, locale) {
		if (!Number.isFinite(quantity)) return DASH;
		return new Intl.NumberFormat(usableLocale(locale), { maximumFractionDigits: 4 }).format(quantity);
	}

	/**
	 * The direction of a change, by its exact sign. Nothing is rounded: a gain
	 * of 0.01% is "up", although `formatPct` shows it as "0.0%".
	 * @param {number|null} value The change.
	 * @returns {"up"|"down"|"flat"} The direction; "flat" when there is no change or no number.
	 */
	function direction (value) {
		if (!Number.isFinite(value) || value === 0) return "flat";
		return value > 0 ? "up" : "down";
	}

	/**
	 * The direction to show beside a percentage. It agrees with the text of
	 * `formatPct`: a change shown as "0.0%" is "flat".
	 * @param {number|null} fraction The change as a fraction.
	 * @returns {"up"|"down"|"flat"} The direction.
	 */
	function shownDirection (fraction) {
		return formatPct(fraction, "en") === "0.0%" ? "flat" : direction(fraction);
	}

	/**
	 * Formats a time of day, "08:41" or "8:41 AM".
	 * @param {number} time Epoch milliseconds.
	 * @param {string} [locale] The mirror's locale.
	 * @param {{hour12?: boolean, timeZone?: string}} [options] Whether to use the 12-hour clock, and the time zone; the runtime's own is used when it is missing or invalid.
	 * @returns {string} The text.
	 */
	function formatTime (time, locale, { hour12 = false, timeZone } = {}) {
		const clock = hour12 ? { hour: "numeric", hourCycle: "h12" } : { hour: "2-digit", hourCycle: "h23" };
		const format = (zone) => new Intl.DateTimeFormat(usableLocale(locale), { ...clock, minute: "2-digit", timeZone: zone }).format(time);
		try {
			return format(timeZone);
		} catch {
			return format(undefined);
		}
	}

	/**
	 * Whether two times are on the same local calendar day.
	 * @param {number} a Epoch milliseconds.
	 * @param {number} b Epoch milliseconds.
	 * @param {string} [timeZone] The time zone; the runtime's own is used when it is missing or invalid.
	 * @returns {boolean} True when they are.
	 */
	function sameDay (a, b, timeZone) {
		const options = { year: "numeric", month: "numeric", day: "numeric" };
		let format;
		try {
			format = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
		} catch {
			format = new Intl.DateTimeFormat("en-US", options);
		}
		return format.format(a) === format.format(b);
	}

	/**
	 * The parts of the mix bar: every holding, with a rank for its grey.
	 * @param {{ticker: string, name: string, share: number}[]} holdings The holdings, largest first.
	 * @param {number} [top] How many holdings get a grey of their own.
	 * @returns {{ticker: string, name: string, share: number, rank: number}[]} The parts; every holding after the top ones has the rank `top`.
	 */
	function mixBar (holdings, top = 5) {
		return holdings.map(({ ticker, name, share }, index) => ({ ticker, name, share, rank: Math.min(index, top) }));
	}

	/**
	 * The SVG path of a line. Each point is placed by its time, because the
	 * points are unevenly spaced when the mirror was off for a while. The line
	 * spans the whole width and keeps 2 units free above and below; a flat one
	 * is in the middle.
	 * @param {{t: number, v: number}[]} points The points, oldest first. Those without a finite time and value are left out.
	 * @param {number} width The drawing's width.
	 * @param {number} height The drawing's height.
	 * @returns {string} The path data, or "" when there aren't 2 points at different times.
	 */
	function sparkPath (points, width, height) {
		const usable = (points ?? []).filter(({ t, v }) => Number.isFinite(t) && Number.isFinite(v));
		if (usable.length < 2) return "";
		const start = usable[0].t;
		const span = usable.at(-1).t - start;
		if (span <= 0) return "";
		const pad = 2;
		const values = usable.map(({ v }) => v);
		const min = Math.min(...values);
		const range = Math.max(...values) - min;
		const round = (x) => Math.round(x * 10) / 10;
		return usable.map(({ t, v }, i) => {
			const x = round((t - start) / span * width);
			const y = round(range === 0 ? height / 2 : height - pad - (v - min) / range * (height - 2 * pad));
			return `${i === 0 ? "M" : "L"}${x} ${y}`;
		}).join("");
	}

	/**
	 * Whether the data is too old to show as current: more than 3 update
	 * intervals.
	 * @param {number} fetchedAt When it was fetched, in epoch milliseconds.
	 * @param {number} now Epoch milliseconds.
	 * @param {number} updateInterval The module's update interval in milliseconds.
	 * @returns {boolean} True when stale, or never fetched.
	 */
	function isStale (fetchedAt, now, updateInterval) {
		return !Number.isFinite(fetchedAt) || now - fetchedAt > 3 * updateInterval;
	}

	/**
	 * Which options of a config hold a key or secret. `config.js` is served to
	 * every browser that opens the mirror, so they must not be there.
	 * @param {object} [config] The module's config.
	 * @returns {string[]} The options' names, never their values.
	 */
	function keysInConfig (config) {
		return KEY_OPTIONS.filter((name) => {
			const value = config?.[name];
			return typeof value === "string" ? value.trim() !== "" : value !== undefined && value !== null;
		});
	}

	return { KEY_OPTIONS, figures, todayChange, formatMoney, formatPrice, formatPct, formatQuantity, formatTime, sameDay, direction, shownDirection, mixBar, sparkPath, isStale, keysInConfig };
}));
