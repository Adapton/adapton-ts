import { writeFileSync, readFileSync } from "node:fs";
import { runExperiment } from "../dist/experiments.js";
import { historyCase, gridCase } from "./chunking.mjs";
const ex = JSON.parse(process.argv[2]);
const { outputs, history } =
  ex.kind === "grid"
    ? gridCase(readFileSync(ex.path, "utf8"))
    : ["rename", "scope"].includes(ex.kind)
      ? historyCase(ex)
      : runExperiment(ex);
for (const row of outputs) console.log("OUT " + JSON.stringify(row));
writeFileSync(process.argv[3], JSON.stringify(history));
