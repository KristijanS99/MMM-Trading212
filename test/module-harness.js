/**
 * Loads MMM-Trading212.js outside MagicMirror² for tests: a stub `Module`, a
 * tiny fake `document`, the texts of en.json, and timers that go through
 * Node's (so that `fakeClock` applies).
 */

const assert = require("node:assert/strict");
const { mock } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { sampleReply } = require("../lib/sample.js");
const T212Core = require("../lib/t212-core.js");
const en = require("../translations/en.json");

/**
 * A minimal DOM node: enough for the module's own DOM helpers. Setting
 * innerHTML fails, because all text must go through textContent.
 * @param {string} tag The tag name.
 * @returns {object} The node.
 */
function node (tag) {
	const n = {
		tag,
		className: "",
		textContent: "",
		children: [],
		style: {},
		attributes: {},
		append (...nodes) { n.children.push(...nodes); },
		setAttribute (name, value) {
			n.attributes[name] = value;
			// An SVG element gets its class this way.
			if (name === "class") n.className = value;
		},
		set innerHTML (html) { throw new Error("innerHTML is not allowed"); }
	};
	return n;
}

const fakeDocument = {
	createElement: node,
	createElementNS: (ns, tag) => node(tag),
	createTextNode: (text) => ({ tag: "#text", className: "", textContent: text })
};

/**
 * Loads the module's definition.
 * @param {object} [mmConfig] MagicMirror²'s own config (the global `config`).
 * @param {Function} [edit] Changes the module's source before it runs.
 * @param {string[]} [log] Receives every line the module logs.
 * @returns {object} What the module passes to `Module.register`.
 */
function loadDefinition (mmConfig, edit = (code) => code, log = []) {
	let definition;
	const write = (...parts) => log.push(parts.join(" "));
	const code = edit(fs.readFileSync(path.join(__dirname, "..", "MMM-Trading212.js"), "utf8"));
	vm.runInNewContext(code, {
		Module: { register: (name, def) => { definition = def; } },
		Log: { log: write, info: write, warn: write, error: write, debug: write },
		T212Core,
		config: mmConfig,
		document: fakeDocument,
		Date: { now: () => Date.now() },
		setTimeout: (...args) => setTimeout(...args),
		clearTimeout: (id) => clearTimeout(id),
		setInterval: (...args) => setInterval(...args),
		clearInterval: (id) => clearInterval(id)
	});
	return definition;
}

/**
 * A text of en.json with its placeholders filled in, as MagicMirror² does it.
 * @param {string} key The text's key.
 * @param {object} [values] The placeholders' values.
 * @returns {string} The text, or the key when there is none.
 */
function translate (key, values = {}) {
	return (en[key] ?? key).replace(/{([^}]+)}/g, (whole, name) => values[name] ?? whole);
}

/**
 * A started module instance. `sent` holds its socket notifications, `drawn`
 * counts its updateDom() calls and `log` holds what it logged.
 * @param {object} [config] Config over the defaults.
 * @param {object} [mmConfig] MagicMirror²'s own config (the global `config`).
 * @returns {object} The instance.
 */
function createInstance (config = {}, mmConfig = { locale: "en-US", timezone: "UTC" }) {
	const log = [];
	const def = loadDefinition(mmConfig, undefined, log);
	const instance = Object.create(def);
	Object.assign(instance, {
		name: "MMM-Trading212",
		identifier: "module_1",
		config: { ...def.defaults, ...config },
		sent: [],
		drawn: 0,
		log,
		sendSocketNotification (notification, payload) { instance.sent.push({ notification, payload }); },
		updateDom () { instance.drawn += 1; },
		translate,
		file: (name) => name
	});
	instance.start();
	return instance;
}

/**
 * Hands the instance an answer of the node helper.
 * @param {object} instance The instance.
 * @param {object} reply The answer, without its identifier.
 */
function answer (instance, reply) {
	instance.socketNotificationReceived("T212_DATA", { identifier: instance.identifier, ...reply });
}

/**
 * Replaces the clock and the intervals until `mock.restoreAll()`. Unlike
 * `mock.timers`, it prints no warning on Node 22 and shows what is running.
 * @param {number} now The time to start at, in epoch milliseconds.
 * @returns {{tick: (ms: number) => void, intervals: () => number[]}} Moves the time on, and lists the lengths of the running intervals.
 */
function fakeClock (now) {
	const timers = new Map();
	let time = now;
	let lastId = 0;
	mock.method(Date, "now", () => time);
	mock.method(globalThis, "setInterval", (run, ms) => {
		lastId += 1;
		timers.set(lastId, { run, ms, at: time + ms });
		return lastId;
	});
	mock.method(globalThis, "clearInterval", (id) => { timers.delete(id); });
	return {
		tick (ms) {
			const end = time + ms;
			for (;;) {
				const [next] = [...timers.values()].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
				if (!next) break;
				time = next.at;
				next.at += next.ms;
				next.run();
			}
			time = end;
		},
		intervals: () => [...timers.values()].map(({ ms }) => ms)
	};
}

/**
 * Every node under a node, the node first.
 * @param {object} root The node.
 * @returns {object[]} The nodes.
 */
function walk (root) {
	return [root, ...(root.children ?? []).flatMap(walk)];
}

/**
 * The nodes under a node that have a class.
 * @param {object} root The node.
 * @param {string} name The class.
 * @returns {object[]} The nodes.
 */
function byClass (root, name) {
	return walk(root).filter((n) => n.className.split(/\s+/).includes(name));
}

/**
 * The one node under a node that has a class; fails when there isn't just one.
 * @param {object} root The node.
 * @param {string} name The class.
 * @returns {object} The node.
 */
function only (root, name) {
	const found = byClass(root, name);
	assert.equal(found.length, 1, `one .${name}`);
	return found[0];
}

const has = (root, name) => byClass(root, name).length > 0;
const hasClass = (n, name) => n.className.split(/\s+/).includes(name);

/**
 * The sample's live answer.
 * @param {object} [data] Changes to its data.
 * @param {object} [figures] Changes to its figures.
 * @returns {object} The answer, for `answer`.
 */
function live (data = {}, figures = {}) {
	const { data: sample } = sampleReply("live", Date.now());
	return { state: "live", data: { ...sample, ...data, figures: { ...sample.figures, ...figures } } };
}

/**
 * All the text under a node, as the DOM's textContent gives it.
 * @param {object} root The node.
 * @returns {string} The text.
 */
function textOf (root) {
	return walk(root).map((n) => n.textContent).join("");
}

module.exports = { answer, byClass, createInstance, fakeClock, has, hasClass, live, loadDefinition, only, textOf, translate, walk };
