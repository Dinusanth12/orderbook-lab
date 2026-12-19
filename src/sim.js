// Agent-based market around one hidden fair value. Each step:
//   1. fair value moves (small random walk, with the occasional news jump)
//   2. informed traders, who know fair value, pick off any quote that is now wrong
//   3. background market makers refresh their quotes around a noisy guess of fair value
//   4. the player's quotes are re-posted from their settings
//   5. noise traders send market orders on either side, knowing nothing
// Informed traders move before anyone can requote. That ordering is the whole lesson: a tight
// quote earns the spread from noise traders and pays it back, and more, to informed ones.

import { OrderBook } from "./book.js";

/** Small seeded generator (mulberry32), so a run can be replayed exactly. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(r) {
  const u = Math.max(r(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

const between = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

// Tuned so that at Normal a mid-width quote with a little inventory skew makes money, a quote
// one tick wide feeds the informed traders, and a very wide one barely trades.
export const PRESETS = {
  Calm: { vol: 1.4, jumpChance: 0.003, informedRate: 0.14, informedSize: [3, 8] },
  Normal: { vol: 2.0, jumpChance: 0.005, informedRate: 0.24, informedSize: [3, 8] },
  Volatile: { vol: 2.6, jumpChance: 0.008, informedRate: 0.3, informedSize: [4, 10] },
};

export const DEFAULTS = {
  seed: 7,
  tickSize: 0.01, // dollars per tick
  lotSize: 100, // shares per lot; quantities are in lots
  start: 10000, // ticks, so $100.00
  vol: 2.0, // fair value standard deviation per step, in ticks
  jumpChance: 0.005,
  jumpSize: 35, // ticks
  noiseRate: 0.9, // chance of a noise market order each step
  noiseSize: [2, 8],
  informedRate: 0.24,
  informedEdge: 2, // ticks of mispricing an informed trader needs before acting
  informedSize: [3, 8],
  makers: 6,
  makerNoise: 3, // how far a background maker's guess of fair value can be off, in ticks
  makerWidth: [3, 8], // half spread in ticks
  makerSize: [3, 10],
  refreshChance: 0.35,
  markoutSteps: 10, // how far ahead a fill is judged
  keep: 600, // history points kept for charts
};

export const PLAYER = "you";

export class Market {
  constructor(options = {}) {
    this.o = { ...DEFAULTS, ...options };
    this.r = rng(this.o.seed);
    this.book = new OrderBook();
    this.fair = this.o.start;
    this.t = 0;
    this.lastPrice = this.o.start;
    this.tape = []; // newest last
    this.history = [];
    this.quote = { on: true, halfSpread: 3, size: 5, skew: 0.05, maxInventory: 40 };
    this.player = { cash: 0, inventory: 0, fills: 0, volume: 0 };
    this.pending = []; // player fills waiting for their markout
    this.byType = {
      informed: { fills: 0, markout: 0 },
      noise: { fills: 0, markout: 0 },
      maker: { fills: 0, markout: 0 },
    };
    for (let i = 0; i < 4; i++) this.#refreshMakers(1);
    this.#record();
  }

  /** Mark-to-market P&L in ticks: cash plus inventory valued at the mid (or last trade). */
  pnlTicks() {
    const mark = this.book.mid() ?? this.lastPrice;
    return this.player.cash + this.player.inventory * mark;
  }

  pnlDollars() {
    return this.pnlTicks() * this.o.tickSize * this.o.lotSize;
  }

  step() {
    this.t++;
    const o = this.o;
    const r = this.r;
    this.fair += gaussian(r) * o.vol;
    if (r() < o.jumpChance) this.fair += (r() < 0.5 ? -1 : 1) * o.jumpSize * (0.5 + r());
    this.fair = Math.max(this.fair, 100);

    if (r() < o.informedRate) this.#informed();
    this.#refreshMakers(o.refreshChance);
    this.#requote();
    if (r() < o.noiseRate) {
      this.#take(r() < 0.5 ? "buy" : "sell", between(r, ...o.noiseSize), "noise");
    }
    this.#settleMarkouts();
    this.#record();
  }

  run(steps) {
    for (let i = 0; i < steps; i++) this.step();
    return this;
  }

  /** Flatten the player's position with a market order. */
  flatten() {
    const inv = this.player.inventory;
    if (inv === 0) return [];
    const { fills } = this.book.submit({ side: inv > 0 ? "sell" : "buy", qty: Math.abs(inv), owner: PLAYER, type: "market" });
    this.#apply(fills);
    return fills;
  }

  #informed() {
    const o = this.o;
    const bid = this.book.bestBid();
    const ask = this.book.bestAsk();
    const size = between(this.r, ...o.informedSize);
    if (ask !== null && ask < this.fair - o.informedEdge) {
      this.#take("buy", size, "informed", Math.floor(this.fair - o.informedEdge));
    } else if (bid !== null && bid > this.fair + o.informedEdge) {
      this.#take("sell", size, "informed", Math.ceil(this.fair + o.informedEdge));
    }
  }

  #take(side, qty, owner, limit = null) {
    const order = limit === null ? { side, qty, owner, type: "market" } : { side, qty, owner, price: limit, type: "ioc" };
    const { fills } = this.book.submit(order);
    this.#apply(fills);
  }

  #refreshMakers(chance) {
    const o = this.o;
    const r = this.r;
    for (let i = 0; i < o.makers; i++) {
      if (r() >= chance) continue;
      const owner = `maker${i}`;
      this.book.cancelAll(owner);
      const guess = this.fair + gaussian(r) * o.makerNoise;
      const half = between(r, ...o.makerWidth);
      const bid = Math.round(guess - half);
      const ask = Math.max(Math.round(guess + half), bid + 1);
      this.#post("buy", bid, between(r, ...o.makerSize), owner);
      this.#post("sell", ask, between(r, ...o.makerSize), owner);
    }
  }

  /** Rest a passive order without crossing: anything that would trade is pulled back one tick. */
  #post(side, price, qty, owner) {
    const ask = this.book.bestAsk();
    const bid = this.book.bestBid();
    if (side === "buy" && ask !== null && price >= ask) price = ask - 1;
    if (side === "sell" && bid !== null && price <= bid) price = bid + 1;
    this.book.submit({ side, price, qty, owner, type: "limit" });
  }

  #requote() {
    this.book.cancelAll(PLAYER);
    const q = this.quote;
    if (!q.on) return;
    const ref = this.book.mid() ?? this.lastPrice;
    const inv = this.player.inventory;
    const center = ref - q.skew * inv;
    const bid = Math.round(center - q.halfSpread);
    const ask = Math.max(Math.round(center + q.halfSpread), bid + 1);
    if (inv < q.maxInventory) this.#post("buy", bid, q.size, PLAYER);
    if (inv > -q.maxInventory) this.#post("sell", ask, q.size, PLAYER);
  }

  #apply(fills) {
    for (const f of fills) {
      this.lastPrice = f.price;
      this.tape.push({ t: this.t, price: f.price, qty: f.qty, side: f.side, maker: f.maker, taker: f.taker });
      if (this.tape.length > 50) this.tape.shift();
      for (const [who, dir] of [
        [f.maker, f.side === "buy" ? -1 : 1], // the maker is on the other side of the taker
        [f.taker, f.side === "buy" ? 1 : -1],
      ]) {
        if (who !== PLAYER) continue;
        const other = who === f.maker ? f.taker : f.maker;
        this.player.inventory += dir * f.qty;
        this.player.cash -= dir * f.qty * f.price;
        this.player.fills++;
        this.player.volume += f.qty;
        const type = other === "informed" ? "informed" : other === "noise" ? "noise" : "maker";
        this.pending.push({ due: this.t + this.o.markoutSteps, dir, qty: f.qty, price: f.price, type });
      }
    }
  }

  /** A fill's markout: how much it was worth `markoutSteps` later, in ticks, valued at fair. */
  #settleMarkouts() {
    while (this.pending.length && this.pending[0].due <= this.t) {
      const p = this.pending.shift();
      const value = p.dir * p.qty * (this.fair - p.price);
      const bucket = this.byType[p.type];
      bucket.fills++;
      bucket.markout += value;
    }
  }

  #record() {
    const b = this.book.bestBid();
    const a = this.book.bestAsk();
    this.history.push({
      t: this.t,
      fair: this.fair,
      mid: this.book.mid() ?? this.lastPrice,
      bid: b,
      ask: a,
      inventory: this.player.inventory,
      pnl: this.pnlDollars(),
    });
    if (this.history.length > this.o.keep) this.history.shift();
  }
}
