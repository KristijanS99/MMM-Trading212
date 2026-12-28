# MMM-Trading212

[![CI](https://github.com/KristijanS99/MMM-Trading212/actions/workflows/ci.yml/badge.svg)](https://github.com/KristijanS99/MMM-Trading212/actions/workflows/ci.yml)

A [MagicMirror²](https://magicmirror.builders) module that shows your Trading 212 portfolio: what it is worth, how it is doing and what is in it, in three layouts.

**Unofficial. Not affiliated with or endorsed by Trading 212.**

![The summary layout: the total, the all-time return, today's change and a bar of the holdings, with made-up data](screenshots/screenshot.png)

You need your own Trading 212 API key, for an **Invest or Stocks ISA** account (the API covers no others). The module only reads the account; it can't place orders. Read [Data source and terms](#data-source-and-terms) before you use it.

The three layouts, `summary`, `holdings` and `featured`. Both pictures show made-up sample data (`sampleData: true`), not a real account:

![The summary, holdings and featured layouts with made-up data](screenshots/three-layouts.png)

## Requirements

- MagicMirror² 2.38 or later
- Node.js 22 or later

## Install

```bash
cd ~/MagicMirror/modules
git clone https://github.com/KristijanS99/MMM-Trading212
```

That is all: the module has no dependencies to install.

## Update

```bash
cd ~/MagicMirror/modules/MMM-Trading212
git pull
```

Then restart MagicMirror². An update keeps the module's history in `data/`. Deleting the module's folder deletes that history, unless you moved it with [`snapshotDir`](#where-the-history-is-kept).

## Configuration

To try the module without a key, add it to the `modules` array in `config/config.js` with `sampleData`. It shows a made-up portfolio and uses no network:

```js
{
	module: "MMM-Trading212",
	position: "top_left",
	config: {
		sampleData: true
	}
},
```

For your own portfolio, set up [your key](#your-key) first, then leave `sampleData` out:

```js
{
	module: "MMM-Trading212",
	position: "top_left",
	config: {
		layout: "summary",
		label: "My portfolio"
	}
},
```

The key and the secret are **not** options. Never put them in `config.js`.

| Option | Default | What it does |
| --- | --- | --- |
| `layout` | `"summary"` | `"summary"`: the total, the all-time return, today's change, and a bar of what the portfolio is made of. `"holdings"`: the total and a list of the largest holdings. `"featured"`: one holding at a time with its 30-day price line, rotating through all of them. |
| `colors` | `"soft"` | `"soft"`: rises in soft green, falls in soft red. `"mono"`: no colour; arrows show the direction and falling lines are dashed. |
| `privacy` | `false` | `true` shows every amount as `•••` and leaves out share counts and prices. Percentages, names and price lines stay. It hides them on the screen only: see [Privacy](#privacy). |
| `environment` | `"live"` | Which Trading 212 your key belongs to: `"live"`, or `"demo"` for the practice account. |
| `credentialsFile` | `"~/.config/trading212/credentials"` | The path of the file with your key and secret. Use a full path or one that starts with `~/`. |
| `label` | `"Trading 212"` | The text in the header. `""` for none. |
| `updateInterval` | `300000` | Milliseconds between updates. At least `60000` (a minute). Each update rewrites the [history file](#where-the-history-is-kept), and near the minimum that wears out an SD card, so keep the default there. |
| `maxHoldings` | `6` | The most rows in the `holdings` layout. At least `1`. |
| `rotateInterval` | `15000` | Milliseconds each holding stays in front in the `featured` layout. At least `5000`; `0` shows only the largest holding. |
| `showFooter` | `true` | Shows the time of the last update, with the invested amount and cash (`summary`) or today's change (`holdings`). A lost connection is shown even with `false`. |
| `sampleData` | `false` | `true` shows a made-up portfolio, with no key and no network. |
| `sampleState` | `"live"` | With `sampleData`, the state to show: `"live"`, `"loading"`, `"stale"`, `"offline"`, `"connection-lost"` or `"error"`. |
| `snapshotDir` | `"data"` | The folder for the module's own history. Use a full path or one that starts with `~/`: see [Where the history is kept](#where-the-history-is-kept). |

The options are also described in [`config.schema.json`](config.schema.json).

One instance shows one account. For a second account, add the module a second time with its own `credentialsFile`.

### What the figures mean

- **Total** is the whole account, cash included, in the account's currency.
- **All-time return** is the gain or loss on what you hold now, compared with what you paid for it. Profit from past sales isn't in it.
- **Cash** is what is free to trade plus the cash in your pies. Cash reserved for open orders is in the total, but not here.
- **A holding's prices** (paid and now) are in the currency it trades in; London prices in pence stay in pence. Everything else is in the account's currency.

## Your key

### 1. Create a key

In the Trading 212 app, open **Settings → API (Beta)** and create a key:

- Give it only the permissions **Account data** and **Portfolio**. The module needs no others. Never give it permission to execute orders or change pies.
- If your internet connection has a fixed public IP address, restrict the key to it.
- The secret is shown only once, so keep the page open until you have saved it.

A live account and a practice account have separate keys. For a practice key, set `environment: "demo"`.

### 2. Put it in the credentials file

Do this as the user that runs MagicMirror². These commands create a folder and an empty file that only that user can open:

```bash
mkdir -p -m 700 ~/.config/trading212
chmod 700 ~/.config/trading212
install -m 600 /dev/null ~/.config/trading212/credentials
```

The `chmod` is for a folder that was already there. The last command empties a credentials file that is already there. Now open the file in an editor, for example with `nano ~/.config/trading212/credentials`, and put the key on line 1 and the secret on line 2:

```text
your key
your secret
```

Type them in the editor, never on the command line: the shell saves commands in its history.

The module reads the file again at every update, so a new key works without a restart.

- **Another place:** set `credentialsFile` to a full path or one that starts with `~/`, the home directory of the user that runs MagicMirror². Any other path starts in the folder MagicMirror² was started in, which can change, so avoid it.
- **The user that runs MagicMirror² must be able to read the file.** Every other module's helper runs as that user too, so install only modules you trust.

### Docker, or no file

In a container, mount the credentials file and set `credentialsFile` to its path inside the container. Create the file before you start the container: Docker may create a folder in place of a missing file.

Or set two environment variables for MagicMirror²: `T212_API_KEY` with the key and `T212_API_SECRET` with the secret. The module uses them only when there is no credentials file; an empty file still counts as one. After changing them, restart MagicMirror².

### If your key leaks

Revoke it right away in the Trading 212 app under **Settings → API (Beta)**, create a new one and put that in the credentials file. A key that was ever in `config.js` counts as leaked: MagicMirror² gives its config to every browser that opens the mirror. The module refuses to work while `apiKey`, `apiSecret` or `key` is in its config.

## Privacy

**The key and the secret** are read by the module's helper on the mirror's computer and sent only to Trading 212. They never go to the browser, the log or the history file.

**Your amounts are less protected**, and `privacy: true` hides them on the screen only:

- The browser still receives the numbers, so anyone who can open the mirror over the network could read them.
- MagicMirror² serves the module's folder to browsers, and the history file with your totals is in it by default. Its name is hard to guess, but don't rely on that.

If that matters to you:

- Let only the devices you trust open the mirror, with `address` and `ipWhitelist` in [MagicMirror²'s config](https://docs.magicmirror.builders/configuration/introduction.html). Never make it reachable from the internet.
- Keep the history outside the module's folder, for example with `snapshotDir: "~/.local/share/mmm-trading212"`.

## Data source and terms

The figures come from the [Trading 212 Public API](https://docs.trading212.com/api), with your own key. At each update the module makes two requests that only read: the account summary, then the positions a second later. Instances with the same key share them, also when the mirror is open in more than one browser.

Please know this before you use the module (checked December 2026; not legal advice):

- **Trading 212 hasn't approved this module.** Clause 6.3 of its [API terms](https://www.trading212.com/legal-documentation/API-Terms_EN.pdf) doesn't allow building an application intended for other end-users without its written consent. No such consent has been given for this module.
- **It is for personal use**, with your own key and your own account. Read the terms yourself and decide whether they allow what you want to do.
- **You use it at your own risk.** Trading 212 could object to the module or revoke keys.
- **It may stop working.** The API is a beta and can change at any time.
- **Nothing it shows is investment advice.** The figures may be late or wrong; the Trading 212 app is what counts.

Trading 212 is a trademark of its owner. This project is unofficial and is not affiliated with or endorsed by Trading 212.

## How "today" and the price lines work

The Trading 212 API gives no history, so the module keeps its own. At every update it saves a snapshot: the total, the account's currency and each holding's price. It keeps every snapshot of today and yesterday, then one per hour, for 30 days.

Updates happen only while the mirror's page is open and the module isn't hidden, so there are no snapshots at other times.

- **Today's change** compares the total now with the last one of the previous day, by the mirror's time zone. It is missing on the first day, and on any day after one without snapshots, for example because the mirror was off all day. It is also missing while the figures shown are from an earlier day, as after a lost connection, and on the day the account's currency changes. The `featured` layout doesn't show it.
- **Set `timezone` in MagicMirror²'s config**, for example `timezone: "Europe/London"`. Without it, the day starts at midnight in the time zone of the first browser that opens the mirror, which may be a phone or computer set to another one.
- **Deposits and withdrawals count as change.** If you pay in 100 today, today's change is 100 higher.
- **Price lines** in the `featured` layout need two snapshots of a holding, so they start at the second update and grow to 30 days. A line shows the price in the holding's own currency, so exchange rates don't move it. A stock split does: the line jumps at the split, for up to 30 days.

### Where the history is kept

Each account has one file, by default in the `data` folder inside the module's folder. It holds totals, currencies, tickers and prices, never your key. Other users of the computer can't open it, but in the default folder MagicMirror² serves it to browsers: see [Privacy](#privacy). `git pull` leaves it alone.

To keep it elsewhere, set `snapshotDir` to a full path or one that starts with `~/`. A relative path starts in the module's folder (unlike `credentialsFile`). To keep your history when you change it, stop MagicMirror² and move the files to the new folder.

A damaged file is set aside with `.broken-` and a number at the end of its name, and the history starts again. The module never deletes these files; remove them yourself when you don't need them.

## Troubleshooting

What each message on the mirror means, and what to do about it. After a change in `config.js`, restart MagicMirror². After a change in the credentials file, wait for the next update.

### "Remove … from config.js, move the key to the credentials file …"

The module's config has `apiKey`, `apiSecret` or `key`. Every device that opened the mirror could have read it. Remove it from `config.js`, [revoke the key](#if-your-key-leaks), and put a new one in the [credentials file](#2-put-it-in-the-credentials-file).

### "Needs a Trading 212 API key …"

There is no credentials file at the path shown and `T212_API_KEY` isn't set, or the file is there but empty. Follow [Your key](#your-key). If you did, check that the path is right for the user that runs MagicMirror²: `~/` is that user's home directory. An empty file also stops the environment variables from being used; delete it if you use those.

### "Can't read … : allow the user that runs MagicMirror² to read it."

The credentials file is there, but it can't be read. Check who owns the file and its folder: `ls -ld` on both shows it. It must be a regular file of at most 4 KiB; in Docker, check that the path is a file and not a folder.

### "… needs the secret on line 2, below the key."

The credentials file has only one line with text. Put the secret on line 2. If you don't have it any more, create a new key: Trading 212 shows the secret only once. The message also appears when you use the environment variables and `T212_API_SECRET` is missing.

### "Trading 212 rejected the key …"

- The key or the secret is mistyped or incomplete, or they are in the wrong order: the key is on line 1.
- The key belongs to the other environment. A practice key needs `environment: "demo"`, a live key `"live"`.
- The key was revoked. Create a new one.
- If you restricted the key to an IP address, check that it is still your connection's.

### "The key lacks a permission …"

The key was made without **Account data** or **Portfolio**; the message names what is missing. Create a new key with both.

### "Trading 212's rate limit is reached …"

Trading 212 limits requests per account, whichever key or app makes them. The module waits until the limit ends, at most an hour, and tries again at the next update. If it keeps happening, check what else uses the API with your account, or raise `updateInterval`.

You see this message only when the module has no figures yet. Otherwise the last ones stay on screen.

### "The portfolio isn't available …"

Something else went wrong. The [log](#log-lines) has the reason. The most likely ones:

- `environment` is neither `"live"` nor `"demo"`.
- `credentialsFile` or `snapshotDir` isn't a text in quotes.
- Trading 212 changed its API. The log then names the answer and the field. Update the module, and [open an issue](https://github.com/KristijanS99/MMM-Trading212/issues/new/choose) if that doesn't help.

### No connection, or old figures

- **"Can't reach Trading 212. Trying again in …"**: the module has had no answer yet. Check the mirror's internet connection.
- **"No connection · last update …"** in the footer: the connection was lost, or Trading 212 is down. The last figures stay, and the footer goes back to normal at the next update that works.
- **Dimmed figures** are older than three updates. If that lasts, look in the log.

### "There are no holdings in this account."

The `featured` layout has nothing to show because the account holds no investments. If that is wrong, check that the key belongs to the right account.

### Today's change or a price line is missing

There aren't enough snapshots yet: see [How "today" and the price lines work](#how-today-and-the-price-lines-work). If they never appear, look in the log for a line saying that the snapshots can't be saved, and check that the user that runs MagicMirror² can write to the folder it names.

### Log lines

The module's helper writes to MagicMirror²'s own log: the terminal where you started it, or `pm2 logs` if you use pm2. Lines about a problem contain `MMM-Trading212:`, for example `MMM-Trading212: Trading 212 rejected the key`; the others don't. It logs a problem once, not at every update, until it is solved.

The log never holds your key, your secret or your amounts. It can hold the paths of your credentials and history files. When you ask for help, paste the lines into the issue, and never the credentials file.

## Development

```bash
npm ci
node --run lint
node --run test  # unit tests: no network, no keys
```

The unit tests use hand-written answers with made-up amounts (see [`test/fixtures/`](test/fixtures/README.md)) and never contact Trading 212. A browser test runs every layout in a real MagicMirror², on GitHub only: see [CONTRIBUTING.md](CONTRIBUTING.md#the-browser-test-and-its-screenshots).

## Support and contributing

- Bugs and questions about this module: [open an issue](https://github.com/KristijanS99/MMM-Trading212/issues/new/choose). Never paste your key, your secret or your real amounts.
- Security problems: report them privately, as described in [SECURITY.md](SECURITY.md).
- Pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).
- Translations are welcome too: the module ships in English, and adding a language is one file plus one line ([how](CONTRIBUTING.md#translations)).

## License

[MIT](LICENSE)
