import { Engine, call, type Cell, type Thunk } from "./index.js";
import { hash, level, boundary } from "./symbol.js";
import type { Typecheck } from "./experiments.js";

type Trie = { l: Root; r: Root } | { bucket: Record<string, number> };
type Root = Cell<Trie>;
type Expr = string | number | [Expr, Expr];
type Step = { x: string; e: Expr; before: Cell<Root> };
type Chunk = { s: string; t: Thunk<void> };

export function typecheck(g: Engine, { n, k, edits }: Typecheck) {
  const depth = Math.ceil(Math.log2(n));
  function empty(path: string): Root {
    if (path.length === depth + 1)
      return g.cell<Trie>(call("ctx", path), { bucket: {} });
    const r = empty(path + "1"),
      l = empty(path + "0");
    return g.cell<Trie>(call("ctx", path), { l, r });
  }
  function insert(root: Root, x: string, ty: number) {
    const h = hash(x);
    function go(c: Root, path: string): Root {
      const node = g.get(c);
      let v: Trie;
      if ("bucket" in node) v = { bucket: { ...node.bucket, [x]: ty } };
      else if ((h >> BigInt(path.length - 1)) & 1n)
        v = { ...node, r: go(node.r, path + "1") };
      else v = { ...node, l: go(node.l, path + "0") };
      return g.cell<Trie>(call("ctx-" + x, path), v);
    }
    return go(root, "/");
  }
  function find(c: Root, x: string) {
    const h = hash(x);
    for (let i = 0; i < depth; i++) {
      const dir = (h >> BigInt(i)) & 1n ? "r" : "l";
      c = g.getAt(
        c,
        (node) => {
          if ("bucket" in node) throw new Error("Expected branch");
          return node[dir];
        },
        dir,
      );
    }
    return g.getAt(
      c,
      (node) => {
        if (!("bucket" in node)) throw new Error("Expected bucket");
        return node.bucket[x] ?? 3;
      },
      "key " + x,
    );
  }
  function infer(root: Root, e: Expr): [number, number] {
    if (typeof e === "number") return [Number.isInteger(e) ? 0 : 1, 0];
    if (typeof e === "string") {
      const t = find(root, e);
      return [t, t === 3 ? 1 : 0];
    }
    const errors = ([t, n]: [number, number]) => n + Number(t === 1 || t === 2);
    return [0, errors(infer(root, e[0])) + errors(infer(root, e[1]))];
  }
  const dest = (x: string) =>
    g.cellAt<Root>(call("defs", "def-" + x + "-value"));
  const errors = (x: string) => g.cellAt<number>(call("errors", x));
  const init = g.cell("defs(init)", empty("/"));
  const steps: Step[] = [];
  for (let i = 0; i < n; i++) {
    const a = "a" + i,
      b = "b" + (i - 1);
    steps.push(
      { x: a, e: i, before: i ? dest(b) : init },
      { x: "b" + i, e: [a, i ? b : 0], before: dest(a) },
    );
  }
  const sym = (i: number) => "def-" + steps[i].x;
  const starts = steps
    .map((_, i) => i)
    .filter((i) => !i || boundary(sym(i), k));
  function make(j: number): Chunk {
    const s = sym(starts[j]);
    const ss = steps.slice(starts[j], starts[j + 1]);
    const t = g.thunk(call("defs", s + "-step"), ss, () => {
      for (const { x, e, before } of ss) {
        const prev = g.get(before);
        const [ty, errs] = g.memo("check-" + x, [prev, e], () =>
          infer(prev, e),
        );
        g.put(errors(x), errs);
        g.put(dest(x), insert(prev, x, ty));
      }
    });
    return { s, t };
  }
  const chunks = starts.map((_, i) => make(i));
  function tree(lo: number, hi: number): Thunk<void> | undefined {
    if (lo >= hi) return;
    let best = lo;
    for (let i = lo + 1; i < hi; i++)
      if (level(chunks[i].s) > level(chunks[best].s)) best = i;
    const { s, t } = chunks[best],
      l = tree(lo, best),
      r = tree(best + 1, hi);
    return g.thunk(call("defs", s + "-node"), [l, t, r], () => {
      if (l) g.force(l);
      g.force(t);
      if (r) g.force(r);
    });
  }
  const root = tree(0, chunks.length)!;
  const last = dest(steps.at(-1)!.x);
  function observe() {
    g.force(root);
    g.get(last);
    const ctx = g.get(last);
    return steps.map(({ x }) => 100 * find(ctx, x) + g.get(errors(x)));
  }
  const rows = [observe()];
  for (const [i, kind] of edits) {
    steps[i * 2] = {
      ...steps[i * 2],
      e: kind === "new" ? 1.5 : kind === "same" ? [i, 1000] : i,
    };
    make(starts.filter((x) => x <= i * 2).length - 1);
    rows.push(observe());
  }
  return rows;
}
