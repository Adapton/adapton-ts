/** An explicit graph per Engine. Handles identify names across versions. */
declare const valueType: unique symbol;
export type Cell<T> = {
  readonly kind: "cell";
  readonly name: string;
  readonly [valueType]: (x: T) => T;
};
export type Thunk<T> = {
  readonly kind: "thunk";
  readonly name: string;
  readonly [valueType]: (x: T) => T;
};
export type NodeId = readonly [string, "Now", number];
export type Counts = [number, number, number, number, number, number];
type Event = {
  metaTime: number;
  type: string;
  nodeId?: NodeId;
  edgeId?: number;
  cacheMiss?: boolean;
  cacheHit?: number;
  span?: string;
  counts?: Counts;
  outcome?: string;
};
type Snapshot =
  | { type: "nonThunk"; value: string }
  | {
      type: "thunk";
      body: string;
      space: string;
      trace: number[];
      result: [number, string] | null;
    };
type EdgeSnapshot = {
  source: NodeId;
  target: NodeId;
  status: "aligned" | "signaled";
  metaTimes: number | [number, number];
  action: { type: string; value?: string; thunk?: string; projection?: string };
};
type Sample = { id: NodeId; ready: boolean; value: unknown };
export interface Checkpoint {
  eventCount: number;
  previousEventCount: number | null;
  root: NodeId;
  comparisons: { before: NodeId | null; after: NodeId; kind: string; relation: string }[];
}

export interface History {
  checkpoints?: Checkpoint[];
  events: Event[];
  nodes: { metaTime: number; nodeId: NodeId; node: Snapshot }[];
  edges: { metaTime: number; edgeId: number; edge: EdgeSnapshot }[];
}
export interface Options {
  history?: boolean;
  counts?: boolean;
  equal?: (a: unknown, b: unknown) => boolean;
  show?: (x: unknown) => string;
}
type Node = {
  id: NodeId;
  key: unknown;
  scope: string;
  body?: () => unknown;
  result?: { time: number; value: unknown };
  trace: Edge[];
};
type Edge = {
  id: number;
  source: NodeId;
  target: NodeId;
  dirty: boolean;
  kind: "put" | "get" | "forceBegin" | "force";
  seen: unknown;
  project?: (v: unknown) => unknown;
  label?: string;
  start: number;
  end: number;
};
const id = (x: string, m: number): NodeId => [x, "Now", m];
const top = id("Here", 0);
export const call = (scope: string, name: string) =>
  scope ? scope + "(" + name + ")" : name;

/** Structural equality for immutable arrays and plain records. Other objects
 * use identity. Pass a domain-specific comparator for custom value types. */
export function structuralEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const proto = Object.getPrototypeOf(a);
  if (proto !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    // Reject early differences before ownKeys allocates every index string.
    // Bound the scan for sparse arrays. Leave distinct objects to the full
    // comparison below so nested arrays are never traversed twice.
    for (let i = 0; i < Math.min(a.length, 32); i++) {
      const present = Object.hasOwn(a, i);
      if (present !== Object.hasOwn(b, i)) return false;
      if (!present) break;
      const x = a[i], y = b[i];
      if (Object.is(x, y)) continue;
      if (!x || !y || typeof x !== "object" || typeof y !== "object") return false;
      break;
    }
  } else if (proto !== Object.prototype && proto !== null) return false;
  const keys = Reflect.ownKeys(a);
  return (
    keys.length === Reflect.ownKeys(b).length &&
    keys.every(
      (k) =>
        Object.hasOwn(b, k) &&
        structuralEqual(Reflect.get(a, k), Reflect.get(b, k)),
    )
  );
}

export class Engine {
  private readonly nodes = new Map<string, Node>();
  private readonly incoming = new Map<string, Set<Edge>>();
  private readonly frames: Node[] = [];
  private readonly log: History = { events: [], nodes: [], edges: [] };
  private readonly counting: boolean;
  private readonly logging: boolean;
  private readonly equal: (a: unknown, b: unknown) => boolean;
  private readonly show: (x: unknown) => string;
  private readonly repairStats = [0, 0, 0, 0];
  countsV8(): number[] { return [...this.totals, ...this.repairStats]; }
  resetStats(): void { this.totals.fill(0); this.repairStats.fill(0); }

