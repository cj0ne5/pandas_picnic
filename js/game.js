/* Pandas Picnic: game UI */
(function () {
  "use strict";

  const PL = window.PandasLite;
  const { datasets, LEVELS } = window.PANDAS_PICNIC;
  const DS = datasets.grove;
  const MAP_W = 720, MAP_H = 320;

  const $ = (id) => document.getElementById(id);
  const els = {
    title: $("level-title"), mission: $("mission"), instructions: $("instructions"), code: $("code"), varName: $("var-name"),
    out: $("out-text"), chart: $("out-chart"), hint: $("out-hint"), field: $("field"), map: $("map"), mapSvg: $("map-svg"), layer: $("map-layer"),
    notebook: $("notebook"), pip: $("pip"), bubble: $("bubble"), feed: $("feed"), peek: $("peek"), prev: $("prev"), next: $("next"),
    num: $("level-num"), count: $("level-count"), toggle: $("level-toggle"), menu: $("level-menu"),
    winBar: $("win-bar"), winText: $("win-text"), winNext: $("win-next"),
  };

  const state = {
    level: 0,
    solved: new Set(), // this session only
    codeByLevel: {}, // what was typed while hopping around (not saved)
    target: null, // {cells:Set, rows:Set, value}
    current: null, // last run result
    busy: false,
    run: 0, // increments to cancel an in-progress trip
  };

  const cellKey = (c) => `${c.r}|${c.c}`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const colIndex = (c) => DS.columns.indexOf(c);
  const valueAt = (r, c) => DS.rows[r][colIndex(c) + 1];
  const fmtVal = (v) => (typeof v === "boolean" ? (v ? "True" : "False") : typeof v === "number" && !Number.isInteger(v) ? String(Math.round(v * 1000) / 1000) : String(v));
  const rowsOf = (cells) => [...new Set(cells.map((c) => Number(c.r)))]; // keeps result order

  const MISSIONS = {
    eat: { icon: "🍽️", name: "Eating trip", text: "pd eats at every <b>row</b> you select." },
    load: { icon: "📜", name: "Loading data", text: "No trip needed: everything is already written down, so pd just reads the file." },
    chart: { icon: "📊", name: "Drawing a chart", text: "pd visits the places behind your data, then draws your chart." },
    survey: { icon: "📋", name: "Survey trip", text: "pd visits the <b>rows</b> you select and notes down the <b>columns</b> you chose." },
  };

  // ---------------------------------------------------------------- drawing helpers
  // young shoots share their kind's colour, a bit lighter: [fill, outline]
  const SHOOT_COLORS = { moso: ["#b6e07a", "#3f8a32"], golden: ["#ffe08a", "#c98f12"], black: ["#8d7593", "#2b1f30"] };
  const KIND_COLORS = { moso: ["#5fae4a", "#3f8a32"], golden: ["#f2bd3a", "#c98f12"], black: ["#4a3b4f", "#2b1f30"] };

  function smoothPath(pts) {
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += ` C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0]} ${p2[1]}`;
    }
    return d;
  }

  // scenery behind each place, drawn in the place's local coordinates (0,0 = bamboo base)
  const LANDMARKS = {
    creek: `<path d="M-70 40 C -40 20, -50 -10, -20 -20 S 10 -50, 40 -70" fill="none" stroke="#7cc6e8" stroke-width="13" stroke-linecap="round"/>
            <path d="M-70 40 C -40 20, -50 -10, -20 -20 S 10 -50, 40 -70" fill="none" stroke="#b5e3f5" stroke-width="3" stroke-dasharray="6 10" stroke-linecap="round"/>`,
    hill: `<ellipse cx="0" cy="8" rx="62" ry="30" fill="#79b85e"/><ellipse cx="-10" cy="2" rx="40" ry="16" fill="#86c46a"/>`,
    pond: `<ellipse cx="44" cy="2" rx="38" ry="15" fill="#7cc6e8" stroke="#5aa9cc" stroke-width="2"/><ellipse cx="36" cy="-1" rx="12" ry="3" fill="#c8ecf8"/>
           <circle cx="62" cy="4" r="5" fill="#4f9e3a"/>`,
    cave: `<path d="M8 8 C 10 -40, 40 -50, 64 -40 C 82 -30, 84 -5, 80 8 Z" fill="#9a9a8e" stroke="#76766a" stroke-width="2"/>
           <path d="M34 8 C 34 -14, 58 -14, 58 8 Z" fill="#3b352e"/>`,
    meadow: [[-34, 2, "#ff8fab"], [-24, 10, "#fff176"], [26, 6, "#ff8fab"], [36, -2, "#ffffff"], [-40, -8, "#ffffff"], [30, 14, "#fff176"]]
      .map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="${c}" stroke="#d9667f" stroke-width=".8"/>`).join(""),
    ridge: `<path d="M-70 10 L -36 -52 L -14 -20 L 6 -64 L 44 10 Z" fill="#8fa3a8"/><path d="M-36 -52 L -28 -38 L -42 -40 Z M6 -64 L 16 -46 L -2 -48 Z" fill="#fff"/>`,
    grotto: `<ellipse cx="-36" cy="4" rx="16" ry="11" fill="#a9a99c" stroke="#7f7f72" stroke-width="2"/>
             <ellipse cx="-22" cy="-6" rx="11" ry="9" fill="#bcbcaf" stroke="#7f7f72" stroke-width="2"/>
             <ellipse cx="30" cy="6" rx="13" ry="8" fill="#a9a99c" stroke="#7f7f72" stroke-width="2"/>`,
  };

  function clumpHeight(r) {
    const h = valueAt(r, "height");
    return 22 + (typeof h === "number" ? h : 1.5) * 13;
  }

  function placeSVG(r) {
    const label = DS.rows[r][0];
    const [x, y] = DS.map.places[label];
    const kind = valueAt(r, "kind");
    const [c, d] = KIND_COLORS[kind] || ["#7bb662", "#4b7f3a"];
    const H = clumpHeight(r);
    const stalk = (dx, h, w) => {
      const segs = Math.max(2, Math.round(h / 13));
      let nodes = "";
      for (let i = 1; i < segs; i++) nodes += `<rect x="${dx - 0.5}" y="${-(h * i) / segs - 1}" width="${w + 1}" height="2.4" rx="1" fill="${d}"/>`;
      return `<rect x="${dx}" y="${-h}" width="${w}" height="${h}" rx="3" fill="${c}"/>${nodes}
        <path d="M${dx + w / 2} ${-h + 4} q 9 -7 14 -5 q -7 5 -14 7z" fill="${c}"/>`;
    };
    const [sf, ss] = SHOOT_COLORS[kind] || ["#a6d85c", "#5a8a2a"];
    const n = valueAt(r, "shoots");
    let shoots = "";
    for (let i = 0; i < n; i++) {
      const sx = -((n - 1) * 6.5) / 2 + i * 6.5;
      const sy = 6 + (i % 2) * 3;
      shoots += `<path d="M${sx} ${sy - 11} C ${sx - 3} ${sy - 5}, ${sx - 4} ${sy - 2}, ${sx - 4} ${sy} L ${sx + 4} ${sy} C ${sx + 4} ${sy - 2}, ${sx + 3} ${sy - 5}, ${sx} ${sy - 11} z" fill="${sf}" stroke="${ss}" stroke-width="1.1"/>`;
    }
    // one drawn stalk per grown stalk in the data, all about `height` tall
    const nStalks = valueAt(r, "stalks");
    const SPACING = 8;
    const sway = [1, 0.9, 0.96, 0.86, 0.93, 0.88];
    let stalks = "";
    for (let i = 0; i < nStalks; i++) {
      stalks += stalk(-((nStalks - 1) * SPACING) / 2 + i * SPACING - 3, H * sway[i % sway.length], 6);
    }
    const halfW = ((nStalks - 1) * SPACING) / 2 + 6;
    const sunny = valueAt(r, "sunny");
    const weather = sunny
      ? `<g class="weather" transform="translate(${halfW + 10} ${-H - 8})"><g stroke="#f5a623" stroke-width="2" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<line x1="0" y1="-10" x2="0" y2="-7" transform="rotate(${a})"/>`).join("")}</g><circle r="5" fill="#ffd23f" stroke="#f5a623" stroke-width="1.5"/></g>`
      : `<g class="weather" transform="translate(${halfW + 8} ${-H - 6})"><path d="M-9 4 a5 5 0 0 1 1-9.6 a7 7 0 0 1 13 1.4 a4.5 4.5 0 0 1 0 8.2z" fill="#e3e8ea" stroke="#90a4ae" stroke-width="1.5"/></g>`;
    const lw = label.length * 7.4 + 12;
    return `<g class="place" data-r="${r}" transform="translate(${x} ${y})">
      <g class="landmark">${LANDMARKS[label] || ""}</g>
      <ellipse class="ring" cx="0" cy="3" rx="30" ry="11"/>
      <g class="stalks">${stalks}</g>
      <g class="shoots">${shoots}</g>
      ${weather}
      <g class="label"><rect x="${-lw / 2}" y="16" width="${lw}" height="17" rx="8.5"/><text x="0" y="28.5">${label}</text></g>
    </g>`;
  }

  function drawMap() {
    const pts = [DS.map.home, ...DS.rows.map((row) => DS.map.places[row[0]])];
    const trees = [[30, 40], [95, 70], [330, 40], [380, 150], [520, 60], [700, 40], [585, 300], [250, 300], [690, 150], [20, 160]]
      .map(([x, y], i) => `<g transform="translate(${x} ${y})"><ellipse cx="0" cy="10" rx="14" ry="4" fill="#000" opacity=".08"/><circle r="${11 + (i % 3) * 3}" fill="${i % 2 ? "#5d9f48" : "#4f8f3d"}"/><circle cx="-4" cy="-4" r="${5 + (i % 2) * 2}" fill="#fff" opacity=".12"/></g>`).join("");
    const [hx, hy] = DS.map.home;
    els.mapSvg.innerHTML = `
      <defs>
        <linearGradient id="grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a6d77f"/><stop offset="1" stop-color="#86c064"/></linearGradient>
        <pattern id="check" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#fff"/><rect width="8" height="8" fill="#e25b5b"/><rect x="8" y="8" width="8" height="8" fill="#e25b5b"/></pattern>
      </defs>
      <rect width="${MAP_W}" height="${MAP_H}" fill="url(#grass)"/>
      ${trees}
      <path class="trail" d="${smoothPath(pts)}"/>
      <path class="trail-dash" d="${smoothPath(pts)}"/>
      <g class="home" transform="translate(${hx} ${hy})">
        <path d="M-38 6 L 30 -10 L 44 18 L -26 34 Z" fill="url(#check)" stroke="#b33" stroke-width="1.5"/>
        <g transform="translate(-14 4)"><path d="M-10 -4 h20 l-3 12 h-14z" fill="#c58b4b" stroke="#7a5228" stroke-width="1.5"/><path d="M-6 -4 q6 -10 12 0" fill="none" stroke="#7a5228" stroke-width="2"/></g>
      </g>
      ${DS.rows.map((_, r) => placeSVG(r)).join("")}`;
    els.layer.innerHTML = "";
    els.notebook.hidden = true;
    els.notebook.innerHTML = "";
  }

  const placeEl = (r) => els.mapSvg.querySelector(`.place[data-r="${r}"]`);

  // ---------------------------------------------------------------- the table (what pd knows)
  function shootIcon() {
    return `<svg width="10" height="14" viewBox="0 0 14 20" aria-hidden="true"><path d="M7 1 C 3 8, 2 14, 2 19 L 12 19 C 12 14, 11 8, 7 1z" fill="#9bcf53" stroke="#5a8a2a" stroke-width="1.4"/></svg>`;
  }
  function renderCell(col, value) {
    switch (col) {
      case "kind": {
        const [c, d] = KIND_COLORS[value] || ["#7bb662", "#4b7f3a"];
        return `<i class="kind-dot" style="background:${c};border-color:${d}"></i><span class="val">"${value}"</span>`;
      }
      case "shoots":
        return `${shootIcon()}<span class="val">${value}</span>`;
      case "stalks":
        return `<i class="mini-stalk"></i><span class="val">${value}</span>`;
      case "height":
        return `<i class="bar" style="height:${Math.round(6 + value * 5)}px"></i><span class="val">${value}</span>`;
      case "sunny":
        return `<span class="wx" aria-hidden="true">${value ? "☀️" : "☁️"}</span><span class="val">${fmtVal(value)}</span>`;
      case DS.indexName:
        return `<span class="val">"${value}"</span>`;
      default:
        return `<span class="val">${fmtVal(value)}</span>`;
    }
  }

  // raw = what read_csv gives without index_col: rows numbered 0..n-1, patch as an ordinary column
  function drawTable(raw = false) {
    const cols = raw ? [DS.indexName, ...DS.columns] : DS.columns;
    els.field.style.gridTemplateColumns = `auto repeat(${cols.length}, minmax(66px, 1fr))`;
    let html = `<div class="hdr corner" role="columnheader">${raw ? "" : DS.indexName}</div>`;
    cols.forEach((c, j) => { html += `<div class="hdr col-hdr" role="columnheader"><span class="pos">${j}</span>${c}</div>`; });
    DS.rows.forEach((row, r) => {
      html += raw
        ? `<div class="hdr row-hdr" role="rowheader" data-r="${r}">${r}</div>`
        : `<div class="hdr row-hdr" role="rowheader" data-r="${r}"><span class="pos">${r}</span>${row[0]}</div>`;
      cols.forEach((c) => {
        html += `<div class="cell" role="cell" data-r="${r}" data-c="${c}">${renderCell(c, valueAt(r, c))}</div>`;
      });
    });
    els.field.innerHTML = html;
    $("grove-shape").textContent = `· what pd knows: a DataFrame with ${DS.rows.length} rows × ${cols.length} columns`;
  }

  const cellEl = (c) => els.field.querySelector(`.cell[data-r="${c.r}"][data-c="${c.c}"]`);

  // ---------------------------------------------------------------- level setup
  const FILES = { [`${DS.name}.csv`]: DS };
  // on loading levels `grove` doesn't exist yet: the student creates it with pd.read_csv
  const tables = () => (LEVELS[state.level].mission === "load" ? {} : { [DS.name]: PL.makeTable(DS) });
  const runCode = (src) => PL.run(src, tables(), FILES);

  const DEFAULT_SETUP = ["import pandas as pd", 'grove = pd.read_csv("grove.csv", index_col="patch")'];
  function highlight(line) {
    return escapeHtml(line)
      .replace(/(&quot;[^&]*?&quot;)/g, '<span class="st">$1</span>')
      .replace(/\b(import|as)\b/g, '<span class="kw">$1</span>');
  }
  function csvText() {
    const head = [DS.indexName, ...DS.columns].join(",");
    const body = DS.rows.map((row) => row.map((v) => (typeof v === "boolean" ? (v ? "True" : "False") : v)).join(","));
    return [head, ...body].join("\n");
  }

  function loadLevel(i, { focus = true } = {}) {
    if (els.code.value || state.codeByLevel[state.level]) state.codeByLevel[state.level] = els.code.value;
    state.level = Math.max(0, Math.min(LEVELS.length - 1, i));
    state.busy = false;
    state.run++;
    const L = LEVELS[state.level];
    if (location.hash !== `#${state.level}`) history.replaceState(null, "", `#${state.level}`);

    els.title.textContent = L.title;
    const m = MISSIONS[L.mission] || MISSIONS.eat;
    els.mission.className = `mission ${L.mission}`;
    els.mission.innerHTML = `<span class="m-icon">${m.icon}</span><span><b>${m.name}.</b> ${m.text}${L.goal === "value" ? " Then pd works out <b>one number</b>." : L.goal === "series" ? " pd keeps <b>one tally per group</b>." : ""}</span>`;
    els.instructions.innerHTML = L.instructions.replace("{{csv}}",
      `<div class="csv-file"><div class="csv-name">📄 ${DS.name}.csv</div><pre>${escapeHtml(csvText())}</pre></div>`);
    document.querySelector(".code-pre").innerHTML = (L.setup || DEFAULT_SETUP).map(highlight).join("\n");
    els.varName.textContent = L.varName;
    els.num.textContent = state.level;
    els.count.textContent = LEVELS.length - 1;
    els.prev.disabled = state.level === 0;
    els.next.disabled = state.level === LEVELS.length - 1;
    els.winBar.hidden = true;
    hideBubble();
    renderMenu();

    drawTable(L.view === "raw");
    drawMap();
    const ref = runCode(L.answer);
    if (!ref.ok) {
      console.error("Level answer failed:", L.answer, ref.error);
      state.target = { cells: new Set(), rows: new Set(), order: [], value: null };
    } else {
      state.target = { cells: new Set(ref.cells.map(cellKey)), rows: new Set(rowsOf(ref.cells)), order: rowsOf(ref.cells), value: ref.value };
    }
    markTargets();

    els.code.value = state.codeByLevel[state.level] || "";
    autosize();
    update();
    pipHome(true);
    setPipMode();
    if (focus) els.code.focus();
  }

  function markTargets() {
    const L = LEVELS[state.level];
    for (const k of state.target.cells) {
      const [r, c] = k.split("|");
      const el = cellEl({ r, c });
      if (el) el.classList.add("target");
    }
    // on eating trips only the rows matter, so outline whole rows in the table too
    if (L.mission === "eat" && L.goal === "select") {
      for (const r of state.target.rows) for (const c of DS.columns) cellEl({ r, c })?.classList.add("target");
    }
    for (const r of state.target.rows) placeEl(r)?.classList.add("target");
  }

  function renderMenu() {
    els.menu.innerHTML = LEVELS.map((L, i) => `
      <button class="menu-item ${i === state.level ? "current" : ""} ${state.solved.has(i) ? "solved" : ""}" data-i="${i}">
        <span class="mnum">${i}</span><span class="mtitle">${L.title}</span>
        <span class="micon" title="${MISSIONS[L.mission].name}">${MISSIONS[L.mission].icon}</span>
        ${state.solved.has(i) ? '<span class="tick" aria-label="solved">✓</span>' : ""}
      </button>`).join("");
  }

  // ---------------------------------------------------------------- live evaluation
  function update() {
    const res = runCode(els.code.value);
    state.current = res;
    els.field.querySelectorAll(".cell.picked").forEach((el) => el.classList.remove("picked"));
    els.mapSvg.querySelectorAll(".place.picked").forEach((el) => el.classList.remove("picked"));
    els.hint.hidden = true;
    els.chart.hidden = true;
    els.out.classList.remove("error", "muted");

    if (res.empty) {
      els.out.textContent = "Your result will appear here as you type.";
      els.out.classList.add("muted");
      return;
    }
    if (!res.ok) {
      els.out.textContent = res.error.toString();
      els.out.classList.add("error");
      if (res.error.hint) {
        els.hint.hidden = false;
        els.hint.innerHTML = "💡 " + mdCode(res.error.hint);
      }
      return;
    }
    els.out.textContent = res.repr;
    els.chart.innerHTML = res.kind === "plot" ? window.PicnicChart.render(res.value.chart) : "";
    els.chart.hidden = res.kind !== "plot";
    for (const c of res.cells) cellEl(c)?.classList.add("picked");
    for (const r of rowsOf(res.cells)) placeEl(r)?.classList.add("picked");
  }

  const escapeHtml = (s) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  const mdCode = (s) => escapeHtml(s).replace(/`([^`]+)`/g, "<code>$1</code>");

  function check() {
    const res = state.current;
    const L = LEVELS[state.level];
    if (!res || res.empty) return { ok: false, msg: "Type some pandas code first!" };
    if (!res.ok) return { ok: false, msg: "Uh oh, that code has an error. Check the message under the code." };
    const picked = new Set(res.cells.map(cellKey));
    const want = state.target.cells;
    const pickedRows = new Set(rowsOf(res.cells));
    const wantRows = state.target.rows;
    const countDiff = (a, b) => [...a].filter((k) => !b.has(k)).length;

    if (L.mission === "load") {
      if (res.kind !== "DataFrame") return { ok: false, msg: "pd needs the <b>whole file</b> as a DataFrame. Load it with <code>pd.read_csv(...)</code>." };
      const got = res.value.base.indexName, want = state.target.value.base.indexName;
      if (got !== want) {
        if (want === null) return { ok: false, msg: "Close! But leave out <code>index_col</code> this time and let pandas number the rows <code>0, 1, 2…</code>" };
        if (got === null) return { ok: false, msg: `The ${want} names ended up as an ordinary column, and the rows are just numbered. I want the <b>${want}</b> names as row labels!` };
        return { ok: false, msg: `Those row labels come from the <b>${got}</b> column, but I want to look places up by <b>${want}</b>.` };
      }
      if (res.value.nrows !== state.target.value.nrows || res.value.cols.join() !== state.target.value.cols.join()) {
        return { ok: false, msg: "Load the whole file, without selecting anything yet." };
      }
      return { ok: true };
    }
    if (res.kind === "GroupBy") {
      return { ok: false, msg: "You've split the grove into groups. Now pick a column and a summary for each group, like <code>[\"shoots\"].sum()</code>." };
    }
    if (L.goal === "series") return checkSeries(res.value, state.target.value, res.kind);
    if (L.goal === "plot") {
      if (res.kind !== "plot") return { ok: false, msg: `That's a ${res.kind}, but I want a <b>chart</b>! Finish with <code>.plot(kind="${state.target.value.chart.kind}")</code>.` };
      const got = res.value.chart, want = state.target.value.chart;
      const names = { bar: "bar chart", barh: "horizontal bar chart", line: "line chart", pie: "pie chart" };
      const dataOk = got.series.length === want.series.length && sameSeries(got.labels, got.series[0].values, want.labels, want.series[0].values) && sameCells(res.cells, [...state.target.cells]);
      if (!dataOk) return { ok: false, msg: "That chart shows different data from what I want. Check what you're plotting before <code>.plot</code>." };
      if (got.kind !== want.kind) return { ok: false, msg: `Nice ${names[got.kind]}! But I asked for a <b>${names[want.kind]}</b>.` };
      return { ok: true };
    }
    if (L.goal === "value") {
      if (res.kind !== "scalar") {
        return { ok: false, msg: `I need <b>one number</b> this time, but that gives me a whole ${res.kind}. Try finishing with a summary method like <code>.sum()</code> or <code>.mean()</code>.` };
      }
      if (picked.size === 0) return { ok: false, msg: "No fair typing the number! Work it out from the <code>grove</code>." };
      const extraRows = countDiff(pickedRows, wantRows), missingRows = countDiff(wantRows, pickedRows);
      if (extraRows || missingRows) return { ok: false, msg: `That number comes from the wrong places: ${diffText(extraRows, missingRows, "patch", "patches")}.` };
      if (countDiff(picked, want) || countDiff(want, picked)) return { ok: false, msg: "Right places, but the wrong column. Which fact do I need?" };
      if (!valuesEqual(res.value.v, state.target.value.v)) return { ok: false, msg: "Right bamboo, but the wrong calculation. Check which summary method you used." };
      return { ok: true };
    }
    if (L.mission === "eat") {
      const extra = countDiff(pickedRows, wantRows), missing = countDiff(wantRows, pickedRows);
      if (extra || missing) return { ok: false, msg: `Not quite: ${diffText(extra, missing, "patch", "patches")}.` };
      if (L.ordered && rowsOf(res.cells).join() !== state.target.order.join()) {
        return { ok: false, msg: "Right places, but the wrong order! I visit places in the order of your result. Can you sort them?" };
      }
      return { ok: true };
    }
    const extra = countDiff(picked, want), missing = countDiff(want, picked);
    if (extra || missing) {
      const extraRows = countDiff(pickedRows, wantRows), missingRows = countDiff(wantRows, pickedRows);
      if (extraRows || missingRows) return { ok: false, msg: `Not quite: ${diffText(extraRows, missingRows, "patch", "patches")}.` };
      return { ok: false, msg: `Right places, but ${diffText(extra, missing, "fact", "facts")}. Check your columns.` };
    }
    return { ok: true };
  }

  function sameCells(a, wantKeys) {
    const A = new Set(a.map(cellKey));
    return A.size === wantKeys.length && wantKeys.every((k) => A.has(k));
  }
  function sameSeries(labA, valA, labB, valB) {
    if (labA.length !== labB.length) return false;
    const m = new Map(labB.map((l, i) => [l, valB[i]]));
    return labA.every((l, i) => m.has(l) && valuesEqual(Number(valA[i]), Number(m.get(l))));
  }
  function checkSeries(got, want, kind) {
    if (kind !== "Series") return { ok: false, msg: `I want one number <b>per group</b> (a Series), but that gives me ${kind === "scalar" ? "just one number" : `a ${kind}`}.` };
    const sameLabels = got.labels.length === want.labels.length && want.labels.every((l) => got.labels.includes(l));
    if (got.indexName !== want.indexName || !sameLabels) {
      const by = want.indexName ? `<b>${want.indexName}</b>` : "the right column";
      return { ok: false, msg: `Those aren't the groups I want. I want one tally for each ${by}.` };
    }
    const ok = sameSeries(got.labels, got.values, want.labels, want.values);
    const cellsOk = sameCells(got.cells.flat(), [...state.target.cells]);
    if (!cellsOk) return { ok: false, msg: "Right groups, but you're counting the wrong column." };
    if (!ok) return { ok: false, msg: "Right groups, but the wrong numbers. Check your summary method." };
    return { ok: true };
  }

  function valuesEqual(a, b) {
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-9;
    return a === b;
  }

  function diffText(extra, missing, one, many) {
    const parts = [];
    if (missing) parts.push(`you missed ${missing} ${missing > 1 ? many : one} I want`);
    if (extra) parts.push(`${extra} ${extra > 1 ? many : one} I don't want ${extra > 1 ? "are" : "is"} included`);
    return parts.join(", and ");
  }

  // ---------------------------------------------------------------- pd the panda
  function movePip(x, y, ms = 400) {
    els.pip.style.transitionDuration = `${reduceMotion ? 0 : ms}ms`;
    els.pip.style.left = `${(x / MAP_W) * 100}%`;
    els.pip.style.top = `${(y / MAP_H) * 100}%`;
    els.pip.classList.toggle("flip", x < pipX);
    pipX = x;
  }
  let pipX = 0;

  function pipHome(instant) {
    const [hx, hy] = DS.map.home;
    movePip(hx + 4, hy + 6, instant ? 0 : 600);
    els.pip.classList.remove("walking", "chomping", "shake", "happy", "flip");
  }
  function setPipMode() {
    els.pip.classList.toggle("noting", LEVELS[state.level].mission !== "eat");
  }

  function say(html, mood) {
    els.bubble.innerHTML = html;
    els.bubble.hidden = false;
    els.bubble.className = "bubble " + (mood || "");
  }
  function hideBubble() { els.bubble.hidden = true; }

  function pinNote(r, lines, cls = "") {
    const [x, y] = DS.map.places[DS.rows[r][0]];
    const note = document.createElement("div");
    note.className = `note ${cls}`;
    note.innerHTML = lines.join("<br>");
    note.style.left = `${(x / MAP_W) * 100}%`;
    if (x > MAP_W - 90) note.classList.add("edge-r"); // keep notes inside the map
    note.style.top = `${((y - clumpHeight(r) - 16) / MAP_H) * 100}%`;
    els.layer.appendChild(note);
    return note;
  }

  function spawnCrumbs(r) {
    if (reduceMotion) return;
    const [x, y] = DS.map.places[DS.rows[r][0]];
    for (let i = 0; i < 7; i++) {
      const c = document.createElement("span");
      c.className = "crumb";
      c.style.left = `${(x / MAP_W) * 100}%`;
      c.style.top = `${((y - 10) / MAP_H) * 100}%`;
      c.style.setProperty("--dx", `${(Math.random() - 0.5) * 50}px`);
      c.style.setProperty("--dy", `${-10 - Math.random() * 25}px`);
      els.layer.appendChild(c);
      setTimeout(() => c.remove(), 700);
    }
  }

  // Loading levels: pd pulls out the CSV as a data sheet and reads it line by line.
  // Each row's line gets a tag with the label pandas gives it (loc[0] vs loc["creek"]).
  async function readSheet(res, alive) {
    const lines = csvText().split("\n");
    const df = res.value;
    const sheet = document.createElement("div");
    sheet.className = "datasheet";
    sheet.innerHTML = `<div class="ds-name">📄 ${DS.name}.csv</div>` + lines.map((ln, i) =>
      `<div class="ds-line" id="ds${i}"><code>${escapeHtml(ln)}</code><span class="ds-tag"></span></div>`).join("");
    els.layer.appendChild(sheet);
    els.pip.classList.add("writing");
    const step = reduceMotion ? 40 : 420;
    await sleep(reduceMotion ? 0 : 500);
    const mark = (i, tag) => {
      sheet.querySelectorAll(".ds-line.on").forEach((el) => el.classList.remove("on"));
      const line = $(`ds${i}`);
      line.classList.add("on", "done");
      line.querySelector(".ds-tag").innerHTML = tag;
    };
    if (!alive()) return;
    mark(0, df.base.indexName ? `→ columns <span class="k">· ${escapeHtml(df.base.indexName)} is the index</span>` : "→ column names");
    els.field.querySelectorAll(".col-hdr").forEach((el) => flash(el));
    await sleep(step);
    for (let r = 0; r < DS.rows.length; r++) {
      if (!alive()) return;
      const label = df.base.index[r];
      mark(r + 1, `→ loc[${escapeHtml(typeof label === "string" ? `"${label}"` : String(label))}]`);
      els.field.querySelectorAll(`[data-r="${r}"]`).forEach((el) => flash(el));
      await sleep(step);
    }
    sheet.querySelectorAll(".ds-line.on").forEach((el) => el.classList.remove("on"));
    els.pip.classList.remove("writing");
  }
  function flash(el) {
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  }

  // For a result with one value per group (groupby, value_counts, or a chart of one),
  // return [{label, value, cells, groupCol}] so pd can keep one notebook line per group.
  function groupsOf(res) {
    let labels, values, cells, groupCol;
    if (res.kind === "Series") ({ labels, values, cells } = res.value), (groupCol = res.value.indexName);
    else if (res.kind === "plot") {
      const c = res.value.chart;
      labels = c.labels; values = c.series[0].values; cells = c.series[0].cells; groupCol = c.xlabel;
    } else return null;
    if (!cells.some((cs) => cs.length > 1)) return null; // not aggregated: no groups
    return labels.map((label, i) => ({ label, value: values[i], cells: cells[i], groupCol }));
  }

  async function go() {
    if (state.busy) return;
    clearTimeout(timer);
    update();
    const result = check();
    if (!result.ok) {
      say(result.msg, "sad");
      els.pip.classList.remove("shake");
      void els.pip.offsetWidth; // restart the animation
      els.pip.classList.add("shake");
      return;
    }
    state.busy = true;
    const run = ++state.run;
    const alive = () => state.run === run;
    hideBubble();
    const L = LEVELS[state.level];
    const res = state.current;

    // fresh grove for this trip (keeps the outlines and live selection)
    drawMap();
    markTargets();
    for (const r of rowsOf(res.cells)) placeEl(r)?.classList.add("picked");

    const route = rowsOf(res.cells); // the order of the result is the order pd visits
    const byRow = new Map(route.map((r) => [r, res.cells.filter((c) => Number(c.r) === r)]));
    const groups = groupsOf(res); // one notebook line per group, for groupby / value_counts results
    const tally = L.goal === "value" && !groups;
    const tallied = [];
    if (tally || groups) {
      els.notebook.hidden = false;
      els.notebook.innerHTML = `<div class="nb-title">📓 pd's notebook</div><div class="nb-body" id="nb-body"></div>`;
      if (groups) {
        $("nb-body").innerHTML = groups.map((g, i) => `<div class="nb-line"><b>${escapeHtml(fmtVal(g.label))}:</b> <span id="nb-g${i}"></span><span class="nb-res" id="nb-r${i}"></span></div>`).join("");
      }
    }
    const eats = L.mission === "eat";

    const walk = route.length > 4 ? 380 : 520;
    const act = route.length > 4 ? 420 : 560;
    els.pip.classList.add("walking");
    if (L.mission === "load") await readSheet(res, alive); // reading a file: no walking
    for (const r of L.mission === "load" ? [] : route) {
      if (!alive()) return;
      const [x, y] = DS.map.places[DS.rows[r][0]];
      movePip(x - 24, y + 10, walk);
      await sleep(reduceMotion ? 40 : walk + 30);
      if (!alive()) return;
      const place = placeEl(r);
      const cells = byRow.get(r);
      const noteLines = cells.map((c) => `<span class="k">${c.c}</span> ${escapeHtml(fmtVal(valueAt(c.r, c.c)))}`);
      if (eats) {
        els.pip.classList.add("chomping");
        place.classList.add("eaten");
        spawnCrumbs(r);
      } else {
        els.pip.classList.add("writing");
        place.classList.add("visited");
        pinNote(r, noteLines);
      }
      if (groups) {
        groups.forEach((g, i) => {
          const mine = g.cells.filter((c) => Number(c.r) === r);
          if (!mine.length) return;
          const el = $(`nb-g${i}`);
          // counting the grouping column itself (value_counts, size) -> tally marks
          const tokens = mine.map((c) => (c.c === g.groupCol ? "✓" : fmtVal(valueAt(c.r, c.c))));
          el.textContent += (el.textContent && !tokens.every((t) => t === "✓") ? ", " : "") + tokens.join(tokens.every((t) => t === "✓") ? "" : ", ");
          el.parentElement.classList.add("active");
          setTimeout(() => el.parentElement.classList.remove("active"), act);
        });
        if (eats) pinNote(r, [`+${cells.map((c) => fmtVal(valueAt(c.r, c.c))).join(" ")}`], "pop");
      } else if (tally) {
        for (const c of cells) tallied.push(valueAt(c.r, c.c));
        $("nb-body").innerHTML = tallied.map((v) => `<span>${fmtVal(v)}</span>`).join(", ");
        if (eats) pinNote(r, [`+${cells.map((c) => fmtVal(valueAt(c.r, c.c))).join(" ")}`], "pop");
      }
      await sleep(reduceMotion ? 40 : act);
      els.pip.classList.remove("chomping", "writing");
    }
    if (!alive()) return;
    els.pip.classList.remove("walking");
    pipHome(false);
    await sleep(reduceMotion ? 0 : 650);
    if (!alive()) return;

    if (tally) {
      $("nb-body").innerHTML += `<div class="nb-result">→ <b>${escapeHtml(PL.repr(res.value))}</b></div>`;
    }
    if (groups) groups.forEach((g, i) => { $(`nb-r${i}`).innerHTML = ` → <b>${escapeHtml(fmtVal(g.value))}</b>`; });
    if (res.kind === "plot") {
      const easel = document.createElement("div");
      easel.className = "easel";
      easel.innerHTML = `<div class="easel-title">📊 pd's chart</div>${window.PicnicChart.render(res.value.chart, { width: 380, height: 210 })}`;
      els.layer.appendChild(easel);
    }
    els.pip.classList.add("happy");
    say(L.done ? L.done : tally && L.report ? L.report(res.value.v) : L.report ? L.report(res.value) : L.mission === "eat" ? randomYum() : randomNoted(route.length), "happy");
    state.solved.add(state.level);
    renderMenu();
    const last = state.level === LEVELS.length - 1;
    els.winText.innerHTML = last ? "You finished every level! pd is very full. 🎋" : `Level ${state.level} complete!`;
    els.winNext.hidden = last;
    els.winBar.hidden = false;
    if (!last) els.winNext.focus();
    state.busy = false;
  }

  const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
  const randomYum = () => pick(["Nom nom nom! Exactly where I wanted to eat.", "Delicious! 🎋", "Crunchy! Thank you!", "Mmm, perfectly selected.", "Yum! You're a natural."]);
  const randomNoted = (n) => pick([`All noted down: ${n} place${n > 1 ? "s" : ""} surveyed!`, "Great data! Now I know where the good bamboo is.", "Survey complete. Very scientific! 🔬"]);

  // ---------------------------------------------------------------- input handling
  function autosize() {
    els.code.style.height = "auto";
    els.code.style.height = `${els.code.scrollHeight}px`;
  }

  let timer = null;
  els.code.addEventListener("input", () => {
    autosize();
    if (state.busy) return;
    hideBubble();
    clearTimeout(timer);
    timer = setTimeout(update, 120);
  });
  els.code.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); }
  });
  els.feed.addEventListener("click", go);
  els.peek.addEventListener("click", () => {
    const L = LEVELS[state.level];
    const options = [L.answer, ...(L.peek || [])];
    const idx = options.indexOf(els.code.value.trim());
    els.code.value = options[(idx + 1) % options.length];
    autosize();
    update();
    els.code.focus();
    if (options.length > 1) say("There's more than one way to do it. Click <b>Show me</b> again to see another.");
  });
  els.prev.addEventListener("click", () => loadLevel(state.level - 1));
  els.next.addEventListener("click", () => loadLevel(state.level + 1));
  els.winNext.addEventListener("click", () => loadLevel(state.level + 1));

  els.toggle.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = els.menu.hidden;
    els.menu.hidden = !open;
    els.toggle.setAttribute("aria-expanded", String(open));
  });
  els.menu.addEventListener("click", (e) => {
    const b = e.target.closest(".menu-item");
    if (!b) return;
    els.menu.hidden = true;
    els.toggle.setAttribute("aria-expanded", "false");
    loadLevel(Number(b.dataset.i));
  });
  document.addEventListener("click", (e) => {
    if (!els.menu.hidden && !els.menu.contains(e.target)) {
      els.menu.hidden = true;
      els.toggle.setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") els.menu.hidden = true; });
  window.addEventListener("hashchange", () => {
    const n = parseInt(location.hash.slice(1), 10);
    if (Number.isInteger(n) && n !== state.level) loadLevel(n);
  });

  const startN = parseInt(location.hash.slice(1), 10);
  loadLevel(Number.isInteger(startN) ? startN : 0);
})();
