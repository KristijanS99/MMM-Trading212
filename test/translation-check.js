/**
 * Checks for community translations: a translation must have exactly
 * en.json's keys, each with the same {placeholders}, and every file in
 * translations/ must be registered in MMM-Trading212.js (and the reverse).
 */

const fs = require("node:fs");

/**
 * The placeholder names in a text, sorted and without repeats.
 * @param {string} text The text.
 * @returns {string[]} The names.
 */
function placeholders (text) {
	return [...new Set([...text.matchAll(/{([^}]+)}/g)].map((m) => m[1]))].sort();
}

/**
 * Placeholder names as written in a problem.
 * @param {string[]} names The names.
 * @returns {string} "{a} {b}" or "none".
 */
function show (names) {
	return names.length ? names.map((n) => `{${n}}`).join(" ") : "none";
}

/**
 * What is wrong with a translation compared with English.
 * @param {object} en The English texts (en.json).
 * @param {*} other The translation, as parsed from its file.
 * @returns {string[]} The problems; empty when it is fine.
 */
function translationProblems (en, other) {
	if (!other || typeof other !== "object" || Array.isArray(other)) return ["not an object of texts"];
	const problems = [];
	for (const key of Object.keys(en)) {
		if (!(key in other)) problems.push(`missing key ${key}`);
	}
	for (const key of Object.keys(other)) {
		if (!(key in en)) problems.push(`extra key ${key}`);
	}
	for (const [key, text] of Object.entries(other)) {
		if (!(key in en)) continue;
		if (typeof text !== "string" || text.trim() === "") {
			problems.push(`empty or not text: ${key}`);
			continue;
		}
		const want = placeholders(en[key]);
		const got = placeholders(text);
		if (want.join("\n") !== got.join("\n")) problems.push(`placeholders of ${key}: ${show(got)} instead of ${show(want)}`);
	}
	return problems;
}

/**
 * What is wrong between the registered languages and the files present.
 * @param {string[]} registered The codes in MMM-Trading212.js's LANGUAGES.
 * @param {string[]} files The codes of the files in translations/.
 * @returns {string[]} The problems; empty when they match.
 */
function registrationProblems (registered, files) {
	return [
		...registered.filter((c) => !files.includes(c)).map((c) => `${c} is registered but translations/${c}.json is missing`),
		...files.filter((c) => !registered.includes(c)).map((c) => `translations/${c}.json is not registered in LANGUAGES`)
	];
}

/**
 * The codes of the translation files in a folder (`de.json` is `de`).
 * @param {string} dir The folder.
 * @returns {string[]} The codes, sorted.
 */
function translationFiles (dir) {
	return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -".json".length)).sort();
}

module.exports = { translationProblems, registrationProblems, translationFiles };