  private readonly totals: Counts = [0, 0, 0, 0, 0, 0];
  private scope = "";
  private time = 0;
  private serial = 1000;

  constructor(options: Options = {}) {
    this.logging = options.history ?? false;
    this.counting = this.logging || (options.counts ?? true);
    this.equal = options.equal ?? structuralEqual;
    this.show =
      options.show ??
      ((x) =>
        JSON.stringify(x, (_, v) =>
          typeof v === "bigint" ? String(v) + "n" : v,
        ) ?? String(x));
  }

  /** A detached JSON-compatible snapshot, suitable for a browser viewer. */
  history(): History {
    return JSON.parse(JSON.stringify(this.log));
  }
  counts(): Counts {
    return [...this.totals];
  }
  within<T>(name: string, run: () => T): T {
    const old = this.scope;
    this.scope = call(old, name);
    try {
      return run();
    } finally {
      this.scope = old;
    }
  }
  timed<T>(span: string, run: () => T): T {
    const start = this.counts();
    this.event("timeBegin", { span });
    const result = run();
    this.event("timeEnd", {
      span,
      counts: this.totals.map((x, i) => x - start[i]) as Counts,
    });
    return result;
  }
  cellAt<T>(name: string): Cell<T> {
    return { kind: "cell", name } as Cell<T>;
  }
  cell<T>(name: string, value: T): Cell<T> {
    const c = this.cellAt<T>(call(this.scope, name));
    this.put(c, value);
    return c;
  }
  put<T>(c: Cell<T>, value: T): void {
    this.allocate(c.name, value);
  }
  /** Instrumentation write with no allocation edge. */
  poke<T>(c: Cell<T>, value: T): void {
    this.allocate(c.name, value, undefined, true);
  }
  peek<T>(c: Cell<T>): T {
    const n = this.lookup(c.name);
    if (n.body) throw new TypeError("Expected cell " + c.name);
    return n.key as T;
  }
  get<T>(c: Cell<T>): T {
    return this.getAt(c, (x) => x);
  }
  getAt<T, U>(c: Cell<T>, project: (x: T) => U, label?: string): U {
    const t = ++this.time;
    const value = project(this.peek(c));
    if (this.tracking()) {
      const edge = this.link(
        id(c.name, t),
        "get",
        value,
        project as (v: unknown) => U,
        label,
      );
      this.event("addEdge", { edgeId: edge.id });
    }
    if (this.counting) this.totals[1]++;
    return value;
  }
  /** A key identifies the body and all varying captures under this name. */
  thunk<T>(name: string, key: unknown, body: () => T): Thunk<T> {
    const x = call(this.scope, name);
    this.allocate(x, key, body);
    return { kind: "thunk", name: x } as Thunk<T>;
  }
  memo<T>(name: string, key: unknown, body: () => T): T {
    return this.force(this.thunk(name, key, body));
  }
  force<T>(t: Thunk<T>): T {
    const result = this.demand(this.lookup(t.name));
    if (this.counting) this.totals[2]++;
    if (this.logging && !this.frames.length) this.pending = t.name;
    return result as T;
  }

