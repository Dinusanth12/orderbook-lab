// Limit order book with price-time priority. Prices are integer ticks so there is no floating
// point drift in matching; the UI converts ticks to dollars.
//
//   const book = new OrderBook();
//   const { fills, resting } = book.submit({ side: "buy", price: 10010, qty: 5, owner: "me" });
//
// Order types: "limit" rests what does not fill, "ioc" cancels what does not fill immediately,
// "market" takes whatever is on the other side at any price.

export class OrderBook {
  constructor() {
    this.bids = new Map(); // price -> FIFO array of orders
    this.asks = new Map();
    this.bidPrices = []; // sorted high to low
    this.askPrices = []; // sorted low to high
    this.orders = new Map(); // id -> order, resting orders only
    this.nextId = 1;
    this.seq = 0; // arrival order, the "time" in price-time priority
  }

  bestBid() {
    return this.bidPrices.length ? this.bidPrices[0] : null;
  }

  bestAsk() {
    return this.askPrices.length ? this.askPrices[0] : null;
  }

  mid() {
    const b = this.bestBid();
    const a = this.bestAsk();
    return b !== null && a !== null ? (a + b) / 2 : null;
  }

  spread() {
    const b = this.bestBid();
    const a = this.bestAsk();
    return b !== null && a !== null ? a - b : null;
  }

  /** Total resting quantity at a price on one side. */
  sizeAt(side, price) {
    const level = (side === "buy" ? this.bids : this.asks).get(price);
    return level ? level.reduce((s, o) => s + o.qty, 0) : 0;
  }

  /** Top `levels` price levels per side as [{ price, qty }], best first. */
  depth(levels = 10) {
    const agg = (prices, map) =>
      prices.slice(0, levels).map((p) => ({ price: p, qty: map.get(p).reduce((s, o) => s + o.qty, 0) }));
    return { bids: agg(this.bidPrices, this.bids), asks: agg(this.askPrices, this.asks) };
  }

  /**
   * Match an incoming order, then rest any remainder if it is a limit order.
   * Returns { id, fills: [{ price, qty, maker, taker, makerId, side }], resting: order|null }.
   * `side` on a fill is the taker's side.
   */
  submit({ side, price = null, qty, owner = "anon", type = "limit" }) {
    if (!(qty > 0) || !Number.isInteger(qty)) throw new RangeError("qty must be a positive integer");
    if (side !== "buy" && side !== "sell") throw new RangeError('side must be "buy" or "sell"');
    if (type !== "market" && !Number.isInteger(price)) throw new RangeError("limit and ioc orders need an integer tick price");
    const id = this.nextId++;
    const fills = [];
    let left = qty;
    const opposite = side === "buy" ? this.askPrices : this.bidPrices;
    const book = side === "buy" ? this.asks : this.bids;
    const crosses = (p) => type === "market" || (side === "buy" ? p <= price : p >= price);

    while (left > 0 && opposite.length && crosses(opposite[0])) {
      const p = opposite[0];
      const level = book.get(p);
      while (left > 0 && level.length) {
        const maker = level[0];
        const q = Math.min(left, maker.qty);
        fills.push({ price: p, qty: q, maker: maker.owner, taker: owner, makerId: maker.id, side });
        maker.qty -= q;
        left -= q;
        if (maker.qty === 0) {
          level.shift();
          this.orders.delete(maker.id);
        }
      }
      if (!level.length) {
        book.delete(p);
        opposite.shift();
      }
    }

    let resting = null;
    if (left > 0 && type === "limit") {
      resting = { id, side, price, qty: left, owner, seq: this.seq++ };
      this.#rest(resting);
    }
    return { id, fills, resting };
  }

  /** Remove a resting order. Returns true if it was there. */
  cancel(id) {
    const o = this.orders.get(id);
    if (!o) return false;
    const map = o.side === "buy" ? this.bids : this.asks;
    const prices = o.side === "buy" ? this.bidPrices : this.askPrices;
    const level = map.get(o.price);
    level.splice(level.indexOf(o), 1);
    if (!level.length) {
      map.delete(o.price);
      prices.splice(prices.indexOf(o.price), 1);
    }
    this.orders.delete(id);
    return true;
  }

  /** Cancel every resting order belonging to `owner`. Returns how many were removed. */
  cancelAll(owner) {
    let n = 0;
    for (const o of [...this.orders.values()]) if (o.owner === owner && this.cancel(o.id)) n++;
    return n;
  }

  #rest(o) {
    const map = o.side === "buy" ? this.bids : this.asks;
    const prices = o.side === "buy" ? this.bidPrices : this.askPrices;
    if (!map.has(o.price)) {
      map.set(o.price, []);
      // Binary search for the insert point: bids high to low, asks low to high.
      let lo = 0;
      let hi = prices.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const before = o.side === "buy" ? prices[mid] > o.price : prices[mid] < o.price;
        if (before) lo = mid + 1;
        else hi = mid;
      }
      prices.splice(lo, 0, o.price);
    }
    map.get(o.price).push(o);
    this.orders.set(o.id, o);
  }
}
