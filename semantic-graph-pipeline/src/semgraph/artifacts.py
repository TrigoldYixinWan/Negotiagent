"""Immutable run artifacts, source records and an offline graph inspection page."""
from __future__ import annotations
import hashlib
import html
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

def canonical(value:Any)->str:
    return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(",",":"))

def fingerprint(value:Any)->str:
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()

def write_json(path:Path,value:Any)->None:
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")

def write_jsonl(path:Path,rows:list[dict])->None:
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text("".join(canonical(row)+"\n" for row in rows),encoding="utf-8")

def read_jsonl(path:Path)->list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]

def now()->str:
    return datetime.now(timezone.utc).isoformat()

class RunStore:
    def __init__(self,path:Path):
        self.path=path.resolve()
        self.path.mkdir(parents=True,exist_ok=False)
        self.manifest={"schema_version":"1","started_at":now(),"status":"running","model_training":False}
        self.save_manifest()
    def save_manifest(self,**changes:Any)->None:
        self.manifest.update(changes)
        write_json(self.path/"manifest.json",self.manifest)
    def write(self,name:str,value:Any)->None:
        write_json(self.path/name,value)
    def rows(self,name:str,rows:list[dict])->None:
        write_jsonl(self.path/name,rows)
    def append(self,name:str,row:dict)->None:
        (self.path/name).parent.mkdir(parents=True,exist_ok=True)
        with (self.path/name).open("a",encoding="utf-8") as handle:
            handle.write(canonical(row)+"\n")

def export_graph(store:RunStore,units:list[dict],probes:list[dict],effects:list[dict],paths:list[dict],coverage:dict)->dict:
    nodes=[]
    links=[]
    for item in units:
        doc=item["doc_id"]; uid=item["unit_id"]
        nodes.append({**item,"id":f"{doc}::{uid}","kind":"source","source_kind":item["kind"],"doc_id":doc,"unit_id":uid})
    for probe in probes:
        nodes.append({"id":f'{probe["doc_id"]}::probe::{probe["probe_id"]}',"kind":"probe",**probe})
    factors=[]
    for idx,effect in enumerate(effects):
        factor={**effect,"id":f'factor::{idx}',"kind":"factor"}
        factors.append(factor)
        nodes.append(factor)
        for member in effect["members"]:
            links.append({"source":f'{effect["doc_id"]}::{member}',"target":factor["id"],"kind":"member"})
        links.append({"source":factor["id"],"target":f'{effect["doc_id"]}::probe::{effect["probe_id"]}',"kind":"target"})
    graph={"schema_version":"1","execution_mode":store.manifest["execution_mode"],
           "scope":"Measured conditional interactions; no exhaustive semantic claim.",
           "nodes":nodes,"links":links,"factors":factors,"evidence_paths":paths,"coverage":coverage}
    store.write("graph.json",graph)
    store.rows("graph_input/nodes.jsonl",units)
    store.rows("graph_input/probes.jsonl",probes)
    store.rows("graph_input/effects.jsonl",effects)
    store.rows("graph_input/evidence_paths.jsonl",paths)
    store.write("graph_input/coverage.json",coverage)
    store.write("graph_input/manifest.json",{"schema_version":"1","execution_mode":store.manifest["execution_mode"],"run_manifest":"../manifest.json"})
    render_graph(store.path/"graph.html",graph)
    return graph

