# Security policy

## Reporting a vulnerability

Please report security problems **privately**, through GitHub's [private vulnerability reporting](https://github.com/KristijanS99/MMM-Trading212/security/advisories/new) (the Security tab, then "Report a vulnerability"). Don't open a public issue, and don't post details in the forum.

Include what you found, how to reproduce it, which version of MMM-Trading212 you use (the version in `package.json`, or the commit), and what an attacker could do with it. Never include your credentials file, a real API key or secret, or your real portfolio amounts. The report stays private until a fix is released.

A way to make the module show, log, store or send the API key or secret anywhere but to Trading 212 is always a security problem.

## If your key leaks

Delete the key in the Trading 212 app (Settings, then API) and make a new one. Do this first, before reporting anything.

## Supported versions

Only the latest version is supported. Fixes land on `main` and in the next release; update with `git pull` in the module's folder.

## Out of scope

- **MagicMirror² serves its whole config to every browser that can open the mirror page.** That is how MagicMirror² works, and why this module reads the key from a file and refuses to start with a key in `config.js`.
- **Whoever can open the mirror page can see what the mirror shows**, your portfolio included. Keep your mirror reachable only from your own network; `privacy: true` hides the amounts on the screen.
- **A key you published yourself**, for example in a forum post or an issue: delete it in the Trading 212 app.
- Problems in MagicMirror² itself or in Trading 212's app or API: report those to them.
