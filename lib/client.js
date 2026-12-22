/**
 * Reads one Trading 212 account for the node helper: its summary, then its
 * positions. These two reads are all the module ever asks for. No error holds
 * the key, the secret, the request's header or text from an answer, except
 * the name of a missing scope.
 */

const { checkPositions, checkSummary } = require("./shape.js");

const BASE_URLS = {
	live: "https://live.trading212.com/api/v0",
	demo: "https://demo.trading212.com/api/v0"
};
const TIMEOUT = 20000;
const PAUSE = 1000;
const RATE_LIMIT_PAUSE = 60000;

class ClientError extends Error {
	/**
	 * @param {"KEY_REJECTED"|"SCOPE_MISSING"|"RATE_LIMITED"|"NETWORK"|"BAD_SHAPE"|"UNEXPECTED"|"BAD_ENVIRONMENT"} code What went wrong.
	 * @param {string} message The same in words, without any secret.
	 * @param {{status?: number, scope?: string|null, resetAt?: number}} [details] The answer's status, the missing scope, or when to try again (ms).
	 */
	constructor (code, message, details = {}) {
		super(message);
		this.name = "ClientError";
		this.code = code;
		Object.assign(this, details);
	}
}

/**
 * When a rate limit ends.
 * @param {string|null} header The `x-ratelimit-reset` header, a Unix time in seconds.
 * @param {number} now The current time in ms.
 * @returns {number} The end in ms; a minute from now when the header gives no time ahead.
 */
function rateLimitEnd (header, now) {
	const reset = Number(header) * 1000;
	return Number.isFinite(reset) && reset > now ? reset : now + RATE_LIMIT_PAUSE;
}

/**
 * The error for an answer that isn't a success.
 * @param {{status: number, headers: Headers}} response The answer.
 * @param {string} text Its body.
 * @param {number} now The current time in ms.
 * @returns {ClientError} The error.
 */
function errorFor ({ status, headers }, text, now) {
	if (status === 401) return new ClientError("KEY_REJECTED", "Trading 212 rejected the key", { status });
	if (status === 403) {
		const scope = text.match(/Scope\(([\w:.-]{1,40})\) missing/)?.[1] ?? null;
		return new ClientError("SCOPE_MISSING", `The key lacks a permission${scope ? `: ${scope}` : ""}`, { status, scope });
	}
	if (status === 429) {
		return new ClientError("RATE_LIMITED", "Trading 212's rate limit is reached", { status, resetAt: rateLimitEnd(headers.get("x-ratelimit-reset"), now) });
	}
	if (status === 408 || status >= 500) return new ClientError("NETWORK", `Trading 212 is not available (HTTP ${status})`, { status });
	return new ClientError("UNEXPECTED", `Trading 212 gave an unexpected answer (HTTP ${status})`, { status });
}

/**
 * Fetches the account's summary, then a second later its positions.
 * @param {object} options What to fetch, and with what.
 * @param {string} options.key The API key.
 * @param {string} options.secret The API secret.
 * @param {"live"|"demo"} options.environment Which Trading 212 the key belongs to.
 * @param {Function} [options.fetch] The fetch to use.
 * @param {() => number} [options.now] The clock, in ms.
 * @param {(ms: number) => Promise<void>} [options.wait] Waits between the two requests.
 * @returns {Promise<{summary: object, positions: object[], fetchedAt: number}>} The checked answers, and when the last one came (ms).
 * @throws {ClientError|ShapeError} When either request fails, or an answer hasn't the expected shape.
 */
async function fetchAccount ({ key, secret, environment, fetch = globalThis.fetch, now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	if (!Object.hasOwn(BASE_URLS, environment)) {
		throw new ClientError("BAD_ENVIRONMENT", "The environment must be \"live\" or \"demo\"");
	}
	const headers = { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}` };

	const read = async (answer, path) => {
		let response;
		let text;
		try {
			// A redirect is refused, so the key can't follow one elsewhere.
			response = await fetch(`${BASE_URLS[environment]}${path}`, { headers, redirect: "error", signal: AbortSignal.timeout(TIMEOUT) });
			text = await response.text();
		} catch {
			// The cause is left out: it could hold the request.
			throw new ClientError("NETWORK", "Trading 212 could not be reached");
		}
		if (!response.ok) throw errorFor(response, text, now());
		try {
			return JSON.parse(text);
		} catch {
			// The parser's message quotes the answer, so it is left out too.
			throw new ClientError("BAD_SHAPE", `Trading 212's ${answer} answer can't be read: it is not JSON`, { status: response.status });
		}
	};

	const summary = checkSummary(await read("summary", "/equity/account/summary"));
	await wait(PAUSE);
	const positions = checkPositions(await read("positions", "/equity/positions"));
	return { summary, positions, fetchedAt: now() };
}

module.exports = { ClientError, fetchAccount };
