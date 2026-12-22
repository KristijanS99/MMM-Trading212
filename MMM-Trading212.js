/**
 * MMM-Trading212: a Trading 212 portfolio at a glance.
 * The module asks its node helper for the figures over socket notifications;
 * only the helper reads the API key. All text reaches the page through
 * textContent, never innerHTML.
 */

/*
 * The languages in translations/, by MagicMirror²'s language code ("de",
 * "pt-br", "zh-cn"): a translator adds translations/<code>.json and its code
 * here (a browser page can't list a folder). Keep "en" first: MagicMirror²
 * falls back to the first file getTranslations() names, so a language that
 * isn't listed here shows English.
 */
const LANGUAGES = ["en"];

/** The layouts, by the `layout` option, with the method that draws each. */
const LAYOUTS = new Map([["summary", "summaryLayout"]]);

/** The shortest update interval: Trading 212 limits requests per account. */
const MIN_UPDATE_INTERVAL = 60 * 1000;

/** How many holdings the legend under the mix bar names. */
const LEGEND_SIZE = 3;

Module.register("MMM-Trading212", {
	requiresVersion: "2.38.0",

	defaults: {
		layout: "summary",
		colors: "soft",
		privacy: false,
		environment: "live",
		credentialsFile: "~/.config/trading212/credentials",
		label: "Trading 212",
		updateInterval: 5 * 60 * 1000,
		maxHoldings: 6,
		rotateInterval: 15 * 1000,
		showFooter: true,
		sampleData: false,
		sampleState: "live",
		// In the module's own folder; the node helper resolves it.
		snapshotDir: "data"
	},

	getScripts () {
		return [this.file("lib/t212-core.js")];
	},

	getStyles () {
		return [this.file("css/MMM-Trading212.css")];
	},

	getTranslations () {
		return Object.fromEntries(LANGUAGES.map((code) => [code, `translations/${code}.json`]));
	},

	start () {
		// Never log the config: it could hold a key by mistake.
		Log.info(`Starting module: ${this.name}`);
		/** The last answer's state, or null before the first one. */
		this.state = null;
		/** The last good data; an error clears it. */
		this.portfolio = null;
		this.message = null;
		/** Whether the data is drawn as too old. */
		this.stale = false;
		this.lastRequestAt = null;
		this.updateTimer = null;
		this.startTimers();
	},

	suspend () {
		this.stopTimers();
	},

	resume () {
		// Ask at once only when an update is due.
		const due = this.lastRequestAt === null || Date.now() - this.lastRequestAt >= this.updateInterval();
		this.startTimers(due);
		this.checkAge();
	},

	/**
	 * The configured update interval, or the default when it isn't a number.
	 * @returns {number} Milliseconds, at least a minute.
	 */
	updateInterval () {
		const { updateInterval } = this.config;
		return Math.max(Number.isFinite(updateInterval) ? updateInterval : this.defaults.updateInterval, MIN_UPDATE_INTERVAL);
	},

	startTimers (requestNow = true) {
		this.stopTimers();
		if (requestNow) this.request();
		this.updateTimer = setInterval(() => {
			this.request();
			this.checkAge();
		}, this.updateInterval());
	},

	stopTimers () {
		clearInterval(this.updateTimer);
		this.updateTimer = null;
	},

	/** Asks the helper for the figures. It shares fetches between requests. */
	request () {
		this.lastRequestAt = Date.now();
		const { credentialsFile, environment, snapshotDir, sampleData, sampleState } = this.config;
		this.sendSocketNotification("T212_REQUEST", {
			identifier: this.identifier,
			credentialsFile,
			environment,
			snapshotDir,
			sampleData,
			sampleState,
			timeZone: this.formatOptions().timeZone,
			// Names only: a key in config.js must not travel any further.
			configKeys: T212Core.keysInConfig(this.config)
		});
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "T212_DATA" || payload?.identifier !== this.identifier) return;
		const first = this.state === null;
		this.state = payload.state;
		this.message = payload.message ?? null;
		if (payload.data) this.portfolio = payload.data;
		else if (payload.state === "error") this.portfolio = null;
		// A helper that restarted without a connection has no data; the mirror
		// still does.
		if (payload.state === "offline" && this.portfolio) this.state = "connection-lost";
		this.stale = this.isStale();
		this.updateDom(first ? 300 : 0);
	},

	isStale () {
		return this.portfolio !== null && T212Core.isStale(this.portfolio.fetchedAt, Date.now(), this.updateInterval());
	},

	/**
	 * Redraws when the data has become too old since it was drawn, so that a
	 * helper that no longer answers doesn't leave the mirror looking live.
	 */
	checkAge () {
		const stale = this.isStale();
		if (stale === this.stale) return;
		this.stale = stale;
		this.updateDom();
	},

	// ---- Formatting ---------------------------------------------------------

	/**
	 * How MagicMirror²'s own config wants numbers and times.
	 * @returns {{locale: string, hour12: boolean, timeZone: string}} The options.
	 */
	formatOptions () {
		const mm = globalThis.config || {};
		return {
			locale: mm.locale || mm.language || "en-GB",
			hour12: mm.timeFormat === 12,
			timeZone: mm.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
		};
	},

	/**
	 * An amount in the account's currency, masked in privacy mode.
	 * @param {number} value The amount.
	 * @param {{signed?: boolean}} [options] Whether to put a plus before a gain.
	 * @returns {string} The text.
	 */
	money (value, { signed = false } = {}) {
		return T212Core.formatMoney(value, this.portfolio.figures.currency, this.formatOptions().locale, { privacy: Boolean(this.config.privacy), signed });
	},

	percent (fraction) {
		return T212Core.formatPct(fraction, this.formatOptions().locale);
	},

	// ---- DOM helpers --------------------------------------------------------

	el (tag, className, text) {
		const node = document.createElement(tag);
		if (className) node.className = className;
		if (text !== undefined && text !== null) node.textContent = String(text);
		return node;
	},

	/**
	 * A change with its arrow. The CSS draws the arrow; the direction is also
	 * there as a visually hidden word, for screen readers.
	 * @param {string} className The element's own class.
	 * @param {{abs?: number, pct: number|null, period?: string}} change The change as a fraction; also in money and with the period it covers, when given.
	 * @returns {HTMLElement} The element.
	 */
	change (className, { abs, pct, period }) {
		const direction = T212Core.shownDirection(pct);
		const node = this.el("div", `t212-chg ${className} t212-${direction}`);
		// The spaces keep the words apart for screen readers.
		if (direction !== "flat") node.append(this.el("span", "t212-sr", this.translate(direction === "up" ? "UP" : "DOWN")), document.createTextNode(" "));
		const amount = abs === undefined ? "" : `${this.money(abs, { signed: true })} · `;
		node.append(document.createTextNode(`${amount}${this.percent(pct)}`));
		if (period) node.append(document.createTextNode(" "), this.el("span", "t212-period", period));
		return node;
	},

	// ---- The module ---------------------------------------------------------

	getDom () {
		const layout = LAYOUTS.has(this.config.layout) ? this.config.layout : this.defaults.layout;
		const classes = ["mmm-trading212", `t212-${layout}`];
		if (this.config.colors === "mono") classes.push("t212-mono");
		if (this.config.privacy) classes.push("t212-private");
		const root = this.el("div", classes.join(" "));

		const label = String(this.config.label ?? "").trim();
		if (label) root.append(this.el("div", "t212-label", label));

		if (this.state === null) {
			root.append(this.skeleton());
		} else if (!this.portfolio) {
			root.append(this.el("div", "t212-msg", this.problemText()));
		} else {
			const { body, facts } = this[LAYOUTS.get(layout)](this.portfolio);
			const wrap = this.el("div", `t212-body${this.stale ? " t212-stale" : ""}`);
			wrap.append(...body);
			root.append(wrap, ...this.footer(facts));
		}
		return root;
	},

	/**
	 * What is wrong while there is no data.
	 * @returns {string} The text.
	 */
	problemText () {
		if (this.message) return this.translate(this.message.key, this.message.values);
		const minutes = Math.round(this.updateInterval() / 60000);
		const when = minutes <= 1 ? this.translate("A_MINUTE") : this.translate("MINUTES", { minutes });
		return this.translate("NO_CONNECTION", { when });
	},

	skeleton () {
		const wrap = this.el("div", "t212-skeleton");
		for (const part of ["total", "change", "mix", "legend"]) wrap.append(this.el("div", `t212-skel t212-skel-${part}`));
		return wrap;
	},

	/**
	 * The footer: the layout's facts and the update time. A lost connection is
	 * told even when the footer is off.
	 * @param {string} facts The layout's own text.
	 * @returns {HTMLElement[]} The footer, or nothing.
	 */
	footer (facts) {
		const lost = this.state === "connection-lost";
		if (!this.config.showFooter && !lost) return [];
		const { locale, ...options } = this.formatOptions();
		const time = T212Core.formatTime(this.portfolio.fetchedAt, locale, options);
		const foot = this.el("div", "t212-foot");
		if (this.config.showFooter) foot.append(this.el("span", null, facts));
		foot.append(this.el("span", null, this.translate(lost ? "CONNECTION_LOST" : "UPDATED", { time })));
		return [foot];
	},

	// ---- Layouts ------------------------------------------------------------
	// Each takes the data and returns the body's nodes and the footer's facts.

	summaryLayout ({ figures, today }) {
		const { total, returnAbs, returnPct, invested, cash, holdings } = figures;
		const changes = this.el("div", "t212-changes");
		changes.append(this.change("t212-return", { abs: returnAbs, pct: returnPct, period: this.translate("ALL_TIME") }));
		if (today) changes.append(this.change("t212-today", { pct: today.pct, period: this.translate("TODAY_CHANGE") }));

		const body = [this.el("div", "t212-total", this.money(total)), changes];
		if (holdings.length > 0) body.push(...this.mix(holdings));
		const facts = [this.translate("INVESTED", { amount: this.money(invested) }), this.translate("CASH", { amount: this.money(cash) })];
		return { body, facts: facts.join(" · ") };
	},

	/**
	 * The bar of every holding's share, and the legend of the largest.
	 * @param {object[]} holdings The holdings, largest first; at least one.
	 * @returns {HTMLElement[]} The bar and the legend.
	 */
	mix (holdings) {
		const parts = T212Core.mixBar(holdings);
		const bar = this.el("div", "t212-mix");
		for (const { share, rank } of parts) {
			const span = this.el("span", `t212-r${rank}`);
			span.style.flex = String(share);
			bar.append(span);
		}

		const legend = this.el("div", "t212-legend");
		for (const { name, share, rank } of parts.slice(0, LEGEND_SIZE)) {
			const entry = this.el("span", "t212-key");
			entry.append(this.el("i", `t212-r${rank}`), this.el("span", "t212-name", name), document.createTextNode(` ${this.percent(share)}`));
			legend.append(entry);
		}
		if (parts.length > LEGEND_SIZE) legend.append(this.el("span", "t212-rest", `+${parts.length - LEGEND_SIZE}`));
		return [bar, legend];
	}
});
