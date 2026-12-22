const assert = require("node:assert/strict");
const { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createSnapshotStore } = require("../lib/snapshots");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ACCOUNT = "0123456789abcdef";
const PRAGUE = "Europe/Prague";

/** A time from its ISO text. */
const T = (iso) => Date.parse(iso);

/** Figures with a total and `{ ticker: [price, currency] }`. */
const figuresOf = (total, prices = {}) => ({
	currency: "EUR",
	total,
	holdings: Object.entries(prices).map(([ticker, [price, priceCurrency]]) => ({ ticker, name: `${ticker} Inc`, price, priceCurrency }))
});

/** A temporary directory that is removed after the test. */
function tempDir (t) {
	const dir = mkdtempSync(path.join(tmpdir(), "t212-snapshots-"));
	t.after(() => {
		chmodSync(dir, 0o700);
		rmSync(dir, { recursive: true, force: true });
	});
	return dir;
}

const fileIn = (dir, account = ACCOUNT) => path.join(dir, `snapshots-${account}.json`);
const pointsIn = (dir) => JSON.parse(readFileSync(fileIn(dir), "utf8")).points;
const open = (dir, options = {}) => createSnapshotStore({ dir, accountId: ACCOUNT, timeZone: "UTC", ...options });

test("baseline is yesterday's last point after a restart at 10:00", async (t) => {
	const dir = tempDir(t);
	const before = open(dir);
	before.record(figuresOf(90), T("2026-12-20T23:00:00Z"));
	before.record(figuresOf(100), T("2026-12-21T09:00:00Z"));
	before.record(figuresOf(110), T("2026-12-21T23:55:00Z"));
	await before.save();

	const after = open(dir);
	after.record(figuresOf(120), T("2026-12-22T10:00:00Z"));
	after.record(figuresOf(130), T("2026-12-22T10:05:00Z"));
	assert.equal(after.baseline(T("2026-12-22T10:05:00Z"), "EUR"), 110);
	assert.equal(after.warning, null);
});

test("baseline null on the first day", (t) => {
	const store = open(tempDir(t));
	const at = T("2026-12-22T10:00:00Z");
	assert.equal(store.baseline(at, "EUR"), null);
	store.record(figuresOf(100), at);
	assert.equal(store.baseline(at + HOUR, "EUR"), null);
});

test("baseline null when the mirror was off all of yesterday", (t) => {
	const store = open(tempDir(t));
	store.record(figuresOf(100), T("2026-12-20T23:59:00Z"));
	store.record(figuresOf(120), T("2026-12-22T10:00:00Z"));
	assert.equal(store.baseline(T("2026-12-22T10:00:00Z"), "EUR"), null);
});

test("baseline null in another currency than the account's", async (t) => {
	const dir = tempDir(t);
	const before = open(dir);
	before.record(figuresOf(100), T("2026-12-21T20:00:00Z"));
	await before.save();
	const store = open(dir);
	const at = T("2026-12-22T10:00:00Z");
	store.record({ ...figuresOf(110), currency: "USD" }, at);
	assert.equal(store.baseline(at, "USD"), null);
	assert.equal(store.baseline(at, "EUR"), 100);
	assert.equal(store.baseline(at + DAY, "USD"), 110);
});

test("baseline null for a total from before midnight in the store's time zone", (t) => {
	const store = open(tempDir(t), { timeZone: PRAGUE });
	store.record(figuresOf(100), T("2026-12-20T23:50:00+01:00"));
	const fetchedAt = T("2026-12-21T10:00:00+01:00");
	store.record(figuresOf(105), fetchedAt);
	assert.equal(store.baseline(T("2026-12-21T23:59:00+01:00"), "EUR", fetchedAt), 100);
	assert.equal(store.baseline(T("2026-12-22T00:01:00+01:00"), "EUR", fetchedAt), null);
});

