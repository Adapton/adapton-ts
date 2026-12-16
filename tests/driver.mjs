import { writeFileSync } from "node:fs";
import { runExperiment } from "../dist/experiments.js";
const { outputs, history } = runExperiment(JSON.parse(process.argv[2]));
for (const row of outputs) console.log("OUT " + JSON.stringify(row));
writeFileSync(process.argv[3], JSON.stringify(history));
