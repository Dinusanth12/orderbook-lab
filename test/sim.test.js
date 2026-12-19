import { test } from "node:test";
import assert from "node:assert/strict";
import { Market, PLAYER, PRESETS, rng } from "../src/sim.js";

test("the generator is seeded and stays in [0, 1)", () => {
  const a = rng(42);
  const b = rng(42);
  for (let i = 0; i < 1000; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

test("same seed, same market, step for step", () => {
  const one = new Market({ seed: 3 }).run(400);
  const two = new Market({ seed: 3 }).run(400);
  assert.deepEqual(one.history, two.history);
  assert.deepEqual(one.player, two.player);
  assert.notDeepEqual(new Market({ seed: 4 }).run(400).history, one.history);
});

test("P&L is always cash plus inventory at the mark", () => {
  const m = new Market({ seed: 11 });
  for (let i = 0; i < 300; i++) {
    m.step();
    const mark = m.book.mid() ?? m.lastPrice;
    assert.equal(m.pnlTicks(), m.player.cash + m.player.inventory * mark);
  }
});

test("the book never stays crossed", () => {
  const m = new Market({ seed: 5 });
  for (let i = 0; i < 500; i++) {
    m.step();
    const b = m.book.bestBid();
    const a = m.book.bestAsk();
    if (b !== null && a !== null) assert.ok(b < a, `crossed at step ${m.t}: ${b} >= ${a}`);
  }
});

test("not quoting means no fills", () => {
  const m = new Market({ seed: 9 });
  m.quote.on = false;
  m.run(500);
  assert.equal(m.player.fills, 0);
  assert.equal(m.pnlTicks(), 0);
});

test("inventory stays near the limit the player set", () => {
  const m = new Market({ seed: 21 });
  m.quote = { on: true, halfSpread: 1, size: 4, skew: 0, maxInventory: 12 };
  m.run(3000);
  for (const h of m.history) assert.ok(Math.abs(h.inventory) <= 12 + 8, `inventory ${h.inventory}`);
});

test("adverse selection: tight quotes win from noise traders and lose to informed ones", () => {
  const m = new Market({ seed: 2, informedRate: 0.3 });
  m.quote = { on: true, halfSpread: 1, size: 5, skew: 0.3, maxInventory: 60 };
  m.run(6000);
  const { informed, noise } = m.byType;
  assert.ok(informed.fills > 20 && noise.fills > 20, JSON.stringify(m.byType));
  assert.ok(informed.markout / informed.fills < 0, `informed ${informed.markout / informed.fills}`);
  assert.ok(noise.markout / noise.fills > 0, `noise ${noise.markout / noise.fills}`);
});

test("flatten closes the position", () => {
  const m = new Market({ seed: 8 });
  for (let i = 0; i < 2000 && m.player.inventory === 0; i++) m.step();
  assert.notEqual(m.player.inventory, 0);
  m.quote.on = false;
  m.book.cancelAll(PLAYER);
  m.flatten();
  assert.equal(m.player.inventory, 0);
});

test("Normal rewards a sensible quote, and skew cuts the swings", () => {
  const run = (halfSpread, skew) =>
    [1, 2, 3, 4, 5, 6].map((seed) => {
      const m = new Market({ seed, ...PRESETS.Normal });
      m.quote = { on: true, halfSpread, size: 5, skew, maxInventory: 40 };
      return m.run(3000).pnlDollars();
    });
  const mean = (v) => v.reduce((a, b) => a + b) / v.length;
  const sd = (v) => Math.sqrt(mean(v.map((x) => (x - mean(v)) ** 2)));
  const sensible = run(3, 0.05);
  assert.ok(mean(sensible) > 0, `sensible ${mean(sensible)}`);
  assert.ok(mean(sensible) > mean(run(9, 0.05)), "a very wide quote should earn less");
  assert.ok(sd(sensible) < sd(run(3, 0)), "skew should steady the P&L");
});
