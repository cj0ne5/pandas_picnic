/*
 * pandas-lite: a tiny interpreter for a teaching-sized subset of Python + pandas.
 *
 * It evaluates a single Python expression (e.g. `grove[grove["shoots"] > 5]`)
 * against an in-memory DataFrame and keeps track of *which cells of the
 * original table* every result came from ("provenance"), so the game can
 * highlight them and let the panda eat them.
 *
 * Supported (roughly): df["col"], df[["a","b"]], df[mask], df.col,
 * df.loc[...], df.iloc[...], head/tail, sort_values, nlargest/nsmallest,
 * query, sum/mean/median/min/max/count, idxmax/idxmin, isin, value_counts,
 * comparisons, & | ~, arithmetic, len(), print().
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- errors
  class PyError extends Error {
    constructor(type, message, hint) {
      super(message);
      this.pyType = type;
      this.hint = hint || null;
    }
    toString() {
      return `${this.pyType}: ${this.message}`;
    }
  }
  const err = (type, msg, hint) => new PyError(type, msg, hint);

  // ---------------------------------------------------------------- tokenizer
  const OPS = ["**", "//", "==", "!=", "<=", ">=", "<", ">", "&", "|", "^", "~",
    "+", "-", "*", "/", "%", "(", ")", "[", "]", "{", "}", ",", ":", ".", "=", "@"];

  function tokenize(src) {
    const toks = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === "#") break; // comment to end
      if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
        let j = i;
        while (j < src.length && /[0-9_]/.test(src[j])) j++;
        let isFloat = false;
        if (src[j] === "." && src[j + 1] !== ".") { isFloat = true; j++; while (j < src.length && /[0-9_]/.test(src[j])) j++; }
        if (/[eE]/.test(src[j] || "")) { isFloat = true; j++; if (/[+-]/.test(src[j])) j++; while (/[0-9]/.test(src[j] || "")) j++; }
        const text = src.slice(i, j).replace(/_/g, "");
        toks.push({ t: "num", v: Number(text), isFloat, pos: i });
        i = j; continue;
      }
      if (c === '"' || c === "'") {
        const q = c; let j = i + 1; let s = "";
        while (j < src.length && src[j] !== q) {
          if (src[j] === "\\" && j + 1 < src.length) {
            const n = src[j + 1];
            s += n === "n" ? "\n" : n === "t" ? "\t" : n;
            j += 2;
          } else { s += src[j++]; }
        }
        if (j >= src.length) throw err("SyntaxError", "unterminated string literal", `Did you forget a closing ${q}?`);
        toks.push({ t: "str", v: s, pos: i });
        i = j + 1; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        toks.push({ t: "name", v: src.slice(i, j), pos: i });
        i = j; continue;
      }
      const op = OPS.find((o) => src.startsWith(o, i));
      if (op) { toks.push({ t: "op", v: op, pos: i }); i += op.length; continue; }
      if (c === "!") throw err("SyntaxError", "invalid syntax", "Python uses `~` (for pandas) or `not` instead of `!`. For 'not equal' use `!=`.");
      throw err("SyntaxError", `invalid character '${c}'`);
    }
    toks.push({ t: "eof", pos: src.length });
    return toks;
  }

  // ---------------------------------------------------------------- parser
  // Python precedence, low -> high
  const BIN_PREC = {
    or: 1, and: 2,
    // 3 = not (unary)
    "==": 4, "!=": 4, "<": 4, "<=": 4, ">": 4, ">=": 4, in: 4, "not in": 4, is: 4,
    "|": 5, "^": 6, "&": 7,
    "+": 9, "-": 9,
    "*": 10, "/": 10, "//": 10, "%": 10,
    // 11 = unary - + ~
    "**": 12,
  };
  const CMP = new Set(["==", "!=", "<", "<=", ">", ">=", "in", "not in", "is"]);

  function parse(src) {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const next = () => toks[p++];
    const isOp = (v) => peek().t === "op" && peek().v === v;
    const isKw = (v) => peek().t === "name" && peek().v === v;
    const expect = (v) => {
      if (!isOp(v)) {
        const t = peek();
        if (t.t === "eof") throw err("SyntaxError", `'${matching(v)}' was never closed`, `Looks like you're missing a \`${v}\`.`);
        if (t.t === "op" && t.v === "=") throw err("SyntaxError", "invalid syntax. Maybe you meant '==' instead of '='?", "Use `==` to compare values (a single `=` assigns).");
        throw err("SyntaxError", "invalid syntax", `Expected \`${v}\` near position ${t.pos + 1}.`);
      }
      return next();
    };
    const matching = (v) => ({ ")": "(", "]": "[", "}": "{" }[v] || v);

    function binOpAt() {
      const t = peek();
      if (t.t === "op" && BIN_PREC[t.v] !== undefined) return t.v;
      if (t.t === "name") {
        if (t.v === "and" || t.v === "or" || t.v === "in" || t.v === "is") return t.v;
        if (t.v === "not" && toks[p + 1].t === "name" && toks[p + 1].v === "in") return "not in";
      }
      return null;
    }

    function parseExpr(minPrec = 0) {
      let left = parseUnary();
      for (;;) {
        const op = binOpAt();
        if (!op) break;
        const prec = BIN_PREC[op];
        if (prec < minPrec) break;
        if (CMP.has(op)) {
          // comparison chain: a < b < c
          const operands = [left]; const ops = [];
          while (binOpAt() && CMP.has(binOpAt())) {
            const o = binOpAt();
            if (o === "not in") { next(); next(); } else next();
            ops.push(o);
            operands.push(parseExpr(prec + 1));
          }
          left = { type: "compare", ops, operands };
          continue;
        }
        next();
        // ** is right-assoc
        const right = parseExpr(op === "**" ? prec : prec + 1);
        left = op === "and" || op === "or"
          ? { type: "boolop", op, left, right }
          : { type: "bin", op, left, right };
      }
      return left;
    }

    function parseUnary() {
      if (isKw("not")) { next(); return { type: "not", operand: parseExpr(3) }; }
      if (isOp("-") || isOp("+") || isOp("~")) {
        const op = next().v;
        return { type: "unary", op, operand: parseExpr(11) };
      }
      return parsePostfix(parseAtom());
    }

    function parseAtom() {
      const t = peek();
      if (t.t === "num") { next(); return { type: "num", v: t.v, isFloat: t.isFloat }; }
      if (t.t === "str") {
        next();
        let s = t.v;
        while (peek().t === "str") s += next().v; // implicit concatenation
        return { type: "str", v: s };
      }
      if (t.t === "name") {
        if (["and", "or", "in", "is"].includes(t.v)) throw err("SyntaxError", "invalid syntax");
        next();
        if (t.v === "True") return { type: "const", v: true };
        if (t.v === "False") return { type: "const", v: false };
        if (t.v === "None") return { type: "const", v: null };
        return { type: "name", v: t.v, pos: t.pos };
      }
      if (t.t === "op" && t.v === "@") {
        next();
        const n = next();
        if (n.t !== "name") throw err("SyntaxError", "invalid syntax");
        return { type: "name", v: n.v, at: true };
      }
      if (isOp("(")) {
        next();
        if (isOp(")")) { next(); return { type: "tuple", items: [] }; }
        const first = parseExpr();
        if (isOp(",")) {
          const items = [first];
          while (isOp(",")) { next(); if (isOp(")")) break; items.push(parseExpr()); }
          expect(")");
          return { type: "tuple", items };
        }
        expect(")");
        return { type: "paren", expr: first };
      }
      if (isOp("[")) {
        next();
        const items = [];
        while (!isOp("]")) {
          if (peek().t === "eof") expect("]");
          items.push(parseExpr());
          if (isOp(",")) next(); else break;
        }
        expect("]");
        return { type: "list", items };
      }
      if (t.t === "eof") throw err("SyntaxError", "unexpected end of input", "Finish the expression.");
      throw err("SyntaxError", "invalid syntax", `Unexpected \`${t.v}\` at position ${t.pos + 1}.`);
    }

    function parseSliceItem() {
      // [lower] [: [upper] [: [step]]]
      let lower = null, upper = null, step = null;
      const atEnd = () => isOp(":") || isOp(",") || isOp("]");
      if (!isOp(":")) lower = parseExpr();
      if (!isOp(":")) return lower;
      next();
      if (!atEnd()) upper = parseExpr();
      if (isOp(":")) { next(); if (!isOp(",") && !isOp("]")) step = parseExpr(); }
      return { type: "slice", lower, upper, step };
    }

    function parsePostfix(node) {
      for (;;) {
        if (isOp(".")) {
          next();
          const n = next();
          if (n.t !== "name") throw err("SyntaxError", "invalid syntax", "Expected a name after `.`");
          node = { type: "attr", obj: node, name: n.v };
        } else if (isOp("(")) {
          next();
          const args = []; const kwargs = {};
          while (!isOp(")")) {
            if (peek().t === "eof") expect(")");
            if (peek().t === "name" && toks[p + 1].t === "op" && toks[p + 1].v === "=") {
              const k = next().v; next();
              kwargs[k] = parseExpr();
            } else {
              if (Object.keys(kwargs).length) throw err("SyntaxError", "positional argument follows keyword argument");
              args.push(parseExpr());
            }
            if (isOp(",")) next(); else break;
          }
          expect(")");
          node = { type: "call", fn: node, args, kwargs };
        } else if (isOp("[")) {
          next();
          const items = [parseSliceItem()];
          let isTuple = false;
          while (isOp(",")) { next(); isTuple = true; if (isOp("]")) break; items.push(parseSliceItem()); }
          expect("]");
          node = { type: "subscript", obj: node, key: isTuple ? { type: "tuple", items } : items[0] };
        } else break;
      }
      return node;
    }

    const tree = parseExpr();
    if (peek().t !== "eof") {
      const t = peek();
      if (t.t === "op" && t.v === "=") throw err("SyntaxError", "invalid syntax", "Use `==` to compare values (a single `=` assigns).");
      if (t.t === "op" && (t.v === ")" || t.v === "]")) throw err("SyntaxError", `unmatched '${t.v}'`);
      throw err("SyntaxError", "invalid syntax", `Unexpected \`${t.v}\` at position ${t.pos + 1}.`);
    }
    return tree;
  }

  // ---------------------------------------------------------------- values
  class Scalar {
    constructor(v, dtype, cells) {
      this.v = v;
      this.dtype = dtype || inferScalarDtype(v);
      this.cells = cells || [];
    }
  }
  const PyList = (items) => ({ kind: "list", items });
  const PyTuple = (items) => ({ kind: "tuple", items });
  const PySlice = (start, stop, step) => ({ kind: "slice", start, stop, step });

  function inferScalarDtype(v) {
    if (typeof v === "boolean") return "bool";
    if (typeof v === "number") return Number.isInteger(v) ? "int64" : "float64";
    if (v === null) return "None";
    return "object";
  }

  function inferDtype(values) {
    const vs = values.filter((v) => v !== null && !(typeof v === "number" && Number.isNaN(v)));
    if (vs.length === 0) return values.length ? "float64" : "object";
    if (vs.every((v) => typeof v === "boolean")) return "bool";
    if (vs.every((v) => typeof v === "number")) {
      if (vs.length === values.length && vs.every(Number.isInteger)) return "int64";
      return "float64";
    }
    return "object";
  }

  class Series {
    // cells[i] is an array of {r, c} source cells (provenance)
    constructor(values, labels, name, cells, dtype, indexName) {
      this.values = values;
      this.labels = labels;
      this.name = name === undefined ? null : name;
      this.cells = cells || values.map(() => []);
      this.dtype = dtype || inferDtype(values);
      this.indexName = indexName === undefined ? null : indexName;
    }
    get length() { return this.values.length; }
    take(positions) {
      return new Series(
        positions.map((i) => this.values[i]),
        positions.map((i) => this.labels[i]),
        this.name,
        positions.map((i) => this.cells[i]),
        this.dtype,
        this.indexName,
      );
    }
  }

  // The base table. DataFrames are always (row subset) x (column subset) of a base.
  class Table {
    // prov (optional): {col: [[cells], ...]} for derived tables (e.g. groupby results)
    // whose cells stand for many cells of the original grove.
    constructor({ index, indexName, columns, data, prov }) {
      this.prov = prov || null;
      this.index = index;
      this.indexName = indexName || null;
      this.columns = columns;
      this.data = data; // {col: [values]}
      this.dtypes = {};
      for (const c of columns) this.dtypes[c] = inferDtype(data[c]);
    }
  }

  // the original cells behind cell (r, c) of a table
  const cellOf = (b, r, c) => (b.prov ? b.prov[c][r] : [{ r, c }]);

  class DataFrame {
    constructor(base, rids, cols) {
      this.base = base;
      this.rids = rids; // row positions in base
      this.cols = cols; // column names
    }
    get nrows() { return this.rids.length; }
    labels() { return this.rids.map((r) => this.base.index[r]); }
    column(c) {
      const b = this.base;
      return new Series(
        this.rids.map((r) => b.data[c][r]),
        this.labels(),
        c,
        this.rids.map((r) => cellOf(b, r, c)),
        b.dtypes[c],
        b.indexName,
      );
    }
    row(r) {
      const b = this.base;
      const vals = this.cols.map((c) => b.data[c][r]);
      return new Series(vals, this.cols.slice(), b.index[r], this.cols.map((c) => cellOf(b, r, c)), inferDtypeMixed(this.cols.map((c) => b.dtypes[c])), null);
    }
    withRows(rids) { return new DataFrame(this.base, rids, this.cols); }
    withCols(cols) { return new DataFrame(this.base, this.rids, cols); }
  }

  function inferDtypeMixed(dts) {
    const s = new Set(dts);
    if (s.size === 1) return dts[0];
    if ([...s].every((d) => d === "int64" || d === "float64")) return "float64";
    return "object";
  }

  class Indexer {
    constructor(kind, target) { this.kind = kind; this.target = target; }
  }
  class BoundMethod {
    constructor(name, self, fn) { this.name = name; this.self = self; this.fn = fn; }
  }
  class Builtin {
    constructor(name, fn) { this.name = name; this.fn = fn; }
  }

  // ---------------------------------------------------------------- helpers
  const typeName = (v) => {
    if (v instanceof DataFrame) return "DataFrame";
    if (v instanceof Series) return "Series";
    if (v instanceof Indexer) return v.kind === "loc" ? "_LocIndexer" : "_iLocIndexer";
    if (v instanceof BoundMethod || v instanceof Builtin) return "method";
    if (v instanceof GroupBy) return typeof v.sel === "string" ? "SeriesGroupBy" : "DataFrameGroupBy";
    if (v instanceof PlotAccessor) return "PlotAccessor";
    if (v instanceof Plot) return "Axes";
    if (v instanceof Scalar) {
      const x = v.v;
      if (x === null) return "NoneType";
      if (typeof x === "boolean") return "bool";
      if (typeof x === "number") return Number.isInteger(x) && v.dtype !== "float64" ? "int" : "float";
      return "str";
    }
    if (v && v.kind) return v.kind;
    return "object";
  };

  const isNum = (x) => typeof x === "number";
  const strRepr = (s) => (s.includes("'") && !s.includes('"') ? `"${s}"` : `'${s.replace(/'/g, "\\'")}'`);

  function scalarRepr(v, dtype) {
    if (v === null) return "None";
    if (typeof v === "boolean") return v ? "True" : "False";
    if (typeof v === "number") {
      if (Number.isNaN(v)) return "nan";
      if (dtype === "float64" && Number.isInteger(v)) return v.toFixed(1);
      return String(v);
    }
    return strRepr(String(v));
  }

  function plainStr(v) {
    // like str() inside a pandas table
    if (v === null) return "None";
    if (typeof v === "boolean") return v ? "True" : "False";
    if (typeof v === "number" && Number.isNaN(v)) return "NaN";
    return String(v);
  }

  function unionCells(lists) {
    const seen = new Set(); const out = [];
    for (const l of lists) for (const c of l) {
      const k = c.r + "|" + c.c;
      if (!seen.has(k)) { seen.add(k); out.push(c); }
    }
    return out;
  }

  function truthy(v) {
    if (v instanceof Series || v instanceof DataFrame) {
      throw err("ValueError",
        `The truth value of a ${typeName(v)} is ambiguous. Use a.empty, a.bool(), a.item(), a.any() or a.all().`,
        "In pandas, combine conditions with `&` (and), `|` (or), `~` (not) — and wrap each condition in parentheses: `(cond1) & (cond2)`.");
    }
    if (v instanceof Scalar) {
      const x = v.v;
      return !(x === null || x === false || x === 0 || x === "");
    }
    if (v && (v.kind === "list" || v.kind === "tuple")) return v.items.length > 0;
    return true;
  }

  function toJs(v) {
    if (v instanceof Scalar) return v.v;
    return v;
  }

  // ---------------------------------------------------------------- formatting
  function formatColumn(values, dtype) {
    if (dtype === "float64") {
      const finite = values.filter((v) => isNum(v) && Number.isFinite(v));
      let decimals = 1;
      for (const v of finite) {
        const s = String(Number(v.toFixed(6))); // pandas shows at most 6 decimals
        const d = s.includes(".") ? s.split(".")[1].length : 0;
        decimals = Math.max(decimals, Math.min(d, 6));
      }
      return values.map((v) => (isNum(v) && Number.isFinite(v) ? v.toFixed(decimals) : (v === null || Number.isNaN(v) ? "NaN" : plainStr(v))));
    }
    return values.map(plainStr);
  }

  const padL = (s, n) => " ".repeat(Math.max(0, n - s.length)) + s;
  const padR = (s, n) => s + " ".repeat(Math.max(0, n - s.length));

  function reprDataFrame(df) {
    const b = df.base;
    if (df.nrows === 0 || df.cols.length === 0) {
      return `Empty DataFrame\nColumns: [${df.cols.join(", ")}]\nIndex: [${df.labels().join(", ")}]`;
    }
    const labels = df.labels().map(plainStr);
    const idxW = Math.max(...labels.map((l) => l.length), (b.indexName || "").length);
    const colStrs = df.cols.map((c) => formatColumn(df.rids.map((r) => b.data[c][r]), b.dtypes[c]));
    const colW = df.cols.map((c, j) => Math.max(c.length, ...colStrs[j].map((s) => s.length)));
    const lines = [];
    lines.push(" ".repeat(idxW) + df.cols.map((c, j) => "  " + padL(c, colW[j])).join(""));
    if (b.indexName) lines.push(b.indexName);
    labels.forEach((l, i) => {
      lines.push(padR(l, idxW) + df.cols.map((c, j) => "  " + padL(colStrs[j][i], colW[j])).join(""));
    });
    return lines.join("\n");
  }

  function reprSeries(s) {
    const footer = [];
    if (s.name !== null && s.name !== undefined) footer.push(`Name: ${plainStr(s.name)}`);
    footer.push(`dtype: ${s.dtype}`);
    if (s.length === 0) return `Series([], ${footer.join(", ")})`;
    const labels = s.labels.map(plainStr);
    const vals = formatColumn(s.values, s.dtype);
    const lw = Math.max(...labels.map((l) => l.length));
    const vw = Math.max(...vals.map((v) => v.length));
    const lines = [];
    if (s.indexName) lines.push(s.indexName);
    labels.forEach((l, i) => lines.push(padR(l, lw) + "    " + padL(vals[i], vw)));
    lines.push(footer.join(", "));
    return lines.join("\n");
  }

  function repr(v) {
    if (v instanceof DataFrame) return reprDataFrame(v);
    if (v instanceof Series) return reprSeries(v);
    if (v instanceof Scalar) return scalarRepr(v.v, v.dtype);
    if (v instanceof Indexer) return `<pandas.core.indexing.${typeName(v)} object>`;
    if (v instanceof GroupBy) return `<pandas.core.groupby.generic.${typeName(v)} object>`;
    if (v instanceof PlotAccessor) return "<pandas.plotting._core.PlotAccessor object>";
    if (v instanceof Plot) return plotRepr(v);
    if (v instanceof BoundMethod) return `<bound method ${v.name}>`;
    if (v instanceof Builtin) return `<built-in function ${v.name}>`;
    if (v && v.kind === "list") return `[${v.items.map(repr).join(", ")}]`;
    if (v && v.kind === "tuple") return v.items.length === 1 ? `(${repr(v.items[0])},)` : `(${v.items.map(repr).join(", ")})`;
    if (v && v.kind === "index") return `Index([${v.items.map((x) => strRepr(String(x))).join(", ")}], dtype='object'${v.name ? `, name='${v.name}'` : ""})`;
    if (v && v.kind === "slice") return "slice(...)";
    if (v && v.kind === "module") return `<module '${v.name}'>`;
    return String(v);
  }

  // ---------------------------------------------------------------- arg parsing
  function bindArgs(fname, args, kwargs, params) {
    // params: [[name, default]] ; default === REQUIRED means required
    const out = {};
    if (args.length > params.length) throw err("TypeError", `${fname}() takes ${params.length} positional arguments but ${args.length} were given`);
    params.forEach(([n, d], i) => { out[n] = i < args.length ? args[i] : d; });
    for (const k of Object.keys(kwargs)) {
      if (!params.some(([n]) => n === k)) throw err("TypeError", `${fname}() got an unexpected keyword argument '${k}'`);
      out[k] = kwargs[k];
    }
    for (const [n, d] of params) if (out[n] === REQUIRED) throw err("TypeError", `${fname}() missing 1 required positional argument: '${n}'`);
    return out;
  }
  const REQUIRED = Symbol("required");

  function asInt(v, what) {
    const x = toJs(v);
    if (!isNum(x) || !Number.isInteger(x)) throw err("TypeError", `${what} must be an integer, not '${typeName(v)}'`);
    return x;
  }
  function asBool(v, what) {
    const x = toJs(v);
    if (typeof x !== "boolean") throw err("TypeError", `${what} must be True or False`);
    return x;
  }
  function asStr(v) { return v instanceof Scalar && typeof v.v === "string" ? v.v : null; }
  function listItems(v) {
    if (v && (v.kind === "list" || v.kind === "tuple")) return v.items;
    return null;
  }

  // ---------------------------------------------------------------- reductions
  function numericValues(s, fname) {
    if (s.dtype === "object") {
      const bad = s.values.find((x) => typeof x === "string");
      if (bad !== undefined) {
        throw err("TypeError", `Could not convert '${bad}' to numeric`,
          `You can't take the ${fname} of text. Pick a numeric column first, e.g. grove["shoots"].${fname}()`);
      }
    }
    return s.values.filter((x) => x !== null && !(isNum(x) && Number.isNaN(x))).map((x) => (typeof x === "boolean" ? Number(x) : x));
  }

  const REDUCERS = {
    sum(s) {
      if (s.dtype === "object" && s.values.some((x) => typeof x === "string")) {
        return new Scalar(s.values.filter((x) => x !== null).join(""), "object");
      }
      const vs = numericValues(s, "sum");
      const total = vs.reduce((a, b) => a + b, 0);
      return new Scalar(roundFloat(total), s.dtype === "float64" ? "float64" : "int64");
    },
    mean(s) {
      const vs = numericValues(s, "mean");
      return new Scalar(vs.length ? roundFloat(vs.reduce((a, b) => a + b, 0) / vs.length) : NaN, "float64");
    },
    median(s) {
      const vs = numericValues(s, "median").slice().sort((a, b) => a - b);
      if (!vs.length) return new Scalar(NaN, "float64");
      const m = Math.floor(vs.length / 2);
      return new Scalar(vs.length % 2 ? vs[m] : (vs[m - 1] + vs[m]) / 2, "float64");
    },
    max(s) { return extreme(s, 1); },
    min(s) { return extreme(s, -1); },
    count(s) { return new Scalar(s.values.filter((x) => x !== null && !(isNum(x) && Number.isNaN(x))).length, "int64"); },
    std(s) {
      const vs = numericValues(s, "std");
      if (vs.length < 2) return new Scalar(NaN, "float64");
      const m = vs.reduce((a, b) => a + b, 0) / vs.length;
      return new Scalar(Math.sqrt(vs.reduce((a, b) => a + (b - m) ** 2, 0) / (vs.length - 1)), "float64");
    },
  };

  function roundFloat(x) {
    // JS and Python share IEEE doubles, so no rounding needed: 0.1 + 0.2 shows the same in both
    return x;
  }

  function cmpValues(a, b) {
    if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
    if (typeof a === "string" || typeof b === "string") {
      throw err("TypeError", `'<' not supported between instances of '${typeof a === "string" ? "str" : "int"}' and '${typeof b === "string" ? "str" : "int"}'`);
    }
    return Number(a) - Number(b);
  }

  function extreme(s, sign) {
    const vs = s.values.filter((x) => x !== null && !(isNum(x) && Number.isNaN(x)));
    if (!vs.length) return new Scalar(NaN, "float64");
    let best = vs[0];
    for (const v of vs) if (sign * cmpValues(v, best) > 0) best = v;
    return new Scalar(best, s.dtype === "bool" ? "bool" : s.dtype);
  }

  function reduceSeries(s, fname) {
    const out = REDUCERS[fname](s);
    out.cells = unionCells(s.cells);
    return out;
  }

  function reduceFrame(df, fname, numericOnly) {
    let cols = df.cols;
    if (numericOnly) cols = cols.filter((c) => df.base.dtypes[c] !== "object");
    const results = cols.map((c) => {
      const s = df.column(c);
      if (["mean", "median", "std"].includes(fname) && s.dtype === "object") {
        throw err("TypeError", `Could not convert column '${c}' to numeric`,
          `The '${c}' column holds text. Select only number columns first, or pass numeric_only=True.`);
      }
      return reduceSeries(s, fname);
    });
    const vals = results.map((r) => r.v);
    return new Series(vals, cols.slice(), null, results.map((r) => r.cells), inferDtypeMixed(results.map((r) => r.dtype)));
  }

  // ---------------------------------------------------------------- element-wise ops
  const BINOPS = {
    "+": (a, b) => {
      if (typeof a === "string" && typeof b === "string") return a + b;
      if (typeof a === "string" || typeof b === "string") throw err("TypeError", `can only concatenate str (not "${typeof b === "string" ? "int" : "str"}") to str`);
      return Number(a) + Number(b);
    },
    "-": (a, b) => num(a) - num(b),
    "*": (a, b) => {
      if (typeof a === "string" && isNum(b)) return a.repeat(b);
      return num(a) * num(b);
    },
    "/": (a, b) => {
      if (num(b) === 0) return num(a) === 0 ? NaN : num(a) > 0 ? Infinity : -Infinity;
      return num(a) / num(b);
    },
    "//": (a, b) => Math.floor(num(a) / num(b)),
    "%": (a, b) => ((num(a) % num(b)) + num(b)) % num(b),
    "**": (a, b) => num(a) ** num(b),
    "&": (a, b) => bitop(a, b, "&"),
    "|": (a, b) => bitop(a, b, "|"),
    "^": (a, b) => bitop(a, b, "^"),
    "==": (a, b) => a === b,
    "!=": (a, b) => a !== b,
    "<": (a, b) => cmpValues(a, b) < 0,
    "<=": (a, b) => cmpValues(a, b) <= 0,
    ">": (a, b) => cmpValues(a, b) > 0,
    ">=": (a, b) => cmpValues(a, b) >= 0,
  };

  function num(x) {
    if (typeof x === "boolean") return Number(x);
    if (isNum(x)) return x;
    throw err("TypeError", `unsupported operand type(s) for numeric operation: '${x === null ? "NoneType" : "str"}'`);
  }

  function bitop(a, b, op) {
    if (typeof a === "boolean" && typeof b === "boolean") {
      return op === "&" ? a && b : op === "|" ? a || b : a !== b;
    }
    if (Number.isInteger(a) && Number.isInteger(b)) {
      return op === "&" ? a & b : op === "|" ? a | b : a ^ b;
    }
    if (typeof a === "boolean" && Number.isInteger(b) || typeof b === "boolean" && Number.isInteger(a)) {
      const x = Number(a), y = Number(b);
      return op === "&" ? x & y : op === "|" ? x | y : x ^ y;
    }
    throw err("TypeError", `unsupported operand type(s) for ${op}: '${typeof a === "string" ? "str" : typeof a === "number" ? "float" : "bool"}' and '${typeof b === "string" ? "str" : typeof b === "number" ? "float" : "bool"}'`,
      "Did you forget parentheses? `&` and `|` bind more tightly than `==`, `>` etc., so write `(grove[\"a\"] > 1) & (grove[\"b\"] == \"x\")`.");
  }

  function resultDtype(op, values, leftDtype, rightDtype) {
    if (["==", "!=", "<", "<=", ">", ">="].includes(op)) return "bool";
    if (op === "/") return "float64";
    if (["&", "|", "^"].includes(op) && leftDtype === "bool" && rightDtype === "bool") return "bool";
    if ((leftDtype === "int64" || leftDtype === "bool") && (rightDtype === "int64" || rightDtype === "bool") && op !== "**") return inferDtype(values);
    return inferDtype(values) === "int64" && (leftDtype === "float64" || rightDtype === "float64") ? "float64" : inferDtype(values);
  }

  function alignSeries(a, b) {
    // returns positions in b for each label in a (labels assumed unique)
    const pos = new Map(b.labels.map((l, i) => [l, i]));
    return a.labels.map((l) => {
      if (!pos.has(l)) throw err("ValueError", "Can only compare identically-labeled Series objects");
      return pos.get(l);
    });
  }

  function binop(op, L, R) {
    const fn = BINOPS[op];
    if (!fn) throw err("TypeError", `unsupported operator ${op}`);
    if (L instanceof DataFrame || R instanceof DataFrame) {
      throw err("TypeError", `operator ${op} between DataFrames isn't supported in this game`, "Try working with a single column (a Series) instead, e.g. grove[\"shoots\"].");
    }
    const keepCells = !["==", "!=", "<", "<=", ">", ">=", "&", "|", "^"].includes(op);
    if (L instanceof Series && R instanceof Series) {
      if (L.length !== R.length) throw err("ValueError", "Can only compare identically-labeled Series objects");
      const map = alignSeries(L, R);
      const vals = L.values.map((a, i) => fn(a, R.values[map[i]]));
      const cells = L.cells.map((c, i) => (keepCells ? unionCells([c, R.cells[map[i]]]) : unionCells([c, R.cells[map[i]]])));
      return new Series(vals.map(fixNum), L.labels.slice(), keepCells && L.name === R.name ? L.name : null, cells, resultDtype(op, vals, L.dtype, R.dtype), L.indexName);
    }
    if (L instanceof Series || R instanceof Series) {
      const S = L instanceof Series ? L : R;
      const other = L instanceof Series ? R : L;
      if (!(other instanceof Scalar)) {
        const items = listItems(other);
        if (items) throw err("ValueError", `Lengths must match to compare`, "To check membership in a list, use .isin([...]).");
        throw err("TypeError", `unsupported operand type(s) for ${op}: 'Series' and '${typeName(other)}'`);
      }
      const o = other.v;
      const vals = S.values.map((x) => (L instanceof Series ? fn(x, o) : fn(o, x)));
      const od = other.dtype;
      return new Series(vals.map(fixNum), S.labels.slice(), keepCells ? S.name : S.name, S.cells.map((c) => c.slice()),
        L instanceof Series ? resultDtype(op, vals, S.dtype, od) : resultDtype(op, vals, od, S.dtype), S.indexName);
    }
    if (L instanceof Scalar && R instanceof Scalar) {
      const v = fixNum(fn(L.v, R.v));
      let dt = resultDtype(op, [v], L.dtype, R.dtype);
      if (typeof v === "string") dt = "object";
      return new Scalar(v, dt, unionCells([L.cells, R.cells]));
    }
    const li = listItems(L), ri = listItems(R);
    if (op === "+" && li && ri && L.kind === R.kind) return { kind: L.kind, items: li.concat(ri) };
    if (op === "==" && li && ri) return new Scalar(repr(L) === repr(R), "bool");
    throw err("TypeError", `unsupported operand type(s) for ${op}: '${typeName(L)}' and '${typeName(R)}'`);
  }
  const fixNum = (v) => (isNum(v) ? roundFloat(v) : v);

  // ---------------------------------------------------------------- indexing
  function labelIndexOf(labels, key, what = "") {
    const k = toJs(key);
    const i = labels.indexOf(k);
    if (i < 0) throw err("KeyError", repr(key), keyHint(labels, k, what));
    return i;
  }

  function keyHint(labels, k, what) {
    if (typeof k === "string") {
      const lower = labels.find((l) => typeof l === "string" && l.toLowerCase() === k.toLowerCase().trim());
      if (lower) return `Check the spelling and capitalisation — did you mean '${lower}'?`;
      const close = labels.find((l) => typeof l === "string" && levenshtein(l, k) <= 2);
      if (close) return `Did you mean '${close}'?`;
    }
    if (isNum(k) && what === "label") return "`.loc` uses labels (names). To pick by position, use `.iloc`.";
    return `Available ${what === "label" ? "row labels" : "names"}: ${labels.slice(0, 10).map((l) => (typeof l === "string" ? `'${l}'` : l)).join(", ")}`;
  }

  function levenshtein(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    return dp[a.length][b.length];
  }

  // label-based selector over `labels`; returns {positions, single}
  function resolveLabelKey(labels, key, what, maskLabels) {
    if (key && key.kind === "slice") {
      if (key.step) throw err("NotImplementedError", "slice steps aren't supported with .loc in this game");
      let start = 0, stop = labels.length - 1;
      if (key.start) start = labelIndexOf(labels, key.start, what);
      if (key.stop) stop = labelIndexOf(labels, key.stop, what);
      const out = [];
      for (let i = start; i <= stop; i++) out.push(i);
      return { positions: out, single: false };
    }
    if (key instanceof Series) {
      if (key.dtype !== "bool") throw err("KeyError", "None of the values are in the index", "Inside .loc[...] use a boolean condition (True/False per row) or label names.");
      const pos = new Map(key.labels.map((l, i) => [l, i]));
      const out = [];
      (maskLabels || labels).forEach((l, i) => {
        if (!pos.has(l)) throw err("IndexingError", "Unalignable boolean Series provided as indexer");
        if (key.values[pos.get(l)] === true) out.push(i);
      });
      return { positions: out, single: false, maskCells: true };
    }
    const items = listItems(key);
    if (items) {
      if (items.length && items.every((x) => x instanceof Scalar && typeof x.v === "boolean")) {
        if (items.length !== labels.length) throw err("IndexError", `Boolean index has wrong length: ${items.length} instead of ${labels.length}`);
        return { positions: items.map((x, i) => (x.v ? i : -1)).filter((i) => i >= 0), single: false };
      }
      const missing = items.filter((x) => !(x instanceof Scalar) || labels.indexOf(x.v) < 0);
      if (missing.length) throw err("KeyError", `"[${missing.map(repr).join(", ")}] not in index"`, keyHint(labels, toJs(missing[0]), what));
      return { positions: items.map((x) => labels.indexOf(x.v)), single: false };
    }
    if (key instanceof Scalar) return { positions: [labelIndexOf(labels, key, what)], single: true };
    throw err("TypeError", `can't index with ${typeName(key)}`);
  }

  // position-based selector; returns {positions, single}
  function resolvePosKey(n, key, axisName) {
    const norm = (i) => {
      const x = i < 0 ? n + i : i;
      if (x < 0 || x >= n) throw err("IndexError", "single positional indexer is out-of-bounds", `There are only ${n} ${axisName} (positions 0 to ${n - 1}).`);
      return x;
    };
    if (key && key.kind === "slice") {
      const step = key.step ? asInt(key.step, "slice step") : 1;
      if (step === 0) throw err("ValueError", "slice step cannot be zero");
      const clamp = (v, d) => {
        if (v === null || v === undefined) return d;
        let x = asInt(v, "slice index");
        if (x < 0) x += n;
        return step > 0 ? Math.max(0, Math.min(n, x)) : Math.max(-1, Math.min(n - 1, x));
      };
      const start = clamp(key.start, step > 0 ? 0 : n - 1);
      const stop = clamp(key.stop, step > 0 ? n : -1);
      const out = [];
      if (step > 0) for (let i = start; i < stop; i += step) out.push(i);
      else for (let i = start; i > stop; i += step) out.push(i);
      return { positions: out, single: false };
    }
    if (key instanceof Series) {
      throw err("ValueError", "iLocation based boolean indexing cannot use an indexable as a mask", "For conditions, use `.loc[...]` or plain `grove[...]` instead of `.iloc`.");
    }
    const items = listItems(key);
    if (items) {
      if (items.length && items.every((x) => x instanceof Scalar && typeof x.v === "boolean")) {
        return { positions: items.map((x, i) => (x.v ? i : -1)).filter((i) => i >= 0), single: false };
      }
      return { positions: items.map((x) => norm(asIntKey(x))), single: false };
    }
    if (key instanceof Scalar) return { positions: [norm(asIntKey(key))], single: true };
    throw err("TypeError", `Cannot index by location index with a non-integer key`);
  }
  function asIntKey(k) {
    const x = toJs(k);
    if (typeof x === "string") throw err("TypeError", "Cannot index by location index with a non-integer key", `\`.iloc\` uses numbers (positions). To use names like ${strRepr(x)}, use \`.loc\`.`);
    return asInt(k, "position");
  }

  function splitKey(key, kind) {
    if (key && key.kind === "tuple") {
      if (key.items.length !== 2) throw err("IndexingError", "Too many indexers");
      return [key.items[0], key.items[1]];
    }
    return [key, null];
  }

  function locFrame(df, key, kind) {
    const [rk, ck] = splitKey(key, kind);
    const rowLabels = df.labels();
    const rows = kind === "loc" ? resolveLabelKey(rowLabels, rk, "label") : resolvePosKey(df.nrows, rk, "rows");
    let cols = { positions: df.cols.map((_, i) => i), single: false };
    if (ck !== null) {
      cols = kind === "loc" ? resolveLabelKey(df.cols, ck, "column") : resolvePosKey(df.cols.length, ck, "columns");
    }
    const rids = rows.positions.map((i) => df.rids[i]);
    const cnames = cols.positions.map((j) => df.cols[j]);
    if (rows.single && cols.single) {
      const r = rids[0], c = cnames[0];
      return new Scalar(df.base.data[c][r], df.base.dtypes[c], cellOf(df.base, r, c));
    }
    if (rows.single) return new DataFrame(df.base, rids, cnames).row(rids[0]);
    if (cols.single) return new DataFrame(df.base, rids, cnames).column(cnames[0]);
    return new DataFrame(df.base, rids, cnames);
  }

  function locSeries(s, key, kind) {
    if (key && key.kind === "tuple") throw err("IndexingError", "Too many indexers", "A Series only has one axis — use a single key.");
    const sel = kind === "loc" ? resolveLabelKey(s.labels, key, "label") : resolvePosKey(s.length, key, "items");
    if (sel.single) {
      const i = sel.positions[0];
      return new Scalar(s.values[i], s.dtype, s.cells[i]);
    }
    return s.take(sel.positions);
  }

  function getitem(obj, key) {
    if (obj instanceof GroupBy) return groupGetitem(obj, key);
    if (obj instanceof PlotAccessor) throw err("TypeError", "'PlotAccessor' object is not subscriptable", 'Call it with round brackets: .plot(kind="bar")');
    if (obj instanceof Indexer) {
      return obj.target instanceof DataFrame ? locFrame(obj.target, key, obj.kind) : locSeries(obj.target, key, obj.kind);
    }
    if (obj instanceof DataFrame) {
      if (key instanceof Scalar && typeof key.v === "string") {
        if (!obj.cols.includes(key.v)) {
          if (obj.labels().includes(key.v)) throw err("KeyError", repr(key), `'${key.v}' is a row label, not a column. To pick a row by label, use grove.loc[${repr(key)}].`);
          throw err("KeyError", repr(key), keyHint(obj.cols, key.v, "column"));
        }
        return obj.column(key.v);
      }
      if (key instanceof Scalar && isNum(key.v)) {
        throw err("KeyError", repr(key), "Square brackets on a DataFrame pick columns by name. To pick a row by position use .iloc[...], by label use .loc[...].");
      }
      if (key && key.kind === "slice") {
        const anyStr = [key.start, key.stop].some((x) => x instanceof Scalar && typeof x.v === "string");
        const sel = anyStr ? resolveLabelKey(obj.labels(), key, "label") : resolvePosKey(obj.nrows, key, "rows");
        return obj.withRows(sel.positions.map((i) => obj.rids[i]));
      }
      if (key instanceof Series) {
        if (key.dtype !== "bool") throw err("KeyError", "None of the values are in the columns", "To filter rows, put a True/False condition inside the brackets, like grove[grove[\"shoots\"] > 5].");
        const sel = resolveLabelKey(obj.labels(), key, "label");
        return obj.withRows(sel.positions.map((i) => obj.rids[i]));
      }
      if (key instanceof DataFrame) throw err("ValueError", "Filtering with a DataFrame isn't supported here", "Use a single condition on one column (a Series).");
      if (key && key.kind === "tuple") {
        throw err("KeyError", repr(key), "To select several columns use a list — double square brackets: grove[[\"kind\", \"shoots\"]]. For rows and columns together, use .loc[rows, cols].");
      }
      const items = listItems(key);
      if (items) {
        if (items.length && items.every((x) => x instanceof Scalar && typeof x.v === "boolean")) {
          const sel = resolveLabelKey(obj.labels(), key, "label");
          return obj.withRows(sel.positions.map((i) => obj.rids[i]));
        }
        const names = items.map((x) => toJs(x));
        const missing = names.filter((n) => !obj.cols.includes(n));
        if (missing.length) throw err("KeyError", `"[${missing.map((m) => (typeof m === "string" ? strRepr(m) : m)).join(", ")}] not in index"`, keyHint(obj.cols, missing[0], "column"));
        return obj.withCols(names);
      }
      throw err("TypeError", `can't select with a ${typeName(key)}`);
    }
    if (obj instanceof Series) {
      if (key instanceof Series) return locSeries(obj, key, "loc");
      if (key && key.kind === "slice") {
        const anyStr = [key.start, key.stop].some((x) => x instanceof Scalar && typeof x.v === "string");
        return locSeries(obj, key, anyStr ? "loc" : "iloc");
      }
      if (key instanceof Scalar && isNum(key.v) && !obj.labels.includes(key.v)) {
        throw err("KeyError", repr(key), "This Series is labelled by names, not numbers. Use .iloc[...] to pick by position.");
      }
      return locSeries(obj, key, "loc");
    }
    const items = listItems(obj);
    if (items) {
      const sel = resolvePosKey(items.length, key, "items");
      return sel.single ? items[sel.positions[0]] : { kind: obj.kind, items: sel.positions.map((i) => items[i]) };
    }
    if (obj instanceof Scalar && typeof obj.v === "string") {
      const sel = resolvePosKey(obj.v.length, key, "characters");
      return new Scalar(sel.positions.map((i) => obj.v[i]).join(""), "object");
    }
    if (obj && obj.kind === "module") {
      throw err("TypeError", "'module' object is not subscriptable", `pd made the table, but the data lives in grove. Ask grove instead: \`grove[${repr(key)}]\``);
    }
    if (obj instanceof BoundMethod) {
      throw err("TypeError", `'method' object is not subscriptable`, `Did you mean to call it with parentheses, like .${obj.name}(...)? (.loc and .iloc use square brackets; methods like .${obj.name} use round ones.)`);
    }
    throw err("TypeError", `'${typeName(obj)}' object is not subscriptable`);
  }

  // ---------------------------------------------------------------- methods
  function sortPositions(n, keyFns, ascendings) {
    const pos = [...Array(n).keys()];
    pos.sort((a, b) => {
      for (let k = 0; k < keyFns.length; k++) {
        const c = cmpValues(keyFns[k](a), keyFns[k](b));
        if (c !== 0) return ascendings[k] ? c : -c;
      }
      return a - b;
    });
    return pos;
  }

  const DF_METHODS = {
    head(df, a, k) { const { n } = bindArgs("head", a, k, [["n", new Scalar(5)]]); const x = asInt(n, "n"); return df.withRows(x >= 0 ? df.rids.slice(0, x) : df.rids.slice(0, Math.max(0, df.nrows + x))); },
    tail(df, a, k) { const { n } = bindArgs("tail", a, k, [["n", new Scalar(5)]]); const x = asInt(n, "n"); return df.withRows(x === 0 ? [] : x > 0 ? df.rids.slice(-x) : df.rids.slice(-x)); },
    sort_values(df, a, k) {
      const { by, ascending } = bindArgs("sort_values", a, k, [["by", REQUIRED], ["ascending", new Scalar(true)]]);
      const bys = (listItems(by) || [by]).map((b) => {
        const s = asStr(b);
        if (s === null) throw err("TypeError", "by must be a column name (a string) or a list of names");
        if (!df.cols.includes(s)) throw err("KeyError", strRepr(s), keyHint(df.cols, s, "column"));
        return s;
      });
      const ascs = listItems(ascending) ? listItems(ascending).map((x) => asBool(x, "ascending")) : bys.map(() => asBool(ascending, "ascending"));
      const pos = sortPositions(df.nrows, bys.map((c) => (i) => df.base.data[c][df.rids[i]]), ascs);
      return df.withRows(pos.map((i) => df.rids[i]));
    },
    nlargest(df, a, k) {
      const { n, columns } = bindArgs("nlargest", a, k, [["n", REQUIRED], ["columns", REQUIRED]]);
      return DF_METHODS.head(DF_METHODS.sort_values(df, [columns], { ascending: new Scalar(false) }), [n], {});
    },
    nsmallest(df, a, k) {
      const { n, columns } = bindArgs("nsmallest", a, k, [["n", REQUIRED], ["columns", REQUIRED]]);
      return DF_METHODS.head(DF_METHODS.sort_values(df, [columns], { ascending: new Scalar(true) }), [n], {});
    },
    query(df, a, k, ctx) {
      const { expr } = bindArgs("query", a, k, [["expr", REQUIRED]]);
      const src = asStr(expr);
      if (src === null) throw err("ValueError", "expr must be a string");
      const tree = parse(src);
      const env = Object.create(ctx.env);
      for (const c of df.cols) env[c] = df.column(c);
      const mask = evaluate(tree, { env, queryMode: true });
      if (!(mask instanceof Series) || mask.dtype !== "bool") throw err("ValueError", "query expression must produce True/False for each row");
      return getitem(df, mask);
    },
    sum(df, a, k) { const { numeric_only } = bindArgs("sum", a, k, [["numeric_only", new Scalar(false)]]); return reduceFrame(df, "sum", asBool(numeric_only, "numeric_only")); },
    mean(df, a, k) { const { numeric_only } = bindArgs("mean", a, k, [["numeric_only", new Scalar(false)]]); return reduceFrame(df, "mean", asBool(numeric_only, "numeric_only")); },
    median(df, a, k) { const { numeric_only } = bindArgs("median", a, k, [["numeric_only", new Scalar(false)]]); return reduceFrame(df, "median", asBool(numeric_only, "numeric_only")); },
    std(df, a, k) { const { numeric_only } = bindArgs("std", a, k, [["numeric_only", new Scalar(false)]]); return reduceFrame(df, "std", asBool(numeric_only, "numeric_only")); },
    max(df, a, k) { const { numeric_only } = bindArgs("max", a, k, [["numeric_only", new Scalar(false)]]); return reduceFrame(df, "max", asBool(numeric_only, "numeric_only")); },
    min(df, a, k) { const { numeric_only } = bindArgs("min", a, k, [["numeric_only", new Scalar(false)]]); return reduceFrame(df, "min", asBool(numeric_only, "numeric_only")); },
    count(df, a, k) { bindArgs("count", a, k, []); return reduceFrame(df, "count", false); },
    copy(df, a, k) { bindArgs("copy", a, k, [["deep", new Scalar(true)]]); return df; },
    groupby(df, a, k) {
      const { by } = bindArgs("groupby", a, k, [["by", REQUIRED]]);
      if (listItems(by)) throw err("NotImplementedError", "grouping by several columns isn't part of this game (yet!)", 'Group by one column, e.g. grove.groupby("kind")');
      const key = asStr(by);
      if (key === null) throw err("TypeError", "groupby needs a column name in quotes", 'e.g. grove.groupby("kind")');
      if (!df.cols.includes(key)) {
        if (key === df.base.indexName) throw err("KeyError", strRepr(key), `'${key}' is the index here, not a column. Group by a column such as "kind".`);
        throw err("KeyError", strRepr(key), keyHint(df.cols, key, "column"));
      }
      return new GroupBy(df, key, null);
    },
  };

  const SERIES_METHODS = {
    head(s, a, k) { const { n } = bindArgs("head", a, k, [["n", new Scalar(5)]]); const x = asInt(n, "n"); return s.take([...Array(s.length).keys()].slice(0, x >= 0 ? x : Math.max(0, s.length + x))); },
    tail(s, a, k) { const { n } = bindArgs("tail", a, k, [["n", new Scalar(5)]]); const x = asInt(n, "n"); return s.take(x === 0 ? [] : [...Array(s.length).keys()].slice(-x)); },
    sort_values(s, a, k) {
      const { ascending } = bindArgs("sort_values", a, k, [["ascending", new Scalar(true)]]);
      return s.take(sortPositions(s.length, [(i) => s.values[i]], [asBool(ascending, "ascending")]));
    },
    nlargest(s, a, k) { const { n } = bindArgs("nlargest", a, k, [["n", new Scalar(5)]]); return SERIES_METHODS.head(SERIES_METHODS.sort_values(s, [], { ascending: new Scalar(false) }), [n], {}); },
    nsmallest(s, a, k) { const { n } = bindArgs("nsmallest", a, k, [["n", new Scalar(5)]]); return SERIES_METHODS.head(SERIES_METHODS.sort_values(s, [], { ascending: new Scalar(true) }), [n], {}); },
    sum(s, a, k) { bindArgs("sum", a, k, []); return reduceSeries(s, "sum"); },
    mean(s, a, k) { bindArgs("mean", a, k, []); return reduceSeries(s, "mean"); },
    median(s, a, k) { bindArgs("median", a, k, []); return reduceSeries(s, "median"); },
    std(s, a, k) { bindArgs("std", a, k, []); return reduceSeries(s, "std"); },
    max(s, a, k) { bindArgs("max", a, k, []); return reduceSeries(s, "max"); },
    min(s, a, k) { bindArgs("min", a, k, []); return reduceSeries(s, "min"); },
    count(s, a, k) { bindArgs("count", a, k, []); return reduceSeries(s, "count"); },
    idxmax(s, a, k) { bindArgs("idxmax", a, k, []); return idx(s, 1); },
    idxmin(s, a, k) { bindArgs("idxmin", a, k, []); return idx(s, -1); },
    isin(s, a, k) {
      const { values } = bindArgs("isin", a, k, [["values", REQUIRED]]);
      const items = listItems(values);
      if (!items) throw err("TypeError", `only list-like objects are allowed to be passed to isin(), you passed a '${typeName(values)}'`, "Wrap the values in a list: .isin([\"a\", \"b\"])");
      const set = items.map(toJs);
      return new Series(s.values.map((v) => set.includes(v)), s.labels.slice(), s.name, s.cells.map((c) => c.slice()), "bool", s.indexName);
    },
    value_counts(s, a, k) {
      bindArgs("value_counts", a, k, []);
      const order = []; const counts = new Map(); const cells = new Map();
      s.values.forEach((v, i) => {
        if (!counts.has(v)) { order.push(v); counts.set(v, 0); cells.set(v, []); }
        counts.set(v, counts.get(v) + 1); cells.get(v).push(...s.cells[i]);
      });
      const sorted = order.slice().sort((x, y) => counts.get(y) - counts.get(x));
      return new Series(sorted.map((v) => counts.get(v)), sorted, "count", sorted.map((v) => cells.get(v)), "int64", s.name);
    },
    unique(s, a, k) {
      bindArgs("unique", a, k, []);
      const seen = []; s.values.forEach((v) => { if (!seen.includes(v)) seen.push(v); });
      return PyList(seen.map((v) => new Scalar(v, s.dtype)));
    },
    any(s, a, k) { bindArgs("any", a, k, []); return new Scalar(s.values.some(Boolean), "bool", unionCells(s.cells)); },
    all(s, a, k) { bindArgs("all", a, k, []); return new Scalar(s.values.every(Boolean), "bool", unionCells(s.cells)); },
    round(s, a, k) {
      const { decimals } = bindArgs("round", a, k, [["decimals", new Scalar(0)]]);
      const d = asInt(decimals, "decimals"); const f = 10 ** d;
      return new Series(s.values.map((v) => (isNum(v) ? Math.round(v * f) / f : v)), s.labels.slice(), s.name, s.cells, s.dtype, s.indexName);
    },
    copy(s) { return s; },
  };

  function idx(s, sign) {
    if (!s.length) throw err("ValueError", "attempt to get argmax of an empty sequence");
    let best = 0;
    for (let i = 1; i < s.length; i++) if (sign * cmpValues(s.values[i], s.values[best]) > 0) best = i;
    return new Scalar(s.labels[best], "object", s.cells[best]);
  }

  function getattr(obj, name, ctx) {
    if (obj instanceof DataFrame) {
      if (name === "loc" || name === "iloc") return new Indexer(name, obj);
      if (name === "plot") return new PlotAccessor(obj);
      if (name === "group_by" || name === "groupBy") throw err("AttributeError", `'DataFrame' object has no attribute '${name}'`, "In pandas it's spelled groupby, all one word.");
      if (name === "shape") return PyTuple([new Scalar(obj.nrows), new Scalar(obj.cols.length)]);
      if (name === "columns") return { kind: "index", items: obj.cols.slice() };
      if (name === "index") return { kind: "index", items: obj.labels(), name: obj.base.indexName };
      if (name === "T") throw err("NotImplementedError", "transpose isn't part of this game (yet!)");
      if (DF_METHODS[name]) return new BoundMethod(name, obj, DF_METHODS[name]);
      if (obj.cols.includes(name)) return obj.column(name);
      const close = obj.cols.find((c) => levenshtein(c, name) <= 2);
      throw err("AttributeError", `'DataFrame' object has no attribute '${name}'`, close ? `Did you mean '${close}'?` : null);
    }
    if (obj instanceof Series) {
      if (name === "loc" || name === "iloc") return new Indexer(name, obj);
      if (name === "shape") return PyTuple([new Scalar(obj.length)]);
      if (name === "plot") return new PlotAccessor(obj);
      if (name === "name") return new Scalar(obj.name);
      if (name === "index") return { kind: "index", items: obj.labels.slice(), name: obj.indexName };
      if (name === "values") return PyList(obj.values.map((v) => new Scalar(v, obj.dtype)));
      if (SERIES_METHODS[name]) return new BoundMethod(name, obj, SERIES_METHODS[name]);
      throw err("AttributeError", `'Series' object has no attribute '${name}'`);
    }
    if (obj instanceof GroupBy) {
      if (GROUP_METHODS[name]) return new BoundMethod(name, obj, GROUP_METHODS[name]);
      if (obj.sel === null && obj.df.cols.includes(name)) return groupGetitem(obj, new Scalar(name));
      throw err("AttributeError", `'${typeName(obj)}' object has no attribute '${name}'`, "After groupby, pick a column and a summary, like .groupby(\"kind\")[\"shoots\"].sum()");
    }
    if (obj instanceof PlotAccessor) {
      if (PLOT_KINDS.includes(name)) return new BoundMethod(name, obj, (acc, a, k) => makePlot(acc.target, a, k, name));
      throw err("AttributeError", `'PlotAccessor' object has no attribute '${name}'`, "This game draws .plot.bar(), .plot.barh(), .plot.line() and .plot.pie().");
    }
    if (obj instanceof Plot) throw err("AttributeError", `'Axes' object has no attribute '${name}'`, "The chart is finished! Nothing more to add.");
    if (obj && obj.kind === "module") {
      if (obj[name] instanceof Builtin) return obj[name];
      const tableNames = Object.keys(ctx.env).filter((k) => ctx.env[k] instanceof DataFrame);
      const looksLikeTable = DF_METHODS[name] || ["loc", "iloc", "plot", "shape", "columns", "index"].includes(name)
        || tableNames.some((t) => ctx.env[t].cols.includes(name));
      if (looksLikeTable && tableNames.length) {
        throw err("AttributeError", `module 'pandas' has no attribute '${name}'`,
          `pd made the table, but the data lives in ${tableNames[0]}. Ask ${tableNames[0]} instead: \`${tableNames[0]}.${name}${DF_METHODS[name] ? "(...)" : ["loc", "iloc"].includes(name) ? "[...]" : ""}\``);
      }
      throw err("AttributeError", `module '${obj.name}' has no attribute '${name}'`, name.toLowerCase().includes("csv") ? "The function is called read_csv (all lower case, with an underscore)." : null);
    }
    if (obj instanceof Indexer) throw err("AttributeError", `'${typeName(obj)}' object has no attribute '${name}'`, `.${obj.kind} is followed by square brackets: .${obj.kind}[...]`);
    if (obj instanceof BoundMethod) throw err("AttributeError", `'function' object has no attribute '${name}'`, `Did you forget the parentheses? Try .${obj.name}().${name}`);
    throw err("AttributeError", `'${typeName(obj)}' object has no attribute '${name}'`);
  }


  // ---------------------------------------------------------------- groupby
  class GroupBy {
    constructor(df, key, sel) { this.df = df; this.key = key; this.sel = sel; } // sel: null | "col" | ["a","b"]
  }

  function groupPositions(df, key) {
    const vals = df.rids.map((r) => df.base.data[key][r]);
    const keys = [];
    vals.forEach((v) => { if (!keys.includes(v)) keys.push(v); });
    keys.sort((a, b) => cmpValues(a, b));
    return keys.map((k) => ({ key: k, positions: vals.map((v, i) => (v === k ? i : -1)).filter((i) => i >= 0) }));
  }

  function groupAgg(g, fname, numericOnly) {
    const groups = groupPositions(g.df, g.key);
    const keyLabels = groups.map((x) => x.key);
    const aggCol = (c) => groups.map((gr) => {
      const part = g.df.column(c).take(gr.positions);
      if (["mean", "median", "std"].includes(fname) && part.dtype === "object") {
        throw err("TypeError", `Could not convert column '${c}' to numeric`,
          `The '${c}' column holds text, so it has no ${fname}. Pick a number column after the groupby, e.g. grove.groupby("${g.key}")["shoots"].${fname}()`);
      }
      return reduceSeries(part, fname);
    });
    if (typeof g.sel === "string") {
      const res = aggCol(g.sel);
      return new Series(res.map((r) => r.v), keyLabels, g.sel, res.map((r) => r.cells), inferDtypeMixed(res.map((r) => r.dtype)), g.key);
    }
    let cols = Array.isArray(g.sel) ? g.sel : g.df.cols.filter((c) => c !== g.key);
    if (numericOnly) cols = cols.filter((c) => !["object"].includes(g.df.base.dtypes[c]));
    const data = {}, prov = {};
    for (const c of cols) {
      const res = aggCol(c);
      data[c] = res.map((r) => r.v);
      prov[c] = res.map((r) => r.cells);
    }
    const base = new Table({ index: keyLabels, indexName: g.key, columns: cols, data, prov });
    return new DataFrame(base, keyLabels.map((_, i) => i), cols.slice());
  }

  function groupSize(g) {
    const groups = groupPositions(g.df, g.key);
    const keyCol = g.df.column(g.key);
    return new Series(groups.map((gr) => gr.positions.length), groups.map((gr) => gr.key), null,
      groups.map((gr) => unionCells(gr.positions.map((i) => keyCol.cells[i]))), "int64", g.key);
  }

  const GROUP_METHODS = {};
  for (const f of ["sum", "mean", "median", "max", "min", "count", "std"]) {
    GROUP_METHODS[f] = (g, a, k) => {
      const { numeric_only } = bindArgs(f, a, k, [["numeric_only", new Scalar(false)]]);
      return groupAgg(g, f, asBool(numeric_only, "numeric_only"));
    };
  }
  GROUP_METHODS.size = (g, a, k) => { bindArgs("size", a, k, []); return groupSize(g); };

  function groupGetitem(g, key) {
    if (g.sel !== null) throw err("KeyError", repr(key), "You've already picked a column for this groupby.");
    const items = listItems(key);
    const names = items ? items.map(toJs) : [toJs(key)];
    for (const n of names) {
      if (!g.df.cols.includes(n)) throw err("KeyError", `Column not found: ${plainStr(n)}`, keyHint(g.df.cols, n, "column"));
    }
    return new GroupBy(g.df, g.key, items ? names : names[0]);
  }

  // ---------------------------------------------------------------- plotting
  class PlotAccessor { constructor(target) { this.target = target; } }
  class Plot {
    // chart: {kind, labels, series:[{name, values, cells}], xlabel, ylabel, title}
    constructor(chart) { this.chart = chart; }
  }
  const PLOT_KINDS = ["line", "bar", "barh", "pie"];
  const isNumericDtype = (d) => d === "int64" || d === "float64";

  function makePlot(target, a, k, forcedKind) {
    const extras = [["title", new Scalar(null)], ["xlabel", new Scalar(null)], ["ylabel", new Scalar(null)], ["legend", new Scalar(null)],
      ["rot", new Scalar(null)], ["figsize", new Scalar(null)], ["color", new Scalar(null)], ["grid", new Scalar(null)]];
    const isDf = target instanceof DataFrame;
    const params = [...(isDf ? [["x", new Scalar(null)], ["y", new Scalar(null)]] : []), ...(forcedKind ? [] : [["kind", new Scalar("line")]]), ...extras];
    const opts = bindArgs("plot", a, k, params);
    const kind = forcedKind || asStr(opts.kind);
    if (!PLOT_KINDS.includes(kind)) {
      throw err("NotImplementedError", `kind='${plainStr(toJs(opts.kind))}' isn't drawn in this game`, `Try kind="bar", "barh", "line" or "pie".`);
    }
    const noNumbers = (what) => err("TypeError", "no numeric data to plot",
      `Charts need numbers, but ${what} holds text or True/False. To chart how often each value appears, count first: grove["kind"].value_counts().plot(kind="bar")`);
    let labels, xlabel, series;
    if (!isDf) {
      if (!isNumericDtype(target.dtype)) throw noNumbers(target.name ? `'${target.name}'` : "this Series");
      labels = target.labels.slice();
      xlabel = target.indexName;
      series = [{ name: target.name, values: target.values.slice(), cells: target.cells }];
    } else {
      const xName = toJs(opts.x), yVal = opts.y;
      if (xName !== null && !target.cols.includes(xName)) throw err("KeyError", strRepr(String(xName)), keyHint(target.cols, xName, "column"));
      labels = xName !== null ? target.column(xName).values.slice() : target.labels();
      xlabel = xName !== null ? xName : target.base.indexName;
      let ys;
      if (toJs(yVal) !== null) ys = (listItems(yVal) || [yVal]).map(toJs);
      else ys = target.cols.filter((c) => c !== xName && isNumericDtype(target.base.dtypes[c]));
      for (const y of ys) if (!target.cols.includes(y)) throw err("KeyError", strRepr(String(y)), keyHint(target.cols, y, "column"));
      ys.forEach((y) => { if (!isNumericDtype(target.base.dtypes[y])) throw noNumbers(`'${y}'`); });
      if (!ys.length) throw noNumbers("this DataFrame");
      series = ys.map((y) => { const s = target.column(y); return { name: y, values: s.values.slice(), cells: s.cells }; });
      if (xName !== null) {
        const xc = target.column(xName).cells;
        series = series.map((sr) => ({ ...sr, cells: sr.cells.map((c, i) => unionCells([c, xc[i]])) }));
      }
    }
    if (kind === "pie" && series.length > 1) throw err("ValueError", "pie requires either y column or 'subplots=True'", 'Pick one column for a pie chart, e.g. y="shoots".');
    const title = toJs(opts.title);
    let ylabel = toJs(opts.ylabel);
    if (kind === "pie" && ylabel === null) ylabel = series[0].name;
    return new Plot({ kind, labels, series, xlabel: toJs(opts.xlabel) ?? xlabel, ylabel, title });
  }

  function plotRepr(p) {
    const c = p.chart;
    if (c.kind === "pie") return c.ylabel ? `<Axes: ylabel='${plainStr(c.ylabel)}'>` : "<Axes: >";
    if (c.kind === "barh") return c.xlabel ? `<Axes: ylabel='${plainStr(c.xlabel)}'>` : "<Axes: >";
    return c.xlabel ? `<Axes: xlabel='${plainStr(c.xlabel)}'>` : "<Axes: >";
  }

  // ---------------------------------------------------------------- evaluator
  function evaluate(node, ctx) {
    switch (node.type) {
      case "num": return new Scalar(node.v, node.isFloat ? "float64" : (Number.isInteger(node.v) ? "int64" : "float64"));
      case "str": return new Scalar(node.v, "object");
      case "const": return new Scalar(node.v);
      case "paren": return evaluate(node.expr, ctx);
      case "name": {
        if (node.v in ctx.env) return ctx.env[node.v];
        const known = Object.keys(ctx.env).concat(Object.keys(Object.getPrototypeOf(ctx.env) || {}));
        const close = known.find((k) => levenshtein(k, node.v) <= 2);
        let hint = close ? `Did you mean '${close}'?` : null;
        if (ctx.queryMode) hint = `Inside .query(...) you can use column names directly. ${hint || ""}`;
        else if (node.v === "read_csv") hint = "read_csv lives inside pandas, which was imported as pd: write pd.read_csv(...)";
        else if (node.v === "pandas") hint = "pandas was imported with a nickname: use pd";
        else if (node.v === "grove") hint = "There's no grove yet: you need to load it from the file with pd.read_csv(...)";
        else if (ctx.columns && ctx.columns.includes(node.v)) hint = `'${node.v}' is a column — put it in quotes: grove["${node.v}"]`;
        throw err("NameError", `name '${node.v}' is not defined`, hint);
      }
      case "list": return PyList(node.items.map((i) => evaluate(i, ctx)));
      case "tuple": return PyTuple(node.items.map((i) => evaluate(i, ctx)));
      case "slice": return PySlice(
        node.lower ? evaluate(node.lower, ctx) : null,
        node.upper ? evaluate(node.upper, ctx) : null,
        node.step ? evaluate(node.step, ctx) : null);
      case "attr": return getattr(evaluate(node.obj, ctx), node.name, ctx);
      case "subscript": {
        const obj = evaluate(node.obj, ctx);
        const key = evaluate(node.key, ctx);
        return getitem(obj, key);
      }
      case "call": {
        const fn = evaluate(node.fn, ctx);
        const args = node.args.map((a) => evaluate(a, ctx));
        const kwargs = {};
        for (const k of Object.keys(node.kwargs)) kwargs[k] = evaluate(node.kwargs[k], ctx);
        if (fn instanceof BoundMethod) return fn.fn(fn.self, args, kwargs, ctx);
        if (fn instanceof Builtin) return fn.fn(args, kwargs, ctx);
        if (fn instanceof PlotAccessor) return makePlot(fn.target, args, kwargs, null);
        if (fn instanceof GroupBy) throw err("TypeError", `'${typeName(fn)}' object is not callable`);
        if (fn instanceof Indexer) throw err("TypeError", `'${typeName(fn)}' object is not callable`, `.${fn.kind} uses square brackets, not parentheses: .${fn.kind}[...]`);
        if (fn instanceof DataFrame || fn instanceof Series) throw err("TypeError", `'${typeName(fn)}' object is not callable`, "Use square brackets [ ] to select from a DataFrame or Series.");
        throw err("TypeError", `'${typeName(fn)}' object is not callable`);
      }
      case "unary": {
        const v = evaluate(node.operand, ctx);
        if (node.op === "~") {
          if (v instanceof Series) {
            if (v.dtype !== "bool") throw err("TypeError", "bad operand type for unary ~", "`~` flips True/False conditions, so use it on a condition, like ~grove[\"sunny\"].");
            return new Series(v.values.map((x) => !x), v.labels.slice(), v.name, v.cells.map((c) => c.slice()), "bool", v.indexName);
          }
          if (v instanceof Scalar && typeof v.v === "boolean") return new Scalar(~Number(v.v), "int64");
          if (v instanceof Scalar && Number.isInteger(v.v)) return new Scalar(~v.v, "int64");
          throw err("TypeError", `bad operand type for unary ~: '${typeName(v)}'`);
        }
        const sign = node.op === "-" ? -1 : 1;
        if (v instanceof Series) return new Series(v.values.map((x) => sign * num(x)), v.labels.slice(), v.name, v.cells, v.dtype === "bool" ? "int64" : v.dtype, v.indexName);
        if (v instanceof Scalar) return new Scalar(sign * num(v.v), v.dtype === "bool" ? "int64" : v.dtype, v.cells);
        throw err("TypeError", `bad operand type for unary ${node.op}: '${typeName(v)}'`);
      }
      case "not": {
        const v = evaluate(node.operand, ctx);
        if (ctx.queryMode && v instanceof Series) return evaluate({ type: "unary", op: "~", operand: { type: "_value", v } }, ctx);
        return new Scalar(!truthy(v), "bool");
      }
      case "_value": return node.v;
      case "boolop": {
        const l = evaluate(node.left, ctx);
        if (ctx.queryMode && l instanceof Series) {
          const r = evaluate(node.right, ctx);
          return binop(node.op === "and" ? "&" : "|", l, r);
        }
        if (l instanceof Series || l instanceof DataFrame) {
          throw err("ValueError",
            `The truth value of a ${typeName(l)} is ambiguous. Use a.empty, a.bool(), a.item(), a.any() or a.all().`,
            `pandas can't use Python's \`${node.op}\` on a whole column. Use \`${node.op === "and" ? "&" : "|"}\` instead, with each condition in parentheses: (cond1) ${node.op === "and" ? "&" : "|"} (cond2)`);
        }
        const lt = truthy(l);
        if (node.op === "and") return lt ? evaluate(node.right, ctx) : l;
        return lt ? l : evaluate(node.right, ctx);
      }
      case "compare": {
        const vals = node.operands.map((o) => evaluate(o, ctx));
        if (node.ops.length > 1) {
          // a < b < c  ==  (a < b) and (b < c)
          const parts = node.ops.map((op, i) => compareOne(op, vals[i], vals[i + 1]));
          if (ctx.queryMode) return parts.reduce((acc, p) => binop("&", acc, p));
          if (parts.some((p) => p instanceof Series)) {
            throw err("ValueError",
              "The truth value of a Series is ambiguous. Use a.empty, a.bool(), a.item(), a.any() or a.all().",
              "This often means missing parentheses: `&` and `|` happen *before* comparisons like `>` or `==`. Write (grove[\"a\"] > 1) & (grove[\"b\"] == \"x\").");
          }
          return new Scalar(parts.every((p) => p.v), "bool");
        }
        return compareOne(node.ops[0], vals[0], vals[1]);
      }
      case "bin": {
        const l = evaluate(node.left, ctx);
        const r = evaluate(node.right, ctx);
        return binop(node.op, l, r);
      }
      default:
        throw err("SyntaxError", "unsupported syntax");
    }
  }

  function compareOne(op, a, b) {
    if (op === "in" || op === "not in") {
      const items = listItems(b);
      if (a instanceof Series) throw err("ValueError", "The truth value of a Series is ambiguous.", "To check if values are in a list use .isin([...]).");
      let found;
      if (items) found = items.some((x) => x instanceof Scalar && x.v === toJs(a));
      else if (b instanceof Scalar && typeof b.v === "string") found = b.v.includes(String(toJs(a)));
      else if (b instanceof Series) throw err("TypeError", "`in` on a Series checks the index, not the values", "Use .isin([...]) to check values.");
      else throw err("TypeError", `argument of type '${typeName(b)}' is not iterable`);
      return new Scalar(op === "in" ? found : !found, "bool");
    }
    if (op === "is") return new Scalar(toJs(a) === toJs(b), "bool");
    return binop(op, a, b);
  }

  // ---------------------------------------------------------------- public API
  function makeEnv(tables, files) {
    const env = Object.create(null);
    env.len = new Builtin("len", (a) => {
      if (a.length !== 1) throw err("TypeError", `len() takes exactly one argument (${a.length} given)`);
      const v = a[0];
      if (v instanceof DataFrame) return new Scalar(v.nrows, "int64", unionCells([v.rids.map((r) => ({ r, c: v.cols[0] }))]));
      if (v instanceof Series) return new Scalar(v.length, "int64");
      const items = listItems(v);
      if (items) return new Scalar(items.length, "int64");
      if (v instanceof Scalar && typeof v.v === "string") return new Scalar(v.v.length, "int64");
      throw err("TypeError", `object of type '${typeName(v)}' has no len()`);
    });
    env.print = new Builtin("print", (a) => (a.length === 1 ? a[0] : PyTuple(a)));
    env.round = new Builtin("round", (a) => {
      const v = a[0];
      const d = a[1] ? asInt(a[1], "ndigits") : 0;
      if (v instanceof Series) return SERIES_METHODS.round(v, [new Scalar(d)], {});
      if (!(v instanceof Scalar) || !isNum(v.v)) throw err("TypeError", `type ${typeName(v)} doesn't define __round__ method`);
      const f = 10 ** d;
      return new Scalar(Math.round(v.v * f) / f, a[1] ? "float64" : "int64", v.cells);
    });
    env.sum = new Builtin("sum", (a) => {
      const v = a[0];
      if (v instanceof Series) return reduceSeries(v, "sum");
      const items = listItems(v);
      if (items) return items.reduce((acc, x) => binop("+", acc, x), new Scalar(0));
      throw err("TypeError", `'${typeName(v)}' object is not iterable`);
    });
    env.max = new Builtin("max", (a) => {
      if (a.length === 1 && a[0] instanceof Series) return reduceSeries(a[0], "max");
      const items = a.length === 1 ? listItems(a[0]) : a;
      return items.reduce((best, x) => (cmpValues(x.v, best.v) > 0 ? x : best));
    });
    env.min = new Builtin("min", (a) => {
      if (a.length === 1 && a[0] instanceof Series) return reduceSeries(a[0], "min");
      const items = a.length === 1 ? listItems(a[0]) : a;
      return items.reduce((best, x) => (cmpValues(x.v, best.v) < 0 ? x : best));
    });
    env.pd = { kind: "module", name: "pandas", read_csv: new Builtin("read_csv", (a, k) => readCsv(files || {}, a, k)) };
    for (const [name, df] of Object.entries(tables)) env[name] = df;
    return env;
  }

  function makeTable(spec, { indexed = true } = {}) {
    // spec: {indexName, columns: [names], rows: [[label, v1, v2, ...]]}
    // indexed=false gives what read_csv returns without index_col: rows numbered 0..n-1
    // and the label column kept as an ordinary column.
    const data = {};
    spec.columns.forEach((c, j) => { data[c] = spec.rows.map((r) => r[j + 1]); });
    if (!indexed) {
      data[spec.indexName] = spec.rows.map((r) => r[0]);
      const columns = [spec.indexName, ...spec.columns];
      const base = new Table({ index: spec.rows.map((_, i) => i), indexName: null, columns, data });
      return new DataFrame(base, base.index.map((_, i) => i), columns.slice());
    }
    const base = new Table({ index: spec.rows.map((r) => r[0]), indexName: spec.indexName, columns: spec.columns, data });
    return new DataFrame(base, base.index.map((_, i) => i), spec.columns.slice());
  }

  function readCsv(files, args, kwargs) {
    const { filepath_or_buffer: path, index_col: indexCol } = bindArgs("read_csv", args, kwargs,
      [["filepath_or_buffer", REQUIRED], ["index_col", new Scalar(null)]]);
    const name = asStr(path);
    if (name === null) throw err("TypeError", "read_csv() needs a file name in quotes", 'Try pd.read_csv("grove.csv")');
    const clean = name.replace(/^\.\//, "");
    const spec = files[clean];
    if (!spec) {
      const known = Object.keys(files);
      const close = known.find((k) => levenshtein(k.toLowerCase(), clean.toLowerCase()) <= 3);
      throw err("FileNotFoundError", `[Errno 2] No such file or directory: ${strRepr(name)}`,
        close ? `Did you mean '${close}'?` : known.length ? `The file here is called '${known[0]}'.` : null);
    }
    const ic = toJs(indexCol);
    const allCols = [spec.indexName, ...spec.columns];
    if (ic === null || ic === false) return makeTable(spec, { indexed: false });
    let colName = ic;
    if (typeof ic === "number") {
      if (!Number.isInteger(ic) || ic < 0 || ic >= allCols.length) throw err("IndexError", "list index out of range", `There are ${allCols.length} columns, numbered 0 to ${allCols.length - 1}.`);
      colName = allCols[ic];
    }
    if (typeof colName !== "string" || !allCols.includes(colName)) {
      throw err("ValueError", `Index ${plainStr(ic)} invalid`, keyHint(allCols, String(ic), "column"));
    }
    if (colName === spec.indexName) return makeTable(spec, { indexed: true });
    // index by some other column (allowed, just not what the game usually wants)
    const raw = makeTable(spec, { indexed: false });
    const b = raw.base;
    const data = {};
    const cols = allCols.filter((c) => c !== colName);
    for (const c of cols) data[c] = b.data[c];
    const base = new Table({ index: b.data[colName].slice(), indexName: colName, columns: cols, data });
    return new DataFrame(base, base.index.map((_, i) => i), cols.slice());
  }

  function cleanSource(src) {
    let s = src.trim();
    // allow "lunch = ..." or any "name = ..." prefix
    const m = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*/);
    if (m) s = s.slice(m[0].length);
    return s;
  }

  // Run student code. Returns {ok, value, cells, kind, repr, error}
  function run(src, tables, files) {
    const code = cleanSource(src);
    if (!code) return { ok: false, empty: true };
    try {
      const tree = parse(code);
      const env = makeEnv(tables, files);
      const firstTable = Object.values(tables)[0];
      const value = evaluate(tree, { env, columns: firstTable ? firstTable.cols : [] });
      return { ok: true, value, cells: cellsOf(value), kind: kindOf(value), repr: repr(value) };
    } catch (e) {
      if (e instanceof PyError) return { ok: false, error: e };
      console.error(e);
      return { ok: false, error: err("Error", String(e && e.message ? e.message : e)) };
    }
  }

  function cellsOf(v) {
    if (v instanceof DataFrame) {
      const out = [];
      for (const r of v.rids) for (const c of v.cols) out.push(...cellOf(v.base, r, c));
      return unionCells([out]);
    }
    if (v instanceof Series) return unionCells(v.cells);
    if (v instanceof Scalar) return v.cells.slice();
    if (v instanceof Plot) return unionCells(v.chart.series.flatMap((sr) => sr.cells));
    return [];
  }

  function kindOf(v) {
    if (v instanceof DataFrame) return "DataFrame";
    if (v instanceof Series) return "Series";
    if (v instanceof Scalar) return "scalar";
    if (v instanceof Plot) return "plot";
    if (v instanceof GroupBy) return "GroupBy";
    return "other";
  }

  const api = { run, makeTable, parse, repr, Scalar, Series, DataFrame, GroupBy, Plot, PyError };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PandasLite = api;
})(typeof window !== "undefined" ? window : globalThis);
