import test from "node:test";
import assert from "node:assert/strict";
import { Engine, structuralEqual } from "@adapton/core";
import { runExperiment } from "@adapton/core/experiments";

for (const history of [true, false]) {
  test("Projected reads and repair, logging " + history, () => {
    const g = new Engine({ history });
    const c = g.cell("input", [2, 0]);
    let reads = 0,
      renders = 0;
    const p = g.thunk("odd", c, () => {
      reads++;
      return Boolean(g.getAt(c, (x) => x[0], "first") % 2);
    });
    const result = g.thunk("view", p, () => {
      renders++;
      return g.force(p) ? "odd" : "even";
    });
    assert.equal(g.force(result), "even");
    g.put(c, [2, 1]);
    assert.equal(g.force(result), "even");
    assert.equal(reads, 1);
    g.put(c, [4, 1]);
    assert.equal(g.force(result), "even");
    assert.deepEqual([reads, renders], [2, 1]);
    g.put(c, [5, 1]);
    assert.equal(g.force(result), "odd");
    assert.deepEqual([reads, renders], [3, 2]);
    assert.equal(g.history().events.length > 0, history);
  });
}
test("Scope restoration and detached history", () => {
  const g = new Engine({ history: true });
  assert.throws(() =>
    g.within("inner", () => {
      throw Error("stop");
    }),
  );
  const c = g.cell("x", 1);
  assert.equal(c.name, "x");
  const snapshot = g.history();
  snapshot.events.length = 0;
  assert.equal(g.history().events.length, 2);
  assert.equal(g.within("nested", () => g.cell("x", 2)).name, "nested(x)");
  assert.equal(g.get(c), 1);
});
test("Cycles fail and undefined is a cacheable value", () => {
  const g = new Engine();
  const t = g.thunk("cycle", null, () => g.force(t));
  assert.throws(() => g.force(t), /Cyclic/);
  let n = 0;
  const u = g.thunk("void", null, () => {
    n++;
  });
  g.force(u);
  g.force(u);
  assert.equal(n, 1);
});
test("Browser experiment API produces JSON histories", () => {
  const { outputs, history } = runExperiment({
    name: "mergesort-tree",
    seed: 10,
    n: 12,
    k: 2,
    edits: [[2, "remove"]],
  });
  assert.deepEqual(
    outputs.map((x) => x.length),
    [12, 11],
  );
  for (const row of outputs)
    assert.deepEqual(
      row,
      [...row].sort((a, b) => a - b),
    );
  assert.ok(
    history.events.some((e) => e.span === "repair" && e.counts?.length === 6),
  );
});

test("Symbol properties participate in repair", () => {
  const g = new Engine();
  const key = Symbol("field");
  const x = g.cell("x", { [key]: 1 });
  const t = g.thunk("read", x, () => g.get(x)[key]);
  assert.equal(g.force(t), 1);
  g.put(x, { [key]: 2 });
  assert.equal(g.force(t), 2);
});

test("An executing thunk cannot replace itself", () => {
  const g = new Engine();
  const t = g.thunk("self", 1, () => g.thunk("self", 2, () => 0));
  assert.throws(() => g.force(t), /active thunk/);
});

test("array equality preserves structural and own-key semantics", () => {
  assert.equal(structuralEqual([NaN, 0], [NaN, -0]), false);
  assert.equal(structuralEqual([[{ x: 1 }]], [[{ x: 1 }]]), true);
  assert.equal(structuralEqual([, 1], [undefined, 1]), false);
  assert.equal(structuralEqual([, 1], [, 2]), false);
  const a = Array(64).fill(1);
  assert.equal(structuralEqual(a, a.with(63, 2)), false);
  const extra = Symbol();
  assert.equal(structuralEqual(a, Object.assign([...a], { [extra]: 1 })), false);
  assert.equal(structuralEqual(a, Object.defineProperty([...a], "x", { value: 1 })), false);
  assert.equal(structuralEqual(Array(2 ** 31), Array(2 ** 31)), true);
});

test("an early primitive mismatch avoids enumerating array keys", () => {
  const values = new Proxy([1, 2, 3], {
    ownKeys() { throw new Error("unexpected enumeration"); },
  });
  assert.equal(structuralEqual(values, [1, 4, 3]), false);
});

test("a quiet sibling retains only its current reader", () => {
  const g = new Engine();
  const x = g.cell("x", 0), y = g.cell("y", 0);
  const sum = g.thunk("sum", [x, y], () => g.get(x) + g.get(y));
  const root = g.thunk("root", sum, () => g.force(sum));
  assert.equal(g.force(root), 0);
  for (let i = 1; i <= 100; i++) {
    g.put(x, i % 2);
    assert.equal(g.force(root), i % 2);
    const readers = [...g.incoming.values()].reduce((n, set) => n + set.size, 0);
    assert.equal(readers, 3);
  }
  g.put(y, 7);
  assert.equal(g.force(root), 7);
});
