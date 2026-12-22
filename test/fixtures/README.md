# Fixtures

Hand-written answers of the Trading 212 API. The shapes (field names, types, nesting) come from a redacted probe of a live account on 2026-12-21, recorded in the design ([issue #1](https://github.com/KristijanS99/MMM-Trading212/issues/1), "Probed shapes"). **Every value is made up**: account ids, amounts, quantities, prices and dates belong to nobody.

| File | What it is |
| --- | --- |
| `summary.json` | `GET /equity/account/summary` of an account in USD. |
| `positions.json` | `GET /equity/positions` of the same account: 4 holdings in USD. |
| `positions-mixed-currency.json` | An account in GBP, as `{ "summary": …, "positions": … }`: one holding priced in GBX (pence) and one in USD, with a `fxImpact`. The probed account held only USD, so this case follows the API's documentation, not an answer seen. The GBX holding's `fxImpact: null` is an assumption: pence are the account's own currency, but no answer has shown how the API reports them. |

The numbers add up, and `test/shape.test.js` checks that they do:

- a holding's `unrealizedProfitLoss` is its `currentValue` minus its `totalCost`;
- the summary's `investments` are the sums over the positions (`realizedProfitLoss` aside, which is about past sales);
- `totalValue` is `investments.currentValue` plus all three `cash` amounts.
