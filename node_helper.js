/**
 * MMM-Trading212 node helper: answers the module's requests with the
 * account's figures, today's change and the holdings' price lines, or with
 * what is wrong.
 *
 * It alone reads the API key and secret. They go to the client only: never
 * into a notification or a log line. Accounts are told apart by a hash of
 * the key. An exception that isn't one of the module's own is logged by its
 * code only, because its message or stack could hold anything.
 */

const { createHash } = require("node:crypto");
const { homedir } = require("node:os");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { fetchAccount } = require("./lib/client.js");
const { readCredentials } = require("./lib/credentials.js");
const { sampleReply } = require("./lib/sample.js");
const { createSnapshotStore } = require("./lib/snapshots.js");
const { KEY_OPTIONS, figures, sameDay, todayChange } = require("./lib/t212-core.js");

const DEFAULT_CREDENTIALS_FILE = "~/.config/trading212/credentials";
/** How long an answer, or a failure, is shared between instances at least. */
const REUSE = 30 * 1000;
/**
 * A good answer is shared for this part of the asking instance's update
 * interval. Pages' timers run apart, and each would otherwise fetch for itself.
 * It is less than the whole, so that a timer that fires a little early still
 * gets new figures.
 */
const REUSE_PART = 0.9;
/** The longest a rate limit is waited out, whatever the answer says. */
const MAX_RATE_LIMIT = 60 * 60 * 1000;
/** The longest text taken from a request: as long as a path can be on Linux. */
const MAX_TEXT = 4096;
/** How many things' logged problems are remembered. */
const MAX_REPORTED = 300;

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const isText = (value) => typeof value === "string" && value.length <= MAX_TEXT;

/**
 * A request as the helper can use it. Any browser that opens the mirror can
 * send one, so its fields can be anything.
 * @param {any} payload What came over the socket.
 * @returns {object} The request, as for `replyTo`. `unusable` names a path that isn't a text or is too long; other such fields are left out.
 */
function requestFrom (payload) {
	const { identifier, credentialsFile, environment, snapshotDir, sampleData, sampleState, timeZone, updateInterval, configKeys } = payload ?? {};
	const paths = { credentialsFile, snapshotDir };
	const text = (value) => (isText(value) ? value : undefined);
	return {
		identifier: text(identifier),
		credentialsFile: text(credentialsFile),
		environment: text(environment),
		snapshotDir: text(snapshotDir),
		sampleData,
		sampleState,
		timeZone: text(timeZone),
		updateInterval: Number.isFinite(updateInterval) ? updateInterval : 0,
		configKeys: Array.isArray(configKeys) ? KEY_OPTIONS.filter((name) => configKeys.includes(name)) : [],
		unusable: Object.keys(paths).find((name) => paths[name] && !isText(paths[name]))
	};
}

/**
 * An exception's code for the log.
 * @param {any} error The exception.
 * @returns {string} Its code, or "no code".
 */
const codeOf = (error) => (typeof error?.code === "string" ? error.code : "no code");

/**
 * The problem of an exception that isn't one of the module's own.
 * @param {any} error The exception.
 * @returns {object} The problem, as `problemOf` gives it.
 */
function unexpected (error) {
	const code = codeOf(error);
	return { code, kind: "passing", message: { key: "NOT_AVAILABLE", values: {} }, level: "error", log: `Unexpected problem (${code})` };
}

/**
 * What an exception means for the mirror and the log.
 * @param {any} error The exception.
 * @param {string} [file] The credentials file as configured, for a problem with it.
 * @returns {{code: string, kind: "network"|"passing"|"setup", message: {key: string, values: object}, level: "warn"|"error", log: string}} The problem. With "network" and "passing" earlier data stays on the mirror; "setup" needs the user, and hides it.
 */
