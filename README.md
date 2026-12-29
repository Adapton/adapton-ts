# adapton-ts

[Run the type checker and explore the experiment drivers](EXAMPLES.md)

TypeScript for named, demand-driven incremental computation. The ES2022
modules have no runtime dependencies and run in browsers and Node.js.

Version 0.2.0 supports [Adapton consensus v9](https://github.com/Adapton/adapton-consensus/tree/v9), including Standing Demand.

```sh
npm install @adapton/core@0.2.0
```

```ts
import { Engine } from "@adapton/core";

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

## Install from source

Build the source with Node.js 22 and install its tarball in your project.

```sh
git clone --depth 1 https://github.com/Adapton/adapton-ts.git adapton-ts
(cd adapton-ts && npm ci && npm pack)
npm install ./adapton-ts/adapton-core-*.tgz
```

## Crossover plots

For 32,768 values and 16 edits, the DCG produced **full output** in
26.48 ms versus 136.69 ms for repeated sorting (5.16× speedup).
Requesting just the first 256 took 6.48 ms.
[Report 013](https://adapton.github.io/adapton-reports/013/#cumulative)
compares the original and revised merge strategies in a separate run.

Each point includes the initial demand and all subsequent edits and demands.
The dashed orange line sorts the whole input from scratch each time.
Solid blue lines use the demanded computation graph (DCG). Lines connect
measured medians. The vertical scale varies by panel.

| 4,096 values | 8,192 values |
|---|---|
| ![4,096 values](https://raw.githubusercontent.com/Adapton/adapton-ts/v0.2.0/bench/4096.svg) | ![8,192 values](https://raw.githubusercontent.com/Adapton/adapton-ts/v0.2.0/bench/8192.svg) |
| **16,384 values** | **32,768 values** |
| ![16,384 values](https://raw.githubusercontent.com/Adapton/adapton-ts/v0.2.0/bench/16384.svg) | ![32,768 values](https://raw.githubusercontent.com/Adapton/adapton-ts/v0.2.0/bench/32768.svg) |

The first three result columns give the earliest **measured edit count**
at which the median DCG time beats a full sort and stays ahead at every
later sample. Zero includes the initial build. A dash means no sustained
crossover through edit 16. The last four columns are total milliseconds at edit 16.

| Values | First 256 | First 10% | All | Sort ms | 256 ms | 10% ms | All ms |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 4,096 | 0 | 0 | 0 | 13.71 | 1.42 | 2.38 | 3.01 |
| 8,192 | 0 | 1 | 0 | 33.97 | 3.03 | 2.85 | 5.45 |
| 16,384 | 0 | 0 | 0 | 82.95 | 3.29 | 7.79 | 11.95 |
| 32,768 | 0 | 0 | 1 | 136.69 | 6.48 | 9.59 | 26.48 |

This [benchmark](https://github.com/Adapton/adapton-ts/tree/v0.2.0/bench/) uses a balanced merge tree with 256-value leaves.
It follows the [Rust crossover plots](https://github.com/Adapton/adapton-rs#crossover-plots)
in presentation. The fixed blocks and point replacements differ from report 94
and the shared consensus experiments. Prefix comparisons combine reduced demand
and reuse. Only the full-output comparison asks both strategies for the same result.

<details>
<summary>Method, raw timings and reproduction</summary>

Each leaf sorts its block. Each internal thunk preallocates an array
of the smaller of the requested length and the combined child lengths.
It fills the array from left to right, choosing the smaller next value
from the two sorted children.
Each edit replaces one block with a copy whose first value is
a new minimum. This changes every requested prefix. The baseline uses
`Array.sort` with numeric comparison. Both start with prepared blocks and edits.
Timing includes applying edits and retaining each output, excludes input
generation and verification, and uses history off. Every prefix was checked
element for element against the corresponding fresh sort after timing.

For each size, [the runner](https://github.com/Adapton/adapton-ts/blob/v0.2.0/bench/run.py) discards one warm-up round and measures
five seeds (11–15), rotating strategy order and shuffling checkpoints.
Each checkpoint starts a fresh graph. Input values follow the Park–Miller
recurrence (multiplier 48271). Edit i, starting at zero, writes −i−1 to
block (11 + 37i) modulo the block count. The 10% demand rounds down.
[Raw nanoseconds](https://github.com/Adapton/adapton-ts/blob/v0.2.0/bench/samples.csv) include runtime and GC noise.

Measured on a shared Linux Xeon Platinum 8573C host with Node 24.24.0.
Use these results for comparisons within this port. Near ties can change
across runs. From the repository root, with Python 3.12 available, run

```sh
npm ci
npm run build
python3 bench/run.py node bench/main.mjs
python3 bench/plot.py
```

The plot script regenerates the SVGs and prints the replacement table rows.
</details>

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

CI uses [`consensus-ref`](https://github.com/Adapton/adapton-ts/blob/v0.2.0/consensus-ref) to select the [adapton-consensus](https://github.com/Adapton/adapton-consensus) checkout.
Run the shared experiments with that checkout to reproduce the check. The checker compares
outputs with fresh computations and normalized DCG histories with the standard.
Timing and crossover points are measured separately.

This port is a **Secondary** member. Once the Core implementations agree on a change,
Secondary ports can advance independently by updating their reference and rerunning the checks.
See the [adoption process](https://github.com/Adapton/adapton-consensus/blob/main/WORKFLOW.md) and [member status](https://github.com/Adapton/adapton-consensus/blob/main/members.json).

```sh
git clone https://github.com/Adapton/adapton-consensus.git ../consensus
git -C ../consensus checkout "$(cat consensus-ref)"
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


## Standing Demand (v9)

Create a group with `engine.standingGroup()`. Use `group.observe(root)`, `handle.value()`, `group.stabilize()` and `handle.release()`. Read `engine.countsV8()` or capture `engine.checkpoint(root)` after an outer force. Observe forces a root before registering it. Stabilization forces live registrations in order, including duplicates. Release affects just one registration. Discard a failed session. Keep published values immutable for settled comparisons.

Run `python3 tests/standing.py ../consensus` after the normal build with the consensus checkout at v9. The driver checks the six v8 count windows and both v9 observer scripts against ordinary demands.

For timing without counters, use `{counts: false}` with history disabled. Run `python3 tests/v8.py ../consensus` for the settled fixtures and `python3 tests/mixed.py ../consensus` for ordered failures and the shared Problems panel. The mixed checker uses a flat context with one input cell per definition. It checks both programs against fresh answers, and compares histories and counts with ordinary demand on the same graph.
