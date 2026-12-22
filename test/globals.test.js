/**
 * MagicMirror² loads every module's browser files as classic scripts, which
 * share one global scope: a top-level `const` that another module also has
 * stops the later module from loading. So these files may add no such name.
 */

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

for (const file of ["MMM-Trading212.js", "lib/t212-core.js"]) {
	test(`${file} declares no global name that another module could have too`, () => {
		const code = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
		const context = vm.createContext({ Module: { register () {} } });
		vm.runInContext(code, context);
		// A top-level const, let or class can't be declared a second time.
		assert.doesNotThrow(() => vm.runInContext(code, context));
		// A top-level var or function becomes a property of the global object.
		const added = Object.keys(context).filter((name) => !["Module", "T212Core"].includes(name));
		assert.deepEqual(added, []);
	});
}