test("baseline respects the time zone across midnight", (t) => {
	const store = open(tempDir(t), { timeZone: PRAGUE });
	store.record(figuresOf(100), T("2026-12-21T23:30:00+01:00"));
	store.record(figuresOf(110), T("2026-12-22T00:30:00+01:00"));
	assert.equal(store.baseline(T("2026-12-21T23:45:00+01:00"), "EUR"), null);
	assert.equal(store.baseline(T("2026-12-22T00:30:00+01:00"), "EUR"), 100);
	assert.equal(store.baseline(T("2026-12-23T08:00:00+01:00"), "EUR"), 110);
});

test("baseline is right around a 23-hour and a 25-hour day", (t) => {
	// Clocks go forward on 29 March: 24 hours before 00:30 on the 30th is the 28th.
	const spring = open(tempDir(t), { timeZone: PRAGUE });
	spring.record(figuresOf(100), T("2026-03-28T23:45:00+01:00"));
	assert.equal(spring.baseline(T("2026-03-30T00:30:00+02:00"), "EUR"), null);
	spring.record(figuresOf(110), T("2026-03-29T23:45:00+02:00"));
	assert.equal(spring.baseline(T("2026-03-29T12:00:00+02:00"), "EUR"), 100);
	assert.equal(spring.baseline(T("2026-03-30T00:30:00+02:00"), "EUR"), 110);

	// Clocks go back on 25 October: 24 hours before 23:30 is still the 25th.
	const autumn = open(tempDir(t), { timeZone: PRAGUE });
	autumn.record(figuresOf(200), T("2026-10-24T23:30:00+02:00"));
	autumn.record(figuresOf(210), T("2026-10-25T00:15:00+02:00"));
	assert.equal(autumn.baseline(T("2026-10-25T23:30:00+01:00"), "EUR"), 200);
});

test("baseline crosses the end of a month and of a year", (t) => {
	const store = open(tempDir(t));
	store.record(figuresOf(100), T("2027-02-28T20:00:00Z"));
	assert.equal(store.baseline(T("2027-03-01T08:00:00Z"), "EUR"), 100);
	const newYear = open(tempDir(t));
	newYear.record(figuresOf(200), T("2026-12-31T20:00:00Z"));
	assert.equal(newYear.baseline(T("2027-01-01T08:00:00Z"), "EUR"), 200);
});

test("a missing or invalid time zone means the system's", (t) => {
	const midnight = new Date(2026, 11, 22).getTime();
	for (const timeZone of [undefined, "Mars/Olympus"]) {
		const store = open(tempDir(t), { timeZone });
		store.record(figuresOf(100), midnight - MINUTE);
		store.record(figuresOf(110), midnight + MINUTE);
		assert.equal(store.baseline(midnight + HOUR, "EUR"), 100);
	}
});

test("compaction keeps today and yesterday whole, hourly before, 30 days max", async (t) => {
	const dir = tempDir(t);
	const store = open(dir, { timeZone: PRAGUE });
	const last = T("2026-12-22T10:00:00+01:00");
	const yesterday = T("2026-12-21T00:00:00+01:00");
	const recorded = [];
	for (let at = last - 31 * DAY; at <= last; at += 20 * MINUTE) {
		recorded.push(at);
		store.record(figuresOf(at), at);
	}
	await store.save();

	const expected = recorded.filter((at) => at >= last - 30 * DAY && (at >= yesterday || new Date(at).getUTCMinutes() === 40));
	const points = pointsIn(dir);
	assert.deepEqual(points.map((point) => point.t), expected);
	assert.ok(points.every((point) => point.total === point.t));
});

test("a point exactly 30 days old stays, an older one goes", async (t) => {
	const dir = tempDir(t);
	const at = T("2026-12-22T10:00:00Z");
	const store = open(dir);
	store.record(figuresOf(1), at - 30 * DAY - HOUR);
	store.record(figuresOf(2), at - 30 * DAY);
	store.record(figuresOf(3), at);
	await store.save();
	assert.deepEqual(pointsIn(dir).map((point) => point.total), [2, 3]);
});

