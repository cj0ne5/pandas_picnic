/*
 * Small SVG charts for pandas .plot() results (bar, barh, line, pie).
 * chart = {kind, labels, series:[{name, values}], xlabel, ylabel, title}
 *
 * Styling follows a few simple rules: thin marks with rounded data-ends on a
 * zero baseline, recessive axes and grid, a legend only for 2+ series, and a
 * tooltip (<title>) on every mark. Bars of bamboo kinds wear that kind's
 * colour from the map, so the chart matches the grove.
 */
(function (root) {
  "use strict";

  // categorical slots in fixed order (validated palette, first three are all-pairs safe)
  const SLOTS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
  const KIND = { moso: "#5fae4a", golden: "#e8a91f", black: "#4a3b4f" };
  const INK = "#191919", INK2 = "#666666", GRID = "#e6e6e6", SURFACE = "#ffffff";

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const lab = (v) => (typeof v === "boolean" ? (v ? "True" : "False") : String(v));
  const num = (v) => (typeof v === "boolean" ? Number(v) : v);
  const fmt = (v) => {
    const n = num(v);
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  };

  function niceMax(m) {
    if (m <= 0) return 1;
    const p = 10 ** Math.floor(Math.log10(m));
    for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= m) return k * p;
    return 10 * p;
  }
  function ticks(max) {
    const step = max / 4;
    return [0, 1, 2, 3, 4].map((i) => Math.round(i * step * 1000) / 1000);
  }

  // per-mark colours for a single series, or per-series colours
  function colorsFor(chart) {
    const kindLabels = chart.labels.every((l) => KIND[l]);
    if (chart.series.length === 1) {
      return { perMark: kindLabels ? chart.labels.map((l) => KIND[l]) : chart.labels.map(() => SLOTS[0]), perSeries: [SLOTS[0]] };
    }
    return { perMark: null, perSeries: chart.series.map((_, i) => SLOTS[i % SLOTS.length]) };
  }

  function legend(chart, colors, x, y) {
    if (chart.series.length < 2) return "";
    let out = "", cx = x;
    chart.series.forEach((s, i) => {
      out += `<rect x="${cx}" y="${y - 9}" width="10" height="10" rx="2" fill="${colors.perSeries[i]}"/><text x="${cx + 14}" y="${y}" class="ch-leg">${esc(lab(s.name))}</text>`;
      cx += 22 + lab(s.name).length * 6.6;
    });
    return out;
  }

  function render(chart, { width = 420, height = 240 } = {}) {
    if (chart.kind === "pie") return renderPie(chart, { width, height });
    const W = width, H = height;
    const horiz = chart.kind === "barh";
    const maxLabel = Math.max(...chart.labels.map((l) => lab(l).length));
    const pad = { l: horiz ? 14 + maxLabel * 6.8 : 38, r: 14, t: chart.title ? 30 : 14, b: horiz ? 30 : 44 };
    if (chart.series.length > 1) pad.t += 18;
    const all = chart.series.flatMap((s) => s.values.map(num));
    const max = niceMax(Math.max(0, ...all));
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const colors = colorsFor(chart);
    const n = chart.labels.length, ns = chart.series.length;
    let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(chart.kind)} chart">`;
    out += `<rect width="${W}" height="${H}" fill="${SURFACE}"/>`;
    if (chart.title) out += `<text x="${W / 2}" y="18" class="ch-title">${esc(chart.title)}</text>`;
    out += legend(chart, colors, pad.l, pad.t - 8);

    // grid + value axis
    for (const t of ticks(max)) {
      if (horiz) {
        const x = pad.l + (t / max) * pw;
        out += `<line x1="${x}" y1="${pad.t}" x2="${x}" y2="${pad.t + ph}" stroke="${GRID}"/>`;
        out += `<text x="${x}" y="${pad.t + ph + 14}" class="ch-tick" text-anchor="middle">${fmt(t)}</text>`;
      } else {
        const y = pad.t + ph - (t / max) * ph;
        out += `<line x1="${pad.l}" y1="${y}" x2="${pad.l + pw}" y2="${y}" stroke="${GRID}"/>`;
        out += `<text x="${pad.l - 6}" y="${y + 3.5}" class="ch-tick" text-anchor="end">${fmt(t)}</text>`;
      }
    }

    const band = (horiz ? ph : pw) / n;
    if (chart.kind === "line") {
      chart.series.forEach((s, si) => {
        const pts = s.values.map((v, i) => [pad.l + band * (i + 0.5), pad.t + ph - (num(v) / max) * ph]);
        out += `<polyline points="${pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${colors.perSeries[si]}" stroke-width="2" stroke-linejoin="round"/>`;
        pts.forEach((p, i) => {
          out += `<circle cx="${p[0]}" cy="${p[1]}" r="4.5" fill="${colors.perSeries[si]}" stroke="${SURFACE}" stroke-width="2"><title>${esc(lab(chart.labels[i]))}${ns > 1 ? ` · ${esc(lab(s.name))}` : ""}: ${fmt(s.values[i])}</title></circle>`;
        });
      });
    } else {
      const groupW = band * 0.72;
      const barW = Math.max(3, (groupW - (ns - 1) * 2) / ns);
      chart.labels.forEach((l, i) => {
        chart.series.forEach((s, si) => {
          const v = num(s.values[i]);
          const len = (Math.max(0, v) / max) * (horiz ? pw : ph);
          const fill = colors.perMark ? colors.perMark[i] : colors.perSeries[si];
          const off = band * i + (band - groupW) / 2 + si * (barW + 2);
          const tip = `<title>${esc(lab(l))}${ns > 1 ? ` · ${esc(lab(s.name))}` : ""}: ${fmt(s.values[i])}</title>`;
          const r = Math.min(4, barW / 2, len);
          if (horiz) {
            const y = pad.t + off, x = pad.l;
            out += `<path d="M${x} ${y} h${len - r} a${r} ${r} 0 0 1 ${r} ${r} v${barW - 2 * r} a${r} ${r} 0 0 1 ${-r} ${r} h${-(len - r)} z" fill="${fill}">${tip}</path>`;
            if (ns === 1) out += `<text x="${x + len + 4}" y="${y + barW / 2 + 4}" class="ch-val">${fmt(s.values[i])}</text>`;
          } else {
            const x = pad.l + off, y0 = pad.t + ph;
            out += `<path d="M${x} ${y0} v${-(len - r)} a${r} ${r} 0 0 1 ${r} ${-r} h${barW - 2 * r} a${r} ${r} 0 0 1 ${r} ${r} v${len - r} z" fill="${fill}">${tip}</path>`;
            if (ns === 1) out += `<text x="${x + barW / 2}" y="${y0 - len - 4}" class="ch-val" text-anchor="middle">${fmt(s.values[i])}</text>`;
          }
        });
      });
    }

    // category axis
    chart.labels.forEach((l, i) => {
      if (horiz) out += `<text x="${pad.l - 6}" y="${pad.t + band * (i + 0.5) + 4}" class="ch-cat" text-anchor="end">${esc(lab(l))}</text>`;
      else out += `<text x="${pad.l + band * (i + 0.5)}" y="${pad.t + ph + 15}" class="ch-cat" text-anchor="middle">${esc(lab(l))}</text>`;
    });
    out += horiz
      ? `<line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ph}" stroke="${INK2}"/>`
      : `<line x1="${pad.l}" y1="${pad.t + ph}" x2="${pad.l + pw}" y2="${pad.t + ph}" stroke="${INK2}"/>`;
    if (chart.xlabel) {
      out += horiz
        ? `<text x="12" y="${pad.t + ph / 2}" class="ch-axis" transform="rotate(-90 12 ${pad.t + ph / 2})" text-anchor="middle">${esc(chart.xlabel)}</text>`
        : `<text x="${pad.l + pw / 2}" y="${H - 8}" class="ch-axis" text-anchor="middle">${esc(chart.xlabel)}</text>`;
    }
    return out + "</svg>";
  }

  function renderPie(chart, { width, height }) {
    const W = width, H = height;
    const s = chart.series[0];
    const vals = s.values.map((v) => Math.max(0, num(v)));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const kindLabels = chart.labels.every((l) => KIND[l]);
    const cx = W / 2, cy = H / 2 + (chart.title ? 8 : 0), R = Math.min(W, H) / 2 - (chart.title ? 34 : 24);
    let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="pie chart">`;
    out += `<rect width="${W}" height="${H}" fill="${SURFACE}"/>`;
    if (chart.title) out += `<text x="${W / 2}" y="18" class="ch-title">${esc(chart.title)}</text>`;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2;
      const fill = kindLabels ? KIND[chart.labels[i]] : SLOTS[i % SLOTS.length];
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p0 = [cx + R * Math.cos(a0), cy + R * Math.sin(a0)], p1 = [cx + R * Math.cos(a1), cy + R * Math.sin(a1)];
      const d = vals.length === 1 ? `M${cx - R} ${cy} a${R} ${R} 0 1 0 ${2 * R} 0 a${R} ${R} 0 1 0 ${-2 * R} 0` : `M${cx} ${cy} L${p0[0]} ${p0[1]} A${R} ${R} 0 ${large} 1 ${p1[0]} ${p1[1]} Z`;
      out += `<path d="${d}" fill="${fill}" stroke="${SURFACE}" stroke-width="2"><title>${esc(lab(chart.labels[i]))}: ${fmt(s.values[i])}</title></path>`;
      const am = (a0 + a1) / 2;
      out += `<text x="${cx + (R + 14) * Math.cos(am)}" y="${cy + (R + 14) * Math.sin(am) + 4}" class="ch-cat" text-anchor="${Math.cos(am) > 0.2 ? "start" : Math.cos(am) < -0.2 ? "end" : "middle"}">${esc(lab(chart.labels[i]))}</text>`;
      a0 = a1;
    });
    if (chart.ylabel) out += `<text x="14" y="${cy}" class="ch-axis" transform="rotate(-90 14 ${cy})" text-anchor="middle">${esc(chart.ylabel)}</text>`;
    return out + "</svg>";
  }

  root.PicnicChart = { render };
})(window);
