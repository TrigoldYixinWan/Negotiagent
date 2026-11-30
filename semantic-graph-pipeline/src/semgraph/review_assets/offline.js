/* Portable transport for the same casebook UI. No fetch, server or folder access. */
'use strict';
{
  const packed = JSON.parse(document.getElementById('casebook-data').textContent);
  document.getElementById('casebook-data').remove();
  const decompress = async (base64) => {
    const binary = atob(base64), bytes = new Uint8Array(binary.length);
    for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
  const decode = (bytes) => new TextDecoder().decode(bytes);
  const ready = decompress(packed.core).then(bytes=>JSON.parse(decode(bytes)));
  const readBytes = async (path) => {
    const file = packed.files[path];
    if (!file) throw new Error('Unknown original run file.');
    const bytes = await decompress(file.gzip_base64);
    if (bytes.length!==file.bytes) throw new Error('Original file byte length mismatch.');
    // Integrity verification is available in secure contexts, including local files.
    if (globalThis.crypto?.subtle) {
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      const actual=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
      if (actual!==file.sha256) throw new Error('Original file checksum mismatch.');
    }
    return bytes;
  };
  const readJson = async (path) => JSON.parse(decode(await readBytes(path)));
  const norm = value => String(value).normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
  async function record(core,stage,key) {
    const r=core.records[stage]?.[key];
    if (!r) throw new Error('Unknown stage or record.');
    const result={stage,id:key,record:r,sections:[],links:[],files:[]};
    const section=(title,value)=>result.sections.push({title,value});
    const link=(stage,id,label)=>result.links.push({stage,id,label});
    const records=core.records,nodes=records.source,extract=records.extraction;
    const sid=['source','extraction'].includes(stage)?key:r.function?.source_sentence_id;
    if (extract[sid]) {
      const source=nodes[sid];
      section('Original source unit',source);
      section('Full original paragraph',nodes[source.parent_id]);
      section('B extraction',extract[sid]);
      section('Functional acts with separate attribution',Object.values(records.speakers).filter(a=>a.function.source_sentence_id===sid));
      const concepts=Object.values(records.concepts).filter(c=>c.occurrence_sentence_ids.includes(sid));
      section('C retrieval concepts',concepts);
      const pairs=core.by_sentence[sid]||[];
      result.related_pair_count=pairs.length;result.related_pair_search=sid;
      for (const pid of pairs.slice(0,30)) link('relations',pid,'Pair · '+records.relations[pid].relation_type+' · '+pid);
      for (const cid of core.call_docs[sid.slice(0,3)]||[]) link('calls',cid,'Document call · '+records.calls[cid].task);
      for (const c of concepts) link('concepts',c.concept_id,'Concept · '+c.label);
      result.files=[`sources/${sid.slice(0,3)}.txt`,`b_extraction_raw/${sid.slice(0,3)}.json`,`b_function_speakers_raw/${sid.slice(0,3)}.json`].filter(p=>packed.files[p]);
    }
    if(stage==='source'&&r.type!=='sentence') {
      for(const n of Object.values(nodes)) if(n.parent_id===key) link('source',n.id,n.id+' · '+(n.text||n.filename||'').slice(0,100));
    }
    const pid=r.pair_id;
    if(['matching','relations','edges','counterfactuals'].includes(stage)&&core.queries[pid]) {
      const q=core.queries[pid];
      section('Original endpoints',[nodes[q.source],nodes[q.target]]);
      section('Original candidate matching record',records.matching[pid]);
      section('Ordered A query ledger projection',q);
      section('Accepted B pair assessment',records.relations[pid]);
      section('All semantic claims on the pair',Object.values(records.edges).filter(e=>e.pair_id===pid));
      section('Final counterfactual screening / comparison',records.counterfactuals[pid]);
      section('Related retained model-call batches',core.call_pairs[pid]||[]);
      result.comparison=records.counterfactuals[pid];
      for(const sid of [q.source,q.target]) link('extraction',sid,'Follow source → extraction · '+sid);
      for(const a of core.call_pairs[pid]||[]) link('calls',a.call_id,a.task+' · local '+a.batch_pair_id+' · '+a.basis);
    }
    if(stage==='concepts') {
      for(const sid of r.occurrence_sentence_ids) link('extraction',sid,sid+' · '+(nodes[sid].text||'').slice(0,100));
      result.files=['lexicon.json','c_lexicon_raw.json','c_lexicon_provenance.json','c_matching_tasks.json'];
    }
    if(stage==='calls') {
      result.files=r.files;
      const request=await readJson(key+'/request.json');
      section('Exact stage prompt',request.prompt||'');section('Exact model input',request.input);section('Output JSON schema',request.schema);
      for(const name of ['result.json','last_message.json','execution.json']) if(packed.files[key+'/'+name]) section(name,await readJson(key+'/'+name));
      result.association_count=r.associations.length;
      for(const pid of new Set(r.associations.map(a=>a.pair_id))) link('counterfactuals',pid,'Associated candidate · '+pid);
    }
    if(stage==='release') result.files=[key];
    if(stage==='files') {
      result.files=[key];
      if(/\.(json|jsonl|md|txt|html|yaml|py|mjs)$/i.test(key)) {
        const bytes=await readBytes(key);result.preview=decode(bytes.slice(0,256*1024));result.preview_truncated=bytes.length>256*1024;
      } else result.preview='Binary artifact. Download the complete original file.';
    }
    return result;
  }
  globalThis.pipelineOffline={
    async api(path,p={}) {
      const core=await ready;
      if(path==='/api/overview') return core.overview;
      if(path==='/api/record') return record(core,p.stage,p.id);
      if(path==='/api/list') {
        const summaries=core.summaries[p.stage];
        if(!summaries) throw new Error('Unknown stage.');
        const terms=norm(p.q||'').split(' ').filter(Boolean);
        const endpoint=core.records.extraction[(p.q||'').trim()]&&['matching','relations','edges','counterfactuals'].includes(p.stage)?p.q.trim():null;
        const rows=summaries.filter(r=>(!p.status||r.status===p.status)&&(!p.doc||r.docs.includes(p.doc))&&(!p.tier||r.tier===p.tier)&&terms.every(t=>r._search.includes(t))&&(!endpoint||[core.records[p.stage][r.id].source,core.records[p.stage][r.id].target].includes(endpoint)));
        const offset=Math.max(0,Number(p.offset)||0),limit=Math.min(100,Math.max(1,Number(p.limit)||30));
        return {total:rows.length,offset,limit,rows:rows.slice(offset,offset+limit).map(({_search,...r})=>r)};
      }
      throw new Error('Unknown offline operation.');
    },
    async download(path) {
      const bytes=await readBytes(path),url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
      const a=document.createElement('a');a.href=url;a.download=path.split('/').at(-1);document.body.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    },
    async verifyFile(path) { const bytes=await readBytes(path);return {path,bytes:bytes.length}; },
    async inventory() { return Object.entries(packed.files).map(([path,f])=>({path,bytes:f.bytes,sha256:f.sha256})); },
  };
}