test("priceLine empty until 2 points; new holding has no line; sold holding's points drop after 30 days", async (t) => {
	const dir = tempDir(t);
	const store = open(dir);
	const start = T("2026-11-01T10:00:00Z");
	assert.deepEqual(store.priceLine("OLD", start), []);
	store.record(figuresOf(1, { OLD: [10, "USD"] }), start);
	assert.deepEqual(store.priceLine("OLD", start), []);

	const second = start + 2 * HOUR;
	store.record(figuresOf(1, { OLD: [11, "USD"], NEW: [500, "GBX"] }), second);
	assert.deepEqual(store.priceLine("OLD", second), [{ t: start, v: 10, currency: "USD" }, { t: second, v: 11, currency: "USD" }]);
	assert.deepEqual(store.priceLine("NEW", second), []);
	assert.deepEqual(store.priceLine("NEVER", second), []);

	// OLD is sold; its points stay in the window for 30 days.
	store.record(figuresOf(1, { NEW: [510, "GBX"] }), start + 29 * DAY);
	assert.equal(store.priceLine("OLD", start + 29 * DAY).length, 2);
	store.record(figuresOf(1, { NEW: [520, "GBX"] }), start + 31 * DAY);
	assert.deepEqual(store.priceLine("OLD", start + 31 * DAY), []);
	assert.equal(store.priceLine("NEW", start + 31 * DAY).length, 2);
	await store.save();
	assert.equal(readFileSync(fileIn(dir), "utf8").includes("OLD"), false);
});

test("priceLine measures its 30 days back from the time asked for", (t) => {
	const store = open(tempDir(t));
	const start = T("2026-12-01T10:00:00Z");
	for (const day of [0, 1, 2, 3]) store.record(figuresOf(1, { A: [day, "USD"] }), start + day * DAY);
	assert.deepEqual(store.priceLine("A", start + 2 * DAY).map((point) => point.v), [0, 1, 2]);
	assert.deepEqual(store.priceLine("A", start + 31 * DAY).map((point) => point.v), [1, 2, 3]);
});

test("priceLine never mixes currencies", (t) => {
	const store = open(tempDir(t));
	const start = T("2026-12-22T10:00:00Z");
	[[1200, "GBX"], [1210, "GBX"], [12.2, "GBP"]].forEach((price, i) => store.record(figuresOf(1, { A: price }), start + i * MINUTE));
	assert.deepEqual(store.priceLine("A", start + HOUR), []);
	store.record(figuresOf(1, { A: [12.3, "GBP"] }), start + 3 * MINUTE);
	assert.deepEqual(store.priceLine("A", start + HOUR).map((point) => [point.v, point.currency]), [[12.2, "GBP"], [12.3, "GBP"]]);
});

test("priceLine has at most 120 points, spread evenly over the time, with the first and the last", (t) => {
	const store = open(tempDir(t));
	const last = T("2026-12-22T23:00:00Z");
	const first = last - 29 * DAY;
	// Hourly at first, then every 5 minutes, as compaction leaves it.
	for (let at = first; at <= last; at += at < last - DAY ? HOUR : 5 * MINUTE) store.record(figuresOf(1, { A: [at, "USD"] }), at);
	const line = store.priceLine("A", last);
	assert.ok(line.length > 100 && line.length <= 120, `${line.length} points`);
	assert.equal(line[0].t, first);
	assert.equal(line.at(-1).t, last);
	const gaps = line.slice(1).map((point, i) => point.t - line[i].t);
	assert.ok(gaps.every((gap) => gap > 0 && gap <= 7 * HOUR), "a gap in the line");
	assert.ok(line.every((point) => point.v === point.t));
});

