// Page wiring: runs the market on a timer, reads the quote controls, draws the ladder, tape,
// tiles and charts. The market itself lives in sim.js and book.js (tested).

import { LineChart } from "./chart.js";
import { Market, PLAYER, PRESETS } from "./sim.js";

const $ = (sel) => document.querySelector(sel);
let market;
let running = false;
let carry = 0;
let last = 0;
let fills = []; // the player's recent fills for chart markers: { t, price, side }

const money = (v) =>
  (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const price = (ticks) => (ticks * market.o.tickSize).toFixed(2);

const charts = {
  price: new LineChart($("#price-chart"), { format: (v) => price(v), height: 220 }),
  pnl: new LineChart($("#pnl-chart"), { format: (v) => money(v), zero: true, height: 150 }),
  inv: new LineChart($("#inv-chart"), { format: (v) => v.toFixed(0), zero: true, height: 150 }),
};

function newMarket() {
  const preset = PRESETS[$("#preset").value];
  market = new Market({ seed: Math.floor(Math.random() * 1e9), ...preset });
  fills = [];
  readQuote();
  render();
}

function readQuote() {
  market.quote = {
    on: $("#quoting").checked,
    halfSpread: +$("#half").value,
    size: +$("#size").value,
    skew: +$("#skew").value,
    maxInventory: +$("#maxinv").value,
  };
  $("#half-out").textContent = `${$("#half").value} ticks`;
  $("#size-out").textContent = `${$("#size").value} lots`;
  $("#skew-out").textContent = `${(+$("#skew").value).toFixed(2)} ticks per lot`;
  $("#maxinv-out").textContent = `${$("#maxinv").value} lots`;
}

function step() {
  market.step();
  for (const f of market.tape) {
    if (f.t !== market.t) continue; // only this step's trades
    if (f.maker === PLAYER) fills.push({ t: f.t, price: f.price, side: f.side === "buy" ? "sell" : "buy" });
    else if (f.taker === PLAYER) fills.push({ t: f.t, price: f.price, side: f.side });
  }
  const oldest = market.history[0].t;
  while (fills.length && fills[0].t < oldest) fills.shift();
}

function loop(now) {
  if (running) {
    const speed = +$("#speed").value;
    carry += ((now - last) / 1000) * speed;
    const n = Math.min(Math.floor(carry), 200);
    carry -= n;
    for (let i = 0; i < n; i++) step();
    if (n) render();
  }
  last = now;
  requestAnimationFrame(loop);
}

function render() {
  renderLadder();
  renderTape();
  renderTiles();
  renderCharts();
}

function renderLadder() {
  const { bids, asks } = market.book.depth(8);
  const mine = new Map();
  for (const o of market.book.orders.values()) if (o.owner === PLAYER) mine.set(`${o.side}:${o.price}`, o.qty);
  const maxQty = Math.max(1, ...bids.map((b) => b.qty), ...asks.map((a) => a.qty));
  const row = (lvl, side) => {
    const own = mine.get(`${side}:${lvl.price}`);
    const bar = `<span class="bar ${side}" style="width:${Math.round((lvl.qty / maxQty) * 100)}%"></span>`;
    const qty = `${bar}<span class="q">${lvl.qty}${own ? ` <em>you ${own}</em>` : ""}</span>`;
    return side === "sell"
      ? `<tr><td></td><td class="px">${price(lvl.price)}</td><td class="cell ask">${qty}</td></tr>`
      : `<tr><td class="cell bid">${qty}</td><td class="px">${price(lvl.price)}</td><td></td></tr>`;
  };
  const spread = market.book.spread();
  $("#ladder tbody").innerHTML =
    [...asks].reverse().map((a) => row(a, "sell")).join("") +
    `<tr class="spread"><td colspan="3">spread ${spread === null ? "n/a" : `${spread} tick${spread === 1 ? "" : "s"}`}</td></tr>` +
    bids.map((b) => row(b, "buy")).join("");
}

function renderTape() {
  const rows = market.tape.slice(-12).reverse().map((f) => {
    const you = f.maker === PLAYER || f.taker === PLAYER;
    const who = f.taker === "informed" ? "informed" : f.taker === "noise" ? "noise" : f.taker === PLAYER ? "you" : "maker";
    return `<tr class="${you ? "mine" : ""}"><td>${f.t}</td><td class="${f.side}">${f.side === "buy" ? "▲ buy" : "▼ sell"}</td>` +
      `<td>${price(f.price)}</td><td>${f.qty}</td><td>${who}${f.maker === PLAYER ? ", with you" : ""}</td></tr>`;
  });
  $("#tape tbody").innerHTML = rows.join("");
}

// Set a tile's text and briefly flash it teal (up) or red (down) when its number moves.
const tilePrev = new Map();
function setTile(sel, text, value) {
  const el = $(sel);
  if (el.textContent !== text) el.textContent = text;
  if (value !== undefined) {
    const was = tilePrev.get(sel);
    if (was !== undefined && value !== was) {
      const cls = value > was ? "flash-up" : "flash-down";
      el.classList.remove("flash-up", "flash-down");
      void el.offsetWidth; // restart the transition
      el.classList.add(cls);
      setTimeout(() => el.classList.remove(cls), 420);
    }
    tilePrev.set(sel, value);
  }
}

function renderTiles() {
  const p = market.player;
  const per = (b) => (b.fills ? money((b.markout / b.fills) * market.o.tickSize * market.o.lotSize) : "n/a");
  setTile("#t-pnl", money(market.pnlDollars()), market.pnlDollars());
  setTile("#t-inv", `${p.inventory > 0 ? "+" : ""}${p.inventory} lots`, p.inventory);
  setTile("#t-fills", p.fills.toLocaleString(), p.fills);
  $("#t-noise").textContent = per(market.byType.noise);
  $("#t-informed").textContent = per(market.byType.informed);
  $("#t-step").textContent = market.t.toLocaleString();
}

function renderCharts() {
  const h = market.history;
  const reveal = $("#reveal").checked;
  const first = h[0].t;
  const series = [{ name: "Mid", color: "--s1", values: h.map((x) => x.mid) }];
  if (reveal) series.push({ name: "Fair value", color: "--ink-2", dash: true, values: h.map((x) => x.fair) });
  charts.price.update({
    label: "Mid price with your fills",
    series,
    markers: fills.map((f) => ({ i: f.t - first, value: f.price, side: f.side })),
    xLabel: (i) => `Step ${first + i}`,
  });
  charts.pnl.update({ label: "Your P&L", series: [{ name: "P&L", color: "--s1", values: h.map((x) => x.pnl) }], xLabel: (i) => `Step ${first + i}` });
  charts.inv.update({ label: "Your inventory", series: [{ name: "Inventory", color: "--s1", values: h.map((x) => x.inventory) }], xLabel: (i) => `Step ${first + i}` });
  $("#legend").innerHTML =
    `<span><i class="swatch" style="border-color:var(--s1)"></i>Mid</span>` +
    (reveal ? `<span><i class="swatch dash" style="border-color:var(--ink-2)"></i>Fair value</span>` : "") +
    `<span><b class="tri buy">▲</b>you bought</span><span><b class="tri sell">▼</b>you sold</span>`;
}

function setRunning(on) {
  running = on;
  $("#run").textContent = on ? "Pause" : "Start";
  $("#run").setAttribute("aria-pressed", on);
}

$("#run").addEventListener("click", () => setRunning(!running));
$("#step").addEventListener("click", () => {
  step();
  render();
});
$("#new").addEventListener("click", () => {
  setRunning(false);
  newMarket();
});
$("#preset").addEventListener("change", () => {
  setRunning(false);
  newMarket();
});
$("#reveal").addEventListener("change", renderCharts);
for (const id of ["#quoting", "#half", "#size", "#skew", "#maxinv"]) $(id).addEventListener("input", readQuote);
$("#flatten").addEventListener("click", () => {
  const out = market.flatten();
  for (const f of out) fills.push({ t: market.t, price: f.price, side: f.side });
  render();
});
let pending;
window.addEventListener("resize", () => {
  clearTimeout(pending);
  pending = setTimeout(renderCharts, 120);
});
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, select, button")) return;
  if (e.code === "Space") {
    e.preventDefault();
    setRunning(!running);
  }
});

newMarket();
requestAnimationFrame((t) => {
  last = t;
  loop(t);
});
