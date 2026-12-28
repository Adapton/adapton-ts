"""Run the upstream checker without modifying its checkout or the standard."""

import json, pathlib, subprocess, sys, tempfile

repo, *names = sys.argv[1:]
root = pathlib.Path(repo).resolve()
sys.path.insert(0, str(root / "tools"))
import compare

compare.IMPLS = ("typescript",)
failed = False
seen = set()
experiments = json.loads((root / "experiments.json").read_text())
version = (root / "standard" / "VERSION").read_text().strip()
if version in ("4", "6", "7", "8", "9"):
    required = {
        "typecheck": ("typecheck", None),
        "listtree-list": ("listtree", "list"),
        "listtree-tree": ("listtree", "tree"),
        "mergesort-list": ("listtree", "sort-list"),
        "mergesort-tree": ("listtree", "sort-tree"),
    }
    if version in ("6", "7", "8", "9"):
        required.update(
            {
                "typecheck-rename-8": ("rename", None),
                "typecheck-rename-17": ("rename", None),
                "typecheck-scope": ("scope", None),
            }
        )
    actual = {e["name"]: (e["kind"], e.get("mode")) for e in experiments}
    if len(actual) != len(experiments) or not required.items() <= actual.items():
        sys.exit("Incomplete, duplicate or misconfigured experiments")

for ex in experiments:
    name = ex["name"]
    if names and name not in names:
        continue
    seen.add(name)
    if ex["kind"] == "rename":
        import rename_ref

        ex = dict(ex, input=rename_ref.generate(ex))
    with tempfile.TemporaryDirectory() as tmp:
        d = pathlib.Path(tmp)
        with (d / "typescript.out").open("w") as out:
            subprocess.run(
                [
                    "node",
                    str(pathlib.Path(__file__).with_name("driver.mjs")),
                    json.dumps(ex),
                    str(d / "typescript.json"),
                ],
                stdout=out,
                check=True,
            )
        ok, report, summary = compare.against_standard(ex, tmp, str(root / "standard"))
        print(report, flush=True)
        failed |= not ok or summary.get("typescript") != "agrees"
if version in ("6", "7", "8", "9") and not names:
    import check_grid, grid

    cases = list(grid.standard_cases() if version in ("7", "8", "9") else grid.cases())
    fixtures = grid.standard_fixtures() if version in ("7", "8", "9") else json.loads((root / "standard" / "grid.json").read_text())
    count, demands = (167, 4831) if version in ("7", "8", "9") else (155, 4499)
    if len(fixtures) != count or sum(c[-1] for c in cases) != demands or set(fixtures) != {c[0] for c in cases}:
        raise ValueError("incomplete grid")
    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(tmp) / "typescript.json"
        tape = path.with_suffix(".txt")
        for case in cases:
            program, expected = grid.compile_case(case)
            tape.write_text(program)
            result = subprocess.check_output(
                [
                    "node",
                    str(pathlib.Path(__file__).with_name("driver.mjs")),
                    json.dumps(dict(kind="grid", path=str(tape))),
                    str(path),
                ],
                text=True,
            )
            rows = [
                json.loads(line.removeprefix("OUT ")) for line in result.splitlines()
            ]
            if rows != expected or check_grid.fingerprint(path) != fixtures[case[0]]:
                raise ValueError(f"{case[0]}: output or history mismatch")
    print(f"{count} bounded histories and {demands} demands agree.")
sys.exit(failed or not seen or bool(set(names) - seen))
