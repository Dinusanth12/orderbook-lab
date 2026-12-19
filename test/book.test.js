import { test } from "node:test";
import assert from "node:assert/strict";
import { OrderBook } from "../src/book.js";

test("resting orders sort best first on both sides", () => {
  const b = new OrderBook();
  for (const p of [100, 102, 101]) b.submit({ side: "buy", price: p, qty: 1 });
  for (const p of [106, 104, 105]) b.submit({ side: "sell", price: p, qty: 1 });
  assert.deepEqual(b.bidPrices, [102, 101, 100]);
  assert.deepEqual(b.askPrices, [104, 105, 106]);
  assert.equal(b.mid(), 103);
  assert.equal(b.spread(), 2);
});

test("price-time priority: the earlier order at a price fills first", () => {
  const b = new OrderBook();
  const first = b.submit({ side: "sell", price: 100, qty: 3, owner: "first" });
  b.submit({ side: "sell", price: 100, qty: 3, owner: "second" });
  const { fills } = b.submit({ side: "buy", price: 100, qty: 4, owner: "taker" });
  assert.deepEqual(fills.map((f) => [f.maker, f.qty]), [["first", 3], ["second", 1]]);
  assert.equal(b.orders.has(first.id), false);
  assert.equal(b.sizeAt("sell", 100), 2);
});

test("better price beats earlier time", () => {
  const b = new OrderBook();
  b.submit({ side: "sell", price: 101, qty: 1, owner: "early" });
  b.submit({ side: "sell", price: 100, qty: 1, owner: "cheaper" });
  const { fills } = b.submit({ side: "buy", price: 101, qty: 1 });
  assert.equal(fills[0].maker, "cheaper");
});

test("takers trade at the resting price, so a generous limit gets price improvement", () => {
  const b = new OrderBook();
  b.submit({ side: "sell", price: 100, qty: 2 });
  const { fills, resting } = b.submit({ side: "buy", price: 105, qty: 2 });
  assert.equal(fills[0].price, 100);
  assert.equal(resting, null);
});

test("a limit order that partly fills rests the remainder at its own price", () => {
  const b = new OrderBook();
  b.submit({ side: "sell", price: 100, qty: 2 });
  const { fills, resting } = b.submit({ side: "buy", price: 101, qty: 5, owner: "me" });
  assert.equal(fills.reduce((s, f) => s + f.qty, 0), 2);
  assert.equal(resting.qty, 3);
  assert.equal(b.bestBid(), 101);
  assert.equal(b.bestAsk(), null);
});

test("market orders sweep levels; IOC never rests", () => {
  const b = new OrderBook();
  b.submit({ side: "buy", price: 100, qty: 2 });
  b.submit({ side: "buy", price: 99, qty: 2 });
  b.submit({ side: "buy", price: 98, qty: 2 });
  const sweep = b.submit({ side: "sell", qty: 5, type: "market" });
  assert.deepEqual(sweep.fills.map((f) => [f.price, f.qty]), [[100, 2], [99, 2], [98, 1]]);
  const ioc = b.submit({ side: "sell", price: 97, qty: 4, type: "ioc" });
  assert.equal(ioc.fills.reduce((s, f) => s + f.qty, 0), 1);
  assert.equal(ioc.resting, null);
  assert.equal(b.bestAsk(), null);
});

test("cancel removes an order and an emptied level", () => {
  const b = new OrderBook();
  const a = b.submit({ side: "buy", price: 100, qty: 1, owner: "x" });
  b.submit({ side: "buy", price: 99, qty: 1, owner: "x" });
  b.submit({ side: "buy", price: 99, qty: 1, owner: "y" });
  assert.equal(b.cancel(a.id), true);
  assert.equal(b.cancel(a.id), false);
  assert.deepEqual(b.bidPrices, [99]);
  assert.equal(b.cancelAll("x"), 1);
  assert.equal(b.sizeAt("buy", 99), 1);
});

test("depth aggregates each level", () => {
  const b = new OrderBook();
  b.submit({ side: "buy", price: 100, qty: 2 });
  b.submit({ side: "buy", price: 100, qty: 3 });
  b.submit({ side: "sell", price: 103, qty: 4 });
  assert.deepEqual(b.depth(5), { bids: [{ price: 100, qty: 5 }], asks: [{ price: 103, qty: 4 }] });
});

test("bad orders are refused", () => {
  const b = new OrderBook();
  assert.throws(() => b.submit({ side: "buy", price: 100, qty: 0 }));
  assert.throws(() => b.submit({ side: "buy", price: 100.5, qty: 1 }));
  assert.throws(() => b.submit({ side: "hold", price: 100, qty: 1 }));
});
