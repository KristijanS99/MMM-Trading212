/**
 * The module's own history: Trading 212 has none in its API, so the helper
 * records the total, its currency and the prices after each fetch. "Today's
 * change" and the 30-day price lines come from here. Each account has one JSON
 * file, named after a hash of the account's id. It never holds the key.
 */

const { readFileSync, renameSync } = require("node:fs");
const { mkdir, rename, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");

const VERSION = 1;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const HISTORY = 30 * DAY;
/** The most points in a price line, which goes to every browser. */
const LINE_POINTS = 120;
/** The latest time a `Date` can hold. */
const MAX_TIME = 8.64e15;

/** Read errors that say nothing about the file, and pass. */
const PASSING = ["EMFILE", "ENFILE", "EIO", "EAGAIN"];

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (value) => Number.isFinite(value) && Math.abs(value) <= MAX_TIME;
const isPrice = (value) => Array.isArray(value) && value.length === 2 && Number.isFinite(value[0]) && typeof value[1] === "string";

/**
 * Whether a value is a point as the file holds them.
 * @param {any} value The value.
 * @returns {boolean} True when nothing in it is missing or malformed.
 */
function isPoint (value) {
	return isObject(value) && isTime(value.t) && Number.isFinite(value.total) && typeof value.currency === "string"
		&& isObject(value.prices) && Object.values(value.prices).every(isPrice);
}

/**
 * The points in a file's text.
 * @param {string} text The text.
 * @returns {object[]|null} The points, or null when the text isn't a snapshot file of this version, whole and in order.
 */
function parsePoints (text) {
	let data;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(data) || data.version !== VERSION || !Array.isArray(data.points)) return null;
	const { points } = data;
	return points.every((point, i) => isPoint(point) && (i === 0 || points[i - 1].t < point.t)) ? points : null;
}

/**
 * Makes a function that numbers local calendar days, so that the day before
 * is always one less, however many hours it had.
 * @param {string} [timeZone] The time zone; the system's when it is missing or invalid.
 * @returns {(t: number) => number} The number of the day a time is in.
 */
function dayCounter (timeZone) {
	const options = { year: "numeric", month: "numeric", day: "numeric" };
	let format;
	try {
		format = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
	} catch {
		format = new Intl.DateTimeFormat("en-US", options);
	}
	return (t) => {
		const parts = Object.fromEntries(format.formatToParts(t).map(({ type, value }) => [type, Number(value)]));
		return Date.UTC(parts.year, parts.month - 1, parts.day) / DAY;
	};
}

/**
 * The index of the first point that passes a test which, once passed, all
 * later points pass too.
 * @param {object[]} points The points, oldest first.
 * @param {(point: object) => boolean} passes The test.
 * @returns {number} The index, or the number of points when none passes.
 */
function firstIndex (points, passes) {
	let low = 0;
	let high = points.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (passes(points[middle])) high = middle;
		else low = middle + 1;
	}
	return low;
}

/**
 * Thins a line to at most `LINE_POINTS` points, spread evenly over its time
 * rather than its points, which are denser in the last two days.
 * @param {{t: number}[]} line The points, oldest first.
 * @returns {{t: number}[]} The line with its first and last point, and the last known point at each step between.
 */
function thin (line) {
	if (line.length <= LINE_POINTS) return line;
	const steps = LINE_POINTS - 1;
	const start = line[0].t;
	const span = line.at(-1).t - start;
	const thinned = [line[0]];
	let index = 0;
	for (let step = 1; step <= steps; step++) {
		const before = index;
		while (index + 1 < line.length && line[index + 1].t <= start + span * step / steps) index++;
		if (index > before) thinned.push(line[index]);
	}
	return thinned;
}

/**
 * Opens the snapshots of one account, reading its file if there is one.
 *
 * A file that is corrupt or can't be read is renamed to `<file>.broken-<time>`
 * and the store starts empty. `warning` then says so, for the helper to log
 * once; it is null otherwise, also when there is no file yet. When the file
 * can't be renamed either, it is left alone and every `save()` rejects.
 *
 * A read that fails for a passing reason, like too many open files, says
 * nothing about the file. It is left alone, `warning` says so, and `save()`
 * rejects until a later `record()` could read it; the points recorded
 * meanwhile are then added to the file's.
 *
 * - `record(figures, at)` adds a point and drops what is no longer needed. It
 *   throws a TypeError for figures or a time that aren't finite numbers.
 * - `baseline(at, currency, fetchedAt)` is what a total fetched at `fetchedAt`
 *   (`at` when left out) is compared with for the change on `at`'s local
 *   calendar day: the last total of the day before. It is null when there is
 *   none, when it is in another currency, and when the fetched total is itself
 *   from an earlier day.
 * - `priceLine(ticker, at)` is a holding's price over the 30 days before `at`,
 *   oldest first, in its latest currency only. It is empty below 2 points.
 * - `save()` writes the file. It rejects when that fails; the points stay in
 *   memory for the next save.
 * @param {{dir: string, accountId: string, now?: () => number, timeZone?: string, read?: (file: string, encoding: string) => string}} options The directory, the hash of the account's id (16 lowercase hex digits), the clock that names a broken file, the time zone of the days, and what reads the file.
 * @returns {{warning: string|null, record: (figures: object, at: number) => void, baseline: (at: number, currency: string, fetchedAt?: number) => number|null, priceLine: (ticker: string, at: number) => {t: number, v: number, currency: string}[], save: () => Promise<void>}} The store.
 * @throws {TypeError} When the account id isn't such a hash.
 */
