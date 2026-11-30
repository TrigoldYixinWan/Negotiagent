'use strict';
const $ = (id) => document.getElementById(id);
const state = { stage: 'extraction', q: '', status: '', doc: '', tier: '', offset: 0, id: '' };
let overview, listVersion = 0, detailVersion = 0, searchTimer;
const count = (n) => Number(n).toLocaleString('en-US');
function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = String(text);
  if (className) el.className = className;
  return el;
}
function append(parent, tag, text, className) {
  const el = node(tag, text, className); parent.append(el); return el;
}
function action(parent, label, fn, className) {
  const el = append(parent, 'button', label, className);
  el.type = 'button'; el.addEventListener('click', fn); return el;
}
function error(e) { $('error').hidden = false; $('error').textContent = e.message || String(e); }
async function api(path, params = {}) {
  if (globalThis.pipelineOffline) return globalThis.pipelineOffline.api(path, params);
  const response = await fetch(path + '?' + new URLSearchParams(params));
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'Unable to read this record.');
  return value;
}
function jsonSection(parent, title, value, open = false) {
  const d = append(parent, 'details'); append(d, 'summary', title); d.open = open;
  const render = () => {
    if (!d.querySelector('pre')) append(d, 'pre', typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  };
  if (open) render();
  d.addEventListener('toggle', () => { if (d.open) render(); });
  return d;
}
function storeHash() {
  const params = new URLSearchParams(Object.entries(state).filter(([,v]) => v !== '' && v !== 0));
  history.replaceState(null, '', '#' + params);
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  state.stage = overview.stages.some(s => s.id === p.get('stage')) ? p.get('stage') : 'extraction';
  for (const k of ['q','status','doc','tier','id']) state[k] = p.get(k) || '';
  state.offset = Math.max(0, Number(p.get('offset')) || 0);
}
function clearFilters() {
  Object.assign(state, { q: '', status: '', doc: '', tier: '', offset: 0 });
}
function synchronize() {
  for (const [control,key] of [['search','q'],['status','status'],['document','doc'],['tier','tier']]) $(control).value = state[key];
  const stage = overview.stages.find(s => s.id === state.stage);
  $('stage-title').textContent = stage.label;
  $('stage-description').textContent = stage.description;
  const select = $('status'); select.replaceChildren(node('option','All states')); select.firstChild.value = '';
  for (const [value,n] of Object.entries(stage.statuses)) {
    const option = append(select,'option', `${value || '(no status)'} · ${count(n)}`); option.value = value;
  }
  select.value = state.status;
  $('tier').disabled = !['matching','relations','edges','counterfactuals'].includes(state.stage);
  for (const b of $('stages').children) {
    b.classList.toggle('active', b.dataset.stage === state.stage);
    b.setAttribute('aria-current', b.dataset.stage === state.stage ? 'page' : 'false');
  }
}
async function navigate(stage, id = '', query = '') {
  clearFilters(); Object.assign(state, { stage, id, q: query });
  synchronize(); storeHash(); await list();
  if (id) await detail(id); else { ++detailVersion; $('detail').hidden = true; }
}
async function list() {
  const version = ++listVersion;
  $('result-count').textContent = 'Reading records…';
  try {
    const value = await api('/api/list', state);
    if (version !== listVersion) return;
    $('result-count').textContent = `${count(value.total)} matching / ${count(overview.stages.find(s=>s.id===state.stage).count)} records`;
    $('page-count').textContent = value.total ? `${count(value.offset+1)}–${count(Math.min(value.offset+value.limit,value.total))}` : '0';
    $('previous').disabled = !state.offset;
    $('next').disabled = value.offset + value.limit >= value.total;
    const root = $('rows'); root.replaceChildren();
    if (!value.rows.length) append(root,'p','No matching records. Clear filters to see the complete stage.','note');
    for (const row of value.rows) {
      const b = action(root,'',() => { state.id = row.id; storeHash(); detail(row.id).catch(error); }, 'record' + (row.id===state.id?' selected':''));
      b.dataset.id = row.id;
      const title = append(b,'div',undefined,'record-title');
      append(title,'strong',row.label || row.id);
      if (row.status) append(title,'span',row.status,'badge '+row.status.replace(/[^a-z_-]/g,''));
      append(b,'div',row.id + (row.tier?' · '+row.tier:''),'record-id');
      append(b,'div',row.text,'record-text');
    }
  } catch(e) { if (version===listVersion) error(e); }
}
function comparison(root, c) {
  append(root,'h3','Fixed-probe text comparison');
  const box = append(root,'div',undefined,'callout');
  append(box,'strong',c.status);
  append(box,'p',c.probe || 'No eligible fixed probe was constructed for this screening.');
  if (c.opposing_target) append(box,'p','Opposing target · '+c.opposing_target,'note');
  if (c.validation?.rationale || c.rationale) append(root,'p',c.validation?.rationale || c.rationale);
  for (const edit of c.edits || []) {
    const patch = append(root,'p',undefined,'patch'); append(patch,'span',edit.sentence_id+' · ');
    append(patch,'del',edit.old_text); append(patch,'span',' → '); append(patch,'ins',edit.new_text);
  }
  if (c.edits?.length) {
    append(root,'p',`Edit axis · ${c.edit_axis} | Edit valid · ${c.edit_valid ?? 'unknown'} | Binding · ${c.binding_ok ?? 'unknown'} | Scope · ${c.scope_ok ?? 'unknown'}`,'note');
    if (c.preserved_conditions?.length) append(root,'p','Preserved conditions · '+c.preserved_conditions.join(' · '),'note');
    if (c.target_binding_note) append(root,'p',c.target_binding_note,'note');
  }
  const channels = ['original_support','original_refutation','edited_support','edited_refutation'];
  const valid = c.status==='validated' && c.edit_valid===true && c.binding_ok===true && c.scope_ok===true && channels.every(k=>c[k]===0||c[k]===1);
  if (valid) {
    const table = append(root,'table');
    append(table,'caption','Independent model judgments: 0/1 labels, not probabilities or real-world causal strength.');
    const head = append(append(table,'thead'),'tr');
    for (const label of ['Channel','Original','Edited','Change']) append(head,'th',label);
    const body = append(table,'tbody');
    for (const [label,key] of [['Support','support'],['Refutation','refutation']]) {
      const tr = append(body,'tr'), a=c['original_'+key],b=c['edited_'+key],d=b-a;
      for (const text of [label,a,b,(d>0?'+':'')+d]) append(tr,'td',text);
    }
  } else append(root,'p','No validated numeric effect. Invalid, unresolved and not-applicable outcomes are not zero effects.','callout warn');
  if (c.original_text || c.edited_text) {
    const worlds=append(root,'div',undefined,'worlds');
    for (const [title,text] of [['Original packet',c.original_text],['Edited packet',c.edited_text]]) {
      const col=append(worlds,'div'); append(col,'h3',title); append(col,'pre',text || 'No edited world was constructed.');
    }
    append(root,'p','These are the disclosed context packets, not necessarily the whole document or corpus.','note');
  }
  for (const e of c.validation?.evidence || []) {
    const block=append(root,'blockquote'); append(block,'div',`${e.world} · ${e.channel} · ${e.sentence_id}`,'note'); append(block,'div',e.quote);
  }
}
async function detail(id, focus = true) {
  const version=++detailVersion, stage=state.stage;
  try {
    const value=await api('/api/record',{stage,id});
    if (version!==detailVersion) return;
    const root=$('detail'); root.hidden=false; root.replaceChildren();
    const head=append(root,'div',undefined,'detail-heading');
    const title=append(head,'div'); append(title,'h2',overview.stages.find(s=>s.id===stage).label); append(title,'p',id,'mono');
    action(head,'Copy case link',async()=>{try{await navigator.clipboard.writeText(location.href);}catch(e){error(new Error('Copy the address bar to keep this case link.'));}});
    if (stage==='calls') append(root,'p',value.record.lineage_note,'callout warn');
    if (value.comparison) comparison(root,value.comparison);
    if (value.preview!==undefined) {
      if (value.preview_truncated) append(root,'p','Preview shows the first 256 KiB only. Download below for every original byte.','callout warn');
      if (value.record.bytes===0) append(root,'p','This original file is empty. It is retained as-is; no cases have been invented.','callout');
      append(root,'pre',value.preview);
    }
    if (value.files.length) {
      append(root,'h3','Original files');
      const links=append(root,'div',undefined,'file-links');
      for (const path of value.files) {
        const row=append(links,'div',undefined,'file-row');
        action(row,path,()=>navigate('files',path).catch(error));
        const a=append(row,'a','Download'); a.href='/raw?'+new URLSearchParams({path}); a.setAttribute('download','');
        if (globalThis.pipelineOffline) {
          a.href='#';
          a.addEventListener('click',async e=>{e.preventDefault();try{await globalThis.pipelineOffline.download(path);}catch(e){error(e);}});
        }
      }
    }
    if (value.related_pair_count!==undefined) {
      append(root,'h3',`${count(value.related_pair_count)} related candidate pairs`);
      action(root,'Browse every pair involving this source',()=>navigate('matching','',value.related_pair_search).catch(error));
      append(root,'p','The shortcuts below show up to 30 pairs; the button opens the full paginated result set.','note');
    }
    if (value.links.length) {
      append(root,'h3','Follow this case');
      const links=append(root,'div',undefined,'links');
      for (const item of value.links) action(links,item.label,()=>navigate(item.stage,item.id).catch(error));
    }
    for (const section of value.sections) jsonSection(root,section.title,section.value,section.title==='Original source unit');
    jsonSection(root,'Complete stored record',value.record);
    for (const b of $('rows').children) b.classList.toggle('selected', b.dataset.id===id);
    if (focus) {root.scrollIntoView({behavior:'smooth',block:'start'}); root.focus({preventScroll:true});}
  } catch(e) {if (version===detailVersion) error(e);}
}
async function boot() {
  overview=await api('/api/overview');
  document.title='Pipeline Casebook · '+overview.run;
  $('summary').replaceChildren();
  for (const text of [overview.run,`${count(overview.file_count)} original files`,`${(overview.file_bytes/1e6).toFixed(1)} MB`,globalThis.pipelineOffline?'Offline · All files embedded':'Read-only · No inference']) append($('summary'),'span',text,'metric');
  for (const stage of overview.stages) {
    const b=action($('stages'),'',()=>navigate(stage.id).catch(error),'stage'); b.dataset.stage=stage.id;
    append(b,'span',stage.label); append(b,'span',count(stage.count));
  }
  for (const doc of overview.documents) { const option=append($('document'),'option',doc.id+' · '+doc.filename); option.value=doc.id; }
  append($('limits'),'p',overview.limits,'note');
  jsonSection($('limits'),'Open qualitative review items',overview.quality_followups);
  jsonSection($('limits'),'Release-wide coverage',overview.coverage);
  const samples=[
    ['Conditional commitment','counterfactuals','pair_83d4b74c7eef9e3118d6a597bb5a69797e03518c011f5a47fe9e3955dbaa75a7'],
    ['Patient / companion condition','counterfactuals','pair_6a77646cd0e8d34a9f286cb1b5e0b27f0cfc46b99964f2451fdb603d268c640a'],
    ['A short yes without keyword overlap','matching','pair_67e0ce614a4825a4612a290fecc3a40a80b72c86254a2b144b5c1a835cbc3c12'],
    ['Unresolved exact-term retrieval','concepts',''],
  ];
  for (const [label,stage,id] of samples) action($('examples'),label,async()=>{
    await navigate(stage,id);
    if (!id) {state.status='unresolved_exact_only';synchronize();storeHash();await list();}
  });
  $('filters').addEventListener('submit',e=>e.preventDefault());
  $('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{state.q=$('search').value;state.offset=0;storeHash();list();},220);});
  for (const [control,key] of [['status','status'],['document','doc'],['tier','tier']]) $(control).addEventListener('change',()=>{state[key]=$(control).value;state.offset=0;storeHash();list();});
  $('reset').addEventListener('click',()=>{clearFilters();synchronize();storeHash();list();});
  $('previous').addEventListener('click',()=>{state.offset=Math.max(0,state.offset-30);storeHash();list();});
  $('next').addEventListener('click',()=>{state.offset+=30;storeHash();list();});
  window.addEventListener('hashchange',()=>{readHash();synchronize();list();if(state.id)detail(state.id,false);else{$('detail').hidden=true;++detailVersion;}});
  readHash();synchronize();await list();if(state.id)await detail(state.id,false);
}
boot().catch(error);
