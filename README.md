# adapton-ts

TypeScript for named, demand-driven incremental computation. The ES2022
modules have no runtime dependencies and run in browsers and Node.js.

```ts
import { Engine } from "adapton-ts";

const g = new Engine({ history: true });
const x = g.cell("input", 20);
const twice = g.thunk("double", x, () => 2 * g.get(x));
console.log(g.force(twice)); // 40
g.put(x, 21);
console.log(g.force(twice)); // 42
const { events, nodes, edges } = g.history();
```

Each engine owns its graph. Use `getAt(cell, project, label)` to depend on
just the projected value. A thunk's explicit key identifies its code and
all varying captures under the same name. `memo` combines allocation and
force. Use synchronous bodies and immutable inputs. The default comparator
supports primitives, dense arrays and acyclic plain records with enumerable
string keys. For custom values pass `equal` and `show` in the constructor.
Keep handles in their originating graph, use a consistent type per name
and reserve parentheses for names composed with `within`.

History is optional. The engine records six operation counts in timed spans.
There is no graph garbage collector. Keep browser runs bounded and consider
a worker for large experiments. A history snapshot copies all three streams.

## Browser experiments

After `npm ci && npm run build`, serve the dist directory over HTTP.
From a module on the same origin, supply one entry from the upstream
experiments.json file to the experiment module.

```js
import { runExperiment } from "./experiments.js";
const { outputs, history } = runExperiment({
  name: "mergesort-tree", n: 300, seed: 10, k: 2,
  edits: [[0, "remove"], [107, 753]]
});
```

The experiment API supports both merge-sort edit paths. It also supports the balanced chunk sort, the small
type-checking example and the two unsorted list-tree conversions.
Only the test runner uses Node file APIs.

## Verify

```sh
git clone https://github.com/Adapton/adapton-consensus.git ../consensus
git -C ../consensus checkout db1d6eec3a7b597cdb40956d34e5b89cebe279af
npm ci
npm test
python3 tests/check.py ../consensus
```

The adapter passes experiment inputs to the compiled code and selects
TypeScript in the upstream checker in memory. It compares all normalized
histories and all outputs against the standard and from-scratch oracles.

Algorithms adapted from [adapton-ml](https://github.com/Adapton/adapton-ml)
and the [consensus drivers](https://github.com/Adapton/adapton-consensus).
Licensed under Apache-2.0.

## Consensus v4

Version 4 checks five experiments. The two tree-based sorts replace the
original linear-scan merge sort, which remains available for v3. In
`mergesort-tree` and `mergesort-list`, the reduction sorts each leaf
chunk and lazily merges the two streams at each separator. Both modes
apply the same 24 edits. One edits the input tree directly and the other
edits the list that feeds it. The checker compares all 25 outputs per
mode, the full normalized history, span placement and operation counts.

CI follows `consensus-ref`. While that checkout is v3, a second step
checks all five experiments at the pinned v4 revision above.