function problemOf (error, file) {
	const code = codeOf(error);
	const problem = (kind, key, values = {}, level = "error") => ({ code, kind, message: { key, values }, level, log: error.message });
	const withFile = (key) => ({ ...problem("setup", key, { file }), log: `${error.message} (credentialsFile: ${file})` });
	switch (code) {
		case "NO_CREDENTIALS": return withFile("NEEDS_KEY");
		case "UNREADABLE": return withFile("UNREADABLE");
		case "NO_SECRET": return withFile("NO_SECRET");
		case "KEY_REJECTED": return problem("setup", "KEY_REJECTED");
		case "SCOPE_MISSING": return problem("setup", "SCOPE_MISSING", { scope: error.scope ?? "account, portfolio" });
		case "BAD_ENVIRONMENT": return problem("setup", "NOT_AVAILABLE");
		case "NETWORK": return problem("network", "NOT_AVAILABLE", {}, "warn");
		case "RATE_LIMITED": return problem("passing", "RATE_LIMITED", {}, "warn");
		case "BAD_SHAPE":
		case "UNEXPECTED": return problem("passing", "NOT_AVAILABLE");
		default: return unexpected(error);
	}
}

/**
 * The state, and what goes with it, after a fetch.
 * @param {object|null} problem What went wrong, from `problemOf`, or null.
 * @param {() => object} data Gives the data to show, when there has been any.
 * @param {boolean} hasData Whether there has been any.
 * @returns {{state: string, data?: object, message?: object}} The answer, without its identifier.
 */
function replyFor (problem, data, hasData) {
	if (!problem) return { state: "live", data: data() };
	const { kind, message } = problem;
	if (kind === "network") return hasData ? { state: "connection-lost", data: data() } : { state: "offline" };
	if (kind === "passing" && hasData) return { state: "stale", data: data(), message };
	return { state: "error", message };
}

