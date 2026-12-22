/**
 * Keeps config.schema.json in step with the module's options.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const T212Core = require("../lib/t212-core.js");
const schema = require("../config.schema.json");
const { loadDefinition } = require("./module-harness.js");

// Copied, because the module runs in a context with its own Object.
const defaults = { ...loadDefinition().defaults };

test("config.schema.json lists every default", () => {
	const inSchema = Object.fromEntries(Object.entries(schema.properties).map(([name, option]) => [name, option.default]));
	assert.deepEqual(inSchema, defaults);
});

test("config.schema.json describes every option", () => {
	for (const [name, option] of Object.entries(schema.properties)) {
		assert.ok(option.description, `${name} has a description`);
		assert.ok(option.type, `${name} has a type`);
	}
});

test("config.schema.json has no option for a key or secret", () => {
	const filledIn = Object.fromEntries(Object.keys(schema.properties).map((name) => [name, "filled in"]));
	assert.deepEqual(T212Core.keysInConfig(filledIn), []);
	assert.deepEqual(Object.keys(schema.properties).filter((name) => /key|secret|token|password/i.test(name)), []);
	assert.equal(schema.additionalProperties, false);
});
