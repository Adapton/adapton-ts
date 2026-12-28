import { Engine } from "../dist/index.js";
import { readFileSync, writeFileSync } from "node:fs";

const [plan, output, mode] = process.argv.slice(2);
const g = new Engine({history: true});
const tasks = new Map();

function task([op, ...args]) {
  const force = i => g.force(tasks.get(args[i]));
  const get = x => g.get(g.cellAt(x));
  switch (op) {
    case "bad":
      if (!get("guard")[0]) throw new Error("root-failure-"+args[0]);
      return [1];
    case "panel": force(0); return get("published");
    case "checker": {
      const codes = [];
      for (let j=0; j<+args[0]; j++) {
        const stack = [];
        for (const t of get("d"+j)) {
          if (t>0) stack.push([Math.floor(codes[t-1]/100),0]);
          else if (t>=-2) stack.push([-t-1,0]);
          else {
            const [b,eb] = stack.pop(), [a,ea] = stack.pop();
            if (t===-5) {
              const [c,ec] = stack.pop();
              stack.push([a, ea+eb+ec+(c!==2)+(a!==b)]);
            } else stack.push([t===-4 ? 2 : 0, ea+eb+(a!==0)+(b!==0)]);
          }
        }
        const [[ty,errs]] = stack;
        codes.push(100*ty+errs);
      }
      return codes;
    }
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

const group = g.standingGroup();
let handle;
for (const line of readFileSync(plan, "utf8").trim().split("\n")) {
  const [cmd, name, ...args] = line.split(" ");
  if (cmd === "cell") g.cell(name, args.map(Number));
  else if (cmd === "task") tasks.set(name, g.thunk(name, args, () => task(args)));
  else if (cmd === "read") handle.value();
  else if (cmd === "sample") console.log("SAMPLE",JSON.stringify(g.countsV8()));
  else if (cmd === "inspect") console.log("OUT",JSON.stringify(g.get(g.cellAt(name))));
  else if (cmd === "observe") {
    handle = group.observe(tasks.get(name));
    g.checkpoint(tasks.get(name));
  } else if (cmd === "batch") {
    group.stabilize();
    if (name !== "paused") g.checkpoint(tasks.get(name));
  } else if (cmd === "release") handle.release();
  else if (cmd === "manual") {
    g.force(tasks.get(name));
    g.checkpoint(tasks.get(name));
  } else if (cmd === "idle") continue;
  else {
    const root = tasks.get(name);
    console.log("OUT", JSON.stringify(g.force(root)));
    if (mode === "on") g.checkpoint(root);
    console.log("COUNTS", JSON.stringify(g.countsV8()));
  }
}
writeFileSync(output, JSON.stringify(g.history()));
