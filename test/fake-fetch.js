/**
 * A fetch for the client tests: answers from a function, records every call,
 * and never touches the network.
 * @param {(url: string, init: object) => {status: number, body: any, headers?: object}} answer The answer for a request (headers are optional).
 * @returns {Function & {calls: {url: string, init: object}[], urls: string[]}} The fetch.
 */
function fakeFetch (answer) {
	const calls = [];
	const fetch = async (url, init = {}) => {
		calls.push({ url, init });
		const { status, body, headers = {} } = answer(url, init);
		return { status, ok: status >= 200 && status < 300, headers: new Headers(headers), text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
	};
	fetch.calls = calls;
	Object.defineProperty(fetch, "urls", { get: () => calls.map((c) => c.url) });
	return fetch;
}

module.exports = { fakeFetch };
