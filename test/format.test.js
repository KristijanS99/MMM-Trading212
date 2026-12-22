/**
 * Money, prices and percentages as text. The no-break spaces are Intl's own.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { direction, formatMoney, formatPct, formatPrice } = require("../lib/t212-core.js");

const NBSP = "\u00a0";

test("formatMoney shows whole units from 1,000 and cents below", () => {
	assert.equal(formatMoney(6125.4, "USD", "en-US"), "$6,125");
	assert.equal(formatMoney(1000, "USD", "en-US"), "$1,000");
	assert.equal(formatMoney(999.5, "USD", "en-US"), "$999.50");
	assert.equal(formatMoney(12, "USD", "en-US"), "$12.00");
	assert.equal(formatMoney(-1234.4, "USD", "en-US"), "-$1,234");
	assert.equal(formatMoney(-12.5, "USD", "en-US"), "-$12.50");
	assert.equal(formatMoney(6125.4, "EUR", "de-DE"), `6.125${NBSP}€`);
	assert.equal(formatMoney(999.5, "EUR", "de-DE"), `999,50${NBSP}€`);
	assert.equal(formatMoney(500, "JPY", "en-US"), "¥500");
});

test("formatMoney signed shows a plus or a minus, and none for zero", () => {
	const signed = (value, currency = "USD", locale = "en-US") => formatMoney(value, currency, locale, { signed: true });
	assert.equal(signed(610), "+$610.00");
	assert.equal(signed(1610), "+$1,610");
	assert.equal(signed(-41), "-$41.00");
	assert.equal(signed(610, "EUR", "de-DE"), `+610,00${NBSP}€`);
	assert.equal(signed(-41, "EUR", "de-DE"), `-41,00${NBSP}€`);
	for (const zero of [0, -0, 0.001, -0.001]) assert.equal(signed(zero), "$0.00");
});

test("formatMoney unsigned never shows a negative zero", () => {
	for (const zero of [-0, -0.001]) assert.equal(formatMoney(zero, "USD", "en-US"), "$0.00");
});

test("formatMoney masks with privacy", () => {
	for (const locale of ["en-US", "de-DE"]) {
		for (const value of [6125, -41, 0, null]) {
			assert.equal(formatMoney(value, "USD", locale, { privacy: true, signed: true }), "•••");
		}
	}
});

test("formatPrice GBX shows pence", () => {
	assert.equal(formatPrice(1234.5, "GBX", "en-GB", {}), "1,234.5p");
	assert.equal(formatPrice(80, "GBX", "en-GB"), "80p");
	assert.equal(formatPrice(80.126, "GBp", "en-GB"), "80.13p");
	assert.equal(formatPrice(1234.5, "GBX", "de-DE"), "1.234,5p");
});

test("formatPrice USD in a GBP account stays USD", () => {
	assert.equal(formatPrice(300, "USD", "en-GB", {}), "US$300.00");
	assert.equal(formatPrice(1234.5, "USD", "en-US"), "$1,234.50");
	assert.equal(formatPrice(1234.5, "USD", "de-DE"), `1.234,50${NBSP}$`);
	assert.equal(formatPrice(1234, "JPY", "en-US"), "¥1,234");
	// Pounds are not pence.
	assert.equal(formatPrice(12.5, "GBP", "en-GB"), "£12.50");
});

test("formatPrice masks with privacy, pence too", () => {
	assert.equal(formatPrice(300, "USD", "en-US", { privacy: true }), "•••");
	assert.equal(formatPrice(300, "GBX", "en-GB", { privacy: true }), "•••");
});

test("formatPct dash for null", () => {
	for (const locale of ["en-US", "de-DE"]) {
		for (const none of [null, undefined, NaN, Infinity]) assert.equal(formatPct(none, locale), "–");
	}
});

test("formatPct shows one decimal and no sign", () => {
	assert.equal(formatPct(0.151, "en-US"), "15.1%");
	assert.equal(formatPct(-0.151, "en-US"), "15.1%");
	assert.equal(formatPct(0, "en-US"), "0.0%");
	assert.equal(formatPct(-0.0001, "en-US"), "0.0%");
	assert.equal(formatPct(0.151, "de-DE"), `15,1${NBSP}%`);
});

test("an amount that is no number is a dash", () => {
	for (const none of [null, undefined, NaN, Infinity]) {
		assert.equal(formatMoney(none, "USD", "en-US"), "–");
		assert.equal(formatPrice(none, "GBX", "en-US"), "–");
	}
});

test("an invalid currency code shows the number and the code", () => {
	assert.equal(formatPrice(1234.5, "US DOLLAR", "en-US"), "1,234.50 US DOLLAR");
	assert.equal(formatMoney(1234.5, "??", "en-US"), "1,235 ??");
	assert.equal(formatMoney(12.5, "??", "en-US", { signed: true }), "+12.50 ??");
	assert.equal(formatPrice(12.5, undefined, "en-US"), "12.50");
});

test("a missing or invalid locale falls back to the runtime's default", () => {
	const locale = new Intl.NumberFormat().resolvedOptions().locale;
	for (const bad of [undefined, null, "", "not_a_locale"]) {
		assert.equal(formatMoney(12.5, "USD", bad), formatMoney(12.5, "USD", locale));
		assert.equal(formatPrice(12.5, "GBX", bad), formatPrice(12.5, "GBX", locale));
		assert.equal(formatPct(0.151, bad), formatPct(0.151, locale));
	}
});

test("direction follows the exact sign", () => {
	assert.equal(direction(0.151), "up");
	assert.equal(direction(-0.151), "down");
	assert.equal(direction(0.00001), "up");
	for (const flat of [0, -0, null, undefined, NaN, Infinity]) assert.equal(direction(flat), "flat");
});
