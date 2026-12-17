import { Engine } from "../dist/index.js";
import { readFileSync } from "node:fs";
import { deepStrictEqual } from "node:assert";

function merge(a,b,k) {
  const n = Math.min(k,a.length+b.length);
  const result = new Array(n);
  let i=0, j=0;
  for (let h=0;h<n;h++)
    result[h]=j===b.length || (i<a.length && a[i]<=b[j]) ? a[i++] : b[j++];
  return result;
}
const compare = (a,b) => a-b;
function run(xs, edits, cap) {
  const g = new Engine();
  const cells = xs.map((x,i)=>g.cell("x"+i,x));
  function build(i,l,r) {
    if (r-l===1) return g.thunk("t"+i,cells[l],()=>[...g.get(cells[l])].sort(compare));
    const mid=(l+r)/2;
    const a=build(2*i,l,mid), b=build(2*i+1,mid,r);
    return g.thunk("t"+i,[a,b,cap],()=>merge(g.force(a),g.force(b),cap));
  }
  const root=build(1,0,xs.length), rows=[g.force(root)];
  for(const [i,x] of edits) {
    g.put(cells[i],x);
    rows.push(g.force(root));
  }
  return rows;
}
function plain(xs,edits) {
  const blocks=xs.slice();
  const observe=()=>[].concat(...blocks).sort(compare);
  const rows=[observe()];
  for(const [i,x] of edits) {
    blocks[i]=x;
    rows.push(observe());
  }
  return rows;
}
for(const line of readFileSync(0,"utf8").trim().split("\n")) {
  let [n,seed,m,rot]=line.split(" ").map(Number);
  const xs=Array.from({length:n/256},()=>Array.from({length:256},()=>seed=seed*48271%2147483647));
  const edits=Array.from({length:m},(_,i)=>{
    const p=(11+37*i)%xs.length;
    return [p,[-i-1,...xs[p].slice(1)]];
  });
  const caps=[0,256,Math.floor(n/10),n], times=[], rows=[];
  for(let i=0;i<4;i++) {
    const j=(i+rot)%4, start=process.hrtime.bigint();
    rows[j]=j?run(xs,edits,caps[j]):plain(xs,edits);
    times[j]=Number(process.hrtime.bigint()-start);
  }
  for(let j=1;j<4;j++) deepStrictEqual(rows[j],rows[0].map(x=>x.slice(0,caps[j])));
  console.log(times.join(" "));
}
