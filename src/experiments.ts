import { Engine, call, type Cell, type Thunk } from "./index.js";
import { boundary, level } from "./symbol.js";
import { typecheck } from "./typecheck.js";

type Entry = [string, number];
type Chunk = Entry[];
type Link = { s: string; xs: Chunk; next: Cell<Link> } | null;
type Stream = { s: string; xs: Chunk; next: Thunk<Stream> } | null;
type Ref = Cell<Tree>;
type Tree = { s: string; xs: Chunk } | { s: string; l: Ref; r: Ref };
type Root = Ref | null;
type Input = { n: number; k: number; seed: number };
type Sort = Input & {
  name: "mergesort";
  sticky_above: number;
  removals: number[];
};
type ListTree = Input & {
  name: "listtree-list" | "listtree-tree" | "mergesort-tree" | "mergesort-list";
  edits: [number, "remove" | number][];
};
export type Typecheck = {
  name: "typecheck";
  shape: "small";
  n: number;
  k: number;
  edits: [number, "new" | "orig" | "same"][];
};
export type Experiment = Sort | ListTree | Typecheck;

export function runExperiment(ex: Experiment) {
  const g = new Engine({ history: true });
  const outputs =
    ex.name === "typecheck"
      ? typecheck(g, ex)
      : ex.name === "mergesort"
        ? sortExperiment(g, ex)
        : listExperiment(g, ex);
  return { outputs, history: g.history() };
}
function input({ n, seed }: Input): Chunk {
  let state = seed;
  return Array.from({ length: n }, (_, i) => {
    state = (Math.imul(state, 48271) >>> 0) % 0x7fffffff;
    return [String(i + 1), state % (n * 137)];
  });
}
function build(g: Engine, items: [string, Chunk][]) {
  return g.within("inputList", () => {
    let tail: Link = null;
    for (let i = items.length - 1; i >= 0; i--) {
      const [s, xs] = items[i];
      tail = { s, xs, next: g.cell<Link>(s, tail) };
    }
    return g.cell<Link>("inputHead", tail);
  });
}
function output(g: Engine, first: Stream): Root {
  const leaf = ({ s, xs }: NonNullable<Stream>) =>
    g.cell<Tree>(s + "-oelement", { s, xs });
  function grow(c: Stream, l: Ref, parent: number): [Ref, Stream] {
    if (!c || level(c.s) > parent) return [l, c];
    const s = c.s,
      h = level(s),
      a = leaf(c);
    const [r, next] = g.memo(s + "-orec1", [c, a, h], () =>
      grow(g.force(c.next), a, h),
    );
    const f = g.cell<Tree>(s + "-obinary", { s, l, r });
    return g.memo(s + "-orec2", [next, f, parent], () => grow(next, f, parent));
  }
  return first && grow(g.force(first.next), leaf(first), Infinity)[0];
}
function values(g: Engine, t: Root, tracked: boolean): number[] {
  if (!t) return [];
  const node = tracked ? g.get(t) : g.peek(t);
  return "xs" in node
    ? node.xs.map((e) => e[1])
    : [...values(g, node.l, tracked), ...values(g, node.r, tracked)];
}

function sorter(g: Engine, k: number) {
  const totals = new Map<string, number>();
  function bump(x: string, n: number) {
    const total = (totals.get(x) ?? 0) + n;
    totals.set(x, total);
    g.poke(g.cellAt<number>(x), total);
  }
  function advance(c: NonNullable<Stream>, i: number): [Stream, number] {
    return i + 1 < c.xs.length ? [c, i + 1] : [g.force(c.next), 0];
  }
  function merge(
    x: Stream,
    i: number,
    y: Stream,
    j: number,
    nil: Thunk<Stream>,
  ): Stream {
    const xs: Chunk = [];
    while (x || y) {
      const left = !y || (x && x.xs[i][1] <= y.xs[j][1]);
      const e = left ? x!.xs[i] : y!.xs[j];
      if (xs.length && boundary(e[0], k)) {
        bump("chunkMerged", xs.length);
        const next = g.thunk(e[0], [x, i, y, j], () => merge(x, i, y, j, nil));
        return { s: xs[0][0], xs, next };
      }
      xs.push(e);
      if (left) [x, i] = advance(x!, i);
      else [y, j] = advance(y!, j);
    }
    if (!xs.length) return null;
    bump("chunkMerged", xs.length);
    return { s: xs[0][0], xs, next: nil };
  }
  function sortLeaf(s: string, xs: Chunk, nil: Thunk<Stream>): Stream {
    return g.memo(call("chunkSort", s), [s, xs, nil], () => {
      bump("chunkElements", xs.length);
      bump("chunks", 1);
      return { s, xs: [...xs].sort((a, b) => a[1] - b[1]), next: nil };
    });
  }
  return { merge, sortLeaf };
}