test("priceLine keeps up to 120 points as they are", (t) => {
	const store = open(tempDir(t));
	const start = T("2026-12-22T10:00:00Z");
	const lengths = [];
	for (let i = 0; i < 121; i++) {
		store.record(figuresOf(1, { A: [i, "USD"] }), start + i * MINUTE);
		if (i >= 119) lengths.push(store.priceLine("A", start + i * MINUTE).length);
	}
	assert.deepEqual(lengths, [120, 120]);
});

test("a point recorded after the clock moved back is sorted in", async (t) => {
	const dir = tempDir(t);
	const store = open(dir);
	const at = T("2026-12-22T10:00:00Z");
	store.record(figuresOf(1), at);
	store.record(figuresOf(3), at + 2 * MINUTE);
	store.record(figuresOf(2), at + MINUTE);
	store.record(figuresOf(4), at + 2 * MINUTE);
	store.record(figuresOf(5), at);
	await store.save();
	assert.deepEqual(pointsIn(dir).map((point) => [point.t - at, point.total]), [[0, 5], [MINUTE, 2], [2 * MINUTE, 4]]);
	assert.equal(open(dir).warning, null);
});

test("a clock that was wrong for a while doesn't stop the history", (t) => {
	const store = open(tempDir(t));
	const at = T("2026-12-22T10:00:00Z");
	store.record(figuresOf(100), at - DAY);
	store.record(figuresOf(1), 0);
	assert.equal(store.baseline(at, "EUR"), 100);
	store.record(figuresOf(2), at + 400 * DAY);
	store.record(figuresOf(110), at);
	store.record(figuresOf(120), at + DAY);
	assert.equal(store.baseline(at + DAY, "EUR"), 110);
});

test("ignores other accounts' files", async (t) => {
	const dir = tempDir(t);
	const at = T("2026-12-21T10:00:00Z");
	const other = open(dir, { accountId: "fedcba9876543210" });
	other.record(figuresOf(999, { A: [1, "USD"] }), at);
	await other.save();
	const otherContent = readFileSync(fileIn(dir, "fedcba9876543210"), "utf8");

	const store = open(dir);
	assert.equal(store.warning, null);
	assert.equal(store.baseline(at + DAY, "EUR"), null);
	store.record(figuresOf(1), at);
	await store.save();
	assert.equal(readFileSync(fileIn(dir, "fedcba9876543210"), "utf8"), otherContent);
	assert.equal(pointsIn(dir).length, 1);
});

test("an account id that isn't 16 lowercase hex digits is refused", (t) => {
	const dir = tempDir(t);
	for (const accountId of [undefined, 1234567890123456, "", "../../../etc/pass", ACCOUNT.toUpperCase(), `${ACCOUNT}0`, `${ACCOUNT}\n`, [ACCOUNT]]) {
		assert.throws(() => open(dir, { accountId }), TypeError);
	}
});

test("corrupt file is moved aside and the store starts empty", async (t) => {
	const point = { t: 1000, total: 1, currency: "EUR", prices: { A: [1, "USD"] } };
	const file = (points, version = 1) => JSON.stringify({ version, points });
	for (const content of [
		"",
		"{\"version\":1,\"points\":[{\"t\":4242",
		"null",
		"[]",
		"{\"version\":1}",
		file([point], 2),
		file({ 0: point }),
		file([point, null]),
		file([{ ...point, t: "1000" }]),
		file([{ ...point, t: 1e300 }]),
		file([{ ...point, total: null }]),
		file([{ ...point, prices: undefined }]),
		file([{ ...point, currency: undefined }]),
		file([{ ...point, currency: 978 }]),
		file([{ ...point, prices: [] }]),
		file([{ ...point, prices: { A: 1 } }]),
		file([{ ...point, prices: { A: [null, "USD"] } }]),
		file([{ ...point, prices: { A: [1] } }]),
		file([point, point])
	]) {
		const dir = tempDir(t);
		writeFileSync(fileIn(dir), content);
		const store = open(dir, { now: () => 5000 });
		const broken = `${fileIn(dir)}.broken-5000`;
		assert.deepEqual(readdirSync(dir), [path.basename(broken)], content);
		assert.equal(readFileSync(broken, "utf8"), content);
		assert.ok(store.warning.includes(broken), store.warning);
		assert.equal(store.warning.includes("4242"), false, "the warning quotes the file");
		assert.equal(store.baseline(DAY, "EUR"), null);

		store.record(figuresOf(1), 6000);
		await store.save();
		assert.equal(pointsIn(dir).length, 1);
		assert.equal(open(dir).warning, null);
	}
});

