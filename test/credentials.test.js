/**
 * The credentials reader. Every test uses a temporary directory as the home
 * and made-up values, so a real credentials file is never read.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { inspect } = require("node:util");
const { CredentialsError, readCredentials } = require("../lib/credentials.js");

const KEY = "made-up-key";
const SECRET = "made-up-secret";

let home;
let files = 0;

before(() => {
	home = mkdtempSync(path.join(os.tmpdir(), "t212-credentials-"));
});

after(() => {
	rmSync(home, { recursive: true, force: true });
});

/**
 * Writes a credentials file of its own into the temporary home.
 * @param {string} content The file's content.
 * @returns {string} The file's path.
 */
function credentialsFile (content) {
	files += 1;
	const file = path.join(home, `credentials-${files}`);
	writeFileSync(file, content);
	return file;
}

/**
 * Reads credentials that must fail, and checks that nothing on the error
 * holds the key or the secret.
 * @param {{file: string, env?: object}} options What to read.
 * @returns {CredentialsError} The error.
 */
function failure ({ file, env = {} }) {
	let error;
	try {
		readCredentials({ file, env, home });
	} catch (caught) {
		error = caught;
	}
	assert.ok(error instanceof CredentialsError, "a CredentialsError is thrown");
	assert.ok(!error.message.includes(KEY), "the message holds no key");
	assert.ok(!error.message.includes(SECRET), "the message holds no secret");
	// Every own property, hidden ones and the cause included.
	const everything = inspect(error, { showHidden: true, depth: null });
	assert.ok(!everything.includes(KEY), "the error holds no key");
	assert.ok(!everything.includes(SECRET), "the error holds no secret");
	assert.equal(Object.hasOwn(error, "cause"), false);
	return error;
}

/**
 * Reads a file with the given content and checks that it gives the key and
 * the secret.
 * @param {string} content The file's content.
 */
function assertReads (content) {
	const { key, secret } = readCredentials({ file: credentialsFile(content), env: {}, home });
	assert.deepEqual({ key, secret }, { key: KEY, secret: SECRET }, JSON.stringify(content));
}

test("reads key and secret from line 1 and 2", () => {
	assertReads(`${KEY}\n${SECRET}`);
});

test("tolerates CRLF, trailing newline, surrounding spaces and quotes", () => {
	assertReads(`${KEY}\r\n${SECRET}\r\n`);
	assertReads(`${KEY}\n${SECRET}\n`);
	assertReads(`  ${KEY} \n\t${SECRET}  \n`);
	assertReads(`"${KEY}"\n'${SECRET}'\n`);
	assertReads(` "${KEY}" \r\n " ${SECRET} " \r\n`);
});

test("skips blank lines and a byte order mark", () => {
	assertReads(`\n${KEY}\n  \n\n${SECRET}\n\n`);
	assertReads(`\uFEFF${KEY}\n${SECRET}\n`);
	assertReads(`\uFEFF"${KEY}"\r\n"${SECRET}"\r\n`);
});

test("keeps quotes that do not wrap the whole line", () => {
	const file = credentialsFile("\"abc\n'def\"\n");
	const { key, secret } = readCredentials({ file, env: {}, home });
	assert.deepEqual({ key, secret }, { key: "\"abc", secret: "'def\"" });
});

test("one line gives NO_SECRET", () => {
	const error = failure({ file: credentialsFile(`${KEY}\n`) });
	assert.equal(error.code, "NO_SECRET");
	assert.match(error.message, /needs the secret on line 2/);
});

test("the file wins over the environment", () => {
	const env = { T212_API_KEY: "other-key", T212_API_SECRET: "other-secret" };
	const { key, secret } = readCredentials({ file: credentialsFile(`${KEY}\n${SECRET}\n`), env, home });
	assert.deepEqual({ key, secret }, { key: KEY, secret: SECRET });
	assert.equal(failure({ file: credentialsFile(KEY), env }).code, "NO_SECRET");
});

test("an empty file gives NO_CREDENTIALS, whatever the environment holds", () => {
	const env = { T212_API_KEY: KEY, T212_API_SECRET: SECRET };
	for (const content of ["", "\n", " \r\n\t\n", "\uFEFF"]) {
		assert.equal(failure({ file: credentialsFile(content), env }).code, "NO_CREDENTIALS", JSON.stringify(content));
	}
});

test("missing file falls back to the environment", () => {
	const env = { T212_API_KEY: KEY, T212_API_SECRET: SECRET };
	const notADirectory = credentialsFile("");
	for (const file of [path.join(home, "missing"), path.join(notADirectory, "credentials")]) {
		const { key, secret } = readCredentials({ file, env, home });
		assert.deepEqual({ key, secret }, { key: KEY, secret: SECRET });
	}
});

test("only T212_API_KEY gives NO_SECRET", () => {
	const file = path.join(home, "missing");
	assert.equal(failure({ file, env: { T212_API_KEY: KEY } }).code, "NO_SECRET");
	assert.equal(failure({ file, env: { T212_API_KEY: KEY, T212_API_SECRET: " " } }).code, "NO_SECRET");
});

test("no file and no env gives NO_CREDENTIALS", () => {
	const file = path.join(home, "missing");
	assert.equal(failure({ file }).code, "NO_CREDENTIALS");
	assert.equal(failure({ file, env: { T212_API_KEY: "", T212_API_SECRET: "" } }).code, "NO_CREDENTIALS");
	assert.equal(failure({ file, env: { T212_API_SECRET: SECRET } }).code, "NO_CREDENTIALS");
});

test("unreadable file gives UNREADABLE with the path", () => {
	mkdirSync(path.join(home, "a-directory"));
	const env = { T212_API_KEY: KEY, T212_API_SECRET: SECRET };
	const error = failure({ file: "~/a-directory", env });
	assert.equal(error.code, "UNREADABLE");
	assert.equal(error.path, path.join(home, "a-directory"));
});

test("expands ~/ to home", () => {
	mkdirSync(path.join(home, "nested"));
	writeFileSync(path.join(home, "nested", "credentials"), `${KEY}\n${SECRET}\n`);
	const { key, secret } = readCredentials({ file: "~/nested/credentials", env: {}, home });
	assert.deepEqual({ key, secret }, { key: KEY, secret: SECRET });
});

test("id is a 16-hex hash and not the key", () => {
	const { id } = readCredentials({ file: credentialsFile(`"${KEY}"\r\n${SECRET}\r\n`), env: {}, home });
	assert.match(id, /^[0-9a-f]{16}$/);
	assert.equal(id, createHash("sha256").update(KEY).digest("hex").slice(0, 16));
});

test("error messages never contain the key", () => {
	// `failure` checks the whole error; this covers each code once.
	mkdirSync(path.join(home, "another-directory"));
	const env = { T212_API_KEY: KEY, T212_API_SECRET: SECRET };
	const codes = [
		failure({ file: path.join(home, "missing"), env: { T212_API_SECRET: SECRET } }),
		failure({ file: path.join(home, "another-directory"), env }),
		failure({ file: credentialsFile(KEY), env })
	].map((error) => {
		assert.ok(!error.message.includes(KEY));
		return error.code;
	});
	assert.deepEqual(codes, ["NO_CREDENTIALS", "UNREADABLE", "NO_SECRET"]);
});
