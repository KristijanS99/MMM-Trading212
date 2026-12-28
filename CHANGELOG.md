# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1] - 2026-12-28

### Fixed

- A mirror that is open in more than one browser no longer asks Trading 212 once for each of them: they share one update per `updateInterval`.
- Without a connection, the change of an earlier day is no longer shown as today's.

## [1.0.0] - 2026-12-24

### Added

- A module for MagicMirror² 2.38 and later that shows a Trading 212 portfolio (Invest or Stocks ISA), with your own API key. Unofficial. Not affiliated with or endorsed by Trading 212.
- Three layouts: `summary` (the total, the all-time return, today's change and a bar of the holdings), `holdings` (the largest holdings as a list) and `featured` (one holding at a time with its 30-day price line).
- Two colour modes (`soft`, `mono`), and `privacy: true`, which hides every amount on the screen.
- The key and secret are read from a credentials file, or from `T212_API_KEY` and `T212_API_SECRET`, and never reach the browser or the log. The module refuses to work with a key in `config.js`.
- The module's own history of 30 days, for today's change and the price lines, in the module's `data` folder or in `snapshotDir`.
- `environment: "demo"` for a practice account.
- States for loading, old figures and no connection, and a plain sentence for each problem with the key, its permissions, the rate limit or the answer.
- Instances with the same key share their requests, and a rate limit is waited out.
- `sampleData: true` shows a made-up portfolio, with no key and no network.
- Screen readers hear a change's direction as a word ("up", "down").

[Unreleased]: https://github.com/KristijanS99/MMM-Trading212/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/KristijanS99/MMM-Trading212/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/KristijanS99/MMM-Trading212/releases/tag/v1.0.0
