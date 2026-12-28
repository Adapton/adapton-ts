import { Engine } from "../dist/index.js";
import { readFileSync, writeFileSync } from "node:fs";

const [plan, output, mode] = process.argv.slice(2);
const g = new Engine({history: true});
const tasks = new Map();

function task([op, ...args]) {
  const force = i => g.force(tasks.get(args[i]));
  const get = x => g.get(g.cellAt(x));
  switch (op) {
    case "leaf": return get(args[0]);
    case "end": return [+args[0]];
    case "first": return [get("published")[0]];
    case "wrap": return force(0);
    case "publish": {
      const xs = force(0);
      g.cell("published", xs);
      return xs;
    }
    case "observe": {
      const xs = force(0);
      force(1);
      return xs;
    }
    case "range": return force(0).filter(x => +args[1] <= x && x < +args[2]);
    case "gate": return get("present")[0] ? force(1).concat(force(2)) : [+args[0]];
    case "join": return force(0).concat(force(1));
    case "merge": return force(0).concat(force(1)).sort((a,b) => a-b);
    default: throw new Error(op);
  }
}

for (const line of readFileSync(plan, "utf8").trim().split("\n")) {
  const [cmd, name, ...args] = line.split(" ");
  if (cmd === "cell") g.cell(name, args.map(Number));
  else if (cmd === "task") tasks.set(name, g.thunk(name, args, () => task(args)));
  else {
    const root = tasks.get(name);
    console.log("OUT", JSON.stringify(g.force(root)));
    if (mode === "on") g.checkpoint(root);
    console.log("COUNTS", JSON.stringify(g.countsV8()));
  }
}
writeFileSync(output, JSON.stringify(g.history()));
