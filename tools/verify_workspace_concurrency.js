import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { filterWorkspacePlans } from '../web/workspace.js';
import { createPanel } from '../web/app.js';
import { createFixture, element as fakeElement } from './test_harness/fake_dom.mjs';

// Workspace components for original naming revisions and note search.

const root=path.join(import.meta.dirname,'..');

function controls(){const map=new Map();return id=>{if(!map.has(id))map.set(id,{value:'',textContent:'',hidden:false});return map.get(id);};}
function recoveryHarness(){
  const elements=new Map(),events=new Map(),messages=[],pending=[];
  function element(id=''){ const row=fakeElement(id); row.options=[]; const append=row.append.bind(row); row.append=(...items)=>{append(...items);row.options.push(...items);}; row.scrollIntoView=()=>{row.scrolled=true;}; return row; }
  const get=selector=>{if(!elements.has(selector))elements.set(selector,element(selector.replace(/^#/,'')));return elements.get(selector);};
  const hp=element();hp.name='hp';hp.value='20';hp.closest=()=>get('#manual-form');get('#manual-form').querySelectorAll=()=>[hp];
  const context=createFixture(createPanel, {hydrateReference(){},setReferencePortrait(){},bindReferencePreview(){},URLSearchParams,setTimeout:()=>{},$:get,$$:()=>[],document:{activeElement:null,createElement:()=>element(),addEventListener(name,fn){if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}},
    window:{addEventListener(){},requestAnimationFrame:fn=>fn()},view:'workspace',navigationSerial:0,token:'synthetic',panelClient:'synthetic-client',state:null,
    numericalFormDrafts:new Map(),numericalCalculated:new Map(),numericalDrafts:new Map(),fixedNumericalDrafts:new Map(),numericalDetail:null,
    compareSessionUnsaved:false,comparePending:false,compareEditGeneration:0,compareRequest:0,numericalRequest:0,settingsFormGeneration:0,settingsDrafts:new Set(),playDirty:false,manualFormGeneration:0,
    inlineError:(node,text)=>{node.textContent=text;},escapeHTML:String,fmtTime:String,toast:text=>messages.push(text),
    navigate:next=>{context.view=next;context.navigationSerial++;},post:()=>new Promise(resolve=>pending.push(resolve))});
  context.panel.workspace.initWorkspace();
  return {get,hp,context,messages,pending,input(value){hp.value=value;const event={target:hp};for(const fn of events.get('input')||[])fn(event);get('#manual-form').listeners.input(event);}};
}
function savedManualDraft(value='8'){return {draft:{draft_kind:'web-session',draft:{format:2,schema:'denghuo-web-session',manual:{hp:[{value,checked:false}]},numeric:[]}}};}
async function verifyManualSaveOwnership(){
  let checked=0;
  for(const scenario of ['history-copy','current-save','inflight-edit','edited-before-submit','wrong-params']){
    const h=recoveryHarness();h.get('#plan-form').reportValidity=()=>true;
    h.context.FormData=class {get(key){return key==='hp'?h.hp.value:({class:'WARRIOR',ht:'20',depth:'1',branch:'0',level:'1',strength:'10',healing:'0',hunger:'unknown'}[key]);}getAll(){return [];}};
    { h.context.loadWorkspace=async()=>{};h.context.manualUnsaved=true; };
    const params=JSON.parse(JSON.stringify(h.context.manualPayload()));
    if(scenario==='history-copy'||scenario==='wrong-params')h.input('-');
    h.context.savePayload={kind:'manual',entry:null,params,source:{mode:'manual',snapshot_at:null,slot:null}};
    h.context.openPlanSave(h.context.savePayload,null,'合成方案',scenario==='history-copy'?null:'manual');
    const originalSignature=h.context.planDraft.manualSignature||null;
    if(scenario==='edited-before-submit'){h.input('-');h.context.manualFormGeneration++;}
    const saving=h.context.savePlan(false);
    if(scenario==='inflight-edit'){h.input('-');h.context.manualFormGeneration++;}
    h.pending.at(-1)({plan:{id:'e'.repeat(32),record_revision:'f'.repeat(64),kind:'manual',params,name:'合成方案',origin:savePayloadOrigin()}});
    await saving;
    const captured=JSON.parse(JSON.stringify(h.context.collectWebDraft()));
    if(scenario==='current-save'){
      assert.equal(captured.dirty,false);assert.equal(captured.draft.manual,null);assert.equal(h.context.manualSavedPlan.id,'e'.repeat(32));assert(originalSignature);
    }else{
      assert(captured.dirty,scenario);assert.equal(captured.draft.manual.hp[0].value,'-',scenario);assert.equal(h.context.manualSavedPlan,null,scenario);
    }
    if(scenario==='history-copy'||scenario==='wrong-params')assert.equal(originalSignature,null,scenario);
    checked++;
  }
  return checked;
}
function savePayloadOrigin(){return {mode:'manual',snapshot_at:null,slot:null};}
async function verifyRecoveredManualSaveOwnership(){
  let checked=0;
  for(const scenario of ['matching-owner','different-raw','legacy-owner','different-payload']){
    const setup=()=>{const h=recoveryHarness();h.get('#plan-form').reportValidity=()=>true;h.context.FormData=class {get(key){return key==='hp'?h.hp.value:({class:'WARRIOR',ht:'20',depth:'1',branch:'0',level:'1',strength:'10',healing:'0',hunger:'unknown'}[key]);}getAll(){return [];}};h.context.loadWorkspace=async()=>{};return h;};
    const original=setup();{ original.context.manualUnsaved=true;original.context.openPlanSave({kind:'manual',entry:null,params:original.context.manualPayload(),source:{mode:'manual',snapshot_at:null,slot:null}},null,'恢复命名','manual'); };
    const draft=JSON.parse(JSON.stringify(original.context.collectWebDraft().draft));
    if(scenario==='different-raw')draft.manual.hp[0].value='19';
    if(scenario==='legacy-owner')delete draft.open_plan.manual_signature;
    if(scenario==='different-payload')draft.open_plan.payload.params.hp=18;
    const h=setup(),loading=h.context.loadUnfinishedDraft("original");h.pending[0]({draft:{draft_kind:'web-session',draft}});await loading;
    assert.equal(h.hp.value,scenario==='different-raw'?'19':'20');
    assert.equal(!!h.context.planDraft.manualSignature,scenario==='matching-owner',scenario);
    const saving=h.context.savePlan(false);h.pending.at(-1)({plan:{id:'a'.repeat(32),record_revision:'b'.repeat(64),kind:'manual',params:draft.open_plan.payload.params,name:'恢复命名',origin:savePayloadOrigin()}});await saving;
    assert.equal(h.context.manualUnsaved,scenario!=='matching-owner',scenario);
    assert.equal(h.context.collectWebDraft().draft.manual!==null,scenario!=='matching-owner',scenario);checked++;
  }
  return checked;
}
await (async()=>{
  const manualOwnershipCases=await verifyManualSaveOwnership();
  const recoveredOwnershipCases=await verifyRecoveredManualSaveOwnership();
  const context=createFixture(createPanel, {hydrateReference(){},setReferencePortrait(){},bindReferencePreview(){},});
  const rows=[{id:'a',name:'Alpha',kind:'numeric',updated:20,note:'蛇层备选\nTARGET Beta'},
    {id:'b',name:'Beta',kind:'alchemy',updated:30,note:'蛇层备选'},{id:'c',name:'Gamma',kind:'numeric',updated:10}];

  assert.deepEqual(Array.from(filterWorkspacePlans(rows,' 蛇层备选 ').map(r=>r.id)),['b','a']);
  assert.deepEqual(Array.from(filterWorkspacePlans(rows,'target beta','numeric').map(r=>r.id)),['a']);
  assert.deepEqual(Array.from(filterWorkspacePlans(rows,'蛇层备选','all','name').map(r=>r.id)),['a','b']);
  assert.equal(rows[0].note,'蛇层备选\nTARGET Beta');
  let checked=0;
  for(const kind of ['numeric','equipment','manual','alchemy','character']){
    const get=controls();get('#plan-name').value='B 未完成';get('#plan-note').value='B 原始备注';
    const prior={id:'a'.repeat(32),record_revision:'1'.repeat(64),kind,name:'原名称',note:'原备注',origin:{mode:'example'}};
    const payload={kind,entry:kind==='numeric'?'items.potions.potionofhealing':null,params:{hp:10},source:prior.origin};
    const capture=createFixture(createPanel, {hydrateReference(){},setReferencePortrait(){},bindReferencePreview(){},$:get,webDirtySummary:()=>[],fixedNumericalDrafts:new Map(),numericalFormDrafts:new Map(),
      numericalCalculated:new Map(),numericalDrafts:new Map(),numericalDetail:null,manualUnsaved:false,compareSessionUnsaved:false,
      settingsDrafts:new Map(),planNameDrafts:new Map(),planNoteDrafts:new Map(),planMetaOriginals:new Map(),planDraft:{payload,existing:prior}});

    const raw=capture.collectWebDraft().draft;
    assert.equal(raw.open_plan.existing_revision,prior.record_revision,kind);
    const latest={...prior,record_revision:'2'.repeat(64),name:'A 新名称',note:'A 新备注',params:{hp:20}};
    for(const legacy of [false,true]){
      const draft=JSON.parse(JSON.stringify(raw));if(legacy)delete draft.open_plan.existing_revision;
      let opened,warning='';
      const load=createFixture(createPanel, {hydrateReference(){},setReferencePortrait(){},bindReferencePreview(){},webEditorVersion:()=>0,unfinishedDraftRequest:0,draftRecoveryEditGeneration:0,navigationSerial:0,webEditingFrozen:false,URLSearchParams,$:get,webDirtySummary:()=>[],post:async()=>({draft:{draft}}),getJSON:async()=>({plan:latest}),
        openPlanSave:(args,existing,name)=>{opened={args,existing,name};},toast(){},inlineError:(target,text)=>{if(target===get('#plan-error'))warning=text;},
        planNameDrafts:new Map(),planNoteDrafts:new Map(),planMetaOriginals:new Map()});
      load.planLabels={[kind]:kind};await load.loadUnfinishedDraft("own-draft");
      assert.equal(opened.existing.record_revision,legacy?'':prior.record_revision,kind);
      assert.notEqual(opened.existing.record_revision,latest.record_revision,kind);
      assert.equal(opened.args.params.hp,10);assert.equal(opened.existing.note,'原备注');
      assert.equal(get('#plan-name').value,'B 未完成');assert.equal(get('#plan-note').value,'B 原始备注');
      assert.match(warning,/关联方案已变化/);checked++;
    }
  }
  let recoveryCases=0;
  // A later lookup may fail after the manual form is prepared. Retry the identical record.
  const staged=recoveryHarness(),record=savedManualDraft(' 08 ');
  record.draft.draft.open_plan={payload:{kind:'manual',params:{}},existing_id:'a'.repeat(32),
    existing_revision:'b'.repeat(64),name:'',note:''};
  staged.context.getJSON=async()=>{throw new Error('late lookup failed');};
  const before=[staged.context.manualUnsaved,staged.context.manualFormGeneration,staged.context.draftRecoveryEditGeneration,staged.context.navigationSerial].join("/");
  let reading=staged.context.loadUnfinishedDraft("same");staged.pending.shift()(record);await reading;
  assert.match(staged.get('#draft-error').textContent,/late lookup failed/);
  assert.equal(staged.hp.value,'20');
  assert.equal([staged.context.manualUnsaved,staged.context.manualFormGeneration,staged.context.draftRecoveryEditGeneration,staged.context.navigationSerial].join("/"),before);
  staged.context.getJSON=async()=>({plan:{id:'a'.repeat(32),kind:'manual',record_revision:'b'.repeat(64)}});
  reading=staged.context.loadUnfinishedDraft("same");staged.pending.shift()(record);await reading;
  assert.equal(staged.hp.value,' 08 ');assert(staged.context.manualUnsaved);assert.equal(staged.get('#plan-name').value,'');
  const frozen=recoveryHarness(),freezeRecord=savedManualDraft();
  freezeRecord.draft.draft.open_plan=record.draft.draft.open_plan;
  let finishLookup;frozen.context.getJSON=()=>new Promise(resolve=>{finishLookup=resolve;});
  const freezeRead=frozen.context.loadUnfinishedDraft("frozen");frozen.pending.shift()(freezeRecord);
  await new Promise(setImmediate);frozen.context.webEditingFrozen=true;finishLookup({plan:{kind:'manual'}});await freezeRead;
  assert.equal(frozen.hp.value,'20');assert(!frozen.context.manualUnsaved);assert.equal(frozen.context.manualFormGeneration,0);

  const collision=recoveryHarness(),conflictingDraft=savedManualDraft('8');
  conflictingDraft.draft.draft.numeric=['17','31'].map((hp,index)=>({
    identity:'items.potions.potionofhealing',raw:{hp},saved_id:String(index+1).repeat(32)
  }));
  const lookedUp=[];
  collision.context.getJSON=async url=>{
    if(url.startsWith('/api/values?'))return {inputs:[{key:'hp'}],blocks:[]};
    lookedUp.push(new URLSearchParams(url.split('?')[1]).get('id'));
    throw Object.assign(new Error('deleted'),{status:404});
  };
  const conflict=collision.context.loadUnfinishedDraft('two-deleted');
  collision.pending.shift()(conflictingDraft);await conflict;
  assert.deepEqual(lookedUp,conflictingDraft.draft.draft.numeric.map(item=>item.saved_id));
  assert.match(collision.get('#draft-error').textContent,/多份数值草稿/);
  assert.equal(collision.hp.value,'20');assert.equal(collision.context.manualFormGeneration,0);
  assert.equal(collision.context.numericalFormDrafts.size,0);assert.equal(collision.context.numericalDetail,null);
  assert.deepEqual(conflictingDraft.draft.draft.numeric.map(item=>item.raw.hp),['17','31']);

  const naming=recoveryHarness(),payload={kind:'manual',entry:null,params:{hp:9}};
  naming.context.payload=payload;naming.context.openPlanSave(naming.context.payload,null,'first');
  const firstKey=naming.context.planDraft.key;naming.get('#plan-name').value='';naming.get('#plan-note').value='第一份';
  naming.get('#plan-dialog').listeners.close();naming.context.openPlanSave(naming.context.payload,null,'second');
  const secondKey=naming.context.planDraft.key;assert.notEqual(firstKey,secondKey);
  assert.equal(naming.get('#plan-name').value,'second');naming.get('#plan-note').value='第二份';
  naming.get('#plan-dialog').listeners.close();naming.context.resume=firstKey;naming.context.openPlanSave(naming.context.payload,null,'fallback',null,naming.context.resume);
  assert.equal(naming.get('#plan-name').value,'');assert.equal(naming.get('#plan-note').value,'第一份');
  assert.equal(naming.context.planNoteDrafts.size,2);
  naming.get('#plan-dialog').listeners.close();
  const resumeButtons=naming.get('#workspace-naming-drafts').children;
  assert.equal(resumeButtons.length,2);resumeButtons[0].listeners.click();
  assert.equal(naming.get('#plan-note').value,'第一份');assert.equal(naming.get('#plan-name').value,'');

  const buffs=recoveryHarness(),tag=buffs.get('tag'),seen=[];
  buffs.context.state={data:{buffs:[{name:'治疗'}],tips:[]},stale:false};
  buffs.context.snapshotViewOwner=()=>1;buffs.context.$$=selector=>selector==='#hero-tags .tag.warn'?[tag]:[];
  tag.setAttribute=()=>{};tag.closest=()=>tag;
  buffs.context.openBuffReference=buff=>seen.push(buff.name);
  { buffs.context.decisionState={message:'',options:[]};buffs.context.renderDecisions();buffs.context.state.stale=true;buffs.context.renderDecisions(); };
  assert.equal(tag.listeners.click,undefined);
  buffs.get('#hero-tags').listeners.click({type:'click',target:tag});assert.deepEqual(seen,['治疗']);
  const numeric=recoveryHarness(),select=numeric.get('legacy-choice');
  select.tagName='SELECT';select.options=[{value:'known'}];select.dataset.valueKey='mode';
  Object.defineProperty(select,'value',{get(){return this.selected||'';},set(value){this.selected=this.options.some(o=>o.value===value)?value:'';}});
  numeric.context.$$=selector=>selector==='[data-value-key]'?[select]:[];
  Object.assign(numeric.context,{getJSON:async()=>({inputs:[{key:'mode'}],blocks:[]}),showDetail(){},setDetailEntry(){},showPlanNote(){},
    loadNumericalDetail(){numeric.context.numericalDetail={inputs:[{key:'mode'}]};},refreshNumericalOrigin(){}});

  await numeric.context.restoreNumericSession({identity:'item.fixture',raw:{mode:'旧选项'}});
  assert.equal(select.value,'旧选项');assert.equal(numeric.context.compactNumeric(numeric.context.numericalDetail,'item.fixture').raw.mode,'旧选项');
  const changed=recoveryHarness(),original=savedManualDraft();
  const restoring=changed.context.loadUnfinishedDraft("original");changed.input('17');changed.pending[0](original);await restoring;
  assert.equal(changed.hp.value,'17');assert(changed.context.manualUnsaved);assert.match(changed.get('#draft-error').textContent,/新编辑|当前输入/);
  assert(!changed.messages.some(text=>text.startsWith('已找回原始草稿')));assert.equal(original.draft.draft.manual.hp[0].value,'8');recoveryCases++;
  const normal=recoveryHarness(),loading=normal.context.loadUnfinishedDraft("original");normal.pending[0](savedManualDraft());await loading;
  assert.equal(normal.hp.value,'8');assert(normal.context.manualUnsaved);assert(normal.messages.some(text=>text.startsWith('已找回原始草稿')));recoveryCases++;
  const dirty=recoveryHarness();dirty.input('17');await dirty.context.loadUnfinishedDraft("original");
  assert.equal(dirty.pending.length,0);assert.equal(dirty.hp.value,'17');assert.match(dirty.get('#draft-error').textContent,/当前有未保存草稿/);recoveryCases++;
  const moved=recoveryHarness(),oldPage=moved.context.loadUnfinishedDraft("original");moved.context.navigationSerial++;moved.pending[0](savedManualDraft());await oldPage;
  assert.equal(moved.hp.value,'20');assert(!moved.messages.some(text=>text.startsWith('已找回原始草稿')));recoveryCases++;
  const concurrent=recoveryHarness(),first=concurrent.context.loadUnfinishedDraft("first"),second=concurrent.context.loadUnfinishedDraft("second");
  concurrent.pending[1](savedManualDraft('9'));await second;concurrent.pending[0](savedManualDraft('8'));await first;assert.equal(concurrent.hp.value,'9');recoveryCases++;
  const withNaming=recoveryHarness();withNaming.context.getJSON=async()=>({plan:{id:'c'.repeat(32),kind:'manual',record_revision:'d'.repeat(64),name:'original',note:'',origin:{mode:'example'}}});
  withNaming.context.openPlanSave=()=>{};withNaming.context.namingDraft=savedManualDraft();
  withNaming.context.namingDraft.draft.draft.open_plan={payload:{kind:'manual',params:{}},existing_id:'c'.repeat(32),existing_revision:'d'.repeat(64),name:'unfinished name',note:'unfinished note'};
  const restoreWithNaming=withNaming.context.loadUnfinishedDraft("manual-and-name");withNaming.pending[0](withNaming.context.namingDraft);await restoreWithNaming;
  assert.equal(withNaming.hp.value,'8');assert.equal(withNaming.context.view,'manual');assert.equal(withNaming.get('#plan-name').value,'unfinished name');
  assert.equal(withNaming.get('#draft-error').textContent,'');assert(withNaming.messages.some(text=>text.startsWith('已找回原始草稿')));recoveryCases++;

  function characterHarness(){
    const h=recoveryHarness();h.context.document.createElement=()=>h.get('option-'+Math.random());h.context.cleanStoredOrigin=value=>value||{mode:'example'};
    h.context.getJSON=()=>new Promise(resolve=>h.pending.push(resolve));h.context.panel.character.initCharacter();
    h.context.plan={id:'c'.repeat(32),name:'saved character',params:{format:1,base_strength:8,rings:[],strongman:0,adrenaline:0,magic_immune:false,spirit_form:false,spirit_ring:null,spirit_level:null,spirit_cursed:null},origin:{mode:'example'}};
    h.context.result={params:h.context.plan.params,strength:{usable:true,effective:8,components:{base:8,might_rings:0,strongman:0,adrenaline:0}},boundary:'synthetic'};return h;
  }
  const character=characterHarness(),opening=character.context.openCharacterPlan(character.context.plan,character.context.result,false);
  character.get('#character-base').value='17';character.get('#character-form').listeners.input();character.pending[0]({entries:[]});assert.equal(await opening,false);
  assert.equal(character.get('#character-base').value,'17');assert(character.context.characterDirty&&character.context.characterUnsaved);assert.match(character.get('#character-error').textContent,/新编辑/);recoveryCases++;
  const unchanged=characterHarness(),openingNormally=unchanged.context.openCharacterPlan(unchanged.context.plan,unchanged.context.result,false);unchanged.pending[0]({entries:[]});assert.equal(await openingNormally,true);
  assert.equal(Number(unchanged.get('#character-base').value),8);assert(!(unchanged.context.characterDirty||unchanged.context.characterUnsaved));recoveryCases++;
  assert(unchanged.get('#character-disclosure').open);assert(unchanged.get('#character-base').focused);
  const opener={focus(){this.focused=true;}},savedRow={dataset:{planId:'c'.repeat(32)},querySelector:()=>opener};
  unchanged.get('#workspace-plans').children=[savedRow];unchanged.get('#workspace-search').value='retained filter';
  unchanged.context.document.querySelector=()=>null;unchanged.context.rememberWorkspaceDetailFocus('c'.repeat(32));
  unchanged.get('#character-back-to-plans').listeners.click();
  assert(!unchanged.get('#character-disclosure').open);assert(opener.focused);
  assert.equal(unchanged.get('#workspace-search').value,'retained filter');recoveryCases++;
  unchanged.get('#workspace-character-open').listeners.click();
  assert(unchanged.get('#character-disclosure').open);assert(unchanged.get('#character-editor').scrolled);
  unchanged.get('#character-back-to-plans').listeners.click();
  assert(unchanged.get('#workspace-search').focused);recoveryCases++;
  const recovered=characterHarness();recovered.context.raw={format:1,form:{'character-base':[{value:'invalid raw',checked:false}]}};
  recovered.get('#character-form').querySelectorAll=()=>[recovered.get('#character-base')];
  const restoreOnly=recovered.context.restoreCharacterDraft(recovered.context.raw);recovered.pending[0]({entries:[]});await restoreOnly;
  assert(recovered.get('#character-disclosure').open);assert.equal(recovered.get('#character-base').value,'invalid raw');
  assert(recovered.context.characterDirty&&recovered.context.characterUnsaved);assert.equal(recovered.context.characterResult,null);recoveryCases++;
  const dependency=characterHarness();dependency.context.raw={format:1,form:{},saved:{id:'c'.repeat(32),record_revision:'d'.repeat(64)}};
  dependency.context.restoreNamedForm=()=>{throw new Error('New input must not be overwritten');};
  const restoreCharacter=dependency.context.restoreCharacterDraft(dependency.context.raw);dependency.pending[0]({entries:[]});await new Promise(resolve=>setImmediate(resolve));
  dependency.get('#character-base').value='17';dependency.get('#character-form').listeners.input();dependency.pending[1]({plan:{kind:'character'}});
  await assert.rejects(restoreCharacter,/角色条件已修改/);assert.equal(dependency.get('#character-base').value,'17');assert(dependency.context.characterUnsaved);recoveryCases++;
  const retry=characterHarness(),catalogRequests=[];
  retry.context.getJSON=()=>new Promise((resolve,reject)=>catalogRequests.push({resolve,reject}));
  const originalLoad=retry.context.loadCharacterCatalog();assert.equal(retry.context.loadCharacterCatalog(),originalLoad);assert.equal(catalogRequests.length,1);
  catalogRequests[0].reject(new Error('offline'));assert.equal(await originalLoad,false);
  assert.match(retry.get('#character-error').textContent,/重新刷新/);
  retry.get('#character-base').value='17';retry.get('#character-ring-0').value='unknown';retry.get('#character-spirit-ring').value='items.rings.ringofmight';
  retry.context.initializeCharacterScene({});const recoveredCatalog=retry.context.loadCharacterCatalog();assert.equal(catalogRequests.length,2);
  catalogRequests[1].resolve({entries:[{id:'items.rings.ringofmight',name:'根骨之戒'},{id:'items.rings.ringofhaste',name:'疾速之戒'},{id:'items.rings.ringofmight$nested',name:'内部类'}]});assert.equal(await recoveredCatalog,true);
  assert.equal(retry.get('#character-base').value,'17');assert.equal(retry.get('#character-ring-0').value,'unknown');assert.equal(retry.get('#character-spirit-ring').value,'items.rings.ringofmight');
  assert.equal(retry.get('#character-error').textContent,'');
  for(const id of ['#character-ring-0','#character-ring-1','#character-spirit-ring'])assert.deepEqual(retry.get(id).options.map(option=>option.value),['items.rings.ringofmight','items.rings.ringofhaste']);
  { retry.context.initializeCharacterScene({});retry.context.initializeCharacterScene({}); };await retry.context.loadCharacterCatalog();assert.equal(catalogRequests.length,2);assert.equal(retry.get('#character-ring-0').options.length,2);
  const otherError=characterHarness();let attempts=0;otherError.context.getJSON=async()=>{if(!attempts++)throw new Error('offline');return {entries:[]};};
  assert.equal(await otherError.context.loadCharacterCatalog(),false);otherError.get('#character-error').textContent='基础力量需要核对';assert.equal(await otherError.context.loadCharacterCatalog(),true);assert.equal(otherError.get('#character-error').textContent,'基础力量需要核对');
  console.log(JSON.stringify({passed:true,manual_save_ownership_cases:manualOwnershipCases,recovered_manual_ownership_cases:recoveredOwnershipCases,original_and_legacy_naming_cases:checked,note_search_cases:4,recovery_race_cases:recoveryCases,character_catalog_recovery:true,scope:'actual components with deferred IO; browser E2E recorded separately'}));
})().catch(error=>{console.error(error);process.exitCode=1;});