def render_graph(path:Path,graph:dict)->None:
    # All document strings are rendered with textContent, never interpolated HTML.
    payload=json.dumps(graph,ensure_ascii=False).replace("<","\\u003c").replace(">","\\u003e").replace("&","\\u0026")
    template='''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Semantic interaction graph</title><style>
body{font:15px/1.6 system-ui,sans-serif;color:#20353b;background:#f1f5f5;margin:0}main{max-width:1300px;margin:auto;padding:26px}
h1{font-size:28px;margin-bottom:4px}.muted{color:#60747b}.controls{display:flex;gap:14px;flex-wrap:wrap;background:white;padding:15px;border-radius:10px;margin:20px 0}
select,input{padding:7px;border:1px solid #bccdcd;border-radius:5px}.grid{display:grid;grid-template-columns:minmax(0,2fr) minmax(260px,1fr);gap:18px}
.panel{background:white;border-radius:12px;padding:18px;min-width:0}svg{width:100%;background:#fcfefe;border:1px solid #d8e5e5}.scroll{max-height:720px;overflow:auto}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;border-bottom:1px solid #dbe5e5;padding:8px}tr{cursor:pointer}tr:hover{background:#edf7f2}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.65 monospace}button{border:0;background:#147761;color:white;border-radius:5px;padding:8px 12px;cursor:pointer}
@media(max-width:800px){.grid{grid-template-columns:1fr}}
</style><main><h1>Semantic interaction graph</h1><div id="mode" class="muted"></div>
<div class="controls"><label>Probe <select id="probe"></select></label><label>Channel <select id="channel"><option>support</option><option>refutation</option></select></label>
<label>Effect layer <select id="layer"><option value="residual_effect">Residual</option><option value="raw_effect">Raw</option><option value="background_effect">Background</option></select></label>
<label>Find source <input id="search" placeholder="Text or unit ID"></label></div>
<div class="grid"><section class="panel"><h2>Overlapping relationships</h2><div id="drawing"></div><div class="scroll"><table><thead><tr><th>Members</th><th>Context</th><th>Effect</th><th>Status</th></tr></thead><tbody id="rows"></tbody></table></div></section>
<aside class="panel"><h2>Source / measurement details</h2><pre id="detail">Select a relationship or source.</pre><h3>Coverage</h3><pre id="coverage"></pre><h3>Source nodes</h3><div id="sources"></div></aside></div></main>
<script type="application/json" id="data">__DATA__</script><script>
const g=JSON.parse(document.getElementById('data').textContent);const el=id=>document.getElementById(id);
el('mode').textContent='Execution: '+g.execution_mode+' | '+g.scope;el('coverage').textContent=JSON.stringify(g.coverage,null,2);
for(const key of [...new Set(g.factors.map(f=>f.doc_id+' / '+f.probe_id))]){const o=document.createElement('option');o.textContent=key;el('probe').append(o);}
function show(v){el('detail').textContent=JSON.stringify(v,null,2);}
function svgEl(tag,attrs,text){const v=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const[k,val]of Object.entries(attrs))v.setAttribute(k,val);if(text!==undefined)v.textContent=text;return v;}
function render(){const fs=g.factors.filter(f=>f.doc_id+' / '+f.probe_id===el('probe').value&&f.channel===el('channel').value);
el('rows').replaceChildren();const visible=fs.slice(0,40);const ids=[...new Set(visible.flatMap(f=>f.members))];const height=Math.max(180,40+Math.max(ids.length,visible.length)*30);
const svg=svgEl('svg',{viewBox:'0 0 760 '+height,role:'img','aria-label':'Source nodes connected through conditional interaction factors to a probe'});
const yids=new Map(ids.map((id,i)=>[id,35+i*30]));
visible.forEach((f,i)=>{const y=35+i*30;for(const m of f.members)svg.append(svgEl('line',{x1:150,y1:yids.get(m),x2:410,y2:y,stroke:'#acc9c2'}));
svg.append(svgEl('line',{x1:410,y1:y,x2:650,y2:height/2,stroke:'#c9d8dd'}));const c=svgEl('circle',{cx:410,cy:y,r:7,fill:f[el('layer').value]<0?'#c85a48':'#187d65'});c.addEventListener('click',()=>show(f));svg.append(c);
svg.append(svgEl('text',{x:425,y:y+4,'font-size':11},String(f[el('layer').value]??'?')));});
ids.forEach(id=>{const n=g.nodes.find(n=>n.kind==='source'&&n.doc_id+' / '+el('probe').value.split(' / ')[1]===el('probe').value&&n.unit_id===id);
const t=svgEl('text',{x:10,y:yids.get(id)+4,'font-size':13},id);t.style.cursor='pointer';t.addEventListener('click',()=>show(n??id));svg.append(t);});
svg.append(svgEl('rect',{x:650,y:height/2-20,width:100,height:40,rx:5,fill:'#e7eff8'}));svg.append(svgEl('text',{x:660,y:height/2+5,'font-size':12},el('probe').value.split(' / ')[1]??'probe'));el('drawing').replaceChildren(svg);
for(const f of fs){const tr=document.createElement('tr');for(const v of [f.members.join(' + '),f.context_visible.join(', ')||'(empty)',f[el('layer').value]??'unidentified',f.status]){const td=document.createElement('td');td.textContent=String(v);tr.append(td);}tr.addEventListener('click',()=>show(f));el('rows').append(tr);}
el('sources').replaceChildren();const q=el('search').value.toLowerCase();for(const n of g.nodes.filter(n=>n.kind==='source'&&(!q||JSON.stringify(n).toLowerCase().includes(q)))){const b=document.createElement('button');b.textContent=n.doc_id+' / '+n.unit_id;b.style.margin='3px';b.addEventListener('click',()=>show(n));el('sources').append(b);}
}
for(const id of ['probe','channel','layer','search'])el(id).addEventListener('input',render);render();
</script></html>'''
    path.write_text(template.replace("__DATA__",payload),encoding="utf-8")