function sortExperiment(g: Engine, ex: Sort) {
  const k = ex.k,
    limit = k + ex.sticky_above;
  const sticky = (s: string) => boundary(s, limit);
  function name(s: string) {
    if (!sticky(s)) return s;
    for (let i = 1; ; i++) {
      const x = call(s, String(i));
      if (!sticky(x)) return x;
    }
  }
  g.cell("levelTree(stickyLevel)", limit * 262144);
  const chunks: [string, Chunk][] = [];
  let current: Chunk = [];
  for (const [s, v] of input(ex)) {
    if (sticky(s)) chunks.push([s, []]);
    const x = name(s);
    if (!current.length || sticky(s) || boundary(x, k)) {
      current = [];
      chunks.push([x, current]);
    }
    current.push([x, v]);
  }
  const head = build(g, chunks);
  const { merge, sortLeaf } = sorter(g, k);
  function balanced(c: Link, n: number, nil: Thunk<Stream>): Stream {
    if (!c) return null;
    if (n <= 1) {
      return c.xs.length ? sortLeaf(c.s, c.xs, nil) : null;
    }
    const lo = Math.max(1, Math.floor(n / 3));
    let best = 0,
      right = c,
      cursor = c.next;
    for (let i = 1; i <= n - lo; i++) {
      const z = g.get(cursor)!;
      if (i >= lo && (!best || level(z.s) >= level(right.s))) {
        best = i;
        right = z;
      }
      cursor = z.next;
    }
    const s = right.s;
    const a = g.memo(call(s, "CL"), [c, best], () => balanced(c, best, nil));
    const b = g.memo(call(s, "CR"), [right, n, best], () =>
      balanced(right, n - best, nil),
    );
    return g.within(call("cmerge", s), () => merge(a, 0, b, 0, nil));
  }
  const sorted = g.within("mergeSort", () => {
    const nil = g.thunk<Stream>("(nilChunks)", null, () => null);
    return g.thunk("balancedChunkResult", [head, k, nil], () => {
      const start = g.get(head);
      let n = 0;
      for (let c = start; c; c = g.get(c.next)) n++;
      return balanced(start, n, nil);
    });
  });
  const out = g.thunk("OutTree", sorted, () =>
    g.within("outputTree", () => output(g, g.force(sorted))),
  );
  const observe = () => values(g, g.force(out), true);
  const replace = (c: Cell<Link>, xs: Chunk) => g.put(c, { ...g.get(c)!, xs });
  const drop = (c: Cell<Link>) => g.put(c, g.get(g.get(c)!.next));
  function remove(target: string) {
    let c = head,
      prev: Cell<Link> | undefined;
    for (;;) {
      const { s, xs, next } = g.get(c)!;
      if (s === target) {
        const rest = xs.slice(1);
        if (prev && !sticky(g.get(prev)!.s)) {
          replace(prev, g.get(prev)!.xs.concat(rest));
          drop(c);
        } else if (!rest.length) drop(c);
        else g.put(c, { s: rest[0][0], xs: rest, next });
        return;
      }
      if (xs.some((e) => e[0] === target)) {
        replace(
          c,
          xs.filter((e) => e[0] !== target),
        );
        return;
      }
      prev = c;
      c = g.get(c)!.next;
    }
  }
  const rows = [observe()];
  for (const p of ex.removals) {
    remove(name(String(p + 1)));
    rows.push(observe());
  }
  return rows;
}

