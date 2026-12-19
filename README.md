# orderbook-lab

[![ci](https://github.com/Dinusanth12/orderbook-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Dinusanth12/orderbook-lab/actions/workflows/ci.yml)

Be the market maker. A live limit order book runs in your browser with traders who know
nothing, traders who know everything and six rival market makers. You set a bid and an ask
and find out what earning the spread really costs.

**Play it:** https://dinusanth12.github.io/orderbook-lab/

## The game

A fair value nobody can see drifts every step and sometimes jumps on news. Each step:

1. **Informed traders** move first. They know the fair value and take any quote that is now wrong.
2. **Background makers** requote around their own noisy guess of the value.
3. **Your quotes** are posted: the mid, plus or minus your half spread, shifted by your
   inventory skew.
4. **Noise traders** buy or sell at market for reasons that have nothing to do with price.

You control the half spread, the size, how hard your quotes lean against your inventory, and
a hard inventory limit. A flatten button closes the position at market.

What you see: the order book ladder with your own orders marked, the trade tape, the price with
every one of your fills, your P&L and your inventory. Two tiles split your edge by who you
traded with, measured ten steps after each fill, so adverse selection shows up as a number
instead of a feeling.

## What it teaches

The defaults are tuned so these all hold, and the test suite checks them:

- **Spread capture against adverse selection.** Trades with noise traders earn about half the
  spread; trades with informed traders lose more than that. A one tick quote fills constantly
  and still loses money.
- **There is a best width.** Too tight feeds the informed traders, too wide never trades. On
  the Normal market the sweet spot is a few ticks.
- **Skew is risk control.** Leaning your quotes against your inventory keeps about the same
  average P&L and cuts its swings several times over.
- **Volatility moves the sweet spot.** On the Volatile market the quote that worked on Normal
  starts losing.

## The engine

`src/book.js` is a price-time priority limit order book with limit, market and immediate or
cancel orders, cancels, and depth by level. Prices are integer ticks, so matching never drifts.
Takers trade at the resting price, so a generous limit gets price improvement.

`src/sim.js` is the market around it. It is seeded, so every run can be replayed step for step.

## Tests

```
npm test
```

18 tests on Node's built-in runner. The book: price-time priority, partial fills that rest the
remainder, sweeps across levels, IOC, cancels, depth and refusing bad orders. The market:
replaying a seed, P&L always equal to cash plus inventory at the mark, the book never staying
crossed, inventory limits, and the four lessons above on fixed seeds.

## Run it locally

```
python -m http.server 8000
```

then open http://localhost:8000. Space starts and pauses.

## Layout

```
index.html, style.css   the page
src/book.js             order book and matching engine
src/sim.js              the agents, the fair value and your account
src/chart.js            live canvas line charts with a hover crosshair
src/app.js              page wiring only
test/                   node:test suites
```

A teaching simulation, not a model of any real market.

## License

MIT