test("a file that can't be read is moved aside too, with a warning", async (t) => {
	const dir = tempDir(t);
	mkdirSync(fileIn(dir));
	const store = open(dir, { now: () => 5000 });
	assert.match(store.warning, /can't be read \(EISDIR\)/);
	assert.ok(statSync(`${fileIn(dir)}.broken-5000`).isDirectory());
	store.record(figuresOf(1), 6000);
	await store.save();
	assert.equal(pointsIn(dir).length, 1);
});

/** A reader that fails with a code while `state.code` is set. */
const flaky = (state) => (...args) => {
	if (state.code) throw Object.assign(new Error("made up"), { code: state.code });
	return readFileSync(...args);
};

test("a file that can't be read for a moment is left alone and read at a later record", async (t) => {
	for (const code of ["EMFILE", "ENFILE", "EIO", "EAGAIN"]) {
		const dir = tempDir(t);
		const before = open(dir);
		before.record(figuresOf(100), T("2026-12-21T10:00:00Z"));
		await before.save();
		const content = readFileSync(fileIn(dir), "utf8");

		const state = { code };
		const store = open(dir, { read: flaky(state) });
		assert.ok(store.warning.includes(code), store.warning);
		const at = T("2026-12-22T10:00:00Z");
		store.record(figuresOf(110), at);
		await assert.rejects(store.save(), { code });
		assert.deepEqual(readdirSync(dir), [path.basename(fileIn(dir))]);
		assert.equal(readFileSync(fileIn(dir), "utf8"), content);
		assert.equal(store.baseline(at, "EUR"), null);

		state.code = null;
		store.record(figuresOf(120), at + MINUTE);
		assert.equal(store.warning, null);
		assert.equal(store.baseline(at, "EUR"), 100);
		await store.save();
		assert.deepEqual(pointsIn(dir).map((point) => point.total), [100, 110, 120]);
	}
});

test("a file that turns out corrupt or gone at a later read keeps the new points", async (t) => {
	for (const content of ["not json", null]) {
		const dir = tempDir(t);
		if (content) writeFileSync(fileIn(dir), content);
		const state = { code: "EIO" };
		const store = open(dir, { read: flaky(state), now: () => 5000 });
		store.record(figuresOf(1), 6000);
		state.code = null;
		store.record(figuresOf(2), 7000);
		if (content) assert.match(store.warning, /is corrupt/);
		else assert.equal(store.warning, null);
		await store.save();
		assert.deepEqual(pointsIn(dir).map((point) => point.total), [1, 2]);
		if (content) assert.equal(readFileSync(`${fileIn(dir)}.broken-5000`, "utf8"), content);
	}
});

test("a bad file that can't be moved is never overwritten", { skip: process.getuid?.() === 0 && "root may write anywhere" }, async (t) => {
	const dir = tempDir(t);
	writeFileSync(fileIn(dir), "not json");
	chmodSync(dir, 0o500);
	const store = open(dir);
	assert.match(store.warning, /can't be moved aside \(EACCES\)/);
	chmodSync(dir, 0o700);
	store.record(figuresOf(1), 6000);
	await assert.rejects(store.save(), /snapshots/);
	assert.equal(readFileSync(fileIn(dir), "utf8"), "not json");
});

test("a missing directory is made, and the file is only for its owner", async (t) => {
	const dir = path.join(tempDir(t), "a", "b");
	const store = open(dir);
	assert.equal(store.warning, null);
	assert.equal(existsSync(dir), false);
	store.record(figuresOf(1), 6000);
	await store.save();
	assert.equal(statSync(fileIn(dir)).mode & 0o777, 0o600);
	assert.deepEqual(readdirSync(dir), [path.basename(fileIn(dir))]);
});

test("a leftover temporary file doesn't loosen the file's mode", async (t) => {
	const dir = tempDir(t);
	writeFileSync(`${fileIn(dir)}.tmp`, "half a fi", { mode: 0o644 });
	const store = open(dir);
	store.record(figuresOf(1), 6000);
	await store.save();
	assert.equal(statSync(fileIn(dir)).mode & 0o777, 0o600);
	assert.equal(pointsIn(dir).length, 1);
});

test("overlapping saves all finish, and the file has the last points", async (t) => {
	const dir = tempDir(t);
	const store = open(dir);
	const saves = [];
	for (let i = 1; i <= 20; i++) {
		store.record(figuresOf(i), i * MINUTE);
		saves.push(store.save());
	}
	await Promise.all(saves);
	assert.equal(pointsIn(dir).length, 20);
	assert.deepEqual(readdirSync(dir), [path.basename(fileIn(dir))]);
});

test("a failed save rejects, keeps the points and doesn't block the next", async (t) => {
	const parent = tempDir(t);
	const dir = path.join(parent, "data");
	writeFileSync(dir, "in the way");
	const store = open(dir);
	store.record(figuresOf(1), 6000);
	await assert.rejects(store.save());
	rmSync(dir);
	store.record(figuresOf(2), 7000);
	await store.save();
	assert.deepEqual(pointsIn(dir).map((point) => point.total), [1, 2]);
});

test("figures that would make the file corrupt are refused", async (t) => {
	const dir = tempDir(t);
	const store = open(dir);
	assert.throws(() => store.record(figuresOf(NaN), 1000), TypeError);
	assert.throws(() => store.record(figuresOf(1, { A: [undefined, "USD"] }), 1000), TypeError);
	assert.throws(() => store.record(figuresOf(1), NaN), TypeError);
	assert.throws(() => store.record({ ...figuresOf(1), currency: undefined }, 1000), TypeError);
	await store.save();
	assert.deepEqual(pointsIn(dir), []);
});

test("a ticker named like an object's own machinery is a ticker like any other", async (t) => {
	const dir = tempDir(t);
	const names = ["__proto__", "constructor", "toString"];
	const store = open(dir);
	assert.deepEqual(names.map((name) => store.priceLine(name, 1000)), [[], [], []]);
	const holdings = names.map((ticker, i) => ({ ticker, price: i + 1, priceCurrency: "USD" }));
	store.record({ currency: "EUR", total: 1, holdings }, 1000);
	store.record({ currency: "EUR", total: 1, holdings: [] }, 2000);
	store.record({ currency: "EUR", total: 1, holdings }, 3000);
	await store.save();
	const reopened = open(dir);
	assert.equal(reopened.warning, null);
	for (const from of [store, reopened]) {
		names.forEach((name, i) => assert.deepEqual(from.priceLine(name, 3000).map((point) => [point.t, point.v]), [[1000, i + 1], [3000, i + 1]]));
	}
	assert.equal(Object.getPrototypeOf({}), Object.prototype);
});

test("file never contains the key", async (t) => {
	const dir = tempDir(t);
	const store = open(dir);
	const planted = "made-up-value";
	const figures = figuresOf(1, { A: [1, "USD"] });
	Object.assign(figures, { key: planted, secret: planted });
	Object.assign(figures.holdings[0], { apiKey: planted });
	store.record(figures, 1000);
	await store.save();
	const text = readFileSync(fileIn(dir), "utf8");
	assert.equal(text.includes(planted), false);
	assert.deepEqual(JSON.parse(text), { version: 1, points: [{ t: 1000, total: 1, currency: "EUR", prices: { A: [1, "USD"] } }] });
});
