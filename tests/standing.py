"""Compile the pinned v8 counter probe and v9 command fixture into native tests."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

consensus = Path(sys.argv[1]).resolve()
windows = (consensus / 'standard/counts-v8.txt').read_text().strip().splitlines()
scripts = json.loads((consensus / 'experiments/standing/observer.json').read_text())['scripts']
setup = """const e = new Engine({history:true}), g = e.standingGroup(), h = e.standingGroup();
const branch=e.cell("branch",true), x=e.cell("left-input",2), y=e.cell("right-input",2);
const pick=e.thunk("pick-input",0,()=>e.get(e.get(branch)?x:y));
const lhs=e.thunk("left-root",0,()=>e.force(pick)+1);
const rhs=e.thunk("right-root",0,()=>e.force(pick)*2);
const rows=[];"""
parity = """const e=new Engine({history}), x=e.cell("x",0);
const p=e.thunk("parity",0,()=>e.get(x)%2);
const outer=e.thunk("outer",0,()=>e.force(p));"""
names = {'left-input': 'x', 'right-input': 'y', 'branch': 'branch',
         'left-root': 'lhs', 'right-root': 'rhs'}
put = 'e.put({x},{v});'
force = 'assert.equal(e.force({r}),{v});'
check = 'assert.deepEqual(e.countsV8(),{row});'


def probe():
    yield parity
    for edits, answer, row in zip([[], [2], [], [], [3], [4, 3]],
                                   [0, None, 0, 0, 1, 1], windows, strict=True):
        for v in edits:
            yield put.format(x='x', v=v)
        if answer is not None:
            yield force.format(r='outer', v=answer)
        yield check.format(row='[' + ','.join(row.split()) + ']')
        yield 'e.resetStats();'


def replay(script, auto):
    yield setup
    for index, step in enumerate(script['steps']):
        op, *args = step['command']
        demands = step['demands']
        if op == 'put':
            key, v = args
            yield put.format(x=names[key], v=json.dumps(v))
        elif not auto or op == 'force':
            for root, v in demands:
                yield force.format(r=names[root], v=v)
        elif op == 'observe':
            g, h, root = args
            r = names[root]
            yield f'const {h}={g}.observe({r});'
        elif op == 'release':
            h, = args
            yield f'{h}.release();'
        elif op == 'value':
            h, = args
            if step['error'] == 'released':
                yield f'assert.throws(()=>{h}.value(),/released observer/);'
            else:
                v = demands[0][1]
                yield f'assert.equal({h}.value(),{v});'
        elif op == 'stabilize':
            g, = args
            yield f'{g}.stabilize();'
        else:
            raise ValueError(step)
        if demands:
            r = names[demands[-1][0]]
            yield f'e.checkpoint({r});'
        yield f'rows.push(e.countsV8());'


header = r"""import {Engine} from "../dist/index.js";
import assert from "node:assert/strict";
let expected;
"""
source = header + 'for (const history of [false,true]) {\n' + '\n'.join(probe()) + '\n}\n'
for script in scripts:
    for auto in (False, True):
        source += '{\n' + '\n'.join(replay(script, auto)) + '\n'
        source += ('assert.deepEqual([rows,e.history()],expected);' if auto else
                   'expected=[rows,e.history()];') + '\n}\n'
with tempfile.TemporaryDirectory(dir='.') as tmp:
    path = Path(tmp) / 'main.mjs'
    path.write_text(source)
    subprocess.run(['node', path], check=True)
