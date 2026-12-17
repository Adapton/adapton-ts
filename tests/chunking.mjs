import { Engine, call, structuralEqual } from "../dist/index.js";
import { level, boundary } from "../dist/symbol.js";

function renameStates([terms, edits]) {
  const names = terms.map((_, i) => i + 1);
  return [null, ...edits].map((target, turn) => {
    if (turn) names[target] = names.length + turn;
    return terms.map((s, i) => [
      names[i],
      s === "I" || s === "F" ? s : s.split(".").map((j) => [+j, names[j]]),
    ]);
  });
}

export function historyCase(ex) {
  const g = new Engine({ history: true });
  const scope = ex.kind === "scope";
  const states = scope
    ? ex.states.map((s) => Array.from(s, Number))
    : renameStates(ex.input);
  const current = states[0].slice();
  const symbols = current.map((_, i) => "slot" + i);
  const cells = symbols.map((s) => g.cellAt(call(ex.kind, s + "-value")));
  const init = g.cell(
    call(ex.kind, "init"),
    scope
      ? [
          [0, 0],
          [0, 0, 0, 0],
        ]
      : [0, 0],
  );

  function operand([i, spelling]) {
    const [actual, code] = g.get(cells[i]);
    if (actual !== spelling) throw Error("stale spelling");
    return Number(code >= 100);
  }
  function check(rhs) {
    if (typeof rhs === "string") return rhs === "F" ? 100 : 0;
    return operand(rhs[0]) + operand(rhs[1]);
  }
  function scoped(i, tag) {
    const [[target, ty]] = g.get(i ? cells[i - 1] : init);
    const cost = Number(ty !== 1);
    const env = { 1: [1, 1], 2: [2, 1], 3: [2, 2], 5: [3, 1] }[tag] ?? [
      target,
      ty,
    ];
    const code =
      { 3: 100, 4: cost * 2, 5: cost, 6: target ? (ty - 1) * 100 : 301 }[tag] ??
      0;
    return [env, [tag, tag >= 4 ? target : 0, tag === 4 ? target : 0, code]];
  }
  const starts = symbols.flatMap((s, i) =>
    !i || boundary(s, ex.k) ? [i] : [],
  );
  const ranges = starts.map((a, i) => [a, starts[i + 1] ?? current.length]);
  function install([a, b]) {
    const items = current.slice(a, b);
    return g.thunk(call(ex.kind, symbols[a] + "-step"), items, () => {
      items.forEach((item, j) => {
        const i = a + j;
        if (scope) g.put(cells[i], scoped(i, item));
        else {
          const [spelling, rhs] = item;
          g.put(cells[i], [
            spelling,
            g.memo(symbols[i] + "-check", rhs, () => check(rhs)),
          ]);
        }
      });
      return null;
    });
  }
  function tree(items) {
    if (!items.length) return null;
    const i = items.reduce(
      (best, [s], j) => (level(s) > level(items[best][0]) ? j : best),
      0,
    );
    const [s, body] = items[i];
    const left = tree(items.slice(0, i)),
      right = tree(items.slice(i + 1));
    return g.thunk(call(ex.kind, s + "-node"), [left, body, right], () => {
      if (left) g.force(left);
      g.force(body);
      if (right) g.force(right);
      return null;
    });
  }
  const root = tree(ranges.map((r) => [symbols[r[0]], install(r)]));
  const outputs = states.map((state) => {
    state.forEach((item, i) => {
      if (!structuralEqual(current[i], item)) {
        current[i] = item;
        install(ranges.find(([a, b]) => a <= i && i < b));
      }
    });
    g.force(root);
    g.get(cells.at(-1));
    return cells.flatMap((cell, i) => {
      const [spelling, code] = g.get(cell);
      if (scope) return code;
      const rhs = current[i][1];
      return [
        spelling,
        ...(typeof rhs === "string" ? [0, 0] : rhs.map((x) => x[1])),
        code,
      ];
    });
  });
  return { outputs, history: g.history() };
}

export function gridCase(program) {
  const g = new Engine({ history: true });
  function execute(line) {
    const words = line.split(" ");
    const regs = [];
    let i = 2;
    const read = () => regs[+words[i++]];
    while (i < words.length) {
      const op = words[i++];
      switch (op) {
        case "N":
          regs.push(+words[i++]);
          break;
        case "P":
          regs.push([read(), read()]);
          break;
        case "F":
          regs.push(read()[0]);
          break;
        case "S":
          regs.push(read()[1]);
          break;
        case "C": {
          const a = read(),
            b = read(),
            x = read(),
            y = read();
          regs.push(structuralEqual(a, b) ? x : y);
          break;
        }
        case "A":
          regs.push(read() + read());
          break;
        case "G":
          regs.push(g.get(read()));
          break;
        case "R":
          regs.push(g.cellAt(words[i++]));
          break;
        case "W":
          regs.push(g.cell(words[i++], read()));
          break;
        default:
          throw Error("unknown operation " + op);
      }
    }
    return regs[+words[1]];
  }
  const outputs = [];
  for (const line of program.trim().split("\n")) {
    const [tag, ...ids] = line.split(" ");
    if (tag === "I") execute(line);
    else if (tag === "D") {
      const row = [];
      for (const id of ids) {
        let values = g.force({ kind: "thunk", name: "chunk" + id });
        while (values) {
          row.push(values[0]);
          values = values[1];
        }
      }
      outputs.push(row);
    } else g.thunk("chunk" + tag, line, () => execute(line));
  }
  return { outputs, history: g.history() };
}