module.exports = NodeHelper.create({
	/** What the helper takes from the outside; tests replace all of it. */
	deps: {
		// Read when needed: it throws for a user without a home directory.
		get home () { return homedir(); },
		env: process.env,
		now: Date.now,
		fetch: globalThis.fetch,
		wait
	},

	start () {
		Log.log(`Starting node helper for: ${this.name}`);
		/** By environment and the key's hash: what is known of an account. */
		this.accounts = new Map();
		/** By account and directory: the only writer of a snapshot file. */
		this.stores = new Map();
		/** By what a problem is about: the codes logged since it last worked. */
		this.reported = new Map();
	},

	async socketNotificationReceived (notification, payload) {
		if (notification !== "T212_REQUEST") return;
		const request = requestFrom(payload);
		let reply;
		try {
			reply = await this.replyTo(request);
		} catch (error) {
			const problem = unexpected(error);
			this.reportOnce(`instance:${request.identifier}`, problem);
			reply = { state: "error", message: problem.message };
		}
		if (!reply) return;
		try {
			this.sendSocketNotification("T212_DATA", { identifier: request.identifier, ...reply });
		} catch (error) {
			this.log("error", `An answer could not be sent (${codeOf(error)})`);
		}
	},

	/**
	 * Logs a problem on one line: a path in it may hold line breaks or other
	 * control characters, which could pass for another line of the log.
	 * @param {"warn"|"error"} level The log level.
	 * @param {string} text What to log.
	 */
	log (level, text) {
		Log[level](`${this.name}: ${text.replace(/[\p{Cc}\u2028\u2029]/gu, "?")}`);
	},

	/**
	 * Logs a problem once, until what it is about works again.
	 * @param {string} about What it is about; never logged.
	 * @param {{code: string, level: "warn"|"error", log: string}} problem The problem.
	 */
	reportOnce (about, { code, level, log }) {
		const codes = this.reported.get(about) ?? new Set();
		if (codes.has(code)) return;
		this.reported.set(about, codes.add(code));
		// The oldest goes first; at worst its problem is logged again.
		if (this.reported.size > MAX_REPORTED) this.reported.delete(this.reported.keys().next().value);
		this.log(level, log);
	},

	/**
	 * Works out the answer to a request.
	 * @param {{identifier: string, credentialsFile?: string, environment: string, snapshotDir?: string, sampleData?: boolean, sampleState?: string, timeZone?: string, updateInterval: number, configKeys: string[], unusable?: string}} request The request, from `requestFrom`.
	 * @returns {Promise<{state: string, data?: object, message?: object}|null>} The answer, or null to send none.
	 */
	async replyTo (request) {
		const instance = `instance:${request.identifier}`;
		if (request.configKeys.length) {
			const names = request.configKeys.join(", ");
			this.reportOnce(instance, { code: "KEY_IN_CONFIG", level: "error", log: `Move your Trading 212 key out of config.js into the credentials file (found: ${names})` });
			return { state: "error", message: { key: "KEY_IN_CONFIG", values: { names } } };
		}
		if (request.unusable && !request.sampleData) {
			this.reportOnce(instance, { code: `BAD_REQUEST ${request.unusable}`, level: "error", log: `${request.unusable} must be a text of at most ${MAX_TEXT} characters` });
			return { state: "error", message: { key: "NOT_AVAILABLE", values: {} } };
		}
		const reply = request.sampleData ? sampleReply(request.sampleState, this.deps.now()) : await this.portfolio(request);
		this.reported.delete(instance);
		return reply;
	},

	/**
	 * The answer from the real account.
	 * @param {object} request The request, as for `replyTo`.
	 * @returns {Promise<{state: string, data?: object, message?: object}>} The answer.
	 */
	async portfolio ({ credentialsFile, environment, snapshotDir, timeZone, updateInterval }) {
		const file = credentialsFile || DEFAULT_CREDENTIALS_FILE;
		let credentials;
		try {
			// At every request, so that a fixed file works without a restart.
			credentials = readCredentials({ file, env: this.deps.env, home: this.deps.home });
		} catch (error) {
			const problem = problemOf(error, file);
			this.reportOnce(`file:${file}`, problem);
			return replyFor(problem, null, false);
		}
		this.reported.delete(`file:${file}`);

		const id = `${environment}:${credentials.id}`;
		if (!this.accounts.has(id)) this.accounts.set(id, { latest: null, pending: null, last: null, limit: null });
		const account = this.accounts.get(id);
		const { problem } = await this.update(id, account, credentials, { environment, timeZone, updateInterval });
		return replyFor(problem, () => this.dataOf(account.latest, snapshotDir, timeZone), account.latest !== null);
	},

	/**
	 * Fetches an account, unless a fetch is under way, the last one is recent
	 * enough, or a rate limit isn't over yet. Recent enough is less than 30 s
	 * old, or for a good one, less than most of the update interval; a good one
	 * must also be of the same day.
	 * @param {string} id The account's id in the registry.
	 * @param {object} account What is known of it. `latest` is the last good answer; `last` the last fetch, good or not; `limit` the rate limit that ends last.
	 * @param {{key: string, secret: string}} credentials The key and the secret.
	 * @param {{environment: string, timeZone?: string, updateInterval: number}} request What the instance asks for: "live" or "demo", its time zone, and its update interval in milliseconds.
	 * @returns {Promise<{problem: object|null}>} The fetch that counts, with what went wrong in it.
	 */
	async update (id, account, { key, secret }, { environment, timeZone, updateInterval }) {
		const { now } = this.deps;
		// A result counts only for the secret it was fetched with.
		const secretHash = sha256(secret);
		// A time ahead by more than was set comes from a clock set back.
		const within = (since, length) => now() >= since && now() < since + length;

		if (account.pending?.secretHash === secretHash) return account.pending.result;
		if (account.limit && within(account.limit.at, account.limit.pause)) return account.limit;
		if (account.last?.secretHash === secretHash) {
			const { at, startedAt, problem } = account.last;
			const recent = within(at, REUSE) || (!problem && within(startedAt, updateInterval * REUSE_PART));
			// A new day needs new figures: the change today is missing with old ones.
			if (recent && (problem || sameDay(startedAt, now(), timeZone))) return account.last;
		}

		// It is over. An answer never ends it: a fetch with an older secret may
		// finish after a newer one met the limit.
		account.limit = null;

		const startedAt = now();
		const fetching = async () => {
			// Only a wrong secret is about the secret: another instance may use
			// the right one, whose good answers must not have it logged again.
			const secretAbout = `secret:${id}:${secretHash}`;
			let problem = null;
			let resetAt;
			try {
				const { fetch, wait: pause } = this.deps;
				const { summary, positions, fetchedAt } = await fetchAccount({ key, secret, environment, fetch, now, wait: pause });
				account.latest = { figures: figures(summary, positions), accountId: sha256(`${environment}:${summary.id}`).slice(0, 16), fetchedAt };
				this.reported.delete(`account:${id}`);
				this.reported.delete(secretAbout);
			} catch (error) {
				problem = problemOf(error);
				resetAt = error?.resetAt;
				this.reportOnce(problem.code === "KEY_REJECTED" ? secretAbout : `account:${id}`, problem);
			}
			const at = now();
			account.last = { secretHash, startedAt, at, problem };
			if (problem?.code === "RATE_LIMITED") {
				const limit = { at, problem, pause: Math.min(resetAt - at, MAX_RATE_LIMIT) };
				// A fetch with another secret may have met one that ends later.
				if (!account.limit || limit.at + limit.pause > account.limit.at + account.limit.pause) account.limit = limit;
			}
			return account.last;
		};
		const pending = { secretHash, result: fetching() };
		account.pending = pending;
		try {
			return await pending.result;
		} finally {
			if (account.pending === pending) account.pending = null;
		}
	},

	/**
	 * The data for one instance. A fetch is recorded in the instance's
	 * snapshots the first time it is used with them.
	 * @param {{figures: object, accountId: string, fetchedAt: number}} latest The last good answer.
	 * @param {string} [snapshotDir] The configured directory.
	 * @param {string} [timeZone] The mirror's time zone.
	 * @returns {{figures: object, today: object|null, lines: object, fetchedAt: number}} The data.
	 */
	dataOf (latest, snapshotDir, timeZone) {
		const entry = this.storeFor(latest.accountId, snapshotDir, timeZone);
		const { store } = entry;
		if (!entry.recorded.has(latest)) {
			entry.recorded.add(latest);
			store.record(latest.figures, latest.fetchedAt);
			// Recording may read the file, so its warning can change.
			if (store.warning && store.warning !== entry.warning) this.log("warn", store.warning);
			entry.warning = store.warning;
			// The answer doesn't wait for the disk.
			entry.saving = store.save().then(
				() => this.reported.delete(`snapshots:${entry.id}`),
				(error) => this.reportOnce(`snapshots:${entry.id}`, { code: "NOT_SAVED", level: "error", log: `The snapshots can't be saved in ${entry.dir} (${codeOf(error)})` })
			);
		}
		const now = this.deps.now();
		const lines = latest.figures.holdings
			.map(({ ticker }) => [ticker, store.priceLine(ticker, now)])
			.filter(([, line]) => line.length > 0);
		return {
			figures: latest.figures,
			today: todayChange(latest.figures.total, store.baseline(now, latest.figures.currency, latest.fetchedAt)),
			// fromEntries() also keeps a ticker named "__proto__".
			lines: Object.fromEntries(lines),
			fetchedAt: latest.fetchedAt
		};
	},

	/**
	 * The snapshots of an account in a directory. Two stores would overwrite
	 * each other's file, so instances share one, and its days are those of the
	 * first instance's time zone.
	 * @param {string} accountId The hash of the account's id.
	 * @param {string} [snapshotDir] The configured directory: `~/` is the home directory, a relative path starts in the module's folder, and empty means its `data` folder.
	 * @param {string} [timeZone] The time zone for a new store.
	 * @returns {{id: string, store: object, dir: string, recorded: WeakSet<object>, warning: string|null, saving: Promise<void>|null}} The store with its id and directory, the answers recorded in it (two keys of one account take turns), its last warning, and its last save, which never rejects.
	 */
	storeFor (accountId, snapshotDir, timeZone) {
		const configured = snapshotDir || "data";
		const dir = path.resolve(this.path, configured.startsWith("~/") ? path.join(this.deps.home, configured.slice(2)) : configured);
		const id = `${accountId}:${dir}`;
		if (!this.stores.has(id)) {
			const store = createSnapshotStore({ dir, accountId, now: this.deps.now, timeZone });
			this.stores.set(id, { id, store, dir, recorded: new WeakSet(), warning: null, saving: null });
		}
		return this.stores.get(id);
	}
});