function createSnapshotStore ({ dir, accountId, now = Date.now, timeZone, read = readFileSync }) {
	// It becomes part of a path.
	if (typeof accountId !== "string" || !/^[0-9a-f]{16}$/.test(accountId)) {
		throw new TypeError("The account id must be 16 lowercase hex digits");
	}
	const file = path.join(dir, `snapshots-${accountId}.json`);
	const temporary = `${file}.tmp`;
	const dayOf = dayCounter(timeZone);

	let points = [];
	let warning = null;
	let blocked = false;
	/** The code of a passing read error, until the file has been read. */
	let unread = null;
	let lastSave = Promise.resolve();

	const moveAside = (problem) => {
		const broken = `${file}.broken-${now()}`;
		try {
			renameSync(file, broken);
			warning = `The snapshot file ${file} ${problem}. It was moved to ${broken}, and the history starts again.`;
		} catch (error) {
			blocked = true;
			warning = `The snapshot file ${file} ${problem} and can't be moved aside (${error.code}). New snapshots won't be saved until it is fixed or removed and the mirror restarts.`;
		}
	};

	const load = () => {
		let text;
		unread = null;
		warning = null;
		try {
			text = read(file, "utf8");
		} catch (error) {
			if (PASSING.includes(error.code)) {
				unread = error.code;
				warning = `The snapshot file ${file} can't be read for now (${error.code}). It was left alone, and new snapshots will be saved once it can be read.`;
			} else if (error.code !== "ENOENT" && error.code !== "ENOTDIR") moveAside(`can't be read (${error.code})`);
			return;
		}
		const found = parsePoints(text);
		if (found) points = found;
		else moveAside("is corrupt");
	};

	// Measured from the point just recorded, not from the newest one: a single
	// point from a clock that ran ahead would otherwise expire all later ones.
	const compact = (at) => {
		const yesterday = dayOf(at) - 1;
		const recent = firstIndex(points, (point) => dayOf(point.t) >= yesterday);
		const hourOf = (point) => Math.floor(point.t / HOUR);
		points = points.filter((point, i) => i >= recent
			|| (point.t >= at - HISTORY && (i + 1 === recent || hourOf(points[i + 1]) !== hourOf(point))));
	};

	const insert = (point) => {
		const index = firstIndex(points, ({ t }) => t >= point.t);
		points.splice(index, points[index]?.t === point.t ? 1 : 0, point);
	};

	const loadAgain = () => {
		const meanwhile = points;
		points = [];
		load();
		meanwhile.forEach(insert);
	};

	const record = ({ total, currency, holdings }, at) => {
		// Without a prototype, "__proto__" is a key like any other.
		const prices = Object.create(null);
		for (const { ticker, price, priceCurrency } of holdings) prices[ticker] = [price, priceCurrency];
		const point = { t: at, total, currency, prices };
		if (!isPoint(point)) throw new TypeError("The figures can't be recorded: a number or a currency is missing");
		if (unread) loadAgain();
		insert(point);
		compact(at);
	};

	const baseline = (at, currency, fetchedAt = at) => {
		const today = dayOf(at);
		if (dayOf(fetchedAt) < today) return null;
		const last = points[firstIndex(points, (point) => dayOf(point.t) >= today) - 1];
		return last && dayOf(last.t) === today - 1 && last.currency === currency ? last.total : null;
	};

	const priceLine = (ticker, at) => {
		const line = points
			.filter(({ t, prices }) => t >= at - HISTORY && t <= at && Object.hasOwn(prices, ticker))
			.map(({ t, prices }) => ({ t, v: prices[ticker][0], currency: prices[ticker][1] }));
		const inLatest = line.filter(({ currency }) => currency === line.at(-1).currency);
		return inLatest.length < 2 ? [] : thin(inLatest);
	};

	const write = async () => {
		if (unread) throw Object.assign(new Error(`The snapshot file ${file} couldn't be read yet and was left alone`), { code: unread });
		if (blocked) throw new Error(`The snapshot file ${file} is in the way and was left alone`);
		await mkdir(dir, { recursive: true });
		// A leftover file would keep its own mode.
		await rm(temporary, { force: true });
		// Flushed, so that a power cut can't leave an empty file after the rename.
		await writeFile(temporary, JSON.stringify({ version: VERSION, points }), { mode: 0o600, flag: "wx", flush: true });
		await rename(temporary, file);
	};

	// One at a time: they share the temporary file.
	const save = () => {
		const saving = lastSave.then(write);
		lastSave = saving.catch(() => {});
		return saving;
	};

	load();
	return { get warning () { return warning; }, record, baseline, priceLine, save };
}

module.exports = { createSnapshotStore };
