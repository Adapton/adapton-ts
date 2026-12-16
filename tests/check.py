"""Run the upstream checker without modifying its checkout or the standard."""
import json, pathlib, subprocess, sys, tempfile

repo, *names = sys.argv[1:]
root = pathlib.Path(repo).resolve()
sys.path.insert(0, str(root / "tools"))
import compare

compare.IMPLS = ("typescript",)
failed = False
seen = set()
for ex in json.loads((root / "experiments.json").read_text()):
    name = ex["name"]
    if names and name not in names:
        continue
    seen.add(name)
    with tempfile.TemporaryDirectory() as tmp:
        d = pathlib.Path(tmp)
        with (d / "typescript.out").open("w") as out:
            subprocess.run(["node", str(pathlib.Path(__file__).with_name("driver.mjs")),
                            json.dumps(ex), str(d / "typescript.json")],
                           stdout=out, check=True)
        ok, report, summary = compare.against_standard(ex, tmp, str(root / "standard"))
        print(report, flush=True)
        failed |= not ok or summary.get("typescript") != "agrees"
sys.exit(failed or not seen or bool(set(names)-seen))
