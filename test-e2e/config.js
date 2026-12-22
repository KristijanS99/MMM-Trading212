/*
 * The MagicMirror² config of the browser test (test-e2e/). Only this
 * module: every layout with the sample portfolio, and one instance without
 * a key. No network, no key. setup-magicmirror.sh copies it into
 * MagicMirror²'s config folder.
 */
const config = {
	address: "localhost",
	port: 8080,
	basePath: "/",
	ipWhitelist: ["127.0.0.1", "::ffff:127.0.0.1", "::1"],
	language: "en",
	// Not the module's own fallback (en-GB, which writes "US$"), so the test
	// sees that the module follows this setting.
	locale: "en-US",
	logLevel: ["INFO", "LOG", "WARN", "ERROR"],
	timeFormat: 24,
	units: "metric",

	modules: [
		{
			module: "MMM-Trading212",
			position: "top_left",
			config: { sampleData: true, layout: "summary" }
		},
		{
			module: "MMM-Trading212",
			position: "top_right",
			config: { sampleData: true, layout: "holdings" }
		},
		{
			// Without sampleData: the node helper looks for the credentials
			// file, finds none and asks for a key.
			module: "MMM-Trading212",
			position: "top_right",
			config: { label: "Without a key", credentialsFile: "/nonexistent/credentials" }
		},
		{
			module: "MMM-Trading212",
			position: "bottom_left",
			config: { sampleData: true, layout: "featured", rotateInterval: 0 }
		},
		{
			module: "MMM-Trading212",
			position: "bottom_right",
			config: { sampleData: true, layout: "summary", privacy: true, colors: "mono" }
		}
	]
};

/*************** DO NOT EDIT THE LINE BELOW ***************/
if (typeof module !== "undefined") {
	module.exports = config;
}
