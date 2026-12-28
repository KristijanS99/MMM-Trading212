/**
 * MMM-Trading212: a Trading 212 portfolio at a glance.
 * The module asks its node helper for the figures over socket notifications;
 * only the helper reads the API key. All text reaches the page through
 * textContent, never innerHTML.
 */

// The block keeps this file's names out of the global scope, which all modules
// share: a second module with a `const` of the same name would fail to load.
{
	/*
	 * The languages in translations/, by MagicMirror²'s language code ("de",
	 * "pt-br", "zh-cn"): a translator adds translations/<code>.json and its code
	 * here (a browser page can't list a folder). Keep "en" first: MagicMirror²
	 * falls back to the first file getTranslations() names, so a language that
	 * isn't listed here shows English.
	 */
	const LANGUAGES = ["en"];

	/** The layouts, by the `layout` option, with the method that draws each. */
	const LAYOUTS = new Map([
		["summary", "summaryLayout"],
		["holdings", "holdingsLayout"],
		["featured", "featuredLayout"]
	]);

	/** The shortest update interval: Trading 212 limits requests per account. */
	const MIN_UPDATE_INTERVAL = 60 * 1000;

	/** The shortest time a holding is in front in `featured`. */
	const MIN_ROTATE_INTERVAL = 5 * 1000;

	/** The longest interval a timer can have; a longer one would fire at once. */
	const MAX_TIMER = 2 ** 31 - 1;

	/** How many holdings the legend under the mix bar names. */
	const LEGEND_SIZE = 3;

	/** With more holdings than this, `featured` shows no dots. */
	const MAX_DOTS = 30;

	const SVG_NS = "http://www.w3.org/2000/svg";
	/** The price line's drawing size; the CSS sets its size on the mirror. */
	const SPARK_WIDTH = 300;
	const SPARK_HEIGHT = 50;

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
			this.rotateTimer = null;
			/** The holding in front in `featured`, and its position. */
			this.front = { ticker: null, index: 0 };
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
			const wanted = Number.isFinite(updateInterval) ? updateInterval : this.defaults.updateInterval;
			return Math.min(Math.max(wanted, MIN_UPDATE_INTERVAL), MAX_TIMER);
		},

		/**
		 * How long each holding is in front in `featured`.
		 * @returns {number} Milliseconds, or 0 for no rotation: when it is configured as 0, negative or not a number.
		 */
		rotateInterval () {
			const { rotateInterval } = this.config;
			if (!Number.isFinite(rotateInterval) || rotateInterval <= 0) return 0;
			return Math.min(Math.max(rotateInterval, MIN_ROTATE_INTERVAL), MAX_TIMER);
		},

		/**
		 * The configured layout, or the default when there is no such layout.
		 * @returns {string} A key of `LAYOUTS`.
		 */
		layout () {
			return LAYOUTS.has(this.config.layout) ? this.config.layout : this.defaults.layout;
		},

		startTimers (requestNow = true) {
			this.stopTimers();
			if (requestNow) this.request();
			this.updateTimer = setInterval(() => {
				// First, while lastRequestAt is still the previous request's.
				this.checkAge();
				this.request();
			}, this.updateInterval());
			this.updateRotation();
		},

		stopTimers () {
			clearInterval(this.updateTimer);
			clearInterval(this.rotateTimer);
			this.updateTimer = null;
			this.rotateTimer = null;
		},

		/**
		 * Starts or stops the rotation, as the layout and the holdings need it. A
		 * running one is left alone, so that an update doesn't reset its clock.
		 */
		updateRotation () {
			const suspended = this.updateTimer === null;
			const rotates = !suspended && this.layout() === "featured" && this.rotateInterval() > 0 && this.holdings().length > 1;
			if (rotates && this.rotateTimer === null) {
				this.rotateTimer = setInterval(() => this.rotate(), this.rotateInterval());
			} else if (!rotates) {
				clearInterval(this.rotateTimer);
				this.rotateTimer = null;
			}
		},

		/** Puts the next holding in front, or the first after the last. */
		rotate () {
			this.putInFront((this.front.index + 1) % this.holdings().length);
			this.updateDom(600);
		},

		putInFront (index) {
			this.front = { ticker: this.holdings()[index].ticker, index };
		},

		/**
		 * Finds the holding in front again after an update. One that is gone gives
		 * way to the one now at its position, or to the first. Without rotation it
		 * is always the largest.
		 */
		keepFront () {
			const holdings = this.holdings();
			if (holdings.length === 0) return;
			if (this.rotateInterval() === 0) {
				this.putInFront(0);
				return;
			}
			const found = holdings.findIndex(({ ticker }) => ticker === this.front.ticker);
			const index = found === -1 ? this.front.index : found;
			this.putInFront(index < holdings.length ? index : 0);
		},

		/**
		 * The holdings of the last good data.
		 * @returns {object[]} The holdings, largest first; none without data.
		 */
		holdings () {
			return this.portfolio?.figures.holdings ?? [];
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
				updateInterval: this.updateInterval(),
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
			if (payload.state === "offline" && this.portfolio) {
				this.state = "connection-lost";
				this.dropOldChange();
			}
			this.stale = this.isStale();
			this.keepFront();
			this.updateRotation();
			this.updateDom(first ? 300 : 0);
		},

		isStale () {
			return this.portfolio !== null && T212Core.isStale(this.portfolio.fetchedAt, Date.now(), this.updateInterval());
		},

		/**
		 * Removes today's change from data of an earlier day. The helper does so
		 * itself; this is for data the page keeps without its answer.
		 * @returns {boolean} Whether there was one to remove.
		 */
		dropOldChange () {
			if (!this.portfolio?.today || T212Core.sameDay(this.portfolio.fetchedAt, Date.now(), this.formatOptions().timeZone)) return false;
			this.portfolio = { ...this.portfolio, today: null };
			return true;
		},

		/**
		 * Redraws when the data has become too old since it was drawn, or its
		 * change is no longer today's, so that a helper that no longer answers
		 * doesn't leave the mirror looking live.
		 */
		checkAge () {
			const stale = this.isStale();
			// Just after midnight the change stays until a request made on the new
			// day has gone unanswered. The sample's old figures show one on purpose.
			const { timeZone } = this.formatOptions();
			const unanswered = stale || T212Core.sameDay(this.lastRequestAt, Date.now(), timeZone);
			const dropped = unanswered && !this.config.sampleData && this.dropOldChange();
			if (stale === this.stale && !dropped) return;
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
			const layout = this.layout();
			const classes = ["mmm-trading212", `t212-${layout}`];
			if (this.config.colors === "mono") classes.push("t212-mono");
			if (this.config.privacy) classes.push("t212-private");
			const root = this.el("div", classes.join(" "));

			const drawn = this.portfolio ? this[LAYOUTS.get(layout)](this.portfolio) : null;
			root.append(...this.header(drawn?.headline));

			if (this.state === null) {
				root.append(this.skeleton());
			} else if (!drawn) {
				root.append(this.el("div", "t212-msg", this.problemText()));
			} else {
				const wrap = this.el("div", `t212-body${this.stale ? " t212-stale" : ""}`);
				wrap.append(...drawn.body);
				root.append(wrap, ...this.footer(drawn.facts));
			}
			return root;
		},

		/**
		 * The header: the label, with the layout's headline beside it if it has one.
		 * @param {Node[]} [headline] The headline's nodes.
		 * @returns {HTMLElement[]} The header, or nothing when it would be empty.
		 */
		header (headline) {
			const label = String(this.config.label ?? "").trim();
			if (!headline) return label ? [this.el("div", "t212-label", label)] : [];
			const header = this.el("div", "t212-label t212-split");
			const aside = this.el("span", `t212-headline${this.stale ? " t212-stale" : ""}`);
			aside.append(...headline);
			if (label) header.append(this.el("span", "t212-title", label));
			header.append(aside);
			return [header];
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
		 * @param {string|HTMLElement} facts The layout's own text or element.
		 * @returns {HTMLElement[]} The footer, or nothing.
		 */
		footer (facts) {
			const lost = this.state === "connection-lost";
			if (!this.config.showFooter && !lost) return [];
			const { locale, ...options } = this.formatOptions();
			const time = T212Core.formatTime(this.portfolio.fetchedAt, locale, options);
			const foot = this.el("div", "t212-foot");
			if (this.config.showFooter) foot.append(typeof facts === "string" ? this.el("span", null, facts) : facts);
			foot.append(this.el("span", null, this.translate(lost ? "CONNECTION_LOST" : "UPDATED", { time })));
			return [foot];
		},

		// ---- Layouts ------------------------------------------------------------
		// Each takes the data and returns the body's nodes, the footer's facts and,
		// if it has one, the headline that goes beside the label.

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
			const keys = this.el("div", "t212-keys");
			for (const { name, share, rank } of parts.slice(0, LEGEND_SIZE)) {
				const entry = this.el("span", "t212-key");
				entry.append(this.el("i", `t212-r${rank}`), this.el("span", "t212-name", name), document.createTextNode(` ${this.percent(share)}`));
				keys.append(entry);
			}
			legend.append(keys);
			if (parts.length > LEGEND_SIZE) legend.append(this.el("span", "t212-rest", `+${parts.length - LEGEND_SIZE}`));
			return [bar, legend];
		},

		holdingsLayout ({ figures, today }) {
			const { total, returnPct, holdings } = figures;
			const top = this.el("div", "t212-top");
			top.append(this.el("div", "t212-total", this.money(total)), this.change("t212-return", { pct: returnPct }));

			const body = [top];
			const shown = holdings.slice(0, this.maxHoldings());
			if (shown.length > 0) {
				const rows = this.el("div", "t212-rows");
				rows.append(...shown.map((holding) => this.row(holding)));
				body.push(rows);
			}
			const more = holdings.length - shown.length;
			if (more > 0) body.push(this.el("div", "t212-more", this.translate("MORE", { count: more })));
			const facts = today ? this.change("t212-today", { ...today, period: this.translate("TODAY_CHANGE") }) : "";
			return { body, facts };
		},

		/**
		 * How many rows `holdings` shows at most.
		 * @returns {number} A whole number from 1; the default when the configured one isn't.
		 */
		maxHoldings () {
			const { maxHoldings } = this.config;
			return typeof maxHoldings === "number" && maxHoldings >= 1 ? Math.floor(maxHoldings) : this.defaults.maxHoldings;
		},

		row ({ name, value, returnPct }) {
			const row = this.el("div", "t212-row");
			row.append(this.el("div", "t212-name", name), this.el("div", "t212-value", this.money(value)), this.change("t212-return", { pct: returnPct }));
			return row;
		},

		featuredLayout ({ figures, lines }) {
			const { total, returnPct, holdings } = figures;
			const headline = [this.el("span", "t212-total", this.money(total)), document.createTextNode(" "), this.change("t212-return", { pct: returnPct })];
			if (holdings.length === 0) return { headline, body: [this.el("div", "t212-msg", this.translate("NO_HOLDINGS"))], facts: "" };

			const { index } = this.front;
			const holding = holdings[index];
			const lineOf = ({ ticker }) => (Object.hasOwn(lines, ticker) ? lines[ticker] : []);
			const front = this.frontHolding(holding, index, holdings.length);
			const spark = this.spark(lineOf(holding));
			if (spark) front.append(spark);
			// The same height for every holding, once any of them has a line.
			else if (holdings.some((other) => this.spark(lineOf(other)))) front.append(this.el("div", "t212-no-spark"));
			const body = [front];
			if (holdings.length > 1 && holdings.length <= MAX_DOTS) {
				const dots = this.el("div", "t212-dots");
				dots.append(...holdings.map((_, i) => this.el("i", i === index ? "t212-on" : "")));
				body.push(dots);
			}
			return { headline, body, facts: "" };
		},

		/**
		 * The holding in front in `featured`, without its price line.
		 * @param {object} holding The holding.
		 * @param {number} index Its position, from 0.
		 * @param {number} count The number of holdings.
		 * @returns {HTMLElement} The element.
		 */
		frontHolding (holding, index, count) {
			const { name, share, value, returnAbs, returnPct } = holding;
			const front = this.el("div", "t212-front");
			const figures = this.el("div", "t212-figures");
			figures.append(this.el("div", "t212-value", this.money(value)), this.change("t212-return", { abs: returnAbs, pct: returnPct }));
			front.append(
				this.el("div", "t212-position", this.translate("POSITION", { index: index + 1, count, share: this.percent(share) })),
				this.el("div", "t212-name", name),
				figures
			);
			// How many shares there are would give the masked amounts away.
			if (!this.config.privacy) front.append(this.el("div", "t212-paid", this.paidText(holding)));
			return front;
		},

		/**
		 * The shares held, the average price paid and the price now.
		 * @param {object} holding The holding.
		 * @returns {string} The text, with the prices in the holding's own currency.
		 */
		paidText ({ quantity, avgPrice, price, priceCurrency }) {
			const { locale } = this.formatOptions();
			const shares = T212Core.formatQuantity(quantity, locale);
			return this.translate(shares === T212Core.formatQuantity(1, locale) ? "ONE_SHARE_PAID_NOW" : "SHARES_PAID_NOW", {
				quantity: shares,
				paid: T212Core.formatPrice(avgPrice, priceCurrency, locale),
				price: T212Core.formatPrice(price, priceCurrency, locale)
			});
		},

		/**
		 * A price line, in the colour of its own change from first to last.
		 * @param {{t: number, v: number}[]} points The points, oldest first.
		 * @returns {SVGElement|null} The drawing, or null when there is no line yet.
		 */
		spark (points) {
			const path = T212Core.sparkPath(points, SPARK_WIDTH, SPARK_HEIGHT);
			if (!path) return null;
			const svg = document.createElementNS(SVG_NS, "svg");
			svg.setAttribute("class", `t212-spark t212-${T212Core.direction(points.at(-1).v - points[0].v)}`);
			svg.setAttribute("viewBox", `0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`);
			svg.setAttribute("preserveAspectRatio", "none");
			svg.setAttribute("aria-hidden", "true");
			const area = document.createElementNS(SVG_NS, "path");
			area.setAttribute("class", "t212-area");
			area.setAttribute("d", `${path}L${SPARK_WIDTH} ${SPARK_HEIGHT}L0 ${SPARK_HEIGHT}Z`);
			const line = document.createElementNS(SVG_NS, "path");
			line.setAttribute("class", "t212-line");
			line.setAttribute("d", path);
			line.setAttribute("vector-effect", "non-scaling-stroke");
			svg.append(area, line);
			return svg;
		}
	});
}
