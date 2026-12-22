# Contributing to MMM-Trading212

Thank you for helping. This page explains how to ask, report and propose changes, and how changes and releases are made.

## Questions, bugs and ideas

- **A bug or a question about this module:** [open an issue](https://github.com/KristijanS99/MMM-Trading212/issues/new/choose). The bug form asks for your versions, your module config and the log lines. **Never paste your credentials file, your API key or secret, or your real portfolio amounts**, and cover the amounts in screenshots.
- **An idea or a new feature:** open a feature request first, before writing code, so we can agree on it.
- **A security problem:** don't open a public issue. See [SECURITY.md](SECURITY.md).
- **General MagicMirror² help:** the [MagicMirror² forum](https://forum.magicmirror.builders/).

## Development

You need Node.js 22 or later.

```bash
git clone https://github.com/KristijanS99/MMM-Trading212
cd MMM-Trading212
npm ci
node --run lint
node --run test  # unit tests: no network, no keys
```

The unit tests never contact Trading 212 and never read your credentials file: they use made-up keys in temporary folders and hand-written answers with made-up amounts.

### The browser test and its screenshots

The `E2E` workflow runs the module in a real MagicMirror² (the pinned version, and weekly its newest release), opened in Chromium with Playwright ([`test-e2e/`](test-e2e/)). It runs on GitHub only; MagicMirror² is never downloaded to your computer for it. It fails on any console error or failed request, checks that each layout shows its sample portfolio, and compares each layout with its reference image in [`test-e2e/screenshots/`](test-e2e/screenshots/).

A change to how the module looks fails the `e2e` job on purpose. To approve it:

1. Download the failed run's `e2e-screenshots` artifact: `gh run download <run-id> -n e2e-screenshots -D /tmp/e2e`. `new/` holds the new images, `report/` the expected, actual and diff images.
2. Copy the images you accept into the repository (`cp /tmp/e2e/new/*.png test-e2e/screenshots/`), commit them to the pull request and push.
3. Review them in the pull request's Files changed tab, which shows the old and the new image side by side, and check that the job is green again.

Never make the reference images on your own computer: fonts and rendering differ from GitHub's runners. If the screenshots differ after an update of GitHub's runner image with no code change (its system packages and fallback fonts are used), approve the new images the same way.

To try a change on a mirror, put your checkout in `~/MagicMirror/modules/MMM-Trading212` and restart MagicMirror². `sampleData: true` shows a made-up portfolio with no network and no key, and `sampleState` shows the other states, like loading or offline.

The [module list](https://modules.magicmirror.builders/) shows the first image file, in alphabetical order of its path, whose path contains `screenshot`, `example`, `sample` or `preview`, shrunk to fit 500×600 pixels. Keep `screenshots/screenshot.png` first in that order: a new image in `screenshots/` needs a name that sorts after it. Screenshots show the sample portfolio, never a real one.

### Conventions

- Code, comments and docs in English. Every text the module shows lives in [`translations/en.json`](translations/en.json); other languages are welcome as [translations](#translations).
- CSS classes start with `t212-`, so they never clash with other modules.
- No runtime dependencies: the helper uses Node's built-in `fetch` and `node:` imports. Development tools (ESLint) are fine.
- The module only reads the account, with `GET` requests. It never places orders or changes anything.
- Keys are the user's own. The API key and secret never appear in a socket notification, a log line, an error message, the snapshot file, a cache key or a tracked file. The unit test [`test/no-keys.test.js`](test/no-keys.test.js) fails when a tracked file holds a key-shaped value next to `T212_API_KEY`, `T212_API_SECRET`, `apiKey`, `apiSecret` or `Authorization: Basic`; in examples use a placeholder like `"your-api-key"`.
- Test data is made up: never commit answers or amounts from a real account.
- The module is unofficial: no Trading 212 logo or brand colours, and no wording that suggests otherwise.
- Workflows use only GitHub's own actions, pinned to a full commit SHA with the version as a comment (`actions/checkout@<sha> # v7`). Dependabot updates the pins.
- Behaviour changes come with tests. The unit tests never touch the network.

## Translations

Translations are welcome by pull request. To add a language:

1. Copy [`translations/en.json`](translations/en.json) to `translations/<code>.json`, where `<code>` is MagicMirror²'s code for the language, in lowercase: the value of `language` in its `config.js`, like `de`, `fr`, `pt-br` or `zh-cn`. Use the exact code: `pt` does not cover a mirror set to `pt-br`, because MagicMirror² does no prefix matching.
2. Translate the texts (the values), not the keys. Keep every `{placeholder}`, like `{time}`, exactly as written; you may move it within the text.
3. Add the code to the `LANGUAGES` line near the top of [`MMM-Trading212.js`](MMM-Trading212.js), after `"en"`: `const LANGUAGES = ["en", "de"];`.
4. Run `node --run test`. It fails if a key is missing or extra, a placeholder differs from `en.json`, or a file and `LANGUAGES` disagree.

What you don't need to translate:

- Numbers, money and times are formatted in the mirror's `locale` by the browser.
- The names of the holdings come from Trading 212, and the header from the `label` option; both stay as they are.

A language that isn't registered shows English: MagicMirror² falls back to the first language the module registers, which is English. When English gets a new text, the test asks every translation for it; the pull request that adds the text adds it to each translation too (in English, if nobody can translate it yet), and translators are welcome to improve it later.

## Pull requests

1. For anything bigger than a typo, open or pick an issue first.
2. Branch from `main` with a name like `fix/short-name` or `feat/short-name`.
3. Give the pull request a [Conventional Commits](https://www.conventionalcommits.org/) title: `fix: …`, `feat: …`, `docs: …`, `chore: …`, `test: …`, `refactor: …`, `ci: …`. Pull requests are squash-merged, so the title becomes the commit on `main`.
4. Add an entry under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for anything a user would notice (Added, Changed, Fixed or Removed).
5. Update the README and [`config.schema.json`](config.schema.json) when an option changes.
6. Write `Closes #N` in the description for the issue it finishes.

`main` is protected: changes reach it only through a pull request, the CI checks (lint and unit tests on Node.js 22 and 24, and the browser test `e2e`) must pass, and review threads must be resolved (repository admins can bypass these rules in an emergency). Users install and update straight from `main` with `git pull`, so `main` must always work.

## Releases

Maintainers release by hand, following [Semantic Versioning](https://semver.org/): a fix is a patch release, a new feature or option a minor release, and a change that breaks existing configs a major release.

1. On a branch `chore/release-X.Y.Z`:
   - In [CHANGELOG.md](CHANGELOG.md), move the `Unreleased` entries under a new `## [X.Y.Z] - YYYY-MM-DD` heading, leave `## [Unreleased]` empty above it, and update the links at the bottom: `[Unreleased]` compares `vX.Y.Z...HEAD`, and a new line `[X.Y.Z]: https://github.com/KristijanS99/MMM-Trading212/compare/vPREVIOUS...vX.Y.Z` links the new version's changes.
   - Run `npm version X.Y.Z --no-git-tag-version` to update `package.json` and `package-lock.json`.
   - Open a pull request titled `chore: release X.Y.Z` and merge it once CI passes.
2. Tag the merge commit:

   ```bash
   git switch main && git pull
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   ```

3. Publish the GitHub release with that version's changelog section as its notes:

   ```bash
   awk '/^## \[X\.Y\.Z\]/{f=1;next} /^## \[/{f=0} /^\[/{f=0} f' CHANGELOG.md > notes.md
   gh release create vX.Y.Z --verify-tag --title vX.Y.Z --notes-file notes.md
   rm notes.md
   ```

Release tags (`v*`) are protected: they can't be moved or deleted (again, repository admins can bypass this).

## Code of conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