function listExperiment(g: Engine, ex: ListTree) {
  const { k, n } = ex;
  const sorting = ex.name.startsWith("mergesort-");
  const { merge, sortLeaf } = sorter(g, k);
  const head = build(
    g,
    input(ex).map((e) => [e[0], [e]]),
  );
  const nil = g.thunk<Stream>("(nilChunks)", null, () => null);
  const leaf = (s: string, xs: Chunk) => g.cell<Tree>(s + "-leaf", { s, xs });
  function chunk(x: NonNullable<Link>): [Ref, Cell<Link>] {
    const xs = [...x.xs];
    let c = x.next;
    for (;;) {
      const y = g.get(c);
      if (!y || boundary(y.s, k)) return [leaf(x.s, xs), c];
      xs.push(...y.xs);
      c = y.next;
    }
  }
  function grow(
    c: Cell<Link>,
    l: Ref,
    parent: number,
    end: Cell<Link>,
  ): [Ref, Cell<Link>] {
    const x = g.get(c);
    if (!x) return [l, end];
    const s = x.s,
      h = level(s);
    if (h > parent) return [l, c];
    const [a, rest] = chunk(x);
    const [r, next] = g.memo(s + "-rec1", [rest, a, h, end], () =>
      grow(rest, a, h, end),
    );
    const f = g.cell<Tree>(s + "-binary", { s, l, r });
    return g.memo(s + "-rec2", [next, f, parent, end], () =>
      grow(next, f, parent, end),
    );
  }
  const tree = g.thunk<Root>("InTree", [k, head], () =>
    g.within("inputTree", () => {
      const x = g.get(head);
      if (!x) return null;
      const end = g.cell<Link>("(nilList)", null);
      const [l, c] = chunk(x);
      return grow(c, l, Infinity, end)[0];
    }),
  );
  const root = g.timed("inputTree", () => {
    const t = g.force(tree);
    return ex.name.endsWith("-tree") ? g.cell<Root>("treeRoot", t) : undefined;
  });
  function append(a: Stream, b: Stream): Stream {
    if (!a) return b;
    return {
      ...a,
      next: g.thunk(a.s, [a, b], () => append(g.force(a.next), b)),
    };
  }
  function reduce(t: Ref): Stream {
    const node = g.get(t);
    if ("xs" in node)
      return sorting ? sortLeaf(node.s, node.xs, nil) : { ...node, next: nil };
    return g.memo(node.s, node, () => {
      const a = reduce(node.l),
        b = reduce(node.r);
      if (sorting)
        return g.within(call("cmerge", node.s), () => merge(a, 0, b, 0, nil));
      return g.within(call("append", node.s), () => append(a, b));
    });
  }
  const out = g.thunk("OutTree", [tree, root], () =>
    g.within("outputTree", () => {
      const t = root ? g.get(root) : g.force(tree);
      return output(g, t && reduce(t));
    }),
  );
  function first(t: Ref): Chunk {
    const a = g.get(t);
    return "xs" in a ? a.xs : first(a.l);
  }
  function join(l: Ref, r: Ref, tail: Chunk): Ref {
    const a = g.get(l),
      b = g.get(r);
    if ("xs" in a && "xs" in b) {
      g.put(l, { s: a.s, xs: a.xs.concat(tail) });
      return l;
    }
    if ("r" in a && ("xs" in b || level(a.s) >= level(b.s))) {
      g.put(l, { ...a, r: join(a.r, r, tail) });
      return l;
    }
    if ("l" in b) {
      g.put(r, { ...b, l: join(l, b.l, tail) });
      return r;
    }
    throw new Error("Invalid join");
  }
  function editTree(p: number, v: number | "remove") {
    const target = String(p + 1);
    type Step = { t: Ref; node: Extract<Tree, { l: Ref }>; left: boolean };
    const path: Step[] = [];
    function replace(sub: Root) {
      const step = path.at(-1);
      if (!step) g.put(root!, sub);
      else g.put(step.t, { ...step.node, [step.left ? "l" : "r"]: sub! });
    }
    let t = g.get(root!)!;
    for (;;) {
      const node = g.get(t),
        s = node.s;
      if ("xs" in node) {
        const xs = node.xs;
        if (v !== "remove")
          g.put(t, {
            s,
            xs: xs.map<Entry>((e) => (e[0] === target ? [target, v] : e)),
          });
        else if (s !== target)
          g.put(t, { s, xs: xs.filter((e) => e[0] !== target) });
        else if (xs.length > 1)
          replace(g.within("inputTree", () => leaf(xs[1][0], xs.slice(1))));
        else replace(path.pop()?.node.r ?? null);
        return;
      }
      if (v === "remove" && s === target) {
        replace(join(node.l, node.r, first(node.r).slice(1)));
        return;
      }
      const left = p + 1 < Number(s);
      path.push({ t, node, left });
      t = left ? node.l : node.r;
    }
  }
  const observe = (label: string) =>
    values(
      g,
      g.timed(label, () => g.force(out)),
      false,
    );
  const rows = [observe("outputTree")];
  const prev = Array.from({ length: n }, (_, i) => i - 1),
    next = prev.map((i) => i + 2);
  const cursor = (i: number) =>
    i < 0 ? head : g.cellAt<Link>(call("inputList", String(i + 1)));
  for (const [p, v] of ex.edits) {
    g.timed("edit", () => {
      if (root) editTree(p, v);
      else
        g.put<Link>(
          cursor(prev[p]),
          v === "remove"
            ? g.get(cursor(p))
            : { s: String(p + 1), xs: [[String(p + 1), v]], next: cursor(p) },
        );
    });
    rows.push(observe("repair"));
    if (v === "remove") {
      if (prev[p] >= 0) next[prev[p]] = next[p];
      if (next[p] < n) prev[next[p]] = prev[p];
    }
  }
  return rows;
}