  private lookup(x: string): Node {
    const n = this.nodes.get(x);
    if (!n) throw new Error("Unknown graph name " + x);
    return n;
  }
  private tracking() {
    return this.logging || this.frames.length > 0;
  }
  private event(type: string, fields: Omit<Event, "type" | "metaTime">) {
    if (this.logging)
      this.log.events.push({ metaTime: this.time, type, ...fields });
  }
  private logNode(n: Node) {
    if (!this.logging) return;
    const node: Snapshot = n.body
      ? {
          type: "thunk",
          body: this.show(n.key),
          space: n.scope || "Here",
          trace: n.trace.map((e) => e.id),
          result: n.result ? [n.result.time, this.show(n.result.value)] : null,
        }
      : { type: "nonThunk", value: this.show(n.key) };
    this.log.nodes.push({ metaTime: this.time, nodeId: n.id, node });
  }
  private logEdge(e: Edge) {
    if (!this.logging) return;
    const action: EdgeSnapshot["action"] = { type: e.kind };
    if (e.kind.startsWith("force")) action.thunk = e.target[0];
    if (e.kind !== "forceBegin") action.value = this.show(e.seen);
    if (e.label) action.projection = e.label;
    this.log.edges.push({
      metaTime: this.time,
      edgeId: e.id,
      edge: {
        source: e.source,
        target: e.target,
        action,
        status: e.dirty ? "signaled" : "aligned",
        metaTimes: e.start === e.end ? e.start : [e.start, e.end],
      },
    });
  }
  private link(
    target: NodeId,
    kind: Edge["kind"],
    seen: unknown,
    project?: Edge["project"],
    label?: string,
  ): Edge {
    const f = this.frames.at(-1);
    const e: Edge = {
      id: ++this.serial,
      source: f?.id ?? top,
      target,
      kind,
      seen,
      project,
      label,
      start: this.time,
      end: this.time,
      dirty: false,
    };
    if (this.tracking()) {
      f?.trace.push(e);
      let readers = this.incoming.get(target[0]);
      if (!readers) this.incoming.set(target[0], (readers = new Set()));
      readers.add(e);
      this.logEdge(e);
    }
    return e;
  }
  private unlink(n: Node) {
    for (const e of n.trace) {
      this.incoming.get(e.target[0])?.delete(e);
      this.event("removeEdge", { edgeId: e.id });
    }
    n.trace = [];
  }
  private mark(e: Edge, dirty: boolean) {
    if (this.counting && e.source !== top) {
      const i = dirty ? 0 : 1;
      this.repairStats[i] = this.repairStats[i]! + 1;
    }
    e.dirty = dirty;
    this.event(dirty ? "edgeSignaled" : "edgeAligned", { edgeId: e.id });
    this.logEdge(e);
  }
  private holds(e: Edge, n: Node) {
    if (e.kind === "put") return this.equal(e.seen, n.key);
    return e.kind === "get" && !n.body && this.equal(e.seen, e.project!(n.key));
  }
  private signal(n: Node) {
    const work: string[] = [];
    let started = false;
    const visit = (name: string, direct: boolean) => {
      for (const e of this.incoming.get(name) ?? []) {
        if (e.kind === "put" && e.source === top) continue;
        if (!started) {
          this.event("signalingBegin", { nodeId: n.id });
          started = true;
        }
        if (
          e.dirty ||
          (direct ? this.holds(e, n) : !e.kind.startsWith("force"))
        )
          continue;
        this.mark(e, true);
        if (e.source !== top) work.push(e.source[0]);
      }
    };
    visit(n.id[0], true);
    while (work.length) visit(work.pop()!, false);
    if (started) this.event("signalingEnd", { nodeId: n.id });
  }
  private allocate(
    x: string,
    key: unknown,
    body?: () => unknown,
    poke = false,
  ) {
    const t = ++this.time;
    const old = this.nodes.get(x);
    if (old && !!old.body !== !!body)
      throw new TypeError("Conflicting node kinds for " + x);
    const changed = !old || !this.equal(key, old.key);
    const n: Node = changed
      ? { id: id(x, t), key, scope: this.scope, body, trace: [] }
      : old!;
    if (changed) {
      if (old) {
        if (this.frames.includes(old))
          throw new Error("Cannot replace active thunk " + x);
        for (const e of this.incoming.get(x) ?? []) {
          if (
            e.kind === "put" &&
            this.frames.some((f) => f.id === e.source) &&
            !this.holds(e, n)
          )
            throw new Error("Conflicting allocation of " + x);
        }
        if (!this.logging) this.unlink(old);
      }
      this.nodes.set(x, n);
      this.logNode(n);
      this.event(poke ? "pokeNode" : "addNode", { nodeId: n.id });
    }
    if (!poke) {
      if (this.tracking())
        this.event("addEdge", { edgeId: this.link(n.id, "put", key).id });
      if (this.counting) this.totals[0]++;
    }
    if (changed && old) this.signal(n);
  }

