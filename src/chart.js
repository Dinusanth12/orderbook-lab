// Small live line chart on canvas: one y axis, thin lines, a crosshair and tooltip on hover.
// Colours are CSS variable names, read at draw time so light and dark mode each get their own.

export class LineChart {
  constructor(host, { format = (v) => v.toFixed(2), zero = false, height = 180 } = {}) {
    this.host = host;
    this.format = format;
    this.zero = zero;
    this.height = height;
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "img");
    this.tip = document.createElement("div");
    this.tip.className = "tip";
    this.tip.hidden = true;
    host.append(this.canvas, this.tip);
    this.hover = null;
    this.spec = null;
    this.canvas.addEventListener("pointermove", (e) => {
      const box = this.canvas.getBoundingClientRect();
      this.hover = e.clientX - box.left;
      this.draw();
    });
    this.canvas.addEventListener("pointerleave", () => {
      this.hover = null;
      this.tip.hidden = true;
      this.draw();
    });
  }

  update(spec) {
    this.spec = spec;
    this.canvas.setAttribute("aria-label", spec.label || "chart");
    this.draw();
  }

  draw() {
    const spec = this.spec;
    if (!spec) return;
    const css = getComputedStyle(document.documentElement);
    const color = (name) => css.getPropertyValue(name).trim();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(this.host.clientWidth, 200);
    const height = this.height;
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
    }
    const ctx = this.canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const pad = { top: 10, right: 12, bottom: 18, left: 58 };
    const w = width - pad.left - pad.right;
    const h = height - pad.top - pad.bottom;
    const n = Math.max(...spec.series.map((s) => s.values.length));
    if (n < 2) return;
    const all = spec.series.flatMap((s) => s.values.filter((v) => v !== null && Number.isFinite(v)));
    if (this.zero) all.push(0);
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    if (hi - lo < 1e-9) {
      lo -= 1;
      hi += 1;
    }
    const padY = (hi - lo) * 0.08;
    lo -= padY;
    hi += padY;
    const X = (i) => pad.left + (i / (n - 1)) * w;
    const Y = (v) => pad.top + (1 - (v - lo) / (hi - lo)) * h;

    // grid and y labels
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let k = 0; k <= 3; k++) {
      const v = lo + ((hi - lo) * k) / 3;
      ctx.strokeStyle = color("--grid");
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, Y(v));
      ctx.lineTo(pad.left + w, Y(v));
      ctx.stroke();
      ctx.fillStyle = color("--muted");
      ctx.fillText(this.format(v), pad.left - 6, Y(v));
    }
    if (this.zero && lo < 0 && hi > 0) {
      ctx.strokeStyle = color("--axis");
      ctx.beginPath();
      ctx.moveTo(pad.left, Y(0));
      ctx.lineTo(pad.left + w, Y(0));
      ctx.stroke();
    }

    for (const s of spec.series) {
      ctx.strokeStyle = color(s.color);
      ctx.lineWidth = 2;
      ctx.setLineDash(s.dash ? [5, 4] : []);
      ctx.beginPath();
      let started = false;
      s.values.forEach((v, i) => {
        if (v === null || !Number.isFinite(v)) {
          started = false;
          return;
        }
        if (!started) ctx.moveTo(X(i), Y(v));
        else ctx.lineTo(X(i), Y(v));
        started = true;
      });
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // fill markers: triangles, up for buys and down for sells, so side never rests on colour
    for (const mk of spec.markers || []) {
      const x = X(mk.i);
      const y = Y(mk.value);
      ctx.fillStyle = color(mk.side === "buy" ? "--buy" : "--sell");
      ctx.strokeStyle = color("--panel");
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (mk.side === "buy") {
        ctx.moveTo(x, y - 6);
        ctx.lineTo(x - 5, y + 4);
        ctx.lineTo(x + 5, y + 4);
      } else {
        ctx.moveTo(x, y + 6);
        ctx.lineTo(x - 5, y - 4);
        ctx.lineTo(x + 5, y - 4);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
    }

    if (this.hover !== null && this.hover >= pad.left && this.hover <= pad.left + w) {
      const i = Math.round(((this.hover - pad.left) / w) * (n - 1));
      ctx.strokeStyle = color("--axis");
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(X(i), pad.top);
      ctx.lineTo(X(i), pad.top + h);
      ctx.stroke();
      const rows = spec.series
        .filter((s) => s.values[i] !== null && Number.isFinite(s.values[i]))
        .map((s) => `<span><i class="swatch${s.dash ? " dash" : ""}" style="border-color:var(${s.color})"></i>${s.name} ${this.format(s.values[i])}</span>`);
      this.tip.innerHTML = `<b>${spec.xLabel ? spec.xLabel(i) : `#${i}`}</b>${rows.join("")}`;
      this.tip.hidden = false;
      const left = Math.min(Math.max(X(i) - this.tip.offsetWidth / 2, 0), width - this.tip.offsetWidth);
      this.tip.style.left = `${left}px`;
    }
  }
}
