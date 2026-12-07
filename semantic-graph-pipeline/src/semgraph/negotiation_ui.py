"""Offline minimal explorer for reviewed negotiation claims and measured worlds.

The renderer only displays supplied records. Counterfactual responses are looked
up from precomputed worlds; the browser never invents scores or calls a model.
"""
from __future__ import annotations

import html
import json
from pathlib import Path


def render_negotiation_ui(path: Path, graph: dict) -> None:
    """Write a self-contained, network-free raw-graph exploration page."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    title = html.escape(str(graph.get("metadata", {}).get("title", "FWB · Raw Logical Graph")))
    payload = json.dumps(graph, ensure_ascii=False, allow_nan=False)
    payload = payload.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    document = r'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__TITLE__</title>
<style>
:root{--ink:#202b2d;--muted:#778286;--line:#e2e8e7;--paper:#fff;--soft:#f5f8f7;--accent:#2c766a;--accent-soft:#e9f2ef;--red:#b55b54;--red-soft:#f8eeec}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
button,input,select{font:inherit}
button,a,select,input{outline-offset:4px}
button{cursor:pointer}
button{background:none;border:0;color:inherit;padding:0}
a{color:var(--accent);text-decoration:none}
button:hover,a:hover{color:var(--accent)}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent)}
.shell{max-width:1580px;margin:0 auto;padding:28px 36px 44px}
.topline{display:flex;justify-content:space-between;align-items:start;gap:20px}
.eyebrow{font-size:11px;letter-spacing:.16em;color:var(--muted);text-transform:uppercase}
h1{font-size:25px;font-weight:500;letter-spacing:-.025em;margin:7px 0 4px}
h2{font-size:17px;font-weight:500;margin:0 0 13px}
h3{font-size:13px;font-weight:500;margin:0 0 6px}
p{margin:0 0 10px}
.subline{font-size:12px;color:var(--muted)}
.header-right{display:flex;gap:18px;align-items:center;padding-top:9px;white-space:nowrap;font-size:12px;color:var(--muted)}
.tabs{display:flex;gap:28px;margin-top:24px;border-bottom:1px solid var(--line)}
.tab{padding:11px 1px 12px;color:var(--muted);font-size:14px;border-bottom:2px solid transparent;margin-bottom:-1px}
.tab[aria-selected="true"]{color:var(--ink);border-bottom-color:var(--accent)}
[hidden]{display:none!important}
.toolbar{display:flex;gap:18px;align-items:center;justify-content:space-between;padding:16px 0}
.toolbar-left,.toolbar-right{display:flex;gap:13px;align-items:center;flex-wrap:wrap}
label.field{display:flex;gap:7px;align-items:center;color:var(--muted);font-size:12px}
select,input[type=search]{color:var(--ink);background:white;border:1px solid var(--line);border-radius:4px;padding:6px 9px;min-height:33px}
input[type=search]{width:208px}
.subtle-button{color:var(--muted);font-size:12px;padding:6px 0}
.network-count{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.legend{display:flex;gap:16px;flex-wrap:wrap;color:var(--muted);font-size:11px}
.legend span{display:inline-flex;gap:6px;align-items:center}
.legend i{width:6px;height:6px;border-radius:50%;background:var(--accent);display:inline-block}
.legend i.hollow{background:white;border:1px solid var(--muted)}
.legend i.hypothesis{background:white;border:1px solid var(--muted);border-radius:0;transform:rotate(45deg)}
.legend i.rule{width:15px;height:0;border-radius:0;border-top:1px dashed var(--muted);background:none}
.graph-layout{position:relative;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.graph-frame{overflow:auto;min-height:440px;max-height:690px;scrollbar-width:thin}
#network-svg{display:block;width:100%;min-width:820px;background:white}
.graph-col-heading{font-size:11px;fill:var(--muted);letter-spacing:.04em}
.graph-edge{fill:none;stroke:#d9e1de;stroke-width:1;pointer-events:stroke;transition:opacity .14s}
.graph-edge.inferred{stroke-dasharray:3 4}
.graph-edge.is-active{stroke:var(--accent);stroke-width:1.5}
.graph-edge.is-opposing{stroke:var(--red)}
.graph-node{cursor:pointer;transition:opacity .14s}
.graph-node .label-bg{fill:white;opacity:.96}
.graph-node text{font-size:12px;fill:var(--ink)}
.graph-node .marker{fill:var(--accent);stroke:var(--accent);stroke-width:1}
.graph-node.unverified .marker{fill:white;stroke:#8d9998}
.graph-node.hypothesis .marker{fill:var(--soft);stroke:#8d9998;stroke-dasharray:2 2}
.graph-node.selected text{font-weight:600;fill:var(--accent)}
.graph-node.selected .label-bg{fill:var(--accent-soft);opacity:1}
.graph-node.dimmed{opacity:.14}
.graph-edge.dimmed{opacity:.12}
.edge-label{font-size:10px;fill:var(--muted);paint-order:stroke;stroke:white;stroke-width:4px;stroke-linejoin:round;pointer-events:none}
.detail{padding:21px 0 8px;display:grid;grid-template-columns:minmax(210px,.72fr) minmax(0,1.7fr) minmax(200px,.85fr);gap:28px}
.detail-title{font-size:19px;font-weight:500;margin:0 0 6px;line-height:1.45}
.detail-meta{color:var(--muted);font-size:12px;margin:8px 0}
.detail-note{font-size:13px;color:#52615f;margin-top:12px}
.empty{padding:30px 0;color:var(--muted);font-size:13px}
.quote{margin:0 0 14px;padding-left:12px;border-left:2px solid #d7e6e0;white-space:pre-wrap;font-size:13px;line-height:1.75;color:#3e4d4c}
.source-link{color:var(--accent);font-size:11px;text-align:left;display:block;margin:5px 0 10px;line-height:1.55}
.tag{display:inline-block;padding:2px 6px;background:var(--soft);font-size:10px;color:#64726e;margin-right:5px;border-radius:2px}
.tag.unverified{background:#f3f2ee;color:#807353}
.relation-list{display:grid;gap:9px}
.relation{font-size:12px;display:grid;grid-template-columns:38px minmax(0,1fr);gap:6px;text-align:left;line-height:1.5}
.relation .kind{color:var(--muted)}
.relation.opposes .kind,.relation.tension .kind{color:var(--red)}
.method{font-size:11px;color:var(--muted);margin-top:17px}
.method summary{cursor:pointer;display:list-item;color:#64716f}
.method ul{margin:8px 0 0;padding-left:18px;max-width:1000px}
.method li{margin:4px 0}
.exp-toolbar{display:flex;align-items:start;justify-content:space-between;gap:22px;padding:22px 0 18px;border-bottom:1px solid var(--line)}
.exp-toolbar select{max-width:430px;width:100%}
.exp-heading{max-width:840px}
.exp-title{font-size:19px;font-weight:500;margin:0 0 7px}
.exp-desc{font-size:13px;color:#5b6b68;max-width:980px}
.exp-layout{display:grid;grid-template-columns:minmax(280px,.9fr) minmax(420px,1.4fr);gap:42px;padding-top:23px}
.section-kicker{font-size:11px;color:var(--muted);letter-spacing:.05em;margin:0 0 14px}
.variable-list{display:grid;gap:0}
.variable{border-bottom:1px solid var(--line);padding:13px 0}
.variable:first-child{padding-top:0}
.variable-label{display:flex;gap:10px;align-items:start;cursor:pointer}
.variable input{accent-color:var(--accent);width:14px;height:14px;margin:4px 0 0;flex-shrink:0}
.variable-name{font-size:14px;line-height:1.6}
.variable.hidden-variable .variable-name{color:#8c9793;text-decoration:line-through}
.variable .var-id{font-size:10px;color:var(--muted);margin-left:24px}
.variable .var-quote{font-size:11px;line-height:1.65;color:#75807c;margin:7px 0 0 24px;max-width:480px}
.variable .var-options{font-size:11px;line-height:1.6;color:var(--muted);margin:6px 0 0 24px}
.variable.replacement-variable .variable-name{color:var(--ink);text-decoration:none}
.hide-note{font-size:11px;color:var(--muted);padding-top:12px}
.scores{display:grid;grid-template-columns:1fr 1fr;gap:24px;padding:0 0 20px;border-bottom:1px solid var(--line)}
.score-label{font-size:11px;color:var(--muted);margin-bottom:6px}
.score-value{font-size:21px;font-weight:500;letter-spacing:-.02em}
.score-value.positive{color:var(--accent)}
.score-value.opposing{color:var(--red)}
.score-note{font-size:11px;color:var(--muted);margin-top:5px}
.state-line{display:flex;justify-content:space-between;gap:12px;padding:12px 0 16px;font-size:12px}
.state-line strong{font-weight:500}
.num{font-variant-numeric:tabular-nums}
.response-table{width:100%;border-collapse:collapse;font-size:12px;margin:0 0 22px}
.response-table th{text-align:left;font-weight:400;color:var(--muted);font-size:11px}
.response-table td,.response-table th{padding:8px 0;border-bottom:1px solid var(--line)}
.response-table td:not(:first-child),.response-table th:not(:first-child){text-align:right}
.exp-assumptions{font-size:11px;color:var(--muted);margin-top:15px}
.exp-assumptions summary{cursor:pointer}
.exp-assumptions ul{padding-left:18px;margin:8px 0}
.world-block{margin-top:20px}
.world-block summary{font-size:12px;cursor:pointer;color:#51625d}
.world-text{white-space:pre-wrap;max-height:270px;overflow:auto;font:12px/1.8 ui-monospace,SFMono-Regular,Consolas,monospace;background:#f8faf9;padding:15px;margin-top:11px;overflow-wrap:anywhere}
.control-list{display:grid;gap:13px;margin-top:12px}
.control-item{border-top:1px solid var(--line);padding-top:11px}
.control-name{font-size:11px;color:var(--muted);margin-bottom:6px}
.patch{font-size:12px;line-height:1.7;margin:5px 0}
.patch del{color:#87918d;text-decoration-thickness:1px}
.patch ins{color:var(--red);text-decoration:none}
.patch .arrow{color:var(--muted);margin:0 8px}
.effects{margin-top:28px;padding-top:18px;border-top:1px solid var(--line)}
.effects-title{display:flex;justify-content:space-between;gap:16px;align-items:center;margin-bottom:11px}
.effects-title h2{font-size:14px;margin:0}
.effects-title span{font-size:11px;color:var(--muted)}
.effects-wrap{overflow:auto}
.effects-table{width:100%;border-collapse:collapse;font-size:12px;min-width:620px}
.effects-table th{font-size:11px;font-weight:400;color:var(--muted);text-align:left}
.effects-table th,.effects-table td{padding:9px 8px 9px 0;border-bottom:1px solid var(--line);vertical-align:top}
.effects-table td:nth-last-child(-n+3),.effects-table th:nth-last-child(-n+3){text-align:right;font-variant-numeric:tabular-nums}
.effects-table tr:hover td{background:#fafcfb}
.effects-table .negative{color:var(--red)}
.source-toolbar{display:flex;align-items:center;gap:20px;padding:22px 0 18px;border-bottom:1px solid var(--line)}
.source-toolbar select{max-width:650px;width:100%}
.source-body{max-width:1050px;padding-top:24px}
.source-heading{font-size:21px;font-weight:500;margin-bottom:18px}
.source-paragraph{display:grid;grid-template-columns:48px minmax(0,1fr);gap:16px;padding:11px 0;scroll-margin-top:22px}
.source-paragraph .pid{font:11px/1.8 ui-monospace,monospace;color:#98a39e;padding-top:2px}
.source-paragraph .text{font-size:14px;white-space:pre-wrap;line-height:1.85;color:#384744}
.source-paragraph.is-target .text{background:var(--accent-soft);outline:8px solid var(--accent-soft)}
.source-empty{color:var(--muted);font-size:13px;padding-top:20px}
.warning-note{font-size:11px;color:var(--muted);margin-top:20px}
@media(min-width:1500px){.shell{padding-left:48px;padding-right:48px}.graph-frame{max-height:720px}}
@media(max-width:1000px){.shell{padding:23px}.detail{grid-template-columns:1fr 1.8fr}.detail .relations-column{grid-column:1/-1}.relation-list{grid-template-columns:1fr 1fr}.exp-layout{gap:26px;grid-template-columns:minmax(260px,.9fr) minmax(350px,1.2fr)}}
@media(max-width:760px){.shell{padding:18px 16px 30px}.header-right{gap:12px}.eyebrow{font-size:10px}h1{font-size:22px}.subline{max-width:280px}.tabs{gap:25px;margin-top:19px}.toolbar{align-items:start;gap:10px}.toolbar-left{gap:8px}label.field>span{display:none}input[type=search]{width:140px}.toolbar-right .legend{display:none}.network-count{font-size:11px}.graph-frame{max-height:540px}.detail{display:block;padding-top:18px}.detail>div{margin-bottom:22px}.relation-list{display:block}.relation{margin-bottom:9px}.exp-toolbar{display:block}.exp-toolbar select{margin-bottom:15px;max-width:none}.exp-layout{display:block;padding-top:20px}.exp-layout>section+section{margin-top:25px}.scores{gap:18px}.score-value{font-size:19px}.source-toolbar{display:block}.source-toolbar .subline{margin-top:9px}.source-paragraph{grid-template-columns:35px minmax(0,1fr);gap:8px}.source-paragraph .text{font-size:13px}}
@media(prefers-reduced-motion:reduce){.graph-edge,.graph-node{transition:none}}
</style>
</head>
<body>
<main class="shell" id="fwb-explorer">
  <header class="topline">
    <div><div class="eyebrow">FWB · NEGOTIATION EVIDENCE</div><h1 id="page-title">Source Logic Graph</h1><div class="subline" id="corpus-summary"></div></div>
    <div class="header-right"><span id="mode-label">Source-traceable</span><button type="button" id="download-data">Export JSON</button></div>
  </header>
  <nav class="tabs" role="tablist" aria-label="Explorer views">
    <button class="tab" role="tab" aria-selected="true" aria-controls="network-view" id="network-tab" data-view="network">Source Relations</button>
    <button class="tab" role="tab" aria-selected="false" aria-controls="experiments-view" id="experiments-tab" data-view="experiments">Counterfactuals</button>
    <button class="tab" role="tab" aria-selected="false" aria-controls="sources-view" id="sources-tab" data-view="sources">Sources</button>
  </nav>
  <section id="network-view" role="tabpanel" aria-labelledby="network-tab">
    <div class="toolbar">
      <div class="toolbar-left">
        <label class="field"><span>Scope</span><select id="topic-filter" aria-label="Filter topic"><option value="all">All relations</option><option value="access">Access &amp; Distribution</option><option value="principles">Principles &amp; Red Lines</option><option value="security">Security &amp; Risk</option><option value="politics">Politics &amp; Identity</option><option value="resources">Resources &amp; Livelihood</option></select></label>
        <label class="field"><input type="search" id="node-search" placeholder="Search claims or actors" aria-label="Search claims or actors"></label>
        <button class="subtle-button" type="button" id="clear-focus">Clear focus</button>
      </div>
      <div class="toolbar-right"><div class="legend"><span><i></i>Document statement</span><span><i class="hollow"></i>Attributed / unverified</span><span><i class="hypothesis"></i>Hypothesis / test</span><span><i class="rule"></i>Analytical relation</span></div><span class="network-count" id="network-count"></span></div>
    </div>
    <div class="graph-layout"><div class="graph-frame" id="graph-frame"><svg id="network-svg" role="img" aria-label="Claims and logical relation network from negotiation sources"></svg></div></div>
    <div class="detail" id="node-detail"><div class="empty">Select any claim to inspect its source citation and neighboring relations.</div></div>
  </section>
  <section id="experiments-view" role="tabpanel" aria-labelledby="experiments-tab" hidden>
    <div class="exp-toolbar"><select id="experiment-select" aria-label="Select counterfactual experiment"></select><div class="exp-heading"><div class="exp-title" id="experiment-title"></div><div class="exp-desc" id="experiment-description"></div></div></div>
    <div id="experiment-empty" class="empty" hidden>No computed counterfactual experiments in this run.</div>
    <div id="experiment-content">
      <div class="exp-layout">
        <section><div class="section-kicker" id="variable-heading">Evidence cards · checked = kept, unchecked = hidden</div><div id="variable-list" class="variable-list"></div><div class="hide-note" id="intervention-note">Hiding a piece of evidence does not mean it is false in reality.</div></section>
        <section aria-live="polite">
          <div class="scores"><div><div class="score-label">Textual support</div><div class="score-value" id="support-score"></div><div class="score-note">Checked under experiment rules</div></div><div><div class="score-label">Textual refutation</div><div class="score-value" id="refutation-score"></div><div class="score-note">Can coexist with support</div></div></div>
          <div class="state-line"><strong id="world-state"></strong><span class="subline num" id="mask-label"></span></div>
          <table class="response-table"><thead><tr><th>Response layer</th><th>Support</th><th>Refutation</th></tr></thead><tbody id="response-layers"></tbody></table>
          <div class="subline" id="world-notes"></div><div id="applied-edits" class="control-list"></div>
          <div id="control-list" class="control-list"></div>
          <details class="exp-assumptions"><summary>Experiment definition and interpretation bounds</summary><div id="experiment-basis"></div><ul id="experiment-assumptions"></ul></details>
          <details class="world-block" id="world-text-details"><summary>Current evidence text</summary><pre class="world-text" id="world-text"></pre></details>
          <details class="world-block" id="control-text-details"><summary>Matched background text</summary><div id="control-texts"></div></details>
        </section>
      </div>
      <section class="effects"><div class="effects-title"><h2>Combinatorial Interactions</h2><span>Raw effect - background effect = residual</span></div><div class="effects-wrap"><table class="effects-table"><thead><tr><th>Co-varying evidence</th><th>Fixed context</th><th>Channel</th><th>Raw</th><th>Background</th><th>Residual</th></tr></thead><tbody id="effects-body"></tbody></table></div><div id="effects-empty" class="subline" hidden>No computed second-order or higher-order interactions in this context.</div><div class="warning-note">Negative interaction may reflect substitution or redundancy rather than contradiction; untested entries are not treated as zero.</div></section>
    </div>
  </section>
  <section id="sources-view" role="tabpanel" aria-labelledby="sources-tab" hidden>
    <div class="source-toolbar"><select id="document-select" aria-label="Select source document"></select><div class="subline" id="document-count"></div></div>
    <article class="source-body"><h2 class="source-heading" id="source-heading"></h2><div id="source-paragraphs"></div></article>
  </section>
  <details class="method" id="method-details"><summary>Source and measurement notes</summary><ul id="method-list"></ul></details>
</main>
<script type="application/json" id="graph-data">__DATA__</script>
<script>
(function(){
'use strict';
const graph=JSON.parse(document.getElementById('graph-data').textContent);
const root=document.getElementById('fwb-explorer');
const $=id=>root.querySelector('#'+id);
const nodes=Array.isArray(graph.nodes)?graph.nodes:[];
const edges=Array.isArray(graph.edges)?graph.edges:[];
const docs=Array.isArray(graph.documents)?graph.documents:[];
const experiments=Array.isArray(graph.experiments)?graph.experiments:[];
const byId=new Map(nodes.map(n=>[String(n.id),n]));
const docById=new Map(docs.map(d=>[String(d.doc_id),d]));
const topics=['access','principles','security','politics','resources'];
const topicLabels={access:'Access & Distribution',principles:'Principles & Red Lines',security:'Security & Risk',politics:'Politics & Identity',resources:'Resources & Livelihood'};
const epistemicLabels={direct_statement:'Direct document statement',attributed_report:'Attributed report',unverified_report:'Unverified report',analyst_hypothesis:'Analyst hypothesis'};
const relationLabels={supports:'Supports',opposes:'Opposes',conditions:'Conditions',context:'Context',tension:'Tension'};
const state={view:'network',topic:'all',search:'',selected:null,experiment:experiments[0]?.id??null,present:new Set(),document:docs[0]?.doc_id??null,paragraph:null};
const svgNS='http://www.w3.org/2000/svg';
function elem(tag,className,text){const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined&&text!==null)e.textContent=String(text);return e;}
function svgElem(tag,attrs,text){const e=document.createElementNS(svgNS,tag);for(const[k,v]of Object.entries(attrs??{}))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=String(text);return e;}
function compact(text,max=15){const s=String(text??'');return s.length>max?s.slice(0,max-1)+'…':s;}
function label(id){const n=byId.get(String(id));return n?.label_en??n?.label_zh??String(id);}
function format(v){return typeof v==='number'&&Number.isFinite(v)?(Number.isInteger(v)?String(v):String(Math.round(v*1000)/1000)):'Untested';}
function chooseView(view){state.view=view;for(const b of root.querySelectorAll('.tab')){const yes=b.dataset.view===view;b.setAttribute('aria-selected',String(yes));$(b.getAttribute('aria-controls')).hidden=!yes;}if(view==='network')renderNetwork();if(view==='experiments')renderExperiment();if(view==='sources')renderSources();}
function chooseNode(id){state.selected=String(id);renderNetwork();renderDetail();}
function sourceButton(citation){const doc=docById.get(String(citation.doc_id));const b=elem('button','source-link',(doc?.filename??citation.doc_id)+' · '+citation.paragraph_id);b.type='button';b.addEventListener('click',()=>{state.document=citation.doc_id;state.paragraph=citation.paragraph_id;chooseView('sources');setTimeout(()=>{root.querySelector('[data-paragraph="'+CSS.escape(String(citation.paragraph_id))+'"]')?.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});},0);});return b;}
function showCitations(container,citations){if(!citations?.length){container.append(elem('div','subline','No source citations attached.'));return;}for(const c of citations){const q=elem('blockquote','quote',c.quote??'');container.append(q,sourceButton(c));}}
const meta=graph.metadata??{};
$('page-title').textContent=meta.title??'FWB · Source Logic Graph';
const hypothesisCount=nodes.filter(n=>n.epistemic==='analyst_hypothesis').length;
$('corpus-summary').textContent=docs.length+' docs · '+nodes.length+' nodes · '+edges.length+' relations'+(hypothesisCount?' ('+(nodes.length-hypothesisCount)+' source claims / '+hypothesisCount+' scenarios & tests)':'');
$('mode-label').textContent='Sources · Conditions · Counterfactuals';
const methodItems=[
'Extraction mode: '+(meta.annotation_mode??'assistant-reviewed source annotations')+'.',
'Counterfactual scoring: '+(meta.scoring_mode??'sensitivity analysis over explicit logical conditions')+'; not a real-world outcome prediction or LLM confidence score.',
...((meta.api_status===401||String(meta.api_status??'').includes('401'))?['External model API returned 401; no independent model-based semantic scores are claimed here.']:[]),
...(Array.isArray(meta.limitations)?meta.limitations:[])
];
for(const text of methodItems)$('method-list').append(elem('li','',text));
for(const tab of root.querySelectorAll('.tab'))tab.addEventListener('click',()=>chooseView(tab.dataset.view));
$('topic-filter').addEventListener('change',e=>{state.topic=e.target.value;state.selected=null;renderNetwork();renderDetail();});
$('node-search').addEventListener('input',e=>{state.search=e.target.value.toLowerCase().trim();renderNetwork();});
$('clear-focus').addEventListener('click',()=>{state.selected=null;state.search='';$('node-search').value='';renderNetwork();renderDetail();});
$('download-data').addEventListener('click',()=>{const blob=new Blob([JSON.stringify(graph,null,2)],{type:'application/json'});const u=URL.createObjectURL(blob);const a=elem('a');a.href=u;a.download='fwb-raw-logical-graph.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);});

function renderNetwork(){
  const svg=$('network-svg');svg.replaceChildren();
  const filtered=nodes.filter(n=>state.topic==='all'||n.topic===state.topic);
  const relevantEdges=edges.filter(e=>filtered.some(n=>n.id===e.source)&&filtered.some(n=>n.id===e.target));
  const width=Math.max(1040,$('graph-frame').clientWidth||1100);const margin=24;
  const columns=state.topic==='all'?topics:['_single0','_single1','_single2'];
  const colWidth=(width-margin*2)/columns.length;
  const grouped=new Map(columns.map(c=>[c,[]]));
  if(state.topic==='all'){for(const n of filtered){const t=topics.includes(n.topic)?n.topic:'politics';grouped.get(t).push(n);}}
  else filtered.forEach((n,i)=>grouped.get(columns[i%columns.length]).push(n));
  const largest=Math.max(1,...[...grouped.values()].map(a=>a.length));const height=Math.max(450,90+largest*39);
  svg.setAttribute('viewBox','0 0 '+width+' '+height);svg.style.height=height+'px';
  const positions=new Map();
  const defs=svgElem('defs');const marker=svgElem('marker',{id:'graph-arrow',viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:4,markerHeight:4,orient:'auto-start-reverse'});marker.append(svgElem('path',{d:'M 0 0 L 10 5 L 0 10 z',fill:'#b9cbc5'}));defs.append(marker);svg.append(defs);
  columns.forEach((col,i)=>{const x=margin+i*colWidth;svg.append(svgElem('text',{x:x+3,y:28,class:'graph-col-heading'},state.topic==='all'?topicLabels[col]:(i===0?topicLabels[state.topic]:'')));grouped.get(col).forEach((n,j)=>positions.set(String(n.id),{x:x+8,y:62+j*39,col:i}));});
  const connected=new Set(state.selected?[state.selected]:[]);
  if(state.selected)for(const e of edges){if(e.source===state.selected)connected.add(String(e.target));if(e.target===state.selected)connected.add(String(e.source));}
  const matches=new Set(filtered.filter(n=>!state.search||[n.label_zh,n.label_en,n.actor,n.note_zh,n.id].some(v=>String(v??'').toLowerCase().includes(state.search))).map(n=>String(n.id)));
  const edgeGroup=svgElem('g',{'aria-hidden':'true'});const labelGroup=svgElem('g',{'aria-hidden':'true'});
  for(const edge of relevantEdges){
    const a=positions.get(String(edge.source)),b=positions.get(String(edge.target));if(!a||!b)continue;
    const isActive=state.selected&&(String(edge.source)===state.selected||String(edge.target)===state.selected);
    const dim=(state.selected&&!isActive)||(state.search&&(!matches.has(String(edge.source))&&!matches.has(String(edge.target))));
    const same=a.col===b.col;
    const curve=same?Math.min(Math.max(24,colWidth*.18),Math.max(15,a.x-5)):Math.abs(b.x-a.x)*.4;
    const d=same?'M '+a.x+' '+a.y+' C '+(a.x-curve)+' '+a.y+' '+(b.x-curve)+' '+b.y+' '+b.x+' '+b.y:'M '+a.x+' '+a.y+' C '+(a.x+(b.x>a.x?curve:-curve))+' '+a.y+' '+(b.x-(b.x>a.x?curve:-curve))+' '+b.y+' '+b.x+' '+b.y;
    let cls='graph-edge'+(edge.basis==='analyst_inference'?' inferred':'')+(isActive?' is-active':'')+(['opposes','tension'].includes(edge.kind)&&isActive?' is-opposing':'')+(dim?' dimmed':'');
    const path=svgElem('path',{d,class:cls,'marker-end':'url(#graph-arrow)'});path.append(svgElem('title',{},relationLabels[edge.kind]+': '+(edge.note_zh??'')));edgeGroup.append(path);
    if(isActive){const middleX=same?a.x-curve*.72:(a.x+b.x)/2;labelGroup.append(svgElem('text',{x:middleX,y:(a.y+b.y)/2-5,class:'edge-label'},relationLabels[edge.kind]??edge.kind));}
  }
  svg.append(edgeGroup,labelGroup);
  for(const n of filtered){const pos=positions.get(String(n.id));const selected=state.selected===String(n.id);const dim=(state.selected&&!connected.has(String(n.id)))||(state.search&&!matches.has(String(n.id)));
    const group=svgElem('g',{class:'graph-node'+(n.epistemic==='unverified_report'||n.epistemic==='attributed_report'?' unverified':'')+(n.epistemic==='analyst_hypothesis'?' hypothesis':'')+(selected?' selected':'')+(dim?' dimmed':''),tabindex:0,role:'button','aria-label':n.label_zh??n.label_en??n.id,'data-node-id':n.id,transform:'translate('+pos.x+','+pos.y+')'});
    group.append(svgElem('rect',{x:7,y:-14,width:Math.min(colWidth-28,190),height:28,rx:3,class:'label-bg'}));
    if(n.epistemic==='analyst_hypothesis'){const r=selected?6.2:4.8;group.append(svgElem('path',{d:'M 0 '+(-r)+' L '+r+' 0 L 0 '+r+' L '+(-r)+' 0 Z',class:'marker'}));}
    else group.append(svgElem('circle',{cx:0,cy:0,r:selected?5.2:3.6,class:'marker'}));
    group.append(svgElem('text',{x:12,y:4},compact(n.label_zh??n.label_en??n.id,Math.max(8,Math.floor((colWidth-42)/12)))));
    group.append(svgElem('title',{},(n.label_zh??'')+'\n'+(n.label_en??'')+'\n'+(epistemicLabels[n.epistemic]??n.epistemic)));
    group.addEventListener('click',()=>chooseNode(n.id));group.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();chooseNode(n.id);}});svg.append(group);
  }
  $('network-count').textContent=filtered.length+' / '+nodes.length+' nodes';
}

function renderDetail(){
  const target=$('node-detail');target.replaceChildren();const node=byId.get(state.selected);
  if(!node){target.append(elem('div','empty','Select any claim to inspect provenance and adjacent links.'));return;}
  const intro=elem('div');intro.append(elem('div','detail-title',node.label_zh??node.label_en??node.id));
  if(node.label_en)intro.append(elem('div','subline',node.label_en));
  const meta=elem('div','detail-meta');meta.append(elem('span','tag',node.actor??'Actor unspecified'));meta.append(elem('span','tag'+(node.epistemic==='unverified_report'?' unverified':''),epistemicLabels[node.epistemic]??node.epistemic));intro.append(meta);
  if(node.note_zh)intro.append(elem('p','detail-note',node.note_zh));
  const quotes=elem('div');quotes.append(elem('h3','','Source Evidence'));showCitations(quotes,node.citations);
  const relations=elem('div','relations-column');relations.append(elem('h3','','Adjacent Relations'));const list=elem('div','relation-list');
  for(const edge of edges.filter(e=>String(e.source)===state.selected||String(e.target)===state.selected)){const other=String(edge.source)===state.selected?edge.target:edge.source;const b=elem('button','relation '+edge.kind);b.type='button';b.append(elem('span','kind',relationLabels[edge.kind]??edge.kind),elem('span','',label(other)));b.setAttribute('aria-label',(relationLabels[edge.kind]??edge.kind)+' '+label(other));b.title=(edge.note_zh??'')+(edge.basis==='analyst_inference'?' (analyst link)':' (source link)');b.addEventListener('click',()=>{state.topic='all';$('topic-filter').value='all';chooseNode(other);});list.append(b);}
  if(!list.children.length)list.append(elem('div','subline','No adjacent links annotated yet; source evidence preserved.'));
  relations.append(list);target.append(intro,quotes,relations);
}

for(const experiment of experiments){const opt=elem('option','',experiment.title_zh??experiment.id);opt.value=experiment.id;$('experiment-select').append(opt);}
$('experiment-select').addEventListener('change',e=>{state.experiment=e.target.value;initExperiment();renderExperiment();});
function currentExperiment(){return experiments.find(e=>String(e.id)===String(state.experiment));}
function initExperiment(){const exp=currentExperiment();state.present=new Set((exp?.variable_nodes??[]).map(String));}
function renderExperiment(){
  const exp=currentExperiment();$('experiment-empty').hidden=!!exp;$('experiment-content').hidden=!exp;
  if(!exp){$('experiment-title').textContent='';$('experiment-description').textContent='';return;}
  $('experiment-select').value=String(exp.id);
  $('experiment-title').textContent=exp.question_zh??exp.title_zh??'';
  $('experiment-description').textContent=exp.description_zh??'Toggle evidence cards to view precomputed support and refutation responses.';
  const replaceMode=exp.intervention_mode==='replace';
  $('variable-heading').textContent=replaceMode?'Counterfactual Condition · Checked = State 1, Unchecked = State 2':'Evidence Cards · Checked = retained, Unchecked = hidden';
  $('intervention-note').textContent=replaceMode?'Unchecking applies explicit substitution; constructed text is not verbatim source fact.':'Hiding evidence does not imply falsity in reality.';
  const list=$('variable-list');list.replaceChildren();
  for(const idValue of exp.variable_nodes??[]){
    const id=String(idValue),node=byId.get(id),on=state.present.has(id);
    const variableLabels=exp.variable_labels?.[id]??{};
    const row=elem('div','variable'+(replaceMode?' replacement-variable':'')+(!on?(replaceMode?' changed-variable':' hidden-variable'):''));
    const lab=elem('label','variable-label'),check=elem('input');
    check.type='checkbox';check.checked=on;check.dataset.variableId=id;
    check.setAttribute('aria-label',(replaceMode?'Toggle condition ':'Retain evidence ')+label(id));
    check.addEventListener('change',()=>{if(check.checked)state.present.add(id);else state.present.delete(id);renderExperiment();});
    const currentLabel=replaceMode?(on?variableLabels.on:variableLabels.off):null;
    lab.append(check,elem('span','variable-name',currentLabel??label(id)));row.append(lab);
    row.append(elem('div','var-id',id+' · '+(replaceMode?(on?'State 1':'State 2 / replaced'):(on?'Retained':'Hidden'))));
    if(replaceMode)row.append(elem('div','var-options','Checked: '+(variableLabels.on??label(id))+'; Unchecked: '+(variableLabels.off??'Explicit replacement')));
    if(node?.citations?.[0])row.append(elem('div','var-quote',compact(node.citations[0].quote,210)));
    list.append(row);
  }
  const ids=(exp.variable_nodes??[]).map(String);const mask=ids.map(id=>state.present.has(id)?'1':'0').join('');
  const world=(exp.worlds??[]).find(w=>String(w.mask)===mask)??(exp.worlds??[]).find(w=>Array.isArray(w.present_nodes)&&[...state.present].sort().join('|')===w.present_nodes.map(String).sort().join('|'));
  const support=world?.support,refutation=world?.refutation;
  $('support-score').textContent=support===1?'Support holds':support===0?'Unsupported in text':'Unmeasured / unknown';
  $('support-score').className='score-value'+(support===1?' positive':'');
  $('refutation-score').textContent=refutation===1?'Refutation holds':refutation===0?'Not refuted in text':'Unmeasured / unknown';
  $('refutation-score').className='score-value'+(refutation===1?' opposing':'');
  $('world-state').textContent=!world?'Combination not recorded':support===1&&refutation===1?'Support and refutation coexist':support===1?'Support evidence only':refutation===1?'Refutation evidence only':support===0&&refutation===0?'Insufficient evidence':'Unresolved semantics remain';
  $('mask-label').textContent=(replaceMode?'State 1 ':'Retained ')+state.present.size+' / '+ids.length+' · '+mask;
  const layers=$('response-layers');layers.replaceChildren();
  for(const [name,a,b]of [['Current evidence',world?.support,world?.refutation],['Matched background mean',world?.background_support,world?.background_refutation],['Residual after background',world?.residual_support,world?.residual_refutation]]){const tr=elem('tr');tr.append(elem('td','',name),elem('td','num',format(a)),elem('td','num',format(b)));layers.append(tr);}
  const controls=$('control-list');controls.replaceChildren();
  $('world-notes').textContent=Array.isArray(world?.notes_zh)?world.notes_zh.join(' '):(world?.notes_zh??'');
  const applied=$('applied-edits');applied.replaceChildren();
  if(world?.edits?.length){applied.append(elem('div','control-name','Applied explicit edits'));for(const edit of world.edits){const p=elem('div','patch');p.append(elem('del','',edit.before??''),elem('span','arrow','->'),elem('ins','',edit.after??(edit.operation==='hide'?'[Hidden]':'')));applied.append(p);}}
  for(const c of exp.controls??[]){const item=elem('div','control-item');item.append(elem('div','control-name','Matched background · '+(c.label_zh??c.id)));for(const patch of c.patches??[]){const p=elem('div','patch');p.append(elem('del','',patch.original??''),elem('span','arrow','->'),elem('ins','',patch.replacement??''));item.append(p);}controls.append(item);}
  $('experiment-basis').textContent=(exp.rules_basis==='explicit_document_condition'?'Basis: explicit document condition.':'Basis: analyst-constructed rules, distinct from source prose.')+' Responses reflect derivability under the logic model, not real-world probability.';
  const assumptions=$('experiment-assumptions');assumptions.replaceChildren();for(const a of exp.assumptions??[])assumptions.append(elem('li','',a));
  $('world-text').textContent=world?.world_text??'Combination unmeasured; never zero-filled.';
  const textlist=$('control-texts');textlist.replaceChildren();
  for(const c of world?.control_texts??[]){textlist.append(elem('div','control-name',c.control_id??c.id??'Background'),elem('pre','world-text',c.text??''));}
  if(!textlist.children.length)textlist.append(elem('div','subline','No background text records available.'));
  const body=$('effects-body');body.replaceChildren();
  const effects=(exp.effects??[]).filter(e=>Array.isArray(e.members)&&e.members.length>=2);
  const selected=effects.filter(e=>{const members=new Set(e.members.map(String));const current=ids.filter(id=>!members.has(id)&&state.present.has(id)).sort().join('|');return current===(e.context??e.context_visible??[]).map(String).filter(id=>ids.includes(id)).sort().join('|');});
  for(const e of selected){const tr=elem('tr');const members=e.members.map(label).join(' + ');const context=(e.context??e.context_visible??[]).map(label).join(', ')||'Other variables hidden';tr.append(elem('td','',members),elem('td','',context),elem('td','',e.channel==='refutation'?'Refutation':'Support'));for(const key of ['raw_effect','background_effect','residual_effect'])tr.append(elem('td',typeof e[key]==='number'&&e[key]<0?'negative':'',format(e[key])));body.append(tr);}
  $('effects-empty').hidden=selected.length>0;
}

for(const doc of docs){const option=elem('option','',doc.filename??doc.doc_id);option.value=doc.doc_id;$('document-select').append(option);}
$('document-select').addEventListener('change',e=>{state.document=e.target.value;state.paragraph=null;renderSources();});
function renderSources(){
  const doc=docById.get(String(state.document))??docs[0];const target=$('source-paragraphs');target.replaceChildren();
  if(!doc){$('source-heading').textContent='';target.append(elem('div','source-empty','No source documents available.'));return;}
  $('document-select').value=String(doc.doc_id);$('source-heading').textContent=doc.filename??doc.doc_id;
  $('document-count').textContent=doc.doc_id+' · '+(doc.paragraphs??[]).length+' source paragraphs';
  for(const p of doc.paragraphs??[]){const section=elem('section','source-paragraph'+(String(p.paragraph_id)===String(state.paragraph)?' is-target':''));section.dataset.paragraph=String(p.paragraph_id);section.append(elem('div','pid',p.paragraph_id),elem('div','text',p.text));target.append(section);}
}

let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(state.view==='network')renderNetwork();},100);});
initExperiment();renderNetwork();renderDetail();renderExperiment();renderSources();
window.FWBGraphExplorer={state,graph,chooseView,chooseNode};
})();
</script>
</body>
</html>'''
    path.write_text(document.replace("__TITLE__", title).replace("__DATA__", payload), encoding="utf-8")

