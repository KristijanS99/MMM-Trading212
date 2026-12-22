/**
 * Reads the Trading 212 API key and secret for the node helper: from the
 * credentials file, or from the environment when there is no such file.
 * They are never in config.js, which every browser that opens the mirror
 * can read. No error holds the key, the secret or a line of the file.
 */

const { createHash } = require("node:crypto");
const { closeSync, constants, fstatSync, openSync, readSync } = require("node:fs");
const path = require("node:path");

/** The most bytes a credentials file may have; a key and secret need far fewer. */
const MAX_SIZE = 4096;

class CredentialsError extends Error {
	/**
	 * @param {"NO_CREDENTIALS"|"UNREADABLE"|"NO_SECRET"} code What is wrong.
	 * @param {string} message The same in words, without any value read.
	 */
	constructor (code, message) {
		super(message);
		this.name = "CredentialsError";
		this.code = code;
	}
}

/**
 * A value as it was meant: without surrounding spaces, and without a pair of
 * quotes around all of it.
 * @param {string} [text] A line of the file or an environment variable.
 * @returns {string} The value, empty when there is none.
 */
function clean (text = "") {
	// trim() also removes a byte order mark.
	const trimmed = text.trim();
	const quoted = trimmed.match(/^(["'])(.*)\1$/);
	return quoted ? quoted[2].trim() : trimmed;
}

/**
 * Reads the credentials file. The path comes from the browser, so it may name
 * anything: only a regular file is read, and never more than `MAX_SIZE`, also
 * when the file changes meanwhile. Symlinks are followed.
 * @param {string} file The file's full path.
 * @returns {string|null} Its content, or null when there is no such file.
 */
function readFile (file) {
	const unreadable = (reason) => Object.assign(new CredentialsError("UNREADABLE", `The credentials file ${file} can't be read (${reason})`), { path: file });
	let descriptor;
	try {
		// Without O_NONBLOCK, opening a FIFO waits for someone to write to it.
		descriptor = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
		if (!fstatSync(descriptor).isFile()) throw unreadable("not a regular file");
		// One byte more than allowed tells a file that is too large.
		const buffer = Buffer.alloc(MAX_SIZE + 1);
		let size = 0;
		let read;
		do {
			read = readSync(descriptor, buffer, size, buffer.length - size, null);
			size += read;
		} while (read > 0 && size < buffer.length);
		if (size > MAX_SIZE) throw unreadable(`larger than ${MAX_SIZE} bytes`);
		return buffer.toString("utf8", 0, size);
	} catch (error) {
		if (error instanceof CredentialsError) throw error;
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
		throw unreadable(error.code);
	} finally {
		if (descriptor !== undefined) closeSync(descriptor);
	}
}

/**
 * Reads the API key and secret. The file has the key on line 1 and the
 * secret on line 2; blank lines are skipped. A file that exists wins over
 * `T212_API_KEY` and `T212_API_SECRET`, even when it is empty.
 * @param {{file: string, env: object, home: string}} options The credentials file, the environment, and the home directory that `~/` stands for.
 * @returns {{key: string, secret: string, id: string}} The key, the secret, and an id that tells keys apart without giving them away.
 * @throws {CredentialsError} When the key or the secret is missing, or the file can't be read (with its `path`).
 */
function readCredentials ({ file, env, home }) {
	const content = readFile(file.startsWith("~/") ? path.join(home, file.slice(2)) : file);
	const [key, secret] = content === null
		? [clean(env.T212_API_KEY), clean(env.T212_API_SECRET)]
		: content.split(/\r?\n/).map(clean).filter(Boolean);

	if (!key) {
		throw new CredentialsError("NO_CREDENTIALS", content === null
			? "There is no credentials file, and T212_API_KEY is not set"
			: "The credentials file is empty");
	}
	if (!secret) {
		throw new CredentialsError("NO_SECRET", content === null
			? "T212_API_KEY is set, but T212_API_SECRET is not"
			: "The credentials file needs the secret on line 2");
	}
	return { key, secret, id: createHash("sha256").update(key).digest("hex").slice(0, 16) };
}

module.exports = { CredentialsError, readCredentials };