  private stale(n: Node) {
    return n.trace.some((e) => e.dirty);
  }
  private repair(n: Node): boolean {
    do {
      for (const e of n.trace) {
        if (!e.dirty) continue;
        if (this.counting) this.repairStats[3] = this.repairStats[3]! + 1;
        const target = this.lookup(e.target[0]);
        // Recursive repair may overwrite this edge's observation.
        const seen = e.seen;
        const ok =
          e.kind === "force"
            ? this.equal(seen, this.demand(target, e)) && !this.stale(target)
            : this.holds(e, target);
        if (!ok) return false;
        this.mark(e, false);
      }
    } while (this.stale(n));
    return true;
  }
  private demand(n: Node, reuse?: Edge): unknown {
    const body = n.body;
    const nodeId = n.id;
    const x = nodeId[0];
    if (!body) throw new TypeError("Expected thunk " + x);
    const t = ++this.time;
    const cached = n.result;
    const e =
      reuse ??
      this.link(id(x, t), cached ? "force" : "forceBegin", cached?.value);
    const edgeId = e.id;
    if (!cached && !reuse) this.event("addEdge", { edgeId });
    this.event(
      "forceBegin",
      cached ? { edgeId, cacheHit: cached.time } : { edgeId, cacheMiss: true },
    );
    if (cached) {
      const stale = this.stale(n);
      if (stale) this.event("repairBegin", { nodeId });
      if (!stale || this.repair(n)) {
        if (this.counting && stale) this.repairStats[2] = this.repairStats[2]! + 1;
        if (stale) this.event("repairEnd", { nodeId, outcome: "aligned" });
        this.event("forceEnd", { edgeId });
        if (this.counting) this.totals[5]++;
        return cached.value;
      }
      this.unlink(n);
      n.id = id(x, ++this.time);
      n.result = undefined;
      this.logNode(n);
      this.event("addNode", { nodeId: n.id });
      this.event("repairEnd", { nodeId, outcome: "reevaluated" });
      if (this.counting) this.totals[4]++;
    } else if (this.counting) this.totals[3]++;
    if (this.frames.includes(n)) throw new Error("Cyclic demand for " + x);
    const start = this.time,
      outer = this.scope;
    this.frames.push(n);
    this.scope = n.scope;
    let value: unknown;
    try {
      value = body();
    } catch (error) {
      this.unlink(n);
      throw error;
    } finally {
      this.frames.pop();
      this.scope = outer;
    }
    n.result = { time: ++this.time, value };
    this.logNode(n);
    this.event("forceEnd", { edgeId });
    e.kind = "force";
    e.seen = value;
    e.start = start;
    e.end = this.time;
    e.dirty = false;
    if (this.stale(n)) this.mark(e, true);
    this.event("updateEdge", { edgeId });
    this.logEdge(e);
    return value;
  }

  private pending: string | undefined;
  private readonly baselines = new Map<string, { end: number; sites: Map<string, Sample> }>();

  checkpoint<T>(root: Thunk<T>): Checkpoint | undefined {
    if (!this.logging) return;
    if (this.frames.length || this.pending !== root.name)
      throw new Error("expected last completed outer force");
    this.pending = undefined;
    const prior = this.baselines.get(root.name);
    const sites = new Map<string, Sample>();
    const comparisons: Checkpoint["comparisons"] = [];
    for (const [name, n] of this.nodes) {
      const old = prior?.sites.get(name);
      const ready = !n.body || !!n.result;
      const value = n.body ? n.result?.value : n.key;
      sites.set(name, { id: n.id, ready, value });
      const relation = !ready ? "unevaluated" : !old ? "new" : !old.ready ?
        "unknown" : this.equal(old.value, value) ? "same" : "changed";
      comparisons.push({ before: old?.id ?? null, after: n.id,
        kind: n.body ? "result" : "cell", relation });
    }
    const eventCount = this.log.events.length;
    const cp = { eventCount, previousEventCount: prior?.end ?? null,
      root: this.lookup(root.name).id, comparisons };
    this.baselines.set(root.name, { end: eventCount, sites });
    (this.log.checkpoints ??= []).push(cp);
    return JSON.parse(JSON.stringify(cp));
  }

  standingGroup() {
    const live = new Set<() => unknown>();
    const engine = this;
    function observe<T>(root: Thunk<T>) {
      const read = () => engine.force(root);
      read();
      live.add(read);
      return {
        release() { live.delete(read); },
        value(): T {
          if (!live.has(read)) throw new Error("released observer");
          return read();
        },
      };
    }
    return { observe, stabilize() { for (const read of live) read(); } };
  }
}
