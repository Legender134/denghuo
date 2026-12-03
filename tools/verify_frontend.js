import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { escapeHTML, validRawNumericForm } from '../web/core/dom.js';
import { createPanel } from '../web/app.js';
import { createFixture, element as fakeElement, fakeClock, fakeDocument } from './test_harness/fake_dom.mjs';

// Isolated component tests: no browser, user settings, or game manipulation.

const root=path.resolve(import.meta.dirname,'..');
const rawNumberIds=new Set([...fs.readFileSync(path.join(root,'web/index.html'),'utf8').matchAll(/<input\b(?=[^>]*data-raw-number)[^>]*\bid="([^"]+)"[^>]*>/g)].map(match=>match[1]));
function formControls(selector,controls){return selector==='[data-raw-number]'?controls.filter(input=>rawNumberIds.has(input.id)||input.dataset.compareKey):controls;}
function element(id=''){ const node=fakeElement(id); node.open=true; node.closest=()=>node; node.querySelector=selector=>selector.startsWith('option[')?fakeElement():null; return node; }
function clearNumericListeners(elements){
  for(const [selector,control] of elements)if(/^#(?:values-|value-calculator)/.test(selector)){control.handlers.clear();control.listeners={};}
}
function harness(){
  const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,element(id.replace(/^#/,'')));return elements.get(id);};
  const context=createFixture(createPanel, {webEditorVersion:()=>0,panelClient:'test-client',AbortController,setTimeout,clearTimeout,URL,URLSearchParams,Map,Set,Number,String,Math,Promise,JSON,console,
    compareCharacterReference:null,manualCharacterReference:null,
    characterClone:value=>value==null?null:structuredClone(value),
    $:get,$$:()=>[],document:{activeElement:null,addEventListener(){},createElement:()=>element(),createTextNode:text=>({textContent:text})},escapeHTML:String,fmtTime:String,state:null,fetch:async()=>({ok:true,json:async()=>({entries:[]})})});

  return {elements,get,context};
}
function stamp(){return {modified:100,active_slot:1,settings:{mode:'save'},revision:1,started:90,stale:false,
  data:{hero:{level:1,ht:20,hp:10,strength:10},depth:1,items:[]}};}
async function verifyAutomaticRetention(){
  const h=harness(),pending=[],receipts=[],messages=[];
  Object.assign(h.context,{state:{backup_context:'auto-current',settings:{save_root:'/synthetic/current'}},backupState:{save_root:'/synthetic/current'},
    inlineError:(node,text)=>node.textContent=text,toast:text=>messages.push(text),post:(url,payload)=>new Promise((resolve,reject)=>pending.push({url,payload,resolve,reject}))});
  h.context.backupFlow.context='auto-current';h.context.recordBackupReceipt=(...args)=>receipts.push(args);
  const policy={enabled:false,available:true,writable:true,expected:null},preview={context:'auto-current',policy,expected:'preview-1',note:'持续规则',current_library_bytes:100,active_zip_bytes:200,disk_free_bytes:100000,candidates:[],kept:[]};
  await h.context.saveAutomaticRetention(true);assert.equal(pending.length,0);
  const reading=h.context.previewAutomaticRetention();pending.shift().resolve(preview);await reading;
  assert(!h.get('#backup-automatic-review').hidden);assert(h.get('#backup-automatic-enable').disabled);assert.match(h.get('#backup-automatic-summary').textContent,/物理可用空间/);
  h.get('#backup-automatic-confirm').checked=true;const enabling=h.context.saveAutomaticRetention(true);assert.equal(pending[0].payload.action,'automatic-enable');assert.equal(pending[0].payload.expected_policy,null);assert.equal(pending[0].payload.expected,'preview-1');
  pending.shift().resolve({context:'auto-current',policy:{...policy,enabled:true,expected:'saved-1'},message:'已启用'});await enabling;
  assert(h.get('#backup-automatic-review').hidden);assert(!h.get('#backup-automatic-confirm').checked);assert.equal(receipts.length,1);
  const disabling=h.context.saveAutomaticRetention(false);assert.equal(pending[0].payload.expected_policy,'saved-1');h.context.state.backup_context='other-root';
  pending.shift().resolve({context:'auto-current',policy:{...policy,expected:'saved-2'},message:'旧目录已关闭'});await disabling;
  assert.equal(receipts.length,2);assert.equal(receipts[1][1].root,'/synthetic/current');assert.equal(receipts[1][4],true);assert(!messages.includes('旧目录已关闭'));
  h.context.state.backup_context='auto-current';const stale=h.context.previewAutomaticRetention();h.context.state.backup_context='other-root';pending.shift().resolve(preview);await stale;assert.equal(h.context.backupFlow.automaticDraft,null);
  h.context.state.backup_context='auto-current';h.context.badPolicy={enabled:false,writable:false,repairable:true,expected:'bad-1',error:'策略损坏'};h.context.renderAutomaticRetention(h.context.badPolicy);
  assert(!h.get('#backup-automatic-repair-preview').hidden);const repairPreview={context:'auto-current',path:'/synthetic/retention-policy.json',bytes:30,sha256:'exact-bad-sha',expected:'repair-1',message:'保留原件，重建关闭'};
  const repairReading=h.context.previewAutomaticRepair();pending.shift().resolve(repairPreview);await repairReading;
  assert.match(h.get('#backup-automatic-repair-summary').textContent,/exact-bad-sha/);assert(h.get('#backup-automatic-repair').disabled);
  await h.context.repairAutomaticRetention();assert.equal(pending.length,0);
  h.get('#backup-automatic-repair-confirm').checked=true;const repair=h.context.repairAutomaticRetention();assert.equal(pending[0].payload.action,'automatic-repair');assert.equal(pending[0].payload.expected,'repair-1');
  pending.shift().resolve({context:'auto-current',policy:{...policy,repairable:false,expected:'rebuilt-disabled'},preserved_path:'/synthetic/preserved.json',message:'保留原件，已关闭'});await repair;
  assert(h.get('#backup-automatic-repair-review').hidden);assert(!h.get('#backup-automatic-repair-confirm').checked);assert(!h.context.backupFlow.automaticStatus.enabled);assert.equal(receipts.length,3);
  h.context.renderAutomaticRetention(h.context.badPolicy);const oldRepair=h.context.previewAutomaticRepair();h.context.badPolicy.expected='bad-2';h.context.renderAutomaticRetention(h.context.badPolicy);pending.shift().resolve(repairPreview);await oldRepair;assert.equal(h.context.backupFlow.automaticRepairDraft,null);
  console.log(JSON.stringify({automatic_retention_explicit_consent:true,default_preserve_all:true,old_context_preview_ignored:true,submitted_receipt_retained:true}));
}
async function verifyGlobalHistory(){
  const h=harness(),writes=[],reads=[],inputs=[element(),element()],portableInputs=[element(),element()];
  inputs[0].dataset={globalRestoreName:'badges.dat',invalid:'false'};inputs[1].dataset={globalRestoreName:'rankings.dat',invalid:'true'};
  portableInputs[0].dataset={globalPortableName:'badges.dat',invalid:'false'};portableInputs[1].dataset={globalPortableName:'rankings.dat',invalid:'true'};
  const row={id:'a'.repeat(64),library:'b'.repeat(24),time:100,files:{'badges.dat':{valid:true,summary:{badges:3},error:''},'rankings.dat':{valid:false,summary:null,error:'损坏原始字节'}}};
  let saved={library:row.library,context:'c1',target_root:'/synthetic/current',health:{state:'protected',files:{'badges.dat':{}}},history:[row],libraries:[{id:row.library,current:true}],storage:{bytes:300,limit:67108864,pending_originals:0},snapshot_limit:512};
  Object.assign(h.context,{state:{backup_context:'c1'},token:'synthetic-token',$$:selector=>selector==='[data-global-restore-name]'?inputs:selector==='[data-global-portable-name]'?portableInputs:[],
    inlineError:(target,text)=>target.textContent=text,poll:async()=>{},navigate:()=>{},getJSON:async url=>{reads.push(url);return structuredClone(saved);},
    post:(url,payload)=>new Promise((resolve,reject)=>writes.push({url,payload,resolve,reject}))});
  h.get('#global-history-dialog').open=false;h.context.panel.globalHistory.initGlobalHistory();await h.context.loadGlobalHistory(true);
  assert.equal(writes.length,0,'automatic history discovery never restores');assert.match(h.get('#global-history-health').textContent,/成就记录/);assert(!h.get('#global-history-health').textContent.includes('排行榜最近'));
  const previewResult={id:row.id,library:row.library,context:'c1',target_root:'/synthetic/current',expected:'fresh-hash',message:'逐文件选择',files:[
    {name:'badges.dat',valid:true,source:{badges:3},target_exists:true,same_bytes:false},
    {name:'rankings.dat',valid:false,source:null,error:'损坏原始字节',target_exists:true,same_bytes:false}]};
  const opening=h.context.previewGlobalHistory(row.id);writes[0].resolve(previewResult);await opening;
  assert(h.get('#global-history-dialog').open);assert(h.get('#global-history-restore').disabled);assert(inputs[1].disabled);
  inputs[0].checked=true;h.get('#global-history-version').checked=true;h.get('#global-history-confirm').checked=true;h.context.renderGlobalHistoryControls();
  assert(!h.get('#global-history-restore').disabled);
  const submitting=h.get('#global-history-restore-form').listeners.submit({preventDefault(){}});
  assert.equal(writes[1].payload.choices['badges.dat'],'replace');assert.equal(writes[1].payload.choices['rankings.dat'],undefined);assert.deepEqual([...writes[1].payload.selected],['badges.dat']);assert.equal(writes[1].payload.expected,'fresh-hash');
  assert.equal(writes[1].payload.version,'4.0.2');assert.equal(writes[1].payload.version_confirmed,true);assert.equal(writes[1].payload.confirmed,true);
  assert(h.get('#global-history-close').disabled);assert(inputs[0].disabled);let prevented=false;h.get('#global-history-dialog').listeners.cancel({preventDefault(){prevented=true;}});assert(prevented);
  writes[1].reject(new Error('当前文件变化，请重新预览'));await submitting;
  assert(h.get('#global-history-dialog').open);assert(!h.get('#global-history-confirm').checked);assert.match(h.get('#global-history-restore-error').textContent,/重新预览/);assert(inputs[0].checked);
  const repreview=h.context.previewGlobalHistory(h.context.globalHistoryPreview.id,h.context.globalHistoryPreview.library);assert(!h.get('#global-history-close').disabled);
  h.get('#global-history-close').listeners.click();writes[2].resolve({...previewResult,expected:'late'});await repreview;
  assert(!h.get('#global-history-dialog').open);assert.equal(h.context.globalHistoryPreview,null,'cancelled read must not revive its dialog');
  h.context.state.backup_context='c2';saved={...saved,context:'c2',target_root:'/synthetic/another'};await h.context.loadGlobalHistory(true);
  assert(!new URLSearchParams(reads.at(-1).split('?')[1]).has('library'),'new connection loads its current library');
  const next=h.context.previewGlobalHistory(row.id);inputs[0].checked=false;writes[3].resolve({...previewResult,context:'c2',target_root:saved.target_root,expected:'second-hash'});await next;
  inputs[0].checked=true;h.get('#global-history-version').checked=true;h.get('#global-history-confirm').checked=true;h.context.renderGlobalHistoryControls();
  assert(!h.get('#global-history-restore').disabled,JSON.stringify({preview:h.context.globalHistoryPreview,busy:h.context.globalHistoryBusy,restoring:h.context.globalHistoryRestoring,inputs:inputs.map(input=>({checked:input.checked,disabled:input.disabled}))}));
  const success=h.get('#global-history-restore-form').listeners.submit({preventDefault(){}});
  writes[4].resolve({message:'所选文件已恢复',retained_directory:'/synthetic/retained'});await success;
  assert(!h.get('#global-history-dialog').open);assert.match(h.get('#global-history-result').textContent,/retained/);assert.equal(h.context.globalHistoryPreview,null);
  let download=0,revoked=0;h.context.URL={createObjectURL:()=> 'blob:synthetic',revokeObjectURL:()=>revoked++};h.context.setTimeout=callback=>callback();
  h.context.document.createElement=()=>({...element(),click:()=>download++});h.context.fetch=async(url,options)=>{assert.equal(JSON.parse(options.body).action,'export');return {ok:true,blob:async()=>({synthetic:true})};};
  await h.context.exportGlobalHistory(row.id);assert.equal(download,1);assert.equal(revoked,1);
  h.context.openGlobalHistoryPortable(row.id);assert(h.get('#global-history-export-dialog').open);assert(h.get('#global-history-portable-export').disabled);assert(portableInputs[1].disabled);
  portableInputs[0].checked=true;h.get('#global-history-export-version').checked=true;h.context.renderGlobalHistoryControls();assert(!h.get('#global-history-portable-export').disabled);
  let finishExport;h.context.fetch=(url,options)=>{
    const request=JSON.parse(options.body);assert.equal(request.action,'portable-export');assert.deepEqual(request.selected,['badges.dat']);assert.equal(request.version,'4.0.2');assert.equal(request.version_confirmed,true);
    return new Promise(resolve=>finishExport=resolve);
  };
  const exporting=h.get('#global-history-export-form').listeners.submit({preventDefault(){}});assert(h.get('#global-history-export-close').disabled);
  finishExport({ok:false,json:async()=>({error:'原始字节已变化'})});await exporting;
  assert(h.get('#global-history-export-dialog').open);assert(portableInputs[0].checked);assert.match(h.get('#global-history-export-error').textContent,/字节已变化/);
  h.context.fetch=async()=>({ok:true,blob:async()=>({synthetic:true})});await h.get('#global-history-export-form').listeners.submit({preventDefault(){}});
  assert(!h.get('#global-history-export-dialog').open);assert.equal(download,2);assert.equal(revoked,2);assert.match(h.get('#global-history-result').textContent,/搬机与迁移/);
  h.context.openGlobalHistoryPortable(row.id);h.context.state.backup_context='c3';saved={...saved,context:'c3'};await h.context.loadGlobalHistory(true);
  assert(h.get('#global-history-portable-export').disabled);assert.match(h.get('#global-history-export-error').textContent,/连接已变化/);
  console.log(JSON.stringify({global_history_read_only_discovery:true,per_file_and_version_confirmation:true,invalid_raw_export:true,cancelled_preview_not_revived:true,restore_failure_keeps_choices:true,connection_change_rebinds:true,portable_export_explicit_selection_and_version:true}));
}
function verifyRawNumericValidation(){
  const h=harness(),input=element('raw'),form=element('form');
  const attrs={min:'-100',max:'99',step:'1'};input.getAttribute=name=>attrs[name]??null;input.required=true;
  form.querySelectorAll=()=>[input];form.reportValidity=()=>!input.validationMessage;
  const check=(raw,expected)=>{input.value=raw;assert.equal(validRawNumericForm(form),expected,raw);assert.equal(input.value,raw,'validation must preserve exact draft bytes');};
  for(const raw of ['-','1e','','1.5','100','Infinity','NaN'])check(raw,false);
  for(const raw of ['-100','99',' 7 ','+2','1e1'])check(raw,true);
  attrs.min='0.5';attrs.max='2';attrs.step='any';check('1.25',true);check('0.49',false);check('2.01',false);
  input.required=false;check('',true);check('-',false);input.disabled=true;check('-',true);
  console.log(JSON.stringify({raw_numeric_validation:true,complete_syntax:true,bounds_and_integer_steps:true,raw_values_unchanged:true}));
}
async function verifyNumericalSaveTransitions(){
  const identity='items.potions.potionofhealing',tick=()=>new Promise(resolve=>setImmediate(resolve));

  function setup(entry=identity){
    const h=harness();h.context.state=stamp();let inputs=[],nextId=0;
    Object.assign(h.context,{calculationStamp:()=>({mode:'save',slot:1,modified:h.context.state.modified,revision:h.context.state.revision}),
      toast(){},inlineError(node,text){node.textContent=text;},loadWorkspace:async()=>{}});
    h.context.$$=()=>inputs;
    Object.defineProperty(h.get('#detail-rules'),'innerHTML',{set(html){clearNumericListeners(h.elements);inputs=[...html.matchAll(/<input data-value-key="([^"]+)"[^>]*value="([^"]+)"/g)].map(match=>{const input=element();input.dataset.valueKey=match[1];input.value=match[2];h.elements.set(`[data-value-key="${match[1]}"]`,input);return input;});h.get('#value-calculator').querySelectorAll=()=>inputs;}});
    const response=params=>({status:'current',version:'4.0.2',blocks:[],notice:'',inputs:['hero_level','max_hp','hp','vial'].map(key=>({key,label:key,min:-1,max:1000,value:Number(params[key]??-1)}))});
    h.context.fetch=async url=>({ok:true,json:async()=>response(Object.fromEntries(new URLSearchParams(url.split('?')[1])))});
    h.context.post=async(url,payload)=>({plan:{...structuredClone(payload),id:payload.record_id||'numeric-'+(++nextId),record_revision:'b'.repeat(64),origin:payload.source}});
    h.context.panel.rules.initRules();{ h.context.planDialogSerial=0,h.context.planDraft=null;h.context.planNameDrafts=new Map(),h.context.planNoteDrafts=new Map(),h.context.planMetaOriginals=new Map(),h.context.planLabels={numeric:'数值'}; };

    const edit=raw=>{const field=h.get('[data-value-key="hp"]');field.value=raw;field.listeners.input();};
    const calculate=async()=>{h.get('#value-calculator').listeners.submit({preventDefault(){}});await tick();};
    const beginSave=()=>h.context.openPlanSave({kind:'numeric',entry:h.context.numericalDetail.identity,params:h.context.actualNumericalParams(h.context.numericalDetail),source:{mode:'example'}},h.context.numericalDetail.savedPlan,'命名计算');
    const reopen=async plan=>{h.context.cancelNumericalDetail();h.context.reopenPlan=plan;h.context.reopenResult=response(plan.params);await h.context.loadNumericalDetail(entry,h.context.reopenPlan.params,'saved',{fixed:true,savedPlan:h.context.reopenPlan,result:h.context.reopenResult});};
    return {h,edit,calculate,beginSave,reopen,open:()=>h.context.loadNumericalDetail(entry)};
  }
  const checks=[];
  for(const raw of ['-','',' 7 ','1e']){
    const t=setup();await t.open();t.beginSave();await t.h.context.savePlan();const plan=t.h.context.numericalDetail.savedPlan;
    t.edit(raw);await t.reopen(plan);assert.equal(t.h.get('[data-value-key="hp"]').value,raw);assert.equal(Number(t.h.context.numericalDetail.inputs.find(i=>i.key==="hp").value),10);assert(t.h.context.numericalDetail.dirty);
    checks.push('first save retains raw '+JSON.stringify(raw));
  }
  {
    const t=setup();await t.open();t.beginSave();await t.h.context.savePlan();const original=t.h.context.numericalDetail.savedPlan;
    t.edit('6');await t.calculate();t.beginSave();let finish;t.h.context.post=()=>new Promise(resolve=>finish=resolve);const saving=t.h.context.savePlan();t.edit('-');
    const copy={...structuredClone(original),id:'copy',params:{...original.params,hp:6}};finish({plan:copy});await saving;
    await t.reopen(copy);assert.equal(t.h.get('[data-value-key="hp"]').value,'-');t.edit('8');
    await t.reopen(original);assert.equal(t.h.get('[data-value-key="hp"]').value,'-','later copy input must not change the original session');assert.equal(Number(t.h.context.numericalDetail.inputs.find(i=>i.key==="hp").value),6,'original last calculated result remains independently available');
    checks.push('save copy preserves both plan sessions');
  }
  {
    const t=setup();await t.open();t.beginSave();await t.h.context.savePlan();const plan=t.h.context.numericalDetail.savedPlan;t.edit('7');await t.calculate();
    t.beginSave();await t.h.context.savePlan(true);const updated=t.h.context.numericalDetail.savedPlan;assert.equal(updated.id,plan.id);t.edit('-');await t.reopen(updated);assert.equal(t.h.get('[data-value-key="hp"]').value,'-');checks.push('explicit update keeps subsequent raw input');
  }
  {
    const t=setup();await t.open();t.beginSave();let finish;t.h.context.post=()=>new Promise(resolve=>finish=resolve);const saving=t.h.context.savePlan();
    t.edit('4');await t.calculate();assert(!t.h.context.numericalDetail.dirty);
    const submitted=JSON.parse(JSON.stringify(t.h.context.planDraft.payload));const plan={...submitted,id:'delayed',record_revision:'c'.repeat(64),origin:submitted.source};finish({plan});await saving;
    assert(t.h.context.numericalDetail.sessionUnsaved);assert.equal(Number(t.h.context.numericalDetail.inputs.find(i=>i.key==="hp").value),4);await t.reopen(plan);assert.equal(Number(t.h.get('[data-value-key="hp"]').value),4);checks.push('new calculation survives older save acknowledgement');
  }
  {
    const t=setup();await t.open();t.beginSave();let finish;t.h.context.post=()=>new Promise(resolve=>finish=resolve);const saving=t.h.context.savePlan();
    const payload=JSON.parse(JSON.stringify(t.h.context.planDraft.payload));t.h.context.cancelNumericalDetail();await t.open();const newOwner=t.h.context.numericalDetail;
    finish({plan:{...payload,id:'old-owner',record_revision:'d'.repeat(64),origin:payload.source}});await saving;
    assert.equal(t.h.context.numericalDetail,newOwner);assert.equal(t.h.context.numericalDetail.savedPlan,null);checks.push('same entry reopened during save keeps its own identity');
  }
  {
    const t=setup();await t.open();t.h.context.state.modified=130;t.h.context.state.data.hero.hp=5;t.h.get('#values-use-latest').listeners.click();await tick();
    t.beginSave();await t.h.context.savePlan();const plan=t.h.context.numericalDetail.savedPlan;t.h.get('#values-undo-import').listeners.click();await tick();
    assert.equal(t.h.context.numericalDetail.savedPlan.id,plan.id);assert.equal(Number(t.h.get('[data-value-key="hp"]').value),10);assert(t.h.context.numericalDetail.sessionUnsaved);
    t.edit('-');await t.reopen(plan);assert.equal(t.h.get('[data-value-key="hp"]').value,'-');checks.push('latest import undo follows newly saved identity and retains original result');
  }
  {
    const t=setup('items.waterskin');
    Object.assign(t.h.context,{showItemNote(){},setDetailEntry(){},view:'workspace',navigationSerial:0,planRequest:0,rememberWorkspaceDetailFocus(){}});

    t.h.context.state.data.hero.build={state:'known',talents:{}};
    await t.open();t.beginSave();t.h.get('#plan-note').value='保留露珠给下一层；非游戏事实';await t.h.context.savePlan();
    t.h.context.opened={plan:JSON.parse(JSON.stringify(t.h.context.numericalDetail.savedPlan)),result:JSON.parse(JSON.stringify(t.h.context.numericalDetail.result))};
    assert.match(t.h.get('#detail-plan-note').textContent,/保留露珠给下一层/);
    await t.h.context.openPlan(t.h.context.opened.plan.id,t.h.context.opened,true);
    assert.equal(t.h.get('#workspace-error').textContent,'');
    assert.match(t.h.get('#detail-plan-note').textContent,/保留露珠给下一层/);assert(!t.h.get('#detail-plan-note').hidden);
    assert.match(t.h.get('#detail-context').textContent,/保存时的技能参考：.*未投入 0 点/);
    t.h.context.fixedNumericalDrafts.clear();await t.h.context.openPlan(t.h.context.opened.plan.id,t.h.context.opened,true);
    assert.match(t.h.get('#detail-plan-note').textContent,/保留露珠给下一层/);
    t.h.context.showDetail('另一个条目','','','');assert(t.h.get('#detail-plan-note').hidden,'a saved note must not leak into another reference');
    checks.push('saved notes survive same-session cache and fresh fixed-reference opens independently of skill context');
  }
  console.log('PASS: '+checks.length+' numeric save transition checks (production handlers, synthetic values/transport)');
}
async function verifyComparisonPlanOpenings(){
const entries=[['items.weapon.melee.shortsword','shortsword'],['items.weapon.melee.battleaxe','battleaxe'],['items.wands.wandoffireblast','fireblast'],['items.wands.wandofprismaticlight','prismatic']].map(([id,name])=>({id,name}));
const result={family:'weapon',choices:[{name:'shortsword',level:0,upgrade_risk:0,current_metrics:[],upgraded_metrics:[]},{name:'battleaxe',level:5,upgrade_risk:0,current_metrics:[],upgraded_metrics:[]}],rows:[],notice:'',version:'4.0.2'};
const schema={inputs:[{key:'hp',label:'生命',value:10,min:0,max:100},{key:'max_hp',label:'最大生命',value:100,min:1,max:1000}]};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function plan(id='saved-11',strength=11,wand=false){return {id,kind:'equipment',name:id,origin:{mode:'example'},params:{strength,id_a:entries[wand?2:0].id,id_b:entries[wand?3:1].id,level_a:0,level_b:5,tier_a:3,tier_b:3,mastery_a:'0',mastery_b:'0',augment_a:'NONE',augment_b:'NONE',level_known_a:'1',level_known_b:'1',hp_a:7,hp_b:8,max_hp_a:100,max_hp_b:100}};}
function setup(options={}){
  const h=harness(),catalog=[],schemas=[],comparisons=[];
  const controls=[h.get('#compare-strength'),h.get('#compare-level-a'),h.get('#compare-level-b')];
  h.get('#equipment-comparison').querySelectorAll=selector=>formControls(selector,controls);
  Object.assign(h.context,{navigationSerial:0,webEditingFrozen:false,displayNumber:String,originLabel:()=> 'saved reference',calculationStamp:()=>null,exampleHTML:()=>'',inlineError:(target,message)=>{target.textContent=message;}});
  h.get('.comparison-panel').scrollIntoView=()=>{};h.get('#compare-kind').value='weapon';h.get('#compare-strength').value='10';
  h.context.fetch=url=>{
    if(url.startsWith('/api/compare?'))return new Promise(resolve=>comparisons.push(resolve));
    const response={ok:true,json:async()=>({entries:entries.filter(item=>url.includes(item.id.startsWith('items.wands.')?'items.wands.':'items.weapon.melee.'))})};
    return options.catalogDeferred?new Promise(resolve=>catalog.push(()=>resolve(response))):Promise.resolve(response);
  };
  h.context.getJSON=url=>options.schemasDeferred?new Promise((resolve,reject)=>schemas.push({url,resolve,reject})):Promise.resolve(structuredClone(schema));
  h.context.panel.compare.initCompare();
  h.context.plan=plan();h.context.result=structuredClone(result);
  const input=(value='17')=>{h.get('#compare-strength').value=value;h.get('#equipment-comparison').listeners.input({target:h.get('#compare-strength')});};
  return {h,catalog,schemas,comparisons,input,controls,open:p=>{h.context.plan=p||plan();return h.context.openEquipmentPlan(h.context.plan,h.context.result,false);},ready:()=>h.context.comparisonReady};
}
  const checks=[];
  async function test(name,fn){await fn();checks.push(name);}
  await test('new input during catalog read remains dirty and unsaved',async()=>{
    const t=setup({catalogDeferred:true}),opening=t.open();t.input();t.catalog.forEach(done=>done());assert.equal(await opening,false);assert.equal(t.h.get('#compare-strength').value,'17');assert(t.h.context.compareDirty&&t.h.context.compareSessionUnsaved);assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('navigation during catalog read cancels saved-plan application',async()=>{
    const t=setup({catalogDeferred:true}),opening=t.open();t.h.context.navigationSerial++;t.catalog.forEach(done=>done());assert.equal(await opening,false);assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('schema wait applies no saved fields and preserves new input',async()=>{
    const t=setup({schemasDeferred:true});await t.ready();t.h.get('#compare-level-a').value='23';const opening=t.open(plan('wand',11,true));await tick();assert.equal(t.schemas.length,2);assert.equal(t.h.get('#compare-kind').value,'weapon');assert.equal(t.h.get('#compare-level-a').value,'23');t.input();t.schemas.forEach(request=>request.resolve(structuredClone(schema)));assert.equal(await opening,false);assert.equal(t.h.get('#compare-strength').value,'17');assert.equal(t.h.get('#compare-level-a').value,'23');assert(t.h.context.compareDirty&&t.h.context.compareSessionUnsaved);
  });
  await test('navigation during schema read leaves original form',async()=>{
    const t=setup({schemasDeferred:true});await t.ready();const opening=t.open(plan('wand',11,true));await tick();t.h.context.navigationSerial++;t.schemas.forEach(request=>request.resolve(structuredClone(schema)));assert.equal(await opening,false);assert.equal(t.h.get('#compare-kind').value,'weapon');assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('newer plan wins when previous schemas arrive last',async()=>{
    const t=setup({schemasDeferred:true});await t.ready();const first=t.open(plan('old-wand',11,true));await tick();assert.equal(t.schemas.length,2);assert.equal(await t.open(plan('new-weapon',19)),true);t.schemas.forEach(request=>request.resolve(structuredClone(schema)));assert.equal(await first,false);assert.equal(t.h.get('#compare-strength').value,'19');assert.equal(t.h.context.compareSavedPlan.id,'new-weapon');assert.equal(t.h.get('#compare-kind').value,'weapon');
  });
  await test('normal saved weapon open returns true and marks matching fields saved',async()=>{
    const t=setup();await t.ready();assert.equal(await t.open(),true);assert.equal(t.h.get('#compare-strength').value,'11');assert.equal(t.h.context.compareSavedPlan.id,'saved-11');assert(!(t.h.context.compareDirty||t.h.context.compareSessionUnsaved));
  });
  await test('normal saved wand open installs both schemas with correct side keys',async()=>{
    const t=setup();await t.ready();assert.equal(await t.open(plan('wand',11,true)),true);assert.equal(t.h.get('#compare-kind').value,'wand');assert(t.h.get('#compare-context-a').innerHTML.includes('data-compare-key="hp_a"'));assert(t.h.get('#compare-context-b').innerHTML.includes('data-compare-key="hp_b"'));assert(t.h.get('#compare-context-a').innerHTML.includes('data-compare-key="charges_a"'));assert.equal(t.h.get('#compare-context-a').dataset.identity,entries[2].id);
  });
  await test('failed schema load reports failure and keeps original inputs',async()=>{
    const t=setup({schemasDeferred:true});await t.ready();t.h.get('#compare-strength').value='13';const opening=t.open(plan('wand',11,true));await tick();t.schemas[0].reject(new Error('资料读取失败'));t.schemas[1].resolve(structuredClone(schema));assert.equal(await opening,false);assert.equal(t.h.get('#compare-kind').value,'weapon');assert.equal(t.h.get('#compare-strength').value,'13');assert.equal(t.h.context.compareError,'资料读取失败');assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('saved plan supersedes calculation and releases all pending controls',async()=>{
    const t=setup();await t.ready();const submitting=t.h.get('#equipment-comparison').listeners.submit({preventDefault(){}});assert(t.h.context.comparePending);assert(t.controls.every(control=>control.disabled));assert.equal(await t.open(),true);assert(!t.h.context.comparePending);assert(!t.h.get('#compare-submit').disabled);assert(t.controls.every(control=>!control.disabled));t.comparisons[0]({ok:false,json:async()=>({error:'old request failed'})});await submitting;assert(!t.h.context.comparePending);assert.equal(t.h.context.compareError,'');assert.equal(t.h.context.compareSavedPlan.id,'saved-11');
  });
  await test('exit editing freeze cancels a pending plan application',async()=>{
    const t=setup({catalogDeferred:true}),opening=t.open();t.h.context.webEditingFrozen=true;t.catalog.forEach(done=>done());assert.equal(await opening,false);assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('change event invalidates a pending plan without a text input event',async()=>{
    const t=setup({catalogDeferred:true}),opening=t.open();t.h.get('#equipment-comparison').listeners.change({target:t.h.get('#compare-kind')});t.catalog.forEach(done=>done());assert.equal(await opening,false);assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('explicit resource import cancels a pending saved plan',async()=>{
    const t=setup({catalogDeferred:true}),opening=t.open();t.h.context.state={data:{items:[]}};t.h.get('#compare-use-resources').listeners.click();t.catalog.forEach(done=>done());assert.equal(await opening,false);assert(t.h.context.compareSessionUnsaved);assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('character import outside comparison form cancels an older open',async()=>{
    const t=setup({catalogDeferred:true}),opening=t.open();
    Object.assign(t.h.context,{characterReference:()=>({params:{base_strength:19},source:{mode:'manual'}}),characterResult:{strength:{effective:19}},navigate(){},renderComparisonCharacterReference(){}});

    t.h.context.panel.character.initCharacterTransfers();t.h.get('#character-to-comparison').listeners.click();t.catalog.forEach(done=>done());
    assert.equal(await opening,false);assert.equal(t.h.get('#compare-strength').value,'19');assert.equal(t.h.context.compareCharacterReference.params.base_strength,19);assert(t.h.context.compareSessionUnsaved);assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('clearing a character reference outside comparison form cancels an older open',async()=>{
    const t=setup({catalogDeferred:true}),opening=t.open();
    t.h.context.compareCharacterReference={params:{base_strength:19}};t.h.context.renderComparisonCharacterReference=()=>{};

    t.h.context.panel.character.initCharacterTransfers();t.h.get('#compare-character-clear').listeners.click();t.catalog.forEach(done=>done());
    assert.equal(await opening,false);assert.equal(t.h.context.compareCharacterReference,null);assert(t.h.context.compareSessionUnsaved);assert.equal(t.h.context.compareSavedPlan,null);
  });
  await test('workspace reports a failed equipment, alchemy or character application explicitly',async()=>{
    for(const kind of ['equipment','alchemy','character']){
    const t=setup();t.h.context.view='inventory';Object.assign(t.h.context,{rememberWorkspaceDetailFocus(){},getJSON:async()=>({plan:{...plan(),kind},result}),navigate(){},openEquipmentPlan:async()=>false,openAlchemyPlan:async()=>false,openCharacterPlan:async()=>false});{ t.h.context.planRequest=0; };
    t.h.get('#detail-dialog').open=false;t.h.get('#plan-dialog').open=false;assert.equal(await t.h.context.openPlan('saved-11',null,true),false);
    }
  });
  console.log(JSON.stringify({comparison_saved_plan_race_cases:checks.length}));
}
async function verifySingleItemReveal(){
  const h=harness(),pending=[],lookups=[];
  { h.context.numericalRequest=0; };
  Object.assign(h.context,{setDetailEntry(){},hydrateReference(){},cancelNumericalDetail(){h.context.numericalRequest++;},
    loadNumericalDetail(...args){h.context.numericalRequest++;lookups.push(args);},
    post:(url,payload)=>new Promise((resolve,reject)=>pending.push({url,payload,resolve,reject}))});

  h.context.reference={inventorySnapshot:'a'.repeat(64),items:[],stamp:{mode:'save',slot:1,revision:3}};
  h.context.state={data:{items:[]},inventory_snapshot:'a'.repeat(64)};h.context.calculationStamp=()=>h.context.reference.stamp;
  h.context.selected={name:'未鉴定药剂',key:'items.potions.potion',instance_key:'item-2',
    location:'背包',details:[],known:false,has_hidden_details:true};
  const revealButton=()=>h.get('#detail-related').children.find(row=>row.textContent==='揭示这件物品的真实资料（剧透）');
  const response=(overrides={})=>({source:{expected:'a'.repeat(64)},note:'仅揭示这一件',
    item:{...structuredClone(h.context.selected),key:'items.potions.potionofhealing',name:'治疗药剂',
      revealed:true,has_hidden_details:false,user_note:{title:'保留备用',body:'玩家自己的备注',scope:'specific_item'}},...overrides});
  h.context.showItem(h.context.selected,h.context.reference);
  assert(revealButton());assert.equal(pending.length,0,'opening an unknown item must not disclose automatically');
  assert.equal(h.get('#detail-related').children.at(-1).textContent,'','static reveal explanation must not interrupt the result');
  assert(h.get('#detail-related').children.at(-1).hidden);
  assert(!h.get('#detail-dialog .game-description').open,'unknown items keep descriptive text and original records available on demand');
  assert(!h.get('#detail-meta').textContent.includes('原物品记录： ·'),'empty details do not add a leading separator');
  assert.match(h.get('#detail-meta').textContent,/揭示只读取这件物品/,'read-only disclosure scope remains available with the original record');
  const originalButton=revealButton(),revealing=originalButton.listeners.click();
  assert(originalButton.disabled);assert.equal(pending[0].url,'/api/inventory/reveal');
  assert.match(h.get('#detail-related').children.at(-1).textContent,/正在核对/,'in-flight disclosure feedback stays visible');
  assert(!h.get('#detail-related').children.at(-1).hidden);
  assert.deepEqual(JSON.parse(JSON.stringify(pending[0].payload)),{expected:'a'.repeat(64),instance_key:'item-2',reveal:true});
  pending.shift().resolve(response());await revealing;
  assert.equal(h.get('#detail-title').textContent,'治疗药剂');assert(!revealButton());
  assert.equal(h.get('#detail-context').textContent,'仅揭示这一件');
  assert.equal(h.get('#detail-user-note').children[2].textContent,'保留备用');
  assert.equal(lookups.at(-1)[0],'items.potions.potionofhealing');
  assert.equal(h.context.selected.key,'items.potions.potion','the public inventory remains redacted');

  h.context.selected={...h.context.selected,name:'长矛',key:'items.weapon.melee.spear',known:true,
    level:null,game_level_known:false,tier:2,details:['等级未知','诅咒未知','2 阶 · 力量 12（+0参考）','速度强化'],related:[{id:'items.scrolls.scrollofupgrade',name:'升级风险'}]};
  h.context.showItem(h.context.selected,h.context.reference);
  assert.equal(h.get('#detail-item-state').textContent,'2 阶 · 诅咒未知 · 速度强化','keep judgement-critical public states without a competing original-level strength summary');
  assert.match(h.get('#detail-meta').textContent,/原物品记录：.*等级未知.*力量 12（\+0参考）/,'the original source remains readable on demand');
  assert(revealButton(),'related links and initial numerical loading must retain the reveal entry');
  assert.equal(h.get('#detail-related').children[0].textContent,'查看 升级风险');
  const knownPending=revealButton().listeners.click();
  const knownResponse=response();knownResponse.item.level=2;
  pending.shift().resolve(knownResponse);await knownPending;
  assert.equal(lookups.at(-1)[1].level,2);assert.equal(lookups.at(-1)[2],'revealed');

  h.context.showItem(h.context.selected,h.context.reference);
  const failedButton=revealButton(),failed=failedButton.listeners.click();
  pending.shift().reject(new Error('背包快照已经变化'));await failed;
  assert(!failedButton.disabled);assert.match(h.get('#detail-related').children.at(-1).textContent,/快照已经变化/);
  const retried=failedButton.listeners.click();pending.shift().resolve(response({source:{expected:'b'.repeat(64)}}));await retried;
  assert.equal(h.get('#detail-title').textContent,'长矛');assert(!failedButton.disabled);
  assert.match(h.get('#detail-related').children.at(-1).textContent,/与所选物品不一致/);

  h.context.showItem(h.context.selected,h.context.reference);const closed=revealButton().listeners.click();
  h.get('#detail-dialog').close();pending.shift().resolve(response());await closed;
  assert(!h.get('#detail-dialog').open,'a late disclosure must not reopen a closed dialog');
  h.context.showItem(h.context.selected,h.context.reference);const switched=revealButton().listeners.click();
  h.context.showDetail('另一条资料','','','');pending.shift().resolve(response());await switched;
  assert.equal(h.get('#detail-title').textContent,'另一条资料','a late item cannot replace another detail');
  assert(h.get('#detail-item-state').hidden);assert.equal(h.get('#detail-item-state').textContent,'','inventory state cannot leak into another reference');
  h.context.showItem(h.context.selected,{...h.context.reference,stamp:{mode:'manual'}});assert(!revealButton());
  h.context.showItem({...h.context.selected,revealed:true},h.context.reference);assert(!revealButton());
  assert.match(h.get('#detail-item-state').textContent,/已主动揭示/);
  h.context.showItem({...h.context.selected,available:false},h.context.reference);assert.match(h.get('#detail-item-state').textContent,/当前记录不可用/);
  console.log('PASS: explicit single-item disclosure; related-link retention; captured instance; revealed numerical origin; preserved notes; retry, close and navigation races');
}
async function verifyInventoryEntrySnapshots(){
  const h=harness(),sword='items.weapon.melee.sword',buttons={inventory:[],equipped:[]};
  const rows=[{key:sword,name:'单手剑 +2',level:2,location:'主武器',quantity:1,details:[],known:true,available:true,
    user_note:{title:'保留_<剑>',body:'第一行\n<不是标签>',scope:'specific_item'}},
    {key:sword,name:'单手剑 +7',level:7,location:'背包',quantity:1,details:[],known:true,available:true,
      user_note:{title:'备用剑',body:'另一个实例',scope:'specific_item'}}];
  for(const [selector,kind] of [['#inventory-list','inventory'],['#equipped','equipped']]){
    let markup='';Object.defineProperty(h.get(selector),'innerHTML',{get:()=>markup,set:value=>{markup=value;buttons[kind]=[...value.matchAll(/<button /g)].map(()=>element());}});
    h.get(selector).querySelectorAll=()=>buttons[kind];
  }
  Object.assign(h.context,{navigationSerial:0,webEditingFrozen:false,displayNumber:String,exampleHTML:()=>'',inlineError:(el,text)=>el.textContent=text,
    setDetailEntry(){},hydrateReference(){},calculationStamp:()=>({revision:h.context.state.revision}),cancelNumericalDetail(){},loadNumericalDetail(){},navigate(){},
    fetch:async()=>({ok:true,json:async()=>({entries:[{id:sword,name:'单手剑'}]})})});
  h.context.$$=selector=>selector==='#inventory-list button'?buttons.inventory:selector==='#equipped button'?buttons.equipped:[];
  h.context.state={revision:1,settings:{mode:'save'},history:[],data:{hero:{class_id:'WARRIOR',class:'战士',level:5,hp:35,ht:40,strength:14,hunger_label:'未知'},
    items:rows,buffs:[],challenges:[],tips:[],region:'下水道',depth:4}};
  h.context.icons={WARRIOR:'剑'};h.context.renderStatus=()=>{};h.get('#health-bar').style={};
  h.get('#compare-kind').value='weapon';h.get('#compare-strength').value='14';h.get('.comparison-panel').scrollIntoView=()=>{};
  h.context.panel.compare.initCompare();await h.context.comparisonReady;

  h.context.escapeHTML = escapeHTML;

  h.context.renderMap=()=>{};
  for(const [energy,label] of [[null,'未确认'],[0,'0']]){
    h.context.state.data.energy=energy;h.context.state.revision++;h.context.render();
    assert(h.get('#resources').textContent.endsWith('炼金能量 '+label));
  }
  const inventoryButton=buttons.inventory[1],equippedButton=buttons.equipped[0];
  h.context.state.data.items=structuredClone(rows);h.context.render();
  inventoryButton.onclick();assert.equal(h.get('#detail-user-note').children[2].textContent,'备用剑');
  assert.equal(await h.get('#detail-related').children.at(-1).listeners.click(),true);
  assert.equal(Number(h.context.readComparisonArgs().level_a),7,'poll before inventory click keeps the exact second instance');
  equippedButton.onclick();assert.equal(h.get('#detail-user-note').children[2].textContent,'保留_<剑>');
  assert.equal(h.get('#detail-user-note').children[3].textContent,'第一行\n<不是标签>');
  assert.equal(await h.get('#detail-related').children.at(-1).listeners.click(),true);
  assert.equal(Number(h.context.readComparisonArgs().level_a),2,'equipped entry captures the same original full item list');
  h.context.state.revision++;h.context.state.data.items=structuredClone(rows);inventoryButton.onclick();
  assert.equal(await h.get('#detail-related').children.at(-1).listeners.click(),false,'genuine save changes cannot rematch the old instance');
  assert.match(h.get('#detail-workspace-error').textContent,/背包快照已变化/);
  h.context.showDetail('Other','','','');assert(h.get('#detail-user-note').hidden);
  console.log(JSON.stringify({inventory_and_equipped_poll_before_open:true,existing_user_notes_text_only:true}));
}
async function verifyBackupDestinationDrafts(){
  const h=harness(),reads=[],writes=[];let saved={backup_root:'',directory:'default/backups',available:true,settings_revision:'r1',context:'c1'};
  Object.assign(h.context,{settingsWriteGeneration:0,inlineError:(target,text)=>target.textContent=text,poll:async()=>{},
    getJSON:async()=>structuredClone(saved),post:(url,payload)=>new Promise((resolve,reject)=>writes.push({url,payload,resolve,reject}))});
  h.context.panel.backupDestination.initBackupDestination();await h.context.loadBackupDestination();
  assert.equal(h.get('#backup-destination-root').value,'');assert(!h.context.backupDestinationDirty());
  const edit=value=>{h.get('#backup-destination-root').value=value;h.get('#backup-destination-root').listeners.input();};
  edit('/synthetic/target1');assert.equal(h.context.captureBackupDestinationDraft().backup_root,'/synthetic/target1');
  const old=h.get('#backup-destination-form').listeners.submit({preventDefault(){}});edit('/synthetic/target2');
  writes[0].resolve({expected:'old',source_directory:'default/backups',target_directory:'target1/backups',settings_revision:'r1',context:'c1'});await old;
  assert.equal(h.context.backupDestinationPreview,null);assert(h.get('#backup-destination-preview').hidden);
  const preview=h.get('#backup-destination-form').listeners.submit({preventDefault(){}});
  writes[1].resolve({expected:'new',backup_root:'/synthetic/target2',source_directory:'default/backups',target_directory:'target2/backups',file_count:3,bytes:42,library_count:1,verified_archives:1,settings_revision:'r1',context:'c1'});await preview;
  h.get('#backup-destination-confirm').checked=true;h.get('#backup-destination-confirm').listeners.change();
  assert(!h.get('#backup-destination-apply').disabled);
  h.context.getJSON=()=>new Promise(resolve=>reads.push(resolve));const staleRead=h.context.loadBackupDestination();
  const applying=h.get('#backup-destination-apply').listeners.click();assert.equal(writes[2].payload.expected,'new');assert.equal(writes[2].payload.confirmed,true);
  edit('/synthetic/newer-draft');saved={backup_root:'/synthetic/target2',directory:'target2/backups',available:true,settings_revision:'r2',context:'c2'};
  writes[2].resolve({settings:{backup_root:saved.backup_root},settings_revision:'r2',context:'c2',directory:saved.directory,message:'copied'});await applying;
  reads[0]({backup_root:'',directory:'default/backups',settings_revision:'r1',context:'c1'});await staleRead;
  assert.equal(h.get('#backup-destination-root').value,'/synthetic/newer-draft');assert(h.context.backupDestinationDirty());
  assert.equal(h.context.backupDestinationState.settings_revision,'r2');assert(!h.context.backupDestinationLoading);
  const reload=h.context.loadBackupDestination(true);edit('/synthetic/during-reload');reads[1](saved);await reload;
  assert.equal(h.get('#backup-destination-root').value,'/synthetic/during-reload');assert.match(h.get('#backup-destination-error').textContent,/新编辑/);
  const count=writes.length;h.context.rawDraft={backup_root:''};h.context.restoreBackupDestinationDraft(h.context.rawDraft);
  assert.equal(h.get('#backup-destination-root').value,'');assert(h.context.backupDestinationDirty());assert.equal(writes.length,count,'recovering raw folder choice never copies or switches');
  h.context.badDraft={backup_root:'x',expected:'old'};assert.throws(()=>h.context.checkedBackupDestinationDraft(h.context.badDraft),/格式不正确/);
  h.context.rawDraft={backup_root:'/synthetic/new-disk',start_new:true};h.context.restoreBackupDestinationDraft(h.context.rawDraft);
  assert(h.get('#backup-destination-start-new').checked);assert(h.context.captureBackupDestinationDraft().start_new);assert.equal(writes.length,count);
  const offlinePreview=h.get('#backup-destination-form').listeners.submit({preventDefault(){}});
  assert.equal(writes[count].payload.start_new,true);
  writes[count].resolve({expected:'offline',backup_root:'/synthetic/new-disk',start_new:true,source_unavailable:true,history_not_copied:true,source_directory:'offline/backups',target_directory:'new-disk/backups',settings_revision:'r2',context:'c2',message:'旧历史未复制'});await offlinePreview;
  assert.match(h.get('#backup-destination-summary').textContent,/未读取、未复制/);
  assert.match(h.get('#backup-destination-confirm-text').textContent,/旧历史本次无法复制/);
  h.get('#backup-destination-confirm').checked=true;const offlineApply=h.get('#backup-destination-apply').listeners.click();
  assert.equal(writes[count+1].payload.start_new,true);assert.equal(writes[count+1].payload.expected,'offline');
  writes[count+1].resolve({settings:{backup_root:'/synthetic/new-disk'},directory:'new-disk/backups',settings_revision:'r3',context:'c3',message:'旧历史未复制，已在新位置继续'});await offlineApply;
  assert(!h.get('#backup-destination-start-new').checked);assert(!h.context.backupDestinationDirty());
  edit('  /synthetic/recover-target  ');const recoveryIndex=writes.length;
  const retentionPreview=h.get('#backup-destination-form').listeners.submit({preventDefault(){}});
  const interrupted=[{directory:'/synthetic/source/backups/lib',from:'/synthetic/source/recycle/original.zip',to:'/synthetic/source/backups/lib/original.zip',bytes:100}];
  writes[recoveryIndex].resolve({backup_root:'/synthetic/recover-target',retention_recovery:interrupted,expected:'recover-only',settings_revision:'r3',context:'c3',message:'先恢复中断整理'});await retentionPreview;
  assert.match(h.get('#backup-destination-confirm-text').textContent,/当前位置保持/);assert.match(h.get('#backup-destination-summary').textContent,/recycle\/original.zip/);
  h.get('#backup-destination-confirm').checked=true;const retained=h.get('#backup-destination-apply').listeners.click();
  writes[recoveryIndex+1].resolve({settings:{backup_root:'/synthetic/new-disk'},directory:'new-disk/backups',settings_revision:'r3',context:'c3',retention_recovery:interrupted,copied:false,failure_count:1,message:'恢复1项，未完成1项；未复制或切换'});await retained;
  assert.equal(h.get('#backup-destination-root').value,'  /synthetic/recover-target  ');assert(h.context.backupDestinationDirty());
  assert(h.get('#backup-destination-preview').hidden);assert(!h.get('#backup-destination-confirm').checked);assert.match(h.get('#backup-destination-error').textContent,/未完成1项/);
  await h.get('#backup-destination-apply').listeners.click();assert.equal(writes.length,recoveryIndex+2,'recovery receipt requires a new copy preview');
  h.context.badDraft={backup_root:'x',start_new:'true'};assert.throws(()=>h.context.checkedBackupDestinationDraft(h.context.badDraft),/格式不正确/);
  const r=harness(),recoveryWrites=[];
  let recoveryStatus={backup_root:'',directory:'default/backups',available:true,settings_revision:'recovery-r1',context:'recovery-c1',
    recovery:{id:'transaction',expected:'byte-bound-preview',settings_revision:'recovery-r1',context:'recovery-c1',can_continue:true,
      source_directory:'default/backups',target_directory:'target/backups',preserved_target_directory:'target/original',target_original_bytes:300,message:'目标原历史仍保留'}};
  Object.assign(r.context,{settingsWriteGeneration:0,inlineError:(target,text)=>target.textContent=text,poll:async()=>{},
    getJSON:async()=>structuredClone(recoveryStatus),post:(url,payload)=>new Promise((resolve,reject)=>recoveryWrites.push({url,payload,resolve,reject}))});
  r.context.panel.backupDestination.initBackupDestination();await r.context.loadBackupDestination();
  assert(!r.get('#backup-destination-recovery').hidden);assert.match(r.get('#backup-destination-recovery-summary').textContent,/target\/original/);
  assert.equal(recoveryWrites.length,0,'discovery is read-only');
  await r.get('#backup-destination-recovery-continue').listeners.click();assert.equal(recoveryWrites.length,0,'recovery needs explicit confirmation');
  r.get('#backup-destination-recovery-confirm').checked=true;r.get('#backup-destination-recovery-confirm').listeners.change();
  assert(!r.get('#backup-destination-recovery-continue').disabled);
  const continuing=r.get('#backup-destination-recovery-continue').listeners.click();
  assert.equal(recoveryWrites[0].payload.direction,'continue');assert.equal(recoveryWrites[0].payload.expected,'byte-bound-preview');assert.equal(recoveryWrites[0].payload.confirmed,true);
  r.get('#backup-destination-root').value='  /synthetic/new-edit  ';r.get('#backup-destination-root').listeners.input();
  recoveryWrites[0].resolve({settings:{backup_root:'/synthetic/committed'},directory:'committed/backups',settings_revision:'recovery-r2',context:'recovery-c2',available:true,message:'已继续切换'});await continuing;
  assert.equal(r.get('#backup-destination-root').value,'  /synthetic/new-edit  ');assert(r.context.backupDestinationDirty());assert(r.get('#backup-destination-recovery').hidden);
  recoveryStatus={...recoveryStatus,recovery:{...recoveryStatus.recovery,can_continue:false,continue_reason:'原位置又有新备份，请取消后重新预览'}};
  await r.context.loadBackupDestination();r.get('#backup-destination-recovery-confirm').checked=true;r.get('#backup-destination-recovery-confirm').listeners.change();
  assert(r.get('#backup-destination-recovery-continue').disabled);assert(!r.get('#backup-destination-recovery-cancel').disabled);
  await r.get('#backup-destination-recovery-continue').listeners.click();assert.equal(recoveryWrites.length,1);
  const cancelling=r.get('#backup-destination-recovery-cancel').listeners.click();assert.equal(recoveryWrites[1].payload.direction,'cancel');
  recoveryWrites[1].reject(new Error('副本字节变化，全部原件保留'));await cancelling;
  assert(!r.get('#backup-destination-recovery').hidden);assert.match(r.get('#backup-destination-error').textContent,/字节变化/);
  assert.equal(r.get('#backup-destination-root').value,'  /synthetic/new-edit  ');
  recoveryStatus={...recoveryStatus,recovery:null,recovery_error:'恢复关联损坏，原件保留'};await r.context.loadBackupDestination();
  assert.match(r.get('#backup-destination-recovery-summary').textContent,/关联损坏/);assert(r.get('#backup-destination-recovery-cancel').disabled);
  console.log(JSON.stringify({destination_interruption_discovery:true,explicit_continue_and_cancel:true,changed_original_stops:true,new_draft_retained:true}));
  console.log(JSON.stringify({backup_destination_default_and_delayed_preview:true,apply_receipt_keeps_new_raw_draft:true,stale_read_and_recovery:true}));
}
async function verifyDirectoryPickerDrafts(){
  const h=harness(),writes=[],saved={backup_root:'',directory:'default/backups',available:true,settings_revision:'r1',context:'c1'};
  Object.assign(h.context,{state:{settings_revision:'r1'},settingsDrafts:new Set(),settingsWriteGeneration:0,
    Event:class{constructor(type){this.type=type;}},inlineError:(node,text)=>node.textContent=text,poll:async()=>{},
    getJSON:async()=>structuredClone(saved),post:(url,payload)=>new Promise((resolve,reject)=>writes.push({url,payload,resolve,reject}))});
  h.context.panel.app.initSettings();
  h.context.panel.backupDestination.initBackupDestination();await h.context.loadBackupDestination();
  for(const id of ['save-root','backup-destination-root'])h.get('#'+id).dispatchEvent=event=>id==='save-root'?h.get('#settings-form').listeners.input({target:h.get('#'+id)}):h.get('#'+id).listeners[event.type]();
  h.get('#save-root').value='  original raw  ';const selecting=h.get('#save-root-select').listeners.click();
  assert(h.get('#save-root-select').disabled&&h.get('#backup-destination-select').disabled);
  await h.get('#backup-destination-select').listeners.click();assert.equal(writes.length,1);
  writes[0].resolve({cancelled:false,path:'/synthetic/chosen-save'});await selecting;
  assert.equal(h.get('#save-root').value,'/synthetic/chosen-save');assert(h.context.settingsDrafts.has('save-root'));assert.equal(h.context.settingsFormGeneration,1);
  h.get('#backup-destination-root').value='  old backup raw  ';const cancelling=h.get('#backup-destination-select').listeners.click();writes[1].resolve({cancelled:true,path:''});await cancelling;assert.equal(h.get('#backup-destination-root').value,'  old backup raw  ');
  const choosing=h.get('#backup-destination-select').listeners.click();h.get('#backup-destination-root').value=' newer target ';h.get('#backup-destination-root').listeners.input();writes[2].resolve({cancelled:false,path:'/synthetic/late-target'});await choosing;
  assert.equal(h.get('#backup-destination-root').value,' newer target ');assert.match(h.get('#backup-destination-error').textContent,/保留最新输入/);
  const selected=h.get('#backup-destination-select').listeners.click();writes[3].resolve({cancelled:false,path:'/synthetic/chosen-backup'});await selected;
  assert.equal(h.get('#backup-destination-root').value,'/synthetic/chosen-backup');assert(h.context.backupDestinationDirty());assert.equal(h.context.backupDestinationPreview,null);
  const changed=h.get('#save-root-select').listeners.click();h.context.state.settings_revision='other-window';writes[4].resolve({cancelled:false,path:'/synthetic/stale'});await changed;
  assert.equal(h.get('#save-root').value,'/synthetic/chosen-save');
  const failing=h.get('#save-root-select').listeners.click();writes[5].reject(new Error('controlled picker error'));await failing;
  assert.match(h.get('#settings-error').textContent,/controlled picker error/);assert(!h.get('#save-root-select').disabled);assert(writes.every(row=>row.url==='/api/select-directory'));
  console.log(JSON.stringify({folder_picker_only_updates_raw_draft:true,cancel_and_failure_preserve_input:true,late_choice_preserves_new_edit_and_other_window:true,single_dialog:true}));
}
async function verifyNestedBuffReference(){
  const h=harness(),requests=[];Object.assign(h.context,{navigationSerial:0,numericalRequest:0,inlineError:(target,text)=>target.textContent=text,
    getJSON:async url=>{requests.push(url);const identity=new URLSearchParams(url.split('?')[1]).get('q');return {entries:[{id:identity,name:'公开状态'}],version:'4.0.2'};},showReference:row=>h.context.opened=row});

  for(const identity of ['items.armor.glyphs.viscosity$defereddamage','actors.hero.spells.bodyform$bodyformbuff','actors.buffs.poison']){
    h.context.buff={kind:identity.split('$').at(-1),reference_id:identity,name:'公开状态'};await h.context.openBuffReference(h.context.buff);assert.equal(h.context.opened.id,identity);assert.equal(new URLSearchParams(requests.at(-1).split('?')[1]).get('category'),'全部');
  }
  console.log(JSON.stringify({canonical_nested_public_buff_reference:true}));
}
function verifyNavigationHistory(){
  function setup(initial='#overview'){
    const h=harness(),events=new Map(),stack=[initial],loads=[];let index=0;
    h.context.location={hash:initial,search:''};
    h.context.history={scrollRestoration:'auto',replaceState(_state,_title,url){stack[index]=url;h.context.location.hash=url;},pushState(_state,_title,url){stack.splice(index+1);stack.push(url);index++;h.context.location.hash=url;}};
    h.context.document={querySelector:h.get,querySelectorAll:()=>[],addEventListener(){}};
    h.context.window={scrollY:0,matchMedia:()=>({matches:false}),scrollTo({top}){this.scrollY=top;},addEventListener(name,fn){if(!events.has(name))events.set(name,[]);events.get(name).push(fn);}};
    for(const name of ['loadWorkspace','searchLibrary','renderInventory','loadSettings','loadBackups','loadMigration','loadAlchemy','loadHelp','loadPlaySettings','loadBackupDestination'])h.context[name]=()=>loads.push(name);
    h.context.panel.app.initNavigation();
    h.context.navigate(h.context.location.hash.slice(1),'replace');
    return {h,stack,loads,move(delta){index+=delta;h.context.location.hash=stack[index];for(const name of ['popstate','hashchange'])for(const fn of events.get(name)||[])fn();},hash(value){h.context.history.pushState(null,'',value);for(const fn of events.get('hashchange')||[])fn();}};
  }
  const t=setup(),h=t.h;h.get('#manual-hp').value='17';assert.equal(h.context.history.scrollRestoration,'manual');
  h.context.window.scrollY=120;h.context.navigate('library');h.context.window.scrollY=240;h.context.navigate('workspace');h.context.window.scrollY=360;{ h.context.navigate('alchemy');h.context.navigate('alchemy'); };
  assert.deepEqual(t.stack,['#overview','#library','#workspace','#alchemy']);
  const serial=h.context.navigationSerial,loads=t.loads.length;t.move(-1);assert.equal(h.context.view,'workspace');assert.equal(h.context.window.scrollY,360);assert.equal(h.context.navigationSerial,serial+1);assert.equal(t.loads.length,loads+1,'popstate plus hashchange renders once');
  t.move(-1);assert.equal(h.context.view,'library');assert.equal(h.context.window.scrollY,240);t.move(1);t.move(1);assert.equal(h.context.view,'alchemy');assert.equal(h.get('#manual-hp').value,'17');
  t.hash('#invalid-tool');assert.equal(h.context.view,'overview');assert.equal(t.stack.at(-1),'#overview');assert.equal(t.stack.length,5,'normalize an existing unknown hash rather than push a second entry');
  const deep=setup('#alchemy');assert.equal(deep.h.context.view,'alchemy');assert.equal(deep.stack.length,1,'opening a deep link does not add a phantom overview visit');
  const backupEntry=setup('#play-settings');assert.deepEqual(backupEntry.loads,['loadPlaySettings','loadBackupDestination'],'direct settings entry initializes the visible backup form');
  const narrow=setup(),title=element('library-title');
  narrow.h.context.window.matchMedia=()=>({matches:true});
  narrow.h.get('#view-library').getBoundingClientRect=()=>({top:795-narrow.h.context.window.scrollY});
  narrow.h.get('#view-library').querySelector=()=>title;
  narrow.h.get('#view-workspace').getBoundingClientRect=()=>({top:795-narrow.h.context.window.scrollY});
  narrow.h.context.navigate('library');
  assert.equal(narrow.h.context.window.scrollY,795,'small-window navigation reaches the chosen content past the floor sidebar');
  assert(title.focused,'keyboard focus follows the selected page');
  narrow.h.context.window.scrollY=1040;{ narrow.h.context.navigate('workspace');narrow.h.context.navigate('library'); };
  assert.equal(narrow.h.context.window.scrollY,1040,'small-window reading position is retained');
  console.log(JSON.stringify({internal_navigation_history:true}));
}
async function verifyComparisonRecovery(){
  const markup=fs.readFileSync(path.join(root,'web/index.html'),'utf8').match(/<form\b[^>]*id="equipment-comparison"[^>]*>([\s\S]*?)<\/form>/)[1];
  const entries=['items.weapon.melee.shortsword','items.weapon.melee.battleaxe','items.wands.wandoffireblast','items.wands.wandofprismaticlight','items.weapon.missiles.shuriken','items.weapon.missiles.trident','items.weapon.missiles.boomerang','items.weapon.missiles.darts.dart','items.weapon.missiles.shuriken$shurikeninstanttracker','items.weapon.melee.spear','items.rings.ringofmight','items.rings.ringofenergy'].map(id=>({id,name:id}));
  function setup(){
    const h=harness(),dynamic={a:[],b:[]};let catalogCalls=0,schemaCalls=0,failCatalog=true,failSchema=true;
    const controls=[...markup.matchAll(/<(input|select)\b[^>]*\bid="([^"]+)"[^>]*>/g)].map(match=>{const input=h.get('#'+match[2]);input.value=match[0].match(/\bvalue="([^"]*)"/)?.[1]||'';return input;});
    for(const side of ['a','b'])Object.defineProperty(h.get('#compare-context-'+side),'innerHTML',{get(){return this.html||'';},set(html){this.html=html;dynamic[side]=[...html.matchAll(/<input[^>]*data-compare-key="([^"]+)"[^>]*value="([^"]*)"/g)].map(match=>{const input=element();input.dataset.compareKey=match[1];input.value=match[2];return input;});}});
    h.context.$$=selector=>selector.startsWith('#compare-context-a')?dynamic.a:selector.startsWith('#compare-context-b')?dynamic.b:[...controls,...dynamic.a,...dynamic.b];
    h.get('#equipment-comparison').querySelectorAll=selector=>formControls(selector,[...controls,...dynamic.a,...dynamic.b]);
    Object.assign(h.context,{navigationSerial:0,calculationStamp:()=>null,displayNumber:String,exampleHTML:()=>'',inlineError:(target,text)=>target.textContent=text,
      fetch:async url=>{if(url.startsWith('/api/compare?'))return {ok:false,json:async()=>({error:'controlled calculation failure'})};catalogCalls++;const q=new URLSearchParams(url.split('?')[1]).get('q');if(q==='items.wands.'&&failCatalog){failCatalog=false;return {ok:false};}return {ok:true,json:async()=>({entries:entries.filter(row=>row.id.startsWith(q))})};},
      getJSON:async url=>{schemaCalls++;if(url.includes('wandoffireblast')&&failSchema){failSchema=false;throw Error('controlled schema failure');}return {inputs:[{key:'hp',label:'生命',value:10,min:0,max:100}]};}});
    h.context.navigate=()=>{h.context.navigationSerial++;};h.get('.comparison-panel').scrollIntoView=()=>{};
    h.get('#compare-kind').value='weapon';h.get('#compare-strength').value='10';h.context.panel.compare.initCompare();
    return {h,dynamic,catalogCalls:()=>catalogCalls,schemaCalls:()=>schemaCalls};
  }
  const tick=()=>new Promise(resolve=>setImmediate(resolve)),t=setup(),h=t.h;
  assert.equal(await h.context.comparisonReady,false);assert(!h.get('#compare-retry').hidden);
  for(const [id,value] of [['compare-level-a','23'],['compare-strength','17'],['compare-augment-a','SPEED']]){h.get('#'+id).value=value;h.get('#equipment-comparison').listeners.input({target:h.get('#'+id)});}
  await Promise.all([h.get('#compare-retry').listeners.click(),h.get('#compare-retry').listeners.click()]);
  assert.equal(t.catalogCalls(),10,'concurrent retries share one five-category load');
  assert.equal(h.get('#compare-level-a').value,'23');assert.equal(h.get('#compare-strength').value,'17');assert.equal(h.get('#compare-augment-a').value,'SPEED');
  { h.context.renderEquipmentComparison();h.context.renderEquipmentComparison();h.context.renderEquipmentComparison(); };assert.equal(t.catalogCalls(),10,'rendering must not retry settled catalog requests');
  h.get('#compare-kind').value='missile';h.get('#compare-kind').listeners.change();assert.equal(h.context.compareItems.length,2,'exclude darts, obsolete and nested types');assert(!h.get('#compare-mastery-a').disabled);
  h.context.state={data:{items:[{key:'items.wands.wandoffireblast',name:'A',known:true,available:true,location:'背包',level:0},{key:'items.wands.wandofprismaticlight',name:'B',known:true,available:true,location:'背包',level:0}]}};
  h.get('#compare-kind').value='wand';h.get('#compare-kind').listeners.change();await tick();
  assert.equal(t.schemaCalls(),2);assert.match(h.get('#compare-status').textContent,/A 的条件资料读取失败/);assert.throws(()=>h.context.readComparisonArgs(),/读取失败/);
  const kept=t.dynamic.b[0];kept.value='27';await h.get('#compare-retry').listeners.click();assert.equal(t.schemaCalls(),3,'retry only failed A');assert.equal(t.dynamic.b[0],kept);assert.equal(kept.value,'27');assert(h.get('#compare-retry').hidden);
  const charge=t.dynamic.a.find(input=>input.dataset.compareKey==='charges_a');charge.value='';
  h.get('#compare-kind').value='weapon';h.get('#compare-kind').listeners.change();assert(charge.disabled,'hidden wand fields do not validate a melee comparison');assert(h.get('#compare-tier-a').disabled);
  await h.get('#equipment-comparison').listeners.submit({preventDefault(){}});assert(charge.disabled,'request finally reapplies applicability');
  h.get('#compare-kind').value='wand';h.get('#compare-kind').listeners.change();assert.equal(charge.value,'');assert(!charge.disabled,'switching back retains and validates raw wand input');
  const saved=setup();await saved.h.context.comparisonReady;saved.h.context.params={id_a:entries[0].id,id_b:entries[1].id,strength:19,level_a:2,level_b:3,tier_a:3,tier_b:3,mastery_a:'0',mastery_b:'0',augment_a:'NONE',augment_b:'NONE'};
  assert.equal(await saved.h.context.fillComparisonParams(saved.h.context.params),true,'explicit plan opening retries a failed startup catalog');assert.equal(saved.h.get('#compare-strength').value,'19');assert.equal(saved.catalogCalls(),10);
  const firstMissile={key:entries[4].id,name:'手里剑 +2',known:true,available:true,location:'背包',level:2,mastery:false,augmentation:'NONE'};
  h.context.state={data:{items:[firstMissile,{...firstMissile,name:'手里剑 +7',level:7,mastery:true,augmentation:'SPEED'},{...firstMissile,key:entries[5].id,name:'三叉戟 · 等级未知',level:null}]}};
  h.context.selectedItem=h.context.state.data.items[1];assert.equal(await h.context.compareInventoryItem(h.context.selectedItem),true);
  assert.equal(h.get('#compare-kind').value,'missile');assert.equal(Number(h.context.readComparisonArgs().level_a),7);assert.equal(h.context.readComparisonArgs().level_known_a,'1');assert(h.get('#compare-mastery-a').checked);assert.equal(h.get('#compare-augment-a').value,'SPEED');assert(h.context.compareImportUndo!==null&&h.context.compareSessionUnsaved);
  h.get('#compare-level-a').value='9';h.get('#equipment-comparison').listeners.input({target:h.get('#compare-level-a')});assert.equal(h.context.readComparisonArgs().level_known_a,'0','manual missile grade remains an assumption');
  h.context.params={id_a:entries[4].id,id_b:entries[5].id,strength:19,level_a:7,level_b:0,tier_a:3,tier_b:3,mastery_a:'1',mastery_b:'0',augment_a:'SPEED',augment_b:'NONE',level_known_a:'1',level_known_b:'0',planning:'1',upgrade_budget:3,strength_budget:1,investment_mode:'all'};
  assert.equal(await h.context.fillComparisonParams(h.context.params),true);assert.equal(h.context.readComparisonArgs().level_known_a,'1');assert.equal(h.context.readComparisonArgs().level_known_b,'0');assert.equal(h.context.canonicalComparisonParams(h.context.readComparisonArgs()).level_known_a,'1');assert.equal(h.get('#compare-investment-mode').value,'all');
  h.context.calculationStamp=()=>({revision:h.context.state.revision||1});h.context.snapshot={items:h.context.state.data.items,stamp:{revision:1}};h.context.selectedItem=h.context.snapshot.items[1];h.context.state.data.items=structuredClone(h.context.state.data.items);
  assert.equal(await h.context.compareInventoryItem(h.context.selectedItem,h.context.snapshot),true,'unchanged polling must preserve the explicit same-instance entry');assert.equal(Number(h.context.readComparisonArgs().level_a),7);
  h.context.state.revision=2;assert.equal(await h.context.compareInventoryItem(h.context.selectedItem,h.context.snapshot),false,'a newer save cannot rematch an indistinguishable item');assert.match(h.get('#detail-workspace-error').textContent,/背包快照已变化/);
  const changing=setup();await changing.h.context.comparisonReady;changing.h.context.state={data:{items:[firstMissile,{...firstMissile,level:7}]}};changing.h.context.selectedItem=changing.h.context.state.data.items[1];
  const pending=[];changing.h.context.fetch=url=>new Promise(resolve=>pending.push(()=>resolve({ok:true,json:async()=>({entries:entries.filter(row=>row.id.startsWith(new URLSearchParams(url.split('?')[1]).get('q')))})})));
  const choosing=changing.h.context.compareInventoryItem(changing.h.context.selectedItem);changing.h.context.state.data.items=[{...firstMissile,level:3}];pending.forEach(done=>done());assert.equal(await choosing,false);assert.match(changing.h.context.compareError,/背包快照已变化/);

  // Connect the real disclosure and comparison handlers, retaining the public
  // snapshot while importing just the explicitly disclosed instance.

  { h.context.numericalRequest=0; };
  Object.assign(h.context,{setDetailEntry(){},hydrateReference(){},cancelNumericalDetail(){h.context.numericalRequest++;},loadNumericalDetail(){h.context.numericalRequest++;}});

  for(const kind of ['weapon','ring']){
    const publicItem={key:kind==='weapon'?'items.weapon.melee.spear':'items.rings.ring',name:'未确认装备',instance_key:'item-1',known:kind==='weapon',available:true,level:null,game_level_known:false,has_hidden_details:true,location:'背包',details:[]};
    const concealed={...publicItem,instance_key:'item-2'};
    h.context.state={revision:1,inventory_snapshot:'c'.repeat(64),data:{items:[publicItem,concealed]}};
    h.context.selectedItem=publicItem;h.context.calculationStamp=()=>({mode:'save',revision:h.context.state.revision});
    h.context.disclosed={...publicItem,key:kind==='weapon'?publicItem.key:'items.rings.ringofmight',name:'揭示装备 +2',level:2,cursed:true,revealed:true,has_hidden_details:false,user_note:{title:'保留这件装备的记录',body:'用于旧快照对照',scope:'specific_item'}};
    h.context.post=async()=>({source:{expected:h.context.state.inventory_snapshot},item:h.context.disclosed,note:'仅这一件'});
    const reveal=()=>h.get('#detail-related').children.find(row=>row.textContent==='揭示这件物品的真实资料（剧透）');
    const comparison=()=>h.get('#detail-related').children.find(row=>row.textContent==='比较这件装备与升级预算');
    h.context.showItem(h.context.selectedItem);await reveal().listeners.click();
    assert.equal(await comparison().listeners.click(),true,'the actual comparison must accept this exact disclosure');
    await Promise.all(['a','b'].map(side=>h.context.compareContextState[side].promise));
    assert.equal(h.get('#compare-kind').value,kind);assert.equal(h.context.readComparisonArgs().id_a,h.context.disclosed.key);assert.equal(h.context.readComparisonArgs().level_a,'2');
    assert.match(h.get('#compare-origin-a').textContent,/主动揭示/);
    if(kind==='ring'){assert.equal(h.context.readComparisonArgs().level_known_a,'1');assert.equal(h.context.readComparisonArgs().curse_a,'1');}
    assert.equal(h.context.state.data.items[0].level,null);assert.equal(h.context.state.data.items[1].revealed,undefined);
    assert.equal(h.context.compareItems.filter(item=>item.revealed).length,1,'other unknown instances stay out of the comparison');
    h.context.showItem(h.context.selectedItem);await reveal().listeners.click();
    h.context.forged={...h.context.disclosed};assert.equal(await h.context.compareInventoryItem(h.context.forged,h.context.itemDisclosure.reference),false,'a different object cannot borrow the disclosure binding');
    h.context.state.revision=2;h.context.state.inventory_snapshot='d'.repeat(64);h.context.refreshItemDisclosure();
    assert(comparison().disabled);assert.match(h.get('#detail-context').textContent,/主动揭示已过期/);
    assert.equal(h.get('#detail-user-note').hidden,false);assert.equal(h.get('#detail-user-note').children[2].textContent,'保留这件装备的记录');
    assert.equal(await comparison().listeners.click(),false,'a stale exact instance must also be rejected by the handler');
    assert.match(h.get('#detail-workspace-error').textContent,/快照已变化/);
    let finish;h.context.post=()=>new Promise(resolve=>finish=resolve);
    h.context.showItem(h.context.selectedItem);const waiting=reveal().listeners.click();h.context.state.revision=3;
    finish({source:{expected:'d'.repeat(64)},item:h.context.disclosed,note:'old reply'});await waiting;
    assert.equal(h.get('#detail-title').textContent,publicItem.name,'a disclosure reply cannot cross a newer snapshot');
    assert.match(h.get('#detail-related').children.at(-1).textContent,/快照已变化/);
  }
  for(const mode of ['disclosed','known']){
    const retained=setup(),r=retained.h;await r.context.comparisonReady;await r.context.initializeEquipmentComparison(true);
    const item={key:mode==='known'?'items.rings.ringofmight':'items.rings.ring',instance_key:'item-1',name:'根骨之戒',location:'背包',known:mode==='known',available:true,level:mode==='known'?2:null,cursed:true},other={...item,key:'items.rings.ringofenergy',instance_key:'item-2',name:'能量之戒',known:true,level:0};
    r.context.state={started:1,active_slot:1,revision:1,inventory_snapshot:'a'.repeat(64),data:{items:[item,other]}};r.context.calculationStamp=()=>({revision:r.context.state.revision});
    async function choose(level){
      if(mode==='known'){item.level=level;item.cursed=level===2;}
      r.context.item=mode==='known'?item:{...item,key:'items.rings.ringofmight',name:'根骨之戒 +'+level,level,cursed:level===2,revealed:true};
      r.context.reference={items:r.context.state.data.items,stamp:r.context.calculationStamp(),inventorySnapshot:r.context.state.inventory_snapshot,...(mode==='known'?{}:{disclosedFrom:item,disclosedItem:r.context.item})};
      return r.context.compareInventoryItem(r.context.item,r.context.reference);
    }
    assert.equal(await choose(2),true);other.level=1;r.context.state.revision=2;r.context.state.inventory_snapshot='b'.repeat(64);r.context.renderEquipmentComparison();
    r.get('#compare-b').value=r.get('#compare-a').value;r.get('#compare-b').listeners.change();
    r.context.state.revision=3;r.context.state.inventory_snapshot='c'.repeat(64);assert.equal(await choose(3),true);
    for(const level of [2,3]){
      other.level=level;r.context.state.revision++;r.context.renderEquipmentComparison();
      assert.equal(r.get('#compare-level-a').value,'3',mode);assert.equal(r.get('#compare-level-b').value,'2',mode);
      assert.equal(r.get('#compare-curse-a').value,'0');assert.equal(r.get('#compare-curse-b').value,'1');
    }
  }
  const draft=setup(),messages=[];await draft.h.context.comparisonReady;
  Object.assign(draft.h.context,{unfinishedDraftRequest:0,draftRecoveryEditGeneration:0,webEditingFrozen:false,webDirtySummary:()=>[],
    post:async()=>({draft:{draft:{schema:'denghuo-web-session',format:2,comparison:{form:{'compare-kind':{value:'missile'},'compare-level-a':{value:'7',checked:false},'compare-level-known-a':{value:'',checked:true}},choices:{a:entries[4].id,b:entries[5].id}}}}}),
    verifySettingsRecovery:async()=>{},applySettingsRecovery(){},toast:text=>messages.push(text)});

  await draft.h.context.loadUnfinishedDraft("original");assert.equal(draft.catalogCalls(),10,'comparison draft recovery retries startup catalog failure');assert.equal(draft.h.get('#draft-error').textContent,'');assert(messages.some(text=>text.startsWith('已找回原始草稿')));assert.equal(draft.h.get('#compare-level-a').value,'7');assert.equal(draft.h.context.readComparisonArgs().level_known_a,'1');assert(draft.h.context.compareDirty&&draft.h.context.compareSessionUnsaved);assert.equal(draft.h.context.compareResultArgs,null);
  const retired='items.weapon.melee.retiredsword',original={id:'c'.repeat(32),kind:'equipment',name:'保留原件',note:'旧备注',rules_version:'旧规则',params:{id_a:retired,id_b:entries[1].id,level_a:12},origin:{mode:'example'}};
  draft.h.context.post=async()=>({draft:{draft:{schema:'denghuo-web-session',format:2,comparison:{form:{'compare-kind':{value:'weapon'},'compare-level-a':{value:'-',checked:false}},choices:{a:retired,b:entries[1].id},references:{a:{id:retired,name:'原剑',effect_id:retired,user_note:null},b:{id:entries[1].id,name:'原斧',effect_id:entries[1].id,user_note:null}},repair_original:original}}}});
  await draft.h.context.loadUnfinishedDraft("retired-original");assert.equal(draft.h.get('#draft-error').textContent,'');assert(draft.h.context.compareItems[Number(draft.h.context.$("#compare-a").value)].unavailable);assert.equal(draft.h.get('#compare-level-a').value,'-');assert.equal(draft.h.context.compareRepairOriginal.id,original.id);assert.match(draft.h.get('#compare-original-plan').textContent,/保留原件/);assert.throws(()=>draft.h.context.readComparisonArgs(),/替换装备/);
  console.log(JSON.stringify({comparison_recovery_and_applicability:true}));
}
async function verifyUpgradeContextBackendFlow(){
  const python=process.env.FRONTEND_TEST_PYTHON||process.env.ALCHEMY_TEST_PYTHON||(process.platform==='win32'?'python':'python3');
  const source=`import json
from companion.engine import Catalog, PREFIX
from companion.rules import NumericRules
from companion.values import PlayerValues
from companion.values_decisions import compare_equipment
c=Catalog();v=PlayerValues(NumericRules(c));wand='items.wands.wandofmagicmissile';sword='items.weapon.melee.sword'
def params(identity,level,**extra):
    return dict(strength=20,id_a=identity,id_b=identity,level_a=level,level_b=level,planning='1',upgrade_budget=2,strength_budget=0,investment_mode='all',**extra)
cases={'resin':params(wand,3,resin_a=1,resin_b=1,infusion_a='0',infusion_b='0',curse_a='0',curse_b='0',level_known_a='1',level_known_b='1'),
       'hardened':params(sword,6,infusion_a='1',infusion_b='1',hardened_a='1',hardened_b='1')}
cases['unknown']={**cases['hardened'],'infusion_a':'unknown','infusion_b':'unknown','investment_mode':'min_strength'}
items={'resin':c.item({'__className':PREFIX+'items.wands.WandOfMagicMissile','level':2,'levelKnown':True,'cursedKnown':True,'cursed':False,'resin_bonus':1},{}),
       'hardened':c.item({'__className':PREFIX+'items.weapon.melee.Sword','level':5,'levelKnown':True,'cursedKnown':True,'cursed':True,'curse_infusion_bonus':True,'enchant_hardened':True,'enchantment':{'__className':PREFIX+'items.weapon.curses.Wayward'}},{})}
for item in items.values():item['available']=True
print(json.dumps({'entries':[e for e in c.entries if e['id'] in (wand,sword)],'schemas':{i:v.detail(i) for i in (wand,sword)},'items':items,'results':{key:compare_equipment(v,args) for key,args in cases.items()}}))`;
  const child=spawnSync(python,['-B','-c',source],{cwd:root,encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024,env:{...process.env,PYTHONIOENCODING:'utf-8'}});
  if(child.error)throw child.error;assert.equal(child.status,0,child.stderr);const fixture=JSON.parse(child.stdout),plain=value=>JSON.parse(JSON.stringify(value));
  const markup=fs.readFileSync(path.join(root,'web/index.html'),'utf8').match(/<form\b[^>]*id="equipment-comparison"[^>]*>([\s\S]*?)<\/form>/)[1];
  async function setup(kind,item){
    const h=harness(),dynamic={a:[],b:[]},requests=[];
    const controls=[...markup.matchAll(/<(input|select)\b[^>]*\bid="([^"]+)"[^>]*>/g)].map(match=>{const input=h.get('#'+match[2]);input.value=match[0].match(/\bvalue="([^"]*)"/)?.[1]||'';return input;});
    for(const side of ['a','b'])Object.defineProperty(h.get('#compare-context-'+side),'innerHTML',{get(){return this.html||'';},set(html){this.html=html;dynamic[side]=[...html.matchAll(/<input[^>]*data-compare-key="([^"]+)"[^>]*value="([^"]*)"/g)].map(match=>{const input=element();input.dataset.compareKey=match[1];input.value=match[2];return input;});}});
    h.context.$$=selector=>selector.startsWith('#compare-context-a')?dynamic.a:selector.startsWith('#compare-context-b')?dynamic.b:[...controls,...dynamic.a,...dynamic.b];
    h.get('#equipment-comparison').querySelectorAll=selector=>formControls(selector,[...controls,...dynamic.a,...dynamic.b]);
    Object.assign(h.context,{navigationSerial:0,webEditingFrozen:false,displayNumber:String,calculationStamp:()=>null,navigate(){},originLabel:()=> '固定参考',planSource:()=>({mode:'manual'}),cleanStoredOrigin:plain,
      inlineError:(target,text)=>target.textContent=text,exampleHTML:result=>JSON.stringify(result),
      getJSON:async url=>structuredClone(fixture.schemas[new URLSearchParams(url.split('?')[1]).get('id')]),
      fetch:async url=>{const query=new URLSearchParams(url.split('?')[1]);if(url.startsWith('/api/library?'))return {ok:true,json:async()=>({entries:fixture.entries.filter(row=>row.id.startsWith(query.get('q')))})};
        const args=Object.fromEntries(query),name=args.infusion_a==='unknown'?'unknown':args.id_a.startsWith('items.wands.')?'resin':'hardened',result=fixture.results[name];
        h.context.requestArgs=args;assert.deepEqual(plain(h.context.canonicalComparisonParams(h.context.requestArgs)),result.params,'submitted conditions match the actual backend fixture');requests.push(name);return {ok:true,json:async()=>structuredClone(result)};}});
    h.context.state={data:{hero:{strength:20},items:[structuredClone(item)]}};h.context.selectedItem=h.context.state.data.items[0];
    h.get('#compare-kind').value=kind;h.get('#compare-strength').value='20';h.get('.comparison-panel').scrollIntoView=()=>{};
    h.context.panel.compare.initCompare();await h.context.comparisonReady;assert.equal(await h.context.compareInventoryItem(h.context.selectedItem),true);
    await Promise.all(['a','b'].map(side=>h.context.compareContextState[side].promise));
    h.get('#compare-planning-enabled').checked=true;h.get('#compare-upgrade-budget').value='2';h.get('#compare-strength-budget').value='0';h.get('#compare-investment-mode').value='all';
    return {h,requests,submit:()=>h.get('#equipment-comparison').listeners.submit({preventDefault(){}})};
  }
  const resin=await setup('wand',fixture.items.resin);assert.equal(String(resin.h.get('#compare-level-a').value),'3');assert.equal(resin.h.get('#compare-resin-a').value,'1');
  assert.equal(resin.h.get('#compare-infusion-a').value,'0');await resin.submit();assert.deepEqual(resin.requests,['resin']);
  assert.match(resin.h.get('#compare-result').innerHTML,/升级后 \+3/);assert.match(resin.h.get('#compare-copy-text').textContent,/升级一次 \+3/);
  assert.match(resin.h.get('#compare-copy-text').textContent,/投入2张卷轴，最终等级4/);assert.doesNotMatch(resin.h.get('#compare-copy-text').textContent,/升级一次 \+4/);
  const hardened=await setup('weapon',fixture.items.hardened);assert.equal(hardened.h.get('#compare-infusion-a').value,'unknown','stored infusion flag is never seeded as a known assumption');assert.equal(hardened.h.get('#compare-hardened-a').value,'1');
  for(const side of ['a','b'])hardened.h.get('#compare-infusion-'+side).value='1';await hardened.submit();assert.deepEqual(hardened.requests,['hardened']);
  assert.match(hardened.h.get('#compare-result').innerHTML,/升级后 \+8/);assert.match(hardened.h.get('#compare-result').innerHTML,/等级 \+7/);
  assert.match(hardened.h.get('#compare-copy-text').textContent,/升级一次 \+8/);assert.match(hardened.h.get('#compare-copy-text').textContent,/投入2张卷轴，最终等级9/);
  for(const side of ['a','b'])hardened.h.get('#compare-infusion-'+side).value='unknown';hardened.h.get('#compare-investment-mode').value='min_strength';await hardened.submit();
  const pending=hardened.h.get('#compare-result').innerHTML;assert.match(pending,/升级后 待确认/);assert.match(pending,/最小力量门槛尚未计算/);assert.doesNotMatch(pending,/超出等级范围|预算内仍有力量缺口/);
  for(const [name,result] of Object.entries(fixture.results)){
    const h=name==='resin'?resin.h:hardened.h;h.context.saved={id:'upgrade-'+name,name:'升级条件',kind:'equipment',params:result.params,origin:{mode:'manual'},note:''};h.context.savedResult=result;
    assert.equal(await h.context.openEquipmentPlan(h.context.saved,h.context.savedResult,false),true);assert.equal(h.context.compareError,'');
    assert.deepEqual(plain(h.context.canonicalComparisonParams(h.context.readComparisonArgs())),result.params,'plan opening restores all new conditions and budgets');
    for(const field of ['resin','infusion','hardened'])if(field+'_a' in result.params)assert.equal(String(h.get('#compare-'+field+'-a').value),String(result.params[field+'_a']));
    let captured;h.context.openPlanSave=value=>captured=value;h.get('#compare-save').listeners.click();assert.deepEqual(plain(captured.params),result.params,'saving retains actual canonical conditions');
  }
  console.log(JSON.stringify({actual_backend_upgrade_context_cases:3,public_resin_seed:true,hardened_infusion_branches:true,pending_threshold:true,plan_roundtrips:3}));
}
await (async()=>{
  await verifyCore();
  verifyLayeredStyles();
  verifyRawNumericValidation();
  verifyNavigationHistory();
  await verifyInventoryEntrySnapshots();
  await verifySingleItemReveal();
  await verifyNumericalSaveTransitions();
  await verifyBackupDestinationDrafts();
  await verifyDirectoryPickerDrafts();
  await verifyGlobalHistory();
  await verifyNestedBuffReference();
  await verifyComparisonPlanOpenings();
  await verifyComparisonRecovery();
  await verifyUpgradeContextBackendFlow();
  const markup=fs.readFileSync(path.join(root,'web','index.html'),'utf8'),ids=[...markup.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
  assert.equal(new Set(ids).size,ids.length,'form and error targets require unique document IDs');
  for(const page of ['workspace','help','play-settings'])assert(markup.includes(`id="view-${page}"`)&&markup.includes(`data-view="${page}"`));
  await verifyModuleGraph(markup);
  const dashboard=harness();
  const waiting={settings_revision:'connection-1',revision:0,data:null,error:'',warning:'',waiting_for_save:true,slots:[],active_slot:null,backup_context:'first-context',
    modified:0,age_seconds:null,stale:true,catalog_version:'4.0.2',catalog_count:955,token:'fixture',
    settings:{mode:'save',slot:'auto',stop_at:'',reveal:false,save_root:'/synthetic/default',always_on_top:false},backup_health:{state:'waiting'}};
  dashboard.context.document={querySelector:dashboard.get,querySelectorAll:()=>[],addEventListener(){}};
  dashboard.context.window={matchMedia:()=>({matches:false}),addEventListener(){},scrollTo(){},focus(){},scrollY:0};
  dashboard.context.location={hash:''};dashboard.context.history={replaceState(_state,_title,url){dashboard.context.location.hash=url;},pushState(_state,_title,url){dashboard.context.location.hash=url;}};
  dashboard.context.crypto={randomUUID:()=> '0123456789abcdef'};
  dashboard.context.setInterval=()=>0;dashboard.context.setTimeout=()=>0;dashboard.context.clearTimeout=()=>{};
  dashboard.context.fetch=async url=>({ok:true,json:async()=>['/api/status','/api/settings/reload'].includes(url)?structuredClone(waiting):{}});
  dashboard.get('#calc-level').value='0';dashboard.get('#calc-tier').value='3';
  dashboard.context.panel.app.initApp(); dashboard.context.panel.backups.initializeBackups(); dashboard.context.calculate(); dashboard.context.navigate('overview','replace'); void dashboard.context.poll();
  await new Promise(resolve=>setImmediate(resolve));
  // Global navigation must keep an unfinished modal choice visible and usable.
  let openDialogs=[];dashboard.context.document.activeElement={tagName:'DIV'};
  dashboard.context.$$=selector=>dashboard.context.document.querySelectorAll(selector);
  dashboard.context.document.querySelectorAll=selector=>selector==='dialog[open]'?openDialogs.filter(dialog=>dialog.open):[];
  dashboard.get('#library-search').select=()=>{dashboard.get('#library-search').selected=true;};
  for(const id of ['settings-recovery-dialog','session-exit-dialog','restore-dialog','manage-dialog','repair-dialog','plan-dialog','workspace-confirm']){
    for(const key of ['F1','f','/']){
      const modal=element(id);openDialogs=[modal];dashboard.context.view='settings';
      dashboard.context.shortcutEvent={key,ctrlKey:key==='f',altKey:false,preventDefault(){this.prevented=true;}};
      dashboard.context.handlePageShortcut(dashboard.context.shortcutEvent);
      assert(dashboard.context.shortcutEvent.prevented);assert(modal.open,`${id} remains visible for ${key}`);
      assert.equal(dashboard.context.view,'settings','a pending modal choice must not navigate away');
    }
  }
  const ordinaryDetail=element('detail-dialog');openDialogs=[ordinaryDetail];
  dashboard.context.shortcutEvent={key:'F1',preventDefault(){}};dashboard.context.handlePageShortcut(dashboard.context.shortcutEvent);
  assert(!ordinaryDetail.open);assert.equal(dashboard.context.view,'help');
  ordinaryDetail.open=true;openDialogs=[ordinaryDetail];
  dashboard.context.shortcutEvent={key:'f',ctrlKey:true,altKey:false,preventDefault(){}};dashboard.context.handlePageShortcut(dashboard.context.shortcutEvent);
  assert(!ordinaryDetail.open);assert.equal(dashboard.context.view,'library');assert(dashboard.get('#library-search').focused);assert(dashboard.get('#library-search').selected);
  openDialogs=[];dashboard.context.view='overview';dashboard.context.document.activeElement={tagName:'INPUT'};
  dashboard.context.shortcutEvent={key:'/',preventDefault(){this.prevented=true;}};dashboard.context.handlePageShortcut(dashboard.context.shortcutEvent);
  assert.equal(dashboard.context.view,'overview');assert(!dashboard.context.shortcutEvent.prevented);
  // Verify the inventory entry and shared lookup projection use the same field origins.

  dashboard.context.visibleCalculationContext=()=>({hp:10,max_hp:100});
  dashboard.context.calculationStamp=()=>({started:90,mode:'save',slot:2,revision:3,modified:100});
  dashboard.context.cancelNumericalDetail=()=>{};
  dashboard.context.loadNumericalDetail=(id,params,origin,options)=>{dashboard.context.itemLookup={id,params,origin,options};};
  for(const volume of [0,2,20]){
    dashboard.context.waterItem={key:'items.waterskin',name:'Water',description:'',location:'Bag',details:[],known:true,level_applicable:false,volume};
    dashboard.context.showItem(dashboard.context.waterItem);const call=dashboard.context.itemLookup;
    assert.equal(call.params.dew_volume,volume);assert.equal(call.options.fieldOrigins.dew_volume,'快照记录 · 水袋露珠量');
    assert.equal(call.options.sourceStamp.slot,2);assert.equal(call.options.sourceStamp.modified,100);
  }
  delete dashboard.context.waterItem.volume;dashboard.context.showItem(dashboard.context.waterItem);
  assert(!('dew_volume' in dashboard.context.itemLookup.params));assert(!('dew_volume' in dashboard.context.itemLookup.options.fieldOrigins));
  dashboard.context.document.activeElement=null;
  assert(dashboard.get('#connection-banner').textContent.includes('无需先配置'));
  assert(!dashboard.get('#connection-banner').className.includes('error'));
  assert(!dashboard.get('#connection-banner').textContent.includes('旧快照'));
  assert(!dashboard.get('#connection-banner').textContent.includes('1970'));
  assert.equal(dashboard.get('#empty-title').textContent,'等待游戏保存');
  assert.equal(dashboard.get('#empty-options').open,false);
  { dashboard.context.state.error='存档损坏，等待新的保存';dashboard.context.state.waiting_for_save=false;dashboard.context.render(); };
  assert(dashboard.get('#connection-banner').className.includes('error'));
  assert.equal(dashboard.get('#empty-options').open,true);
  { dashboard.context.state.error='';dashboard.context.state.waiting_for_save=false;dashboard.context.state.settings.mode='manual';dashboard.context.state.revision++;dashboard.context.render(); };
  assert(dashboard.get('#advice-source').textContent.includes('你填写的局势'));
  assert(dashboard.get('#advice-source').textContent.includes('不会自动跟随游戏'));
  { dashboard.context.state.settings.mode='save';dashboard.context.state.revision++;dashboard.context.render(); };
  assert(dashboard.get('#advice-source').textContent.includes('最近保存'));
  dashboard.context.state.backup_health={state:'waiting',last_save_protected:true};
  dashboard.context.renderBackupHealth();
  assert(dashboard.get('#backup-health').textContent.includes('上次保存已备份'));
  dashboard.context.state.backup_health.last_save_protected=false;
  dashboard.context.renderBackupHealth();
  assert(!dashboard.get('#backup-health').textContent.includes('上次保存已备份'));

  dashboard.context.fetch=async()=>{throw new Error('disconnected');};
  await dashboard.context.poll();
  assert.equal(dashboard.get('#empty-title').textContent,'助手连接已中断');
  assert(dashboard.get('#backup-health').textContent.includes('服务未连接'));
  assert(!dashboard.get('#backup-health').textContent.includes('最近保存已备份'));
  dashboard.context.fetch=async url=>({ok:true,json:async()=>['/api/status','/api/settings/reload'].includes(url)?structuredClone(waiting):{}});
  await dashboard.context.poll();
  assert.equal(dashboard.get('#empty-title').textContent,'等待游戏保存');
  dashboard.context.navigate('settings');
  const saveRoot=dashboard.get('#save-root');saveRoot.value='/synthetic/draft';
  dashboard.get('#settings-form').listeners.input({target:saveRoot});
  { dashboard.context.navigate('manual');dashboard.context.state.settings.always_on_top=true;dashboard.context.navigate('settings'); };
  assert.equal(saveRoot.value,'/synthetic/draft','settings draft must survive navigation');
  assert.equal(dashboard.get('#always-top').checked,true,'unchanged fields follow saved preferences');
  assert(dashboard.get('#settings-draft-status').textContent.includes('尚未保存'));
  await dashboard.get('#settings-reset').listeners.click();
  assert.equal(saveRoot.value,'/synthetic/default');
  assert(!dashboard.get('#settings-draft-status').textContent.includes('尚未保存'));
  let resolveSettings,submittedSettings;
  dashboard.context.post=async(path,payload)=>path==='/api/settings'?new Promise(resolve=>{resolveSettings=resolve;submittedSettings=payload;}):{};
  saveRoot.value='/synthetic/first-edit';dashboard.get('#settings-form').listeners.input({target:saveRoot});
  dashboard.get('#settings-form').listeners.submit({preventDefault(){}});
  saveRoot.value='/synthetic/new-edit';dashboard.get('#settings-form').listeners.input({target:saveRoot});
  assert.equal(submittedSettings.save_root,'/synthetic/first-edit');assert.equal(submittedSettings.startup_surface,'panel');
  waiting.settings_revision='connection-2';waiting.settings.save_root='/synthetic/first-edit';
  resolveSettings({settings_revision:'connection-2'});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(saveRoot.value,'/synthetic/new-edit','late save acknowledgement must not erase newer edits');
  assert(dashboard.get('#settings-draft-status').textContent.includes('尚未保存'));

  assert.equal(submittedSettings.expected_revision,'connection-1');
  // Another panel changes the slot while this panel retains its unsaved root.
  waiting.settings_revision='connection-3';waiting.settings.slot=2;
  dashboard.context.post=async(path,payload)=>{if(path==='/api/settings/reload')return structuredClone(waiting);if(path!=='/api/settings')return {};submittedSettings=payload;const error=new Error('连接设置已在其他位置更新，草稿仍保留');error.status=409;throw error;};
  await dashboard.get('#settings-form').listeners.submit({preventDefault(){}});
  assert.equal(submittedSettings.expected_revision,'connection-2');
  assert.equal(saveRoot.value,'/synthetic/new-edit');assert(dashboard.context.settingsConflict);
  assert(dashboard.get('#settings-draft-status').textContent.includes('重新载入'));
  assert.equal(dashboard.context.settingsRevision,'connection-2','a conflict must not silently rebase the draft');
  assert(!dashboard.get('#settings-error').hidden);
  await dashboard.get('#settings-reset').listeners.click();
  assert.equal(dashboard.get('#settings-slot').value,'2');assert.equal(saveRoot.value,'/synthetic/first-edit');
  assert.equal(dashboard.context.settingsRevision,'connection-3');assert(!dashboard.context.settingsConflict);
  const top=dashboard.get('#always-top');top.checked=true;dashboard.get('#settings-form').listeners.input({target:top});
  dashboard.context.post=async(path,payload)=>{if(path!=='/api/settings')return {};submittedSettings=payload;waiting.settings_revision='connection-4';waiting.settings.always_on_top=true;return {settings_revision:'connection-4'};};
  await dashboard.get('#settings-form').listeners.submit({preventDefault(){}});
  assert.equal(submittedSettings.slot,2);assert.equal(submittedSettings.expected_revision,'connection-3');
  assert.equal(dashboard.context.settingsDrafts.size,0);
  // A response that began before a successful save must not restore old settings.
  let finishOldPoll;
  const oldPollState=structuredClone(waiting);
  dashboard.context.fetch=()=>new Promise(resolve=>finishOldPoll=resolve);
  const oldPoll=dashboard.context.poll();
  saveRoot.value='/synthetic/saved-next';dashboard.get('#settings-form').listeners.input({target:saveRoot});
  dashboard.context.post=async(path,payload)=>{if(path!=='/api/settings')return {};submittedSettings=payload;waiting.settings_revision='connection-5';waiting.settings.save_root=payload.save_root;return {settings_revision:'connection-5'};};
  await dashboard.get('#settings-form').listeners.submit({preventDefault(){}});
  finishOldPoll({ok:true,json:async()=>oldPollState});await oldPoll;
  assert.equal(saveRoot.value,'/synthetic/saved-next');assert.equal(dashboard.context.settingsRevision,'connection-5');
  // Explicit reload obtains fresh values and preserves edits made during its request.
  let finishSettingsReload;
  dashboard.context.post=async(path,payload)=>{assert.equal(path,'/api/settings/reload');assert.equal(payload.expected_revision,dashboard.context.state.settings_revision);return new Promise(resolve=>finishSettingsReload=resolve);};
  const reload=dashboard.get('#settings-reset').listeners.click();
  saveRoot.value='/synthetic/typed-during-reload';dashboard.get('#settings-form').listeners.input({target:saveRoot});
  finishSettingsReload(structuredClone(waiting));await reload;
  assert.equal(saveRoot.value,'/synthetic/typed-during-reload');assert(dashboard.context.settingsDrafts.size>0);
  assert(dashboard.get('#settings-error').textContent.includes('新修改'));

  const numeric=harness();numeric.context.panel.rules.initRules();numeric.context.state=stamp();
  const commonLoot={title:'掉落物、数量与概率',columns:['掉落物','数量','概率','条件'],rows:[['短剑','1','10%','同一条件'],['长矛','1','20%','同一条件']],note:'按条件列查看概率'};
  numeric.context.lootBlock=commonLoot;const originalLoot=JSON.stringify(commonLoot);
  const compactLoot=numeric.context.exampleHTML(numeric.context.lootBlock);
  assert.match(compactLoot,/查看共同掉落条件（全部2项）/);
  assert.equal((compactLoot.match(/同一条件/g)||[]).length,1,'identical conditions stay readable once');
  assert.match(compactLoot,/<td>短剑<\/td><td>1<\/td><td>10%<\/td>/);
  assert(!compactLoot.includes('<th scope="col">条件</th>'));
  assert(compactLoot.includes('按共同条件查看概率'));
  assert(!compactLoot.includes('按条件列查看概率'));
  assert.equal(JSON.stringify(commonLoot),originalLoot,'presentation must preserve original probability data');
  commonLoot.rows[1][3]='不同条件';const separateLoot=numeric.context.exampleHTML(numeric.context.lootBlock);
  assert(!separateLoot.includes('查看共同掉落条件'),'different branches retain individual conditions');
  assert(separateLoot.includes('<th scope="col">条件</th>'));
  assert(separateLoot.includes('不同条件'));
  commonLoot.title='其他资料';commonLoot.rows[1][3]='同一条件';
  assert(!numeric.context.exampleHTML(numeric.context.lootBlock).includes('查看共同掉落条件'),'only the loot table changes');
  { numeric.context.numericalDetail={identity:'example',inputs:[{key:'hp'},{key:'vial'}],origins:{hp:'快照',vial:'手填'},source:numeric.context.calculationStamp(),calculated:{source:numeric.context.calculationStamp()}};numeric.context.refreshNumericalOrigin(); };
  assert(!numeric.get('#values-freshness').textContent.includes('旧快照'));
  numeric.context.state.data.buffs=[{kind:'Barrier',current_shield:7}];assert.equal(numeric.context.visibleCalculationContext().current_shield,7);numeric.context.state.data.buffs.push({kind:'Barrier',current_shield:8});assert(!('current_shield' in numeric.context.visibleCalculationContext()));numeric.context.state.data.buffs=[];
  numeric.context.state.stale=true;numeric.context.refreshNumericalOrigin();
  assert(numeric.get('#values-freshness').textContent.includes('旧快照'));
  numeric.context.state=stamp();numeric.context.state.modified=110;numeric.context.state.data.hero.hp=5;
  numeric.context.refreshNumericalOrigin();
  assert(numeric.get('#values-freshness').textContent.includes('已经变化'));
  { numeric.context.numericalDetail.origins.hp='手填';numeric.context.refreshNumericalOrigin(); };
  assert(!numeric.get('#values-freshness').textContent.includes('已经变化'));
  { numeric.context.numericalDetail.dirty=true;numeric.context.refreshNumericalOrigin(); };
  assert(numeric.get('#values-freshness').textContent.includes('待重新计算'));
  assert(numeric.get('#values-answer').hidden);
  numeric.context.state=null;numeric.context.refreshNumericalOrigin();
  assert(numeric.get('#values-use-latest').disabled);

  numeric.context.state=stamp();{ numeric.context.numericalDetail={identity:'items.rings.ringofmight',inputs:[{key:'level'}],origins:{level:'已主动揭示的存档等级'},source:numeric.context.calculationStamp(),levelSource:numeric.context.calculationStamp()};numeric.context.refreshNumericalOrigin(); };
  assert.equal(numeric.get('#values-freshness').className,'muted');
  numeric.context.state.revision++;numeric.context.refreshNumericalOrigin();assert.equal(numeric.get('#values-freshness').className,'rule-warning');assert.match(numeric.get('#values-freshness').textContent,/较早快照/);
  numeric.context.itemDisclosure={expired:true};{ numeric.context.numericalDetail.dirty=true;numeric.context.numericalDetail.origins.level='手填';numeric.context.refreshNumericalOrigin(); };
  assert.match(numeric.get('#values-freshness').textContent,/主动揭示已过期/);assert.match(numeric.get('#values-freshness').textContent,/手填草稿仍保留/);assert(numeric.get('#values-use-latest').disabled);

  // Exercise the actual calculate/latest handlers with isolated form elements.
  const drafts=harness();drafts.context.state=stamp();let formInputs=[];
  drafts.context.$$=()=>formInputs;
  let renderedDraftHTML='';
  Object.defineProperty(drafts.get('#detail-rules'),'innerHTML',{set(html){clearNumericListeners(drafts.elements);
    renderedDraftHTML=html;
    formInputs=[...html.matchAll(/<input data-value-key="([^"]+)"[^>]*value="([^"]+)"/g)].map(m=>{
      const input=element();input.dataset.valueKey=m[1];input.value=m[2];
      drafts.elements.set(`[data-value-key="${m[1]}"]`,input);return input;
    });
    drafts.get('#value-calculator').querySelectorAll=()=>formInputs;
  }});
  drafts.context.fetch=async url=>{
    const params=new URLSearchParams(url.split('?')[1]);
    return {ok:true,json:async()=>({status:'current',version:'4.0.2',blocks:[],notice:'',inputs:
      ['hero_level','max_hp','hp','vial'].map(key=>({key,label:key,min:-1,max:1000,value:params.get(key)??-1}))})};
  };
  drafts.context.panel.rules.initRules();await drafts.context.loadNumericalDetail('items.potions.potionofhealing');
  const vial=drafts.get('[data-value-key="vial"]');vial.value='2';vial.listeners.input();
  drafts.context.state.modified=130;drafts.context.state.data.hero.hp=5;
  drafts.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(Number(drafts.get('[data-value-key="hp"]').value),5);
  assert.equal(Number(drafts.get('[data-value-key="vial"]').value),2);
  assert.match(drafts.context.numericalDetail.origins.vial,/^手填.*最新快照未确认/);
  drafts.context.cancelNumericalDetail();await drafts.context.loadNumericalDetail('items.potions.potionofhealing');
  assert.equal(Number(drafts.get('[data-value-key="vial"]').value),2);
  assert.match(drafts.context.numericalDetail.origins.vial,/^手填.*最新快照未确认/,'reopening an unsaved calculated session retains the committed source label');
  assert(drafts.context.numericalDetail.sessionUnsaved,'unsaved calculated context must retain exit protection after reopen');
  let invalidRequests=0;
  const validFetch=drafts.context.fetch;
  drafts.context.fetch=async url=>{invalidRequests++;return validFetch(url);};
  const retainedVial=drafts.get('[data-value-key="vial"]');
  for(const [value,valid] of [['',false],[' ',true],['1001',false],['NaN',true]]){
    retainedVial.value=value;retainedVial.validity.valid=valid;retainedVial.listeners.input();
    drafts.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(invalidRequests,0);assert.equal(drafts.context.numericalDetail.context.vial,2);
    assert.equal(drafts.context.numericalDrafts.get('items.potions.potionofhealing').vial,2);
    assert(drafts.get('#values-freshness').textContent.includes('参数有误'));
    assert(retainedVial.focused);
    drafts.get('#value-calculator').listeners.submit({preventDefault(){}});
    assert.equal(invalidRequests,0);
  }
  retainedVial.value='-1';retainedVial.validity.valid=true;
  drafts.get('[data-value-key="hp"]').value='';drafts.get('[data-value-key="hp"]').validity.valid=false;
  drafts.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(invalidRequests,1);
  assert.equal(Number(drafts.get('[data-value-key="vial"]').value),-1);
  assert.equal(Number(drafts.get('[data-value-key="hp"]').value),5);

  // Recalculation keeps keyboard continuation, but respects an explicit focus change.
  const recalculate=drafts.get('#values-recalculate');recalculate.id='values-recalculate';
  assert.match(renderedDraftHTML,/id="values-recalculate"/);
  drafts.get('#value-calculator').contains=target=>formInputs.includes(target)||target===recalculate;
  drafts.context.document.body=element();drafts.get('#detail-dialog').scrollTop=87;
  const numericFetch=drafts.context.fetch;
  let finishNumeric;
  drafts.context.fetch=url=>new Promise(resolve=>finishNumeric=()=>numericFetch(url).then(resolve));
  for(const submitWithButton of [false,true])for(const movedElsewhere of [false,true]){
    const currentHp=drafts.get('[data-value-key="hp"]');currentHp.value='3';currentHp.listeners.input();
    const focused=submitWithButton?recalculate:currentHp;focused.focused=false;
    drafts.context.document.activeElement=focused;
    drafts.get('#value-calculator').listeners.submit({preventDefault(){}});
    drafts.context.document.activeElement=movedElsewhere?element():drafts.context.document.body;
    finishNumeric();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(!!(submitWithButton?recalculate:drafts.get('[data-value-key="hp"]')).focused,!movedElsewhere);
    assert.match(renderedDraftHTML,/<details class="numeric-editor" open>/,'keyboard recalculation keeps the conditions open');
    assert.equal(drafts.get('#detail-dialog').scrollTop,87);
  }
  drafts.context.fetch=async()=>{throw new Error('controlled calculation interruption');};
  const failedHp=drafts.get('[data-value-key="hp"]');failedHp.value='4';failedHp.listeners.input();
  failedHp.setSelectionRange(1,1,'none');
  drafts.context.document.activeElement=failedHp;
  drafts.get('#value-calculator').listeners.submit({preventDefault(){}});
  drafts.context.document.activeElement=drafts.context.document.body;
  await new Promise(resolve=>setImmediate(resolve));
  assert(failedHp.focused,'failed calculation must leave its input ready to retry');
  assert.equal(failedHp.value,'4');assert(!failedHp.disabled);
  assert.equal(failedHp.selectionStart,1,'a failed request preserves the retry caret');
  assert(drafts.context.numericalDetail.dirty,'a failed request must never label previous results as recalculated');
  assert(drafts.get('#values-freshness').textContent.includes('待重新计算'));
  // Direct Enter in a nested combat condition must keep that condition visible and focused.
  const combatDrafts=harness();combatDrafts.context.state=stamp();
  combatDrafts.context.document.body=element();let combatInputs=[],advancedControl=null,combatHTML='';
  combatDrafts.context.$$=()=>combatInputs;
  Object.defineProperty(combatDrafts.get('#detail-rules'),'innerHTML',{set(html){clearNumericListeners(combatDrafts.elements);
    combatHTML=html;
    combatInputs=[...html.matchAll(/<input data-value-key="([^"]+)"[^>]*value="([^"]+)"/g)].map(match=>{
      const input=element();input.dataset.valueKey=match[1];input.value=match[2];
      combatDrafts.elements.set(`[data-value-key="${match[1]}"]`,input);return input;
    });
    advancedControl=element();advancedControl.open=/<details class="numeric-advanced" open>/.test(html);
    const form=combatDrafts.get('#value-calculator');form.querySelectorAll=()=>combatInputs;
    form.querySelector=selector=>selector==='.numeric-advanced'?advancedControl:null;
    form.contains=input=>combatInputs.includes(input);
  }});
  combatDrafts.context.fetch=async url=>{
    const params=new URLSearchParams(url.split('?')[1]);
    return {ok:true,json:async()=>({status:'current',version:'4.0.2',notice:'',blocks:[{title:'常规战斗数值',values:[],reading_notes:['机制参考']}],
      inputs:['depth','hero_level','stronger_bosses','wealth_bonus'].map(key=>({key,label:key,min:0,max:30,value:params.get(key)??0}))})};
  };
  combatDrafts.context.panel.rules.initRules();await combatDrafts.context.loadNumericalDetail('actors.mobs.goo');
  for(const [raw,selection,value,continued] of [['1',[1,1,'none'],'1','10'],['0',[0,1,'backward'],'0','0'],['001',[3,3,'none'],'1','10']]){
    advancedControl.open=true;const input=combatDrafts.get('[data-value-key="wealth_bonus"]');
    input.value=raw;input.setSelectionRange(...selection);input.listeners.input();combatDrafts.context.document.activeElement=input;
    combatDrafts.get('#value-calculator').listeners.submit({preventDefault(){}});
    combatDrafts.context.document.activeElement=combatDrafts.context.document.body;
    await new Promise(resolve=>setImmediate(resolve));
    assert(advancedControl.open,'recalculation must not close the focused nested condition');
    assert(combatDrafts.get('[data-value-key="wealth_bonus"]').focused);
    assert.equal(combatDrafts.get('[data-value-key="wealth_bonus"]').value,value);
    const restored=combatDrafts.get('[data-value-key="wealth_bonus"]');
    assert.equal(restored.selectionStart,Math.min(selection[0],value.length));
    assert.equal(restored.selectionEnd,Math.min(selection[1],value.length));
    assert.equal(restored.selectionDirection,selection[2]);
    const typed=restored.value.slice(0,restored.selectionStart)+'0'+restored.value.slice(restored.selectionEnd);
    assert.equal(typed,continued,'the next character stays at the user\'s insertion or selection position');
    assert.match(combatHTML,/<details class="numeric-editor" open>/);
  }
  await combatDrafts.context.loadNumericalDetail('actors.mobs.dm300');
  assert(!advancedControl.open,'a different entry starts with its own collapsed advanced group');
  combatDrafts.context.state.data.challenges_known=true;combatDrafts.context.state.data.challenges_mask=256;
  assert.equal(combatDrafts.context.numericalDetail.calculated.params.stronger_bosses,0,'generic lookup is an independent ordinary example');
  assert(combatHTML.indexOf('data-value-key="stronger_bosses"')<combatHTML.indexOf('class="numeric-advanced"'),'boss mode belongs in the basic combat conditions');
  combatDrafts.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(combatDrafts.context.numericalDetail.calculated.params.stronger_bosses,1);
  assert(combatHTML.includes('绝命头目（快照）'));
  combatDrafts.get('#values-undo-import').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(combatDrafts.context.numericalDetail.calculated.params.stronger_bosses,0);
  await combatDrafts.context.loadNumericalDetail('actors.mobs.dm300',{stronger_bosses:1},'example',{capturedContext:true,ignoreDrafts:true});
  assert.equal(combatDrafts.context.numericalDetail.calculated.params.stronger_bosses,1);
  combatDrafts.context.state.data.challenges_known=false;combatDrafts.context.state.data.challenges_mask=null;
  combatDrafts.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(combatDrafts.context.numericalDetail.calculated.params.stronger_bosses,1);
  assert(combatHTML.includes('最新快照未确认'),'an unknown new challenge never becomes a confirmed ordinary mode');
  combatDrafts.context.state.data.challenges_known=true;combatDrafts.context.state.data.challenges_mask=0;
  combatDrafts.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(combatDrafts.context.numericalDetail.calculated.params.stronger_bosses,0);
  // The default water answer exposes the actual amount and whether it is an example.
  const waterAnswer=harness();waterAnswer.context.state=stamp();let waterHTML='';
  Object.defineProperty(waterAnswer.get('#detail-rules'),'innerHTML',{set(html){clearNumericListeners(waterAnswer.elements);waterHTML=html;}});
  waterAnswer.context.fetch=async url=>{
    const params=new URLSearchParams(url.split('?')[1]),volume=Number(params.get('dew_volume')??20);
    return {ok:true,json:async()=>({status:'current',version:'4.0.2',inputs:[{key:'dew_volume',value:volume,label:'露珠量',min:0,max:20}],
      blocks:[{title:'按所填露珠条件计算',primary_values:[{label:'即时恢复',value:Math.min(80,volume*5),unit:'HP'}],values:[],summary_note:'不含已有治疗。'}]})};
  };
  waterAnswer.context.panel.rules.initRules();
  for(const volume of [null,2,20]){
    waterAnswer.context.state.data.items=volume===null?[]:[{key:'items.waterskin',volume,known:true,available:true}];
    await waterAnswer.context.loadNumericalDetail('items.waterskin',{},'example',{ignoreDrafts:true});
    const answer=waterHTML.match(/<section id="values-answer"[\s\S]*?<\/section>/)[0];
    assert(answer.includes(`露珠 ${volume??20} 滴（${volume===null?'示例 · 请核对':'快照'}）`));
    assert(!/<details class="numeric-editor" open>/.test(waterHTML));
  }
  // An entry that has never produced a result must ask for conditions without claiming an old result.
  const missingAnswer=harness();missingAnswer.context.state=stamp();
  missingAnswer.context.fetch=async()=>({ok:true,json:async()=>({status:'current',version:'4.0.2',missing_inputs:['power','remaining_turns'],
    inputs:['power','remaining_turns'].map(key=>({key,label:key,value:'',min:0,max:1000})),blocks:[]})});
  missingAnswer.context.panel.rules.initRules();await missingAnswer.context.loadNumericalDetail('actors.buffs.corrosion');
  assert(missingAnswer.get('#values-freshness').textContent.includes('条件待补全'));
  assert(!missingAnswer.get('#values-freshness').textContent.includes('修改前'));
  const blank=element();blank.dataset.valueKey='power';missingAnswer.context.blank=blank;
  assert.equal(missingAnswer.context.validNumericalInputs([missingAnswer.context.blank],missingAnswer.context.numericalDetail),false);
  assert(!missingAnswer.get('#values-freshness').textContent.includes('修改前'));
  // Resource details preserve captured food modifiers without changing generic encyclopedia data.
  const foodDetail=harness();foodDetail.context.state=stamp();let foodHTML='';
  foodDetail.context.$=selector=>selector==='#values-source'?null:foodDetail.get(selector);
  Object.defineProperty(foodDetail.get('#detail-rules'),'innerHTML',{set(html){clearNumericListeners(foodDetail.elements);foodHTML=html;}});
  foodDetail.context.fetch=async()=>({ok:true,json:async()=>({status:'current',version:'4.0.2',notice:'',inputs:[],
    blocks:[{title:'进食数值',values:[{label:'恢复饱食',value:'300',unit:'点'},{label:'进食耗时',value:'3',unit:'回合'}]}]})});
  foodDetail.context.panel.rules.initRules();
  for(const amount of ['100','67']){
    foodDetail.context.foodProjection={title:'捕获条件下的进食参考',primary_values:[{label:'每份参考饱食',value:amount,unit:'点'}],
      summary_note:'饥饿游戏'+(amount==='67'?'；已知诅咒丰饶之角':'')+'；非即时回血',values:[{label:'修正后参考',value:amount}]};
    await foodDetail.context.loadNumericalDetail('items.food.food',{},'not_applicable',{ignoreDrafts:true,capturedContext:true,foodReference:foodDetail.context.foodProjection});
    const answer=foodHTML.match(/<section id="values-answer"[\s\S]*?<\/section>/)[0];
    assert(foodHTML.includes('id="values-freshness"'),'captured food retains a live source status without a calculator form');
    assert(answer.includes(amount)&&answer.includes('饥饿游戏'));
    assert(!answer.includes('300'),'unmodified base nutrition is not presented as the captured answer');
    assert(foodHTML.includes('300'),'the full base table remains available');
    foodDetail.context.foodProjection.primary_values[0].value='999';
    assert.equal(foodDetail.context.numericalDetail.foodReference.primary_values[0].value,amount);
  }
  foodDetail.context.state.modified++;
  foodDetail.context.refreshNumericalOrigin();
  assert.match(foodDetail.get('#values-freshness').textContent,/旧快照进食参考/);
  await foodDetail.context.loadNumericalDetail('items.food.food',{},'example',{ignoreDrafts:true});
  assert(!foodHTML.includes('每份参考饱食'),'generic browsing does not inherit a previous resource capture');
  drafts.context.fetch=validFetch;
  const pendingIdentity='items.potions.potionofhealing';
  for(const raw of ['7','','-','1e','10001','3.5']){
    const field=drafts.get('[data-value-key="hp"]');field.value=raw;field.validity.valid=true;field.listeners.input();
    const lastHP=drafts.context.numericalCalculated.get("items.potions.potionofhealing").params.hp;
    drafts.get('#detail-dialog').listeners.close();await drafts.context.loadNumericalDetail('another-reference');drafts.context.cancelNumericalDetail();
    await drafts.context.loadNumericalDetail('items.potions.potionofhealing');
    assert.equal(drafts.get('[data-value-key="hp"]').value,raw,'unsubmitted original string must survive close, another reference, and reopen');
    assert(drafts.context.numericalDetail.origins.hp.includes('手填'));assert(drafts.get('#values-freshness').textContent.includes('待重新计算'));
    assert.equal(Number(drafts.context.numericalDetail.inputs.find(i=>i.key==="hp").value),lastHP,'reopening pending input must retain the last computed result');
    if(raw!=='7'){assert.equal(drafts.context.validNumericalInputs(drafts.context.$$("[data-value-key]"),drafts.context.numericalDetail),false);}
  }
  const pendingVial=drafts.get('[data-value-key="vial"]');pendingVial.value='-';pendingVial.validity.valid=true;pendingVial.listeners.input();
  drafts.context.state.data.hero.hp=9;drafts.get('#values-use-latest').listeners.click();
  assert.equal(drafts.get('[data-value-key="hp"]').value,'9');assert.equal(pendingVial.value,'-','explicit latest-state input retains an invalid independent condition');
  assert(drafts.get('#values-freshness').textContent.includes('参数有误'));
  pendingVial.value='2';pendingVial.validity.valid=true;pendingVial.listeners.input();drafts.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(Number(drafts.get('[data-value-key="hp"]').value),9);assert.equal(Number(drafts.get('[data-value-key="vial"]').value),2);assert(!drafts.context.numericalDetail.dirty);

  // A fixed plan has a separate raw and last-result draft from ordinary lookups and other plans.
  drafts.context.fixedPlan={id:'fixed-one',record_revision:'opened-revision',origin:{fields:{hp:'保存参数'}}};
  drafts.context.fixedArgs={hp:11,max_hp:40,hero_level:5,vial:-1};
  drafts.context.fixedResult=(await validFetch('/api/values?hp=11&max_hp=40&hero_level=5&vial=-1').then(r=>r.json()));
  drafts.context.cancelNumericalDetail();
  for(const raw of ['27','','-']){
    await drafts.context.loadNumericalDetail('items.potions.potionofhealing',drafts.context.fixedArgs,'saved',{fixed:true,savedPlan:drafts.context.fixedPlan,result:drafts.context.fixedResult});
    const hp=drafts.get('[data-value-key="hp"]');hp.value=raw;hp.listeners.input();
    drafts.context.cancelNumericalDetail();await drafts.context.loadNumericalDetail('another-reference');drafts.context.cancelNumericalDetail();
    await drafts.context.loadNumericalDetail('items.potions.potionofhealing',drafts.context.fixedArgs,'saved',{fixed:true,savedPlan:drafts.context.fixedPlan,result:drafts.context.fixedResult});
    assert.equal(drafts.get('[data-value-key="hp"]').value,raw);
    assert.equal(Number(drafts.context.numericalDetail.inputs.find(i=>i.key==="hp").value),11);
    assert(drafts.context.numericalDetail.dirty);assert(drafts.get('#values-freshness').textContent.includes('尚未保存'));
  }
  drafts.get('[data-value-key="hp"]').value='27';drafts.get('[data-value-key="hp"]').listeners.input();
  drafts.get('#value-calculator').listeners.submit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(Number(drafts.context.numericalDetail.inputs.find(i=>i.key==="hp").value),27);
  drafts.context.cancelNumericalDetail();
  drafts.context.secondFixedPlan={...drafts.context.fixedPlan,id:'fixed-two'};
  await drafts.context.loadNumericalDetail('items.potions.potionofhealing',drafts.context.fixedArgs,'saved',{fixed:true,savedPlan:drafts.context.secondFixedPlan,result:drafts.context.fixedResult});
  assert.equal(Number(drafts.get('[data-value-key="hp"]').value),11);
  drafts.context.cancelNumericalDetail();
  await drafts.context.loadNumericalDetail('items.potions.potionofhealing',drafts.context.fixedArgs,'saved',{fixed:true,savedPlan:drafts.context.fixedPlan,result:drafts.context.fixedResult});
  assert.equal(Number(drafts.get('[data-value-key="hp"]').value),27);assert(drafts.get('#values-freshness').textContent.includes('尚未保存'));

  const compare=harness();compare.get('#compare-kind').value='weapon';compare.get('#compare-strength').value='10';
  compare.context.state=stamp();compare.context.calculationStamp=()=>({modified:compare.context.state?.modified,
    slot:compare.context.state?.active_slot,mode:compare.context.state?.settings.mode,
    revision:compare.context.state?.revision,started:compare.context.state?.started});
  compare.context.exampleHTML=()=>'';
  compare.context.state.data.items=[{known:true,available:true,key:'items.weapon.melee.shortsword',name:'短剑 +0',
    location:'主武器',level:0,mastery:false,augmentation:'NONE'}];
  compare.context.panel.compare.initCompare();await new Promise(resolve=>setImmediate(resolve));
  compare.context.renderEquipmentComparison();
  assert.equal(Number(compare.get('#compare-level-a').value),0);
  compare.context.state.data.hero.strength=12;compare.context.renderEquipmentComparison();
  assert.equal(Number(compare.get('#compare-strength').value),12);
  compare.context.fetch=async()=>({ok:true,json:async()=>({choices:[{name:'A',level:0,upgrade_risk:0},{name:'B',level:0,upgrade_risk:0}],rows:[]})});
  let resolveCompare;compare.context.fetch=()=>new Promise(resolve=>resolveCompare=resolve);
  const pending=compare.get('#equipment-comparison').listeners.submit({preventDefault(){}});
  compare.context.state.data.hero.strength=14;compare.context.renderEquipmentComparison();
  resolveCompare({ok:true,json:async()=>({choices:[{name:'A',level:0},{name:'B',level:0}],rows:[]})});await pending;
  assert(compare.context.compareDirty);
  const manualStrength=compare.get('#compare-strength');manualStrength.value='18';
  compare.get('#equipment-comparison').listeners.input({target:manualStrength});
  compare.context.state.data.hero.strength=16;compare.context.renderEquipmentComparison();
  assert.equal(manualStrength.value,'18');
  assert.equal(manualStrength.dataset.manual,'true');assert.equal(manualStrength.dataset.edited,'true');
  assert.match(compare.get('#compare-status').textContent,/力量保持所填值.*带入最新角色/);
  compare.get('#compare-follow-strength').listeners.click();
  assert.equal(Number(manualStrength.value),16);
  compare.context.state=null;compare.context.renderEquipmentComparison();
  assert(compare.get('#compare-follow-strength').disabled);assert(compare.get('#compare-status').textContent.includes('示例'));
  compare.context.state=stamp();compare.context.state.data.items=[{known:true,available:true,key:'items.weapon.melee.shortsword',name:'短剑 +0',location:'主武器',level:0,mastery:false,augmentation:'NONE'}];
  compare.context.renderEquipmentComparison();
  Object.assign(compare.context.state.data.items[0],{name:'短剑 +1',level:1,mastery:true,augmentation:'SPEED'});
  compare.context.state.modified=120;compare.context.renderEquipmentComparison();
  assert.equal(Number(compare.get('#compare-level-a').value),1);
  assert(compare.get('#compare-mastery-a').checked);assert.equal(compare.get('#compare-augment-a').value,'SPEED');
  const manual=compare.get('#compare-level-a');manual.value='4';
  compare.get('#equipment-comparison').listeners.input({target:manual});
  compare.context.state.data.items[0].level=2;compare.context.renderEquipmentComparison();
  assert.equal(manual.value,'4');assert(compare.get('#compare-origin-a').textContent.includes('手填'));
  compare.context.fetch=async()=>({ok:false,json:async()=>({error:'这件特殊装备尚不能比较'})});
  await compare.get('#equipment-comparison').listeners.submit({preventDefault(){}});
  compare.context.renderEquipmentComparison();
  assert(compare.get('#compare-status').textContent.includes('尚不能比较'));

  // Defaults follow newly available equipment; explicit choices and drafts retain their meaning.
  async function freshComparison(snapshot){
    const component=harness();component.context.state=snapshot;
    component.get('#compare-kind').value='weapon';component.get('#compare-strength').value='10';
    component.context.fetch=async url=>({ok:true,json:async()=>({entries:String(url).includes('items.armor.')?
      [{id:'items.armor.leatherarmor',name:'皮甲'}]:
      [{id:'items.weapon.melee.battleaxe',name:'战斧'},{id:'items.weapon.melee.shortsword',name:'短剑'}]})});
    component.context.panel.compare.initCompare();await new Promise(resolve=>setImmediate(resolve));return component;
  }
  const ownedSword={known:true,available:true,key:'items.weapon.melee.shortsword',name:'短剑 +2',
    location:'主武器',level:2,mastery:true,augmentation:'SPEED'};
  const firstSave=stamp();firstSave.data.items=[{...ownedSword,name:'背包短剑 +9',level:9,location:'背包'},ownedSword];
  const firstComparison=await freshComparison(null);
  assert.equal(firstComparison.context.compareItems[Number(firstComparison.context.$("#compare-a").value)].token,'book:items.weapon.melee.battleaxe');
  firstComparison.context.state=firstSave;firstComparison.context.renderEquipmentComparison();
  assert.equal(firstComparison.context.compareItems[Number(firstComparison.context.$("#compare-a").value)].location,'主武器');
  assert.equal(Number(firstComparison.get('#compare-level-a').value),2);
  assert(firstComparison.get('#compare-mastery-a').checked);assert.equal(firstComparison.get('#compare-augment-a').value,'SPEED');
  const alreadySaved=await freshComparison(firstSave);
  assert.equal(alreadySaved.context.compareItems[Number(alreadySaved.context.$("#compare-a").value)].location,'主武器');
  const selectedExample=await freshComparison(null);
  selectedExample.get('#compare-a').listeners.change();
  selectedExample.context.state=firstSave;selectedExample.context.renderEquipmentComparison();
  assert.equal(selectedExample.context.compareItems[Number(selectedExample.context.$("#compare-a").value)].token,'book:items.weapon.melee.battleaxe');
  const editedExample=await freshComparison(null),exampleLevel=editedExample.get('#compare-level-a');exampleLevel.value='8';
  editedExample.get('#equipment-comparison').listeners.input({target:exampleLevel});
  editedExample.context.state=firstSave;editedExample.context.renderEquipmentComparison();
  assert.equal(editedExample.context.compareItems[Number(editedExample.context.$("#compare-a").value)].token,'book:items.weapon.melee.battleaxe');
  assert.equal(exampleLevel.value,'8');
  const unknownEquipment=stamp();unknownEquipment.data.items=[{...ownedSword,name:'短剑 · 等级未知',level:null}];
  const unknownComparison=await freshComparison(unknownEquipment);
  assert.equal(Number(unknownComparison.get('#compare-level-a').value),0);
  assert(unknownComparison.get('#compare-origin-a').textContent.includes('等级未知'));
  firstComparison.context.state.data.items.push({known:true,available:true,key:'items.armor.leatherarmor',name:'背包皮甲',location:'背包',level:0},
    {known:true,available:true,key:'items.armor.leatherarmor',name:'皮甲 +3',location:'护甲',level:3});
  firstComparison.get('#compare-kind').value='armor';firstComparison.get('#compare-kind').listeners.change();
  assert.equal(firstComparison.context.compareItems[Number(firstComparison.context.$("#compare-a").value)].location,'护甲');
  assert.equal(Number(firstComparison.get('#compare-level-a').value),3);

  const changingInventory=stamp();changingInventory.data.items=[ownedSword,
    {...ownedSword,key:'items.weapon.melee.dagger',name:'匕首',location:'背包',level:0},
    {...ownedSword,key:'items.weapon.melee.longsword',name:'长剑',location:'背包',level:0},
    {...ownedSword,key:'items.weapon.melee.greatsword',name:'巨剑',location:'背包',level:0}];
  const heldComparison=await freshComparison(changingInventory);
  heldComparison.get('#compare-b').value='3';heldComparison.get('#compare-b').listeners.change();
  const heldLevel=heldComparison.get('#compare-level-b');heldLevel.value='7';
  heldComparison.get('#equipment-comparison').listeners.input({target:heldLevel});
  changingInventory.data.items.splice(1,1);heldComparison.context.renderEquipmentComparison();
  assert.equal(heldComparison.context.readComparisonArgs().id_b,'items.weapon.melee.greatsword');
  assert.equal(heldComparison.context.readComparisonArgs().level_b,'7');
  assert(heldComparison.context.compareItems[Number(heldComparison.context.$("#compare-b").value)].reference);
  assert(heldComparison.get('#compare-origin-b').textContent.includes('固定装备参考'));
  changingInventory.data.items.pop();heldComparison.context.renderEquipmentComparison();
  assert.equal(heldComparison.context.readComparisonArgs().id_b,'items.weapon.melee.greatsword');
  assert.equal(heldComparison.context.readComparisonArgs().level_b,'7');
  changingInventory.data.items.push({...ownedSword,key:'items.weapon.melee.greatsword',name:'另一巨剑',location:'背包',level:1});
  heldComparison.context.renderEquipmentComparison();
  assert.equal(heldComparison.context.readComparisonArgs().level_b,'7');
  heldComparison.get('#compare-b').value=String(heldComparison.context.compareItems.findIndex(item=>item.owned&&item.key==="items.weapon.melee.greatsword"));
  heldComparison.get('#compare-b').listeners.change();
  assert.equal(Number(heldComparison.get('#compare-level-b').value),1);
  heldComparison.get('#compare-curse-b').dataset.manual='true';
  heldComparison.get('#compare-kind').value='armor';heldComparison.get('#compare-kind').listeners.change();
  assert(!heldComparison.get('#compare-b').dataset.edited);
  assert(!heldComparison.get('#compare-curse-b').dataset.manual);

  const budgetComparison=await freshComparison(firstSave);let budgetQuery;
  budgetComparison.context.displayNumber=String;budgetComparison.context.exampleHTML=()=>'';budgetComparison.context.inlineError=(target,message)=>{target.textContent=message;};budgetComparison.context.calculationStamp=()=>({modified:budgetComparison.context.state.modified,revision:budgetComparison.context.state.revision,mode:'save',slot:1,started:90});
  budgetComparison.context.fetch=async url=>{budgetQuery=new URLSearchParams(url.split('?')[1]);return {ok:true,json:async()=>({choices:[{name:'A',level:2},{name:'B',level:9}],rows:[]})};};
  await budgetComparison.get('#equipment-comparison').listeners.submit({preventDefault(){}});
  assert(!budgetQuery.has('planning'));assert(!budgetQuery.has('upgrade_budget'));
  budgetComparison.get('#compare-planning-enabled').checked=true;budgetComparison.get('#compare-upgrade-budget').value='3';budgetComparison.get('#compare-strength-budget').value='2';
  await budgetComparison.get('#equipment-comparison').listeners.submit({preventDefault(){}});
  assert.equal(budgetQuery.get('planning'),'1');assert.equal(budgetQuery.get('upgrade_budget'),'3');assert.equal(budgetQuery.get('strength_budget'),'2');
  assert.equal(budgetComparison.context.compareResultArgs.upgrade_budget,3);assert.equal(budgetComparison.context.compareResultArgs.strength_budget,2);
  budgetComparison.context.state.data.items.push({known:true,available:true,key:'items.scrolls.scrollofupgrade',quantity:4},{known:true,available:false,key:'items.scrolls.scrollofupgrade',quantity:99},{known:false,available:true,key:'items.potions.potionofstrength',quantity:99},{known:true,available:true,key:'items.potions.potionofstrength',quantity:1});
  budgetComparison.get('#compare-use-resources').listeners.click();assert.equal(budgetComparison.get('#compare-upgrade-budget').value,'4');assert.equal(budgetComparison.get('#compare-strength-budget').value,'1');
  budgetComparison.context.state.data.items[1].level=-1;budgetComparison.context.renderEquipmentComparison();
  assert.equal(Number(budgetComparison.get('#compare-level-a').value),-1,'known negative levels must not become zero');

  // Parse the actual generated conditional controls so undo cannot pass by
  // restoring only static selects while leaving another item's schema behind.
  const undoCompare=harness(),dynamicCompare={a:[],b:[]};
  const comparisonMarkup=markup.match(/<form\b[^>]*id="equipment-comparison"[^>]*>([\s\S]*?)<\/form>/)[1];
  const comparisonControls=[...comparisonMarkup.matchAll(/<(input|select)\b[^>]*\bid="([^"]+)"[^>]*>/g)].map(match=>{
    const input=undoCompare.get('#'+match[2]);input.value=match[0].match(/\bvalue="([^"]*)"/)?.[1]||'';return input;
  });
  for(const side of ['a','b'])Object.defineProperty(undoCompare.get('#compare-context-'+side),'innerHTML',{
    get(){return this.html||'';},set(html){this.html=html;dynamicCompare[side]=[...html.matchAll(/<input[^>]*data-compare-key="([^"]+)"[^>]*value="([^"]*)"/g)].map(match=>{
      const input=element();input.dataset.compareKey=match[1];input.value=match[2];return input;
    });}
  });
  const allComparisonControls=()=>[...comparisonControls,...dynamicCompare.a,...dynamicCompare.b];
  undoCompare.context.$$=selector=>selector.startsWith('#compare-context-a')?dynamicCompare.a:selector.startsWith('#compare-context-b')?dynamicCompare.b:allComparisonControls();
  undoCompare.get('#equipment-comparison').querySelectorAll=selector=>formControls(selector,allComparisonControls());
  Object.assign(undoCompare.context,{state:stamp(),calculationStamp:()=>({mode:'save',slot:1,modified:100}),displayNumber:String,
    inlineError:(target,message)=>{target.textContent=message;},
    fetch:async url=>({ok:true,json:async()=>({entries:String(url).includes('items.wands.')?[
      {id:'items.wands.wandoffireblast',name:'焰浪法杖'},{id:'items.wands.wandoftransfusion',name:'注魂法杖'}]:[]})}),
    getJSON:async url=>({inputs:String(url).includes('wandoftransfusion')?[
      {key:'max_hp',label:'生命上限',value:65,min:1,max:9999}]:[]})});
  undoCompare.get('#compare-kind').value='wand';undoCompare.get('#compare-strength').value='13';undoCompare.get('#compare-investment-mode').value='all';
  undoCompare.context.panel.compare.initCompare();await new Promise(resolve=>setImmediate(resolve));
  const chooseComparison=async identity=>{
    undoCompare.get('#compare-a').value=String(undoCompare.context.compareItems.findIndex(item=>item.key===identity));
    undoCompare.get('#compare-a').listeners.change();await new Promise(resolve=>setImmediate(resolve));
  };
  await chooseComparison('items.wands.wandoffireblast');
  const charge=dynamicCompare.a.find(input=>input.dataset.compareKey==='charges_a');charge.value='3';
  undoCompare.get('#equipment-comparison').listeners.input({target:charge});
  const originalComparison=JSON.stringify(undoCompare.context.readComparisonArgs());
  undoCompare.get('#compare-use-resources').listeners.click();
  await chooseComparison('items.wands.wandoftransfusion');
  assert(dynamicCompare.a.some(input=>input.dataset.compareKey==='max_hp_a'));
  undoCompare.get('#compare-undo-import').listeners.click();
  assert.equal(JSON.stringify(undoCompare.context.readComparisonArgs()),originalComparison);
  assert.equal(dynamicCompare.a.find(input=>input.dataset.compareKey==='charges_a').dataset.manual,'true');
  undoCompare.context.renderEquipmentComparison();
  assert.equal(JSON.stringify(undoCompare.context.readComparisonArgs()),originalComparison,'ordinary render keeps restored context');
  for(const lateOk of [false,true]){
    undoCompare.get('#compare-use-resources').listeners.click();
    let finishComparison;
    undoCompare.context.fetch=()=>new Promise(resolve=>{finishComparison=resolve;});
    const submitting=undoCompare.get('#equipment-comparison').listeners.submit({preventDefault(){}});
    assert(undoCompare.context.comparePending);
    undoCompare.get('#compare-undo-import').listeners.click();
    assert(!undoCompare.context.comparePending);assert(!undoCompare.get('#compare-submit').disabled);
    assert(!dynamicCompare.a.find(input=>input.dataset.compareKey==='charges_a').disabled);
    finishComparison({ok:lateOk,json:async()=>lateOk?{choices:[],rows:[]}:{error:'obsolete calculation failure'}});
    await submitting;
    assert.equal(undoCompare.context.compareError,'');
    assert.equal(JSON.stringify(undoCompare.context.readComparisonArgs()),originalComparison);
  }
  for(const lateFailure of [false,true]){
    undoCompare.get('#compare-use-resources').listeners.click();
    let finishContext,failContext;
    undoCompare.context.getJSON=()=>new Promise((resolve,reject)=>{finishContext=resolve;failContext=reject;});
    await chooseComparison('items.wands.wandoftransfusion');
    undoCompare.get('#compare-undo-import').listeners.click();
    if(lateFailure)failContext(new Error('obsolete schema failure'));else finishContext({inputs:[]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(undoCompare.context.compareError,'');
    assert.equal(JSON.stringify(undoCompare.context.readComparisonArgs()),originalComparison);
  }

  const scoped=harness();
  scoped.context.resetBackupLibraries=()=>{};
  scoped.context.resetBackupWorkflows=()=>{};
  scoped.context.initializeBackups();
  scoped.context.toast=()=>{};
  scoped.context.state={backup_context:'A',active_slot:4,settings:{save_root:'/synthetic/A'}};
  const scopeStatus=context=>({context,save_root:'/synthetic/'+context,enabled:true,health:'waiting',notice:'',error:'',
    storage_bytes:100,storage_limit:512*1048576,records_available:true,history:[],retained:[],undo:[],
    slots:[{slot:1,latest:null,nodes:[]},{slot:4,latest:null,nodes:[]}]});
  scoped.context.fetch=async()=>({ok:true,json:async()=>scopeStatus('A')});
  scoped.context.syncBackupContext('A');await scoped.context.loadBackups();
  assert.equal(scoped.get('#backup-slot').value,'4','first history defaults to the current run');
  scoped.get('#backup-slot').value='1';await scoped.context.loadBackups();
  assert.equal(scoped.get('#backup-slot').value,'1','polling preserves an explicitly browsed history slot');
  scoped.context.state.active_slot=6;scoped.get('#backup-slot').value='';await scoped.context.loadBackups();
  assert.equal(scoped.get('#backup-slot').value,'6','an active slot without archives is still the initial browsing context');
  assert(scoped.get('#backup-slot').innerHTML.includes('暂无活动备份'));
  scoped.context.openConfirm({id:'old',slot:4,class:'WARRIOR',depth:2,saved:100},'remove','A');
  assert(!scoped.get('#restore-warning').textContent.includes('完全退出游戏'));
  assert(scoped.get('#restore-warning').textContent.includes('不改动当前游戏进度'));
  assert.equal(scoped.get('#close-restore')['aria-label'],'取消移出');
  let resolvePreview;
  scoped.context.fetch=()=>new Promise(resolve=>{resolvePreview=resolve;});
  const latePreview=scoped.context.openRestore({id:'old',slot:4},'A');
  scoped.context.state.backup_context='B';scoped.context.syncBackupContext('B');
  resolvePreview({ok:true,json:async()=>({context:'A',expected_current:'old',current:{},target:{}})});
  await assert.rejects(latePreview,/连接已变化/);
  assert(!scoped.get('#restore-dialog').open,'a late old-root preview cannot reopen the confirmation');
  assert.equal(scoped.context.restoreTarget,null);
  let finishCancelledPreview;
  scoped.context.fetch=()=>new Promise(resolve=>{finishCancelledPreview=resolve;});
  const cancelledPreview=scoped.context.openRestore({id:'cancelled',slot:4},'B');
  scoped.get('#close-restore').listeners.click();
  finishCancelledPreview({ok:true,json:async()=>({context:'B',expected_current:'old',current:{},target:{}})});
  await cancelledPreview;
  assert(!scoped.get('#restore-dialog').open,'a cancelled preview cannot reopen the dialog');
  scoped.context.state.backup_context='A';scoped.context.syncBackupContext('A');
  let resolveList;
  scoped.context.fetch=()=>new Promise(resolve=>{resolveList=resolve;});
  const lateList=scoped.context.loadBackups();
  scoped.context.state.backup_context='B';scoped.context.syncBackupContext('B');
  resolveList({ok:true,json:async()=>scopeStatus('A')});await lateList;
  assert.equal(scoped.context.backupState,null,'old-root history cannot replace the new browsing context');

  // An old modal response cannot close or contaminate a newly opened action.
  let finishManage;
  scoped.context.post=()=>new Promise(resolve=>{finishManage=resolve;});
  scoped.context.openManage({id:'first',slot:4},'B');
  scoped.get('#backup-label').value='first label';
  scoped.get('#manage-form').listeners.submit({preventDefault(){}});
  scoped.get('#close-manage').listeners.click();
  scoped.context.openManage({id:'second',slot:6},'B');
  scoped.get('#backup-label').value='second draft';
  finishManage({});await new Promise(resolve=>setImmediate(resolve));
  assert(scoped.get('#manage-dialog').open);
  assert.equal(scoped.get('#backup-label').value,'second draft');
  assert.equal(scoped.context.manageTarget.id,'second');
  // A late acknowledgement confirms only the submitted metadata; newer text survives.
  const metadata=harness();metadata.context.state={backup_context:'metadata-context',settings:{save_root:'/synthetic/metadata'}};
  metadata.context.toast=()=>{};metadata.context.action=work=>work();metadata.context.initializeBackups();
  const metadataId='a'.repeat(64),metadataRow={id:metadataId,slot:1,label:'原名称',locked:false,metadata_revision:'1'.repeat(64)};
  const metadataDraftList=metadata.get('#backup-metadata-drafts');metadataDraftList.parseMarkup=true;
  metadata.context.metadataRow=metadataRow;metadata.context.openManage(metadata.context.metadataRow,'metadata-context');
  metadata.get('#backup-label').value='提交名称';metadata.get('#backup-label').listeners.input();
  let finishBackupMetadata;metadata.context.post=(url,payload)=>new Promise(resolve=>{finishBackupMetadata=resolve;});
  metadata.get('#manage-form').listeners.submit({preventDefault(){}});
  metadata.get('#backup-label').value='提交后继续输入';metadata.get('#backup-label').listeners.input();
  finishBackupMetadata({metadata:{...metadataRow,label:'提交名称',metadata_revision:'2'.repeat(64)},context:'metadata-context',save_root:'/synthetic/metadata'});
  await new Promise(resolve=>setImmediate(resolve));
  assert(metadata.get('#manage-dialog').open);assert.equal(metadata.get('#backup-label').value,'提交后继续输入');
  assert(metadata.get('#manage-error').textContent.includes('之后的新编辑仍未保存'));
  assert.equal(metadata.context.captureBackupMetadataDrafts()[0].expected_metadata_revision,'2'.repeat(64));
  metadata.get('#close-manage').listeners.click();assert.equal(metadata.context.captureBackupMetadataDrafts()[0].raw.label,'提交后继续输入');
  const preservedMetadata=JSON.parse(JSON.stringify(metadata.context.captureBackupMetadataDrafts()));
  metadata.context.preservedMetadata=preservedMetadata;
  { metadata.context.backupMetadataDrafts.clear();metadata.context.restoreBackupMetadataDrafts(metadata.context.preservedMetadata); };
  metadata.context.fetch=async()=>({ok:true,json:async()=>({context:'metadata-context',save_root:'/synthetic/metadata',history:[{...metadataRow,label:'另一窗口固定',locked:true,metadata_revision:'3'.repeat(64)}]})});
  metadata.context.document.createElement=()=>element();
  metadata.get('#manage-form').append=()=>{};
  // Same-directory restore retains its own revision instead of borrowing the newer protection.
  metadata.context.showLatestBackupMetadata=async()=>{};await metadataDraftList.querySelectorAll('[data-metadata-resume]')[0].click();
  assert.equal(metadata.context.manageTarget.expected_metadata_revision,'2'.repeat(64));assert.equal(metadata.get('#backup-label').value,'提交后继续输入');
  metadata.get('#close-manage').listeners.click();metadata.context.fetch=async()=>({ok:true,json:async()=>({context:'metadata-context',save_root:'/synthetic/moved',history:[metadataRow]})});
  const rebindChildren=[];metadata.context.document.createElement=()=>{const el=element();el.append=child=>rebindChildren.push(child);return el;};
  await metadata.context.resumeBackupMetadataDraft(metadata.context.preservedMetadata[0]);assert.equal(metadata.context.manageTarget.context,null);assert(metadata.get('#manage-submit').disabled);
  const rebindButton=rebindChildren.find(el=>el.textContent.includes('将编辑关联'));assert(rebindButton);rebindButton.listeners.click();
  assert.equal(metadata.context.manageTarget.save_root,'/synthetic/moved');assert.equal(metadata.context.manageTarget.context,'metadata-context');
  assert.equal(metadata.context.captureBackupMetadataDrafts()[0].raw.label,'提交后继续输入');
  metadata.get('#close-manage').listeners.click();metadata.context.invalidMetadata=[{...preservedMetadata[0],expected_metadata_revision:'bad'}];
  assert.throws(()=>metadata.context.restoreBackupMetadataDrafts(metadata.context.invalidMetadata),/身份或版本/);

  let failRepair;
  scoped.context.backupState={context:'B'};
  scoped.context.post=()=>new Promise((resolve,reject)=>{failRepair=reject;});
  scoped.get('#repair-timeline').listeners.click();scoped.get('#repair-confirm').checked=true;
  scoped.get('#repair-form').listeners.submit({preventDefault(){},target:scoped.get('#repair-form')});
  scoped.get('#close-repair').listeners.click();scoped.get('#repair-timeline').listeners.click();
  failRepair(new Error('old operation failed'));await new Promise(resolve=>setImmediate(resolve));
  assert(scoped.get('#repair-dialog').open);
  assert(scoped.get('#repair-error').hidden);
  assert(!scoped.get('#repair-submit').disabled);

  // Undo enters through its real history button and requires a fresh current-slot preview.
  const undoFlow=harness();undoFlow.context.initializeBackups();
  { undoFlow.context.backupFlow.context='undo-root';undoFlow.context.loadBackupFlowStorage=async()=>{}; };
  undoFlow.context.state={backup_context:'undo-root',active_slot:2,settings:{save_root:'/synthetic/undo-root'}};
  undoFlow.context.toast=()=>{};undoFlow.context.action=work=>work();
  const undoRow={id:'restore-journal',slot:2,time:100,before:{class:'MAGE',depth:4,hp:5,ht:30,equipment:[]}};
  const undoButton=element();undoButton.dataset.undo=undoRow.id;
  undoFlow.get('#backup-undo').querySelectorAll=selector=>selector==='[data-undo]'?[undoButton]:[];
  undoFlow.get('#backup-slot').value='2';
  undoFlow.context.undoStatus={...scopeStatus('undo-root'),undo:[undoRow]};
  { undoFlow.context.backupState=undoFlow.context.undoStatus;undoFlow.context.renderBackups(); };
  const undoRequests=[],undoPosts=[];let undoDigest='a'.repeat(64),failUndo=true;
  undoFlow.context.fetch=async url=>{
    undoRequests.push(url);
    if(url.startsWith('/api/backups/undo-preview?'))return {ok:true,json:async()=>({
      context:'undo-root',expected_current:undoDigest,original_existed:true,same_run:false,
      current:{class:'WARRIOR',depth:2,hp:20,ht:30,equipment:[]},target:undoRow.before})};
    assert(url.startsWith('/api/backups?'),'undo must request its own preview endpoint');
    return {ok:true,json:async()=>undoFlow.context.undoStatus};
  };
  undoFlow.context.post=async(url,payload)=>{
    undoPosts.push({url,payload});if(failUndo)throw new Error('当前进度已变化，请重新预览后再确认撤回');return {ok:true};
  };
  await undoButton.listeners.click();
  let undoQuery=new URLSearchParams(undoRequests[0].split('?')[1]);
  assert.equal(undoQuery.get('id'),undoRow.id);assert.equal(undoQuery.get('slot'),'2');assert.equal(undoQuery.get('context'),'undo-root');
  assert(undoFlow.get('#restore-description').innerHTML.includes('现在的进度'));
  assert(undoFlow.get('#restore-description').innerHTML.includes('撤回后回到的进度'));
  assert(undoFlow.get('#restore-description').innerHTML.includes('生命 20/30'));
  assert(undoFlow.get('#restore-description').innerHTML.includes('生命 5/30'));
  assert(undoFlow.get('#restore-dialog').open);assert(!undoFlow.get('#restore-repreview').hidden);
  assert.equal(undoFlow.context.restoreTarget.operation,'undo');
  undoFlow.get('#restore-confirm').checked=true;
  undoFlow.get('#restore-form').listeners.submit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(undoPosts[0].url,'/api/backups');
  assert.deepEqual(JSON.parse(JSON.stringify(undoPosts[0].payload)),{
    action:'undo',slot:2,id:'restore-journal',context:'undo-root',expected_current:'a'.repeat(64),confirm:'撤回槽位 2'});
  assert(undoFlow.get('#restore-dialog').open);assert(!undoFlow.get('#restore-confirm').checked);
  assert(!undoFlow.get('#restore-error').hidden);assert(undoFlow.get('#restore-error').textContent.includes('当前进度已变化'));
  undoDigest='b'.repeat(64);undoFlow.get('#restore-confirm').checked=true;
  undoFlow.get('#restore-repreview').listeners.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(undoRequests.filter(url=>url.startsWith('/api/backups/undo-preview?')).length,2);
  assert.equal(undoFlow.context.restoreTarget.expected_current,undoDigest);
  assert(!undoFlow.get('#restore-confirm').checked,'repreview must require confirmation of the new summary');
  assert(undoFlow.get('#restore-error').hidden);failUndo=false;
  undoFlow.get('#restore-confirm').checked=true;
  undoFlow.get('#restore-form').listeners.submit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(undoPosts[1].payload.expected_current,undoDigest);assert.equal(undoPosts[1].payload.action,'undo');
  assert(!undoFlow.get('#restore-dialog').open);assert.equal(undoFlow.context.restoreTarget,null);

  const backups=harness();backups.context.initializeBackups();
  backups.context.state={backup_context:'restore-root',settings:{save_root:'/synthetic/restore-root'}};
  { backups.context.backupFlow.context='restore-root';backups.context.openConfirm({id:'fixture',slot:2,expected_current:'a'.repeat(64)},'restore','restore-root'); };
  backups.get('#restore-confirm').checked=true;
  backups.context.post=async()=>{throw new Error('请先完全退出游戏');};
  backups.get('#restore-form').listeners.submit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(backups.get('#restore-error').hidden,false);
  assert(backups.get('#restore-error').textContent.includes('请先完全退出游戏'));
  assert(backups.get('#restore-dialog').open);
  assert(!backups.get('#restore-confirm').checked,'restore failure must clear the old confirmation');
  { backups.context.backupState={context:'restore-root',history:[],retained:[],undo:[],slots:[]};backups.context.renderBackups(); };
  assert(backups.get('#restore-error').textContent.includes('请先完全退出游戏'));
  const card=backups.context.backupCard({id:'fixture',saved:1,time:1,last_seen:1,class:'WARRIOR',depth:1,equipment:[]},['1 分钟前','50 秒前'],'node');
  assert(card.includes('node-tags')&&card.includes('将回到')&&card.includes('1 分钟前')&&card.includes('50 秒前'));
  { backups.context.backupState.retained=Array.from({length:45},(_,n)=>({file:'backup-'+n,bytes:100,time:1}));backups.context.renderBackups(); };
  assert.equal((backups.get('#backup-retained').innerHTML.match(/data-rejoin=/g)||[]).length,20);
  backups.get('#backup-retained-more').listeners.click();
  assert.equal((backups.get('#backup-retained').innerHTML.match(/data-rejoin=/g)||[]).length,40);
  const stableBackups=harness();
  stableBackups.get('#backup-slot').value='2';
  let historyHTML='',historyWrites=0;
  Object.defineProperty(stableBackups.get('#backup-history'),'innerHTML',{
    get(){return historyHTML;},set(html){historyHTML=html;historyWrites++;}
  });
  { stableBackups.context.backupState={slots:[],retained:[],undo:[],history:[{id:'fixture',slot:2,saved:100,time:100,last_seen:110,class:'WARRIOR',depth:1,equipment:[],label:'',locked:false}]};stableBackups.context.renderBackups(); };
  { stableBackups.context.backupState.history[0].last_seen=112;stableBackups.context.renderBackups();stableBackups.context.renderBackups(); };
  assert.equal(historyWrites,1,'an unchanged backup row must keep its DOM across polls');
  { stableBackups.context.backupState.history[0].label='重要进度';stableBackups.context.renderBackups(); };
  assert.equal(historyWrites,2);assert(historyHTML.includes('重要进度'));
  stableBackups.get('#backup-search').value='不存在';stableBackups.context.renderBackups();
  assert.equal(historyWrites,3);assert(historyHTML.includes('没有符合筛选'));
  // Fixed numeric plans use only stored inputs even with a conflicting current hero and draft.
  const fixed=harness();fixed.context.state=stamp();fixed.context.panel.rules.initRules();
  fixed.context.numericalDrafts.set('items.potions.potionofhealing',{hp:999,hero_level:28,vial:3});
  const storedParams={hp:7,max_hp:55,hero_level:6,vial:-1};
  fixed.context.planFixture={id:'stored',origin:{mode:'save',snapshot_at:80,slot:2,fields:{hp:'快照',vial:'手填'}}};
  fixed.context.numericResult={status:'current',version:'4.0.2',blocks:[],notice:'',inputs:Object.entries(storedParams).map(([key,value])=>({key,value,label:key,min:-1,max:10000}))};
  fixed.context.storedParams=storedParams;let unexpectedNumericFetch=0;
  fixed.context.fetch=async()=>{unexpectedNumericFetch++;throw new Error('stored result must not need current-state fetch');};
  await fixed.context.loadNumericalDetail('items.potions.potionofhealing',fixed.context.storedParams,'saved',{fixed:true,savedPlan:fixed.context.planFixture,result:fixed.context.numericResult});
  assert.deepEqual(JSON.parse(JSON.stringify(fixed.context.numericalDetail.context)),storedParams);
  assert.equal(unexpectedNumericFetch,0);assert.equal(fixed.context.numericalDetail.fixed,true);
  fixed.context.state.modified=500;fixed.context.state.data.hero.hp=1;fixed.context.refreshNumericalOrigin();
  assert(fixed.get('#values-source').textContent.includes('固定保存参数'));
  assert(fixed.get('#values-freshness').textContent.includes('不跟随'));
  assert.equal(fixed.context.numericalDetail.origins.vial,'手填');
  fixed.context.fetch=async url=>({ok:true,json:async()=>({status:'current',version:'4.0.2',blocks:[],notice:'',inputs:[{key:'level',value:0,label:'level',min:0,max:99}]})});
  fixed.context.cancelNumericalDetail();await fixed.context.loadNumericalDetail('items.weapon.melee.shortsword',{},'unknown');
  assert(fixed.context.numericalDetail.origins.level.includes('等级未知'));
  assert.equal(fixed.context.displayNumber(1.23456789),'1.235');
  assert.equal(fixed.context.displayNumber(0.0011496),'0.00115');assert.equal(fixed.context.displayNumber(0.0015244),'0.001524');assert.equal(fixed.context.displayNumber(0.99951),'0.9995');
  assert.equal(fixed.context.displayNumber(0.000300729),'0.0003007');assert.equal(fixed.context.displayNumber(-0.000000300729),'-3.007e-7');
  assert.equal(fixed.context.displayNumber("3.00729e-7%"),'3.007e-7%');assert.equal(fixed.context.displayNumber("25.123456%"),'25.123%');
  assert.equal(fixed.context.displayNumber("1–10"),'1–10');assert.equal(fixed.context.displayNumber("概率 < 0.001%"),'概率 < 0.001%');
  assert.equal(fixed.context.sourceURL("https://github.com/00-Evan/shattered-pixel-dungeon/blob/abc/README.md"),'https://github.com/00-Evan/shattered-pixel-dungeon/blob/abc/README.md');
  assert.equal(fixed.context.sourceURL("javascript:alert(1)"),null);
  fixed.context.sourceStamp={mode:'save',slot:2,modified:77,started:90,revision:1};
  await fixed.context.loadNumericalDetail('items.waterskin',{dew_volume:6},'example',{ignoreDrafts:true,sourceStamp: fixed.context.sourceStamp,fieldOrigins:{dew_volume:'快照记录 · 水袋露珠量'}});
  assert.equal(fixed.context.numericalDetail.origins.dew_volume,'快照记录 · 水袋露珠量');assert.equal(fixed.context.numericalDetail.source.modified,77);
  fixed.context.cancelNumericalDetail();await fixed.context.loadNumericalDetail('items.weapon.enchantments.blazing',{level:-1,hp:7},'known',{ignoreDrafts:true,capturedContext:true,sourceStamp: fixed.context.sourceStamp});
  assert.equal(fixed.context.numericalDetail.context.level,-1);assert.equal(fixed.context.numericalDetail.context.hp,7);
  assert(!('strength' in fixed.context.numericalDetail.context),'captured item links must not borrow newer live fields under the older snapshot stamp');

  // A known independent seed is not an unknown snapshot; edits, reopening and import undo keep that distinction.
  const seedDetail=harness();seedDetail.context.state=stamp();seedDetail.context.panel.rules.initRules();
  const seedLevel=element();seedLevel.dataset.valueKey='level';seedLevel.value='1';
  seedDetail.context.$$=()=>[seedLevel];
  seedDetail.context.fetch=async url=>({ok:true,json:async()=>({status:'current',version:'4.0.2',blocks:[],inputs:[{key:'level',value:Number(new URL(url,'http://localhost').searchParams.get('level')||1),label:'等级',min:0,max:10}]})});
  await seedDetail.context.loadNumericalDetail('seed-weapon',{level:1},'assumed',{capturedContext:true,ignoreDrafts:true,sourceStamp:null,seedReference:'ABC-DEF-GHI · 第 1 层 · 地面物品',seedAccess:'悲伤幽灵任务奖励 · 互斥组 0 · 选项 1',seedConditions:'同组不同选项不能同时取得；未持有'});
  assert.equal(seedDetail.context.numericalDetail.source,null);assert.equal(seedDetail.context.numericalDetail.unconfirmedSource,false);
  assert.equal(seedDetail.get('#values-freshness').textContent,'独立种子 · 未持有 · 未绑定当前角色');
  assert(!('strength' in seedDetail.context.numericalDetail.context));assert.match(seedDetail.get('#values-source').textContent,/ABC-DEF-GHI/);
  seedLevel.value='2';seedLevel.listeners.input();seedDetail.get('#value-calculator').listeners.submit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));
  seedDetail.context.cancelNumericalDetail();await seedDetail.context.loadNumericalDetail('seed-weapon',{},'example');
  assert.match(seedDetail.get('#values-freshness').textContent,/独立种子/);assert.equal(seedDetail.context.numericalDetail.context.level,2);assert.match(seedDetail.context.numericalDetail.seedAccess,/互斥组 0 · 选项 1/);assert.match(seedDetail.context.numericalDetail.seedConditions,/不能同时取得/);
  seedDetail.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.match(seedDetail.context.numericalDetail.seedReference,/ABC-DEF-GHI/);assert(seedDetail.context.numericalDetail.source!==null);assert.match(seedDetail.get('#values-freshness').textContent,/未持有 · 已带入角色条件/);assert.match(seedDetail.context.numericalDetail.seedAccess,/互斥组 0/);
  seedDetail.get('#values-undo-import').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.match(seedDetail.get('#values-freshness').textContent,/未持有 · 未绑定当前角色/);assert.equal(seedDetail.context.numericalDetail.source,null);
  seedDetail.context.cancelNumericalDetail();await seedDetail.context.loadNumericalDetail('unknown-reference',{level:1},'assumed',{capturedContext:true,ignoreDrafts:true,sourceStamp:null});
  assert.match(seedDetail.get('#values-freshness').textContent,/来源未确认/,'unknown references must retain their warning');

  // Pair only equivalent weapon bounds; retain original conditions in the complete tables.
  seedDetail.context.weaponBlock={title:'当前 +1 装备数值',values:[{label:'最低基础伤害',value:3,unit:'HP'},{label:'最高基础伤害',value:15,unit:'HP'},{label:'力量需求',value:11,condition:'无精通药剂、诅咒及其他特殊修正'}]};
  assert.equal(seedDetail.context.equipmentAnswer({identity:'items.weapon.melee.mace',seedReference:'seed'},seedDetail.context.weaponBlock).primary_values[0].value,'3–15');
  assert.equal(seedDetail.context.equipmentAnswer({identity:'items.weapon.melee.mace'},seedDetail.context.weaponBlock).primary_values[1].value,11);
  assert.equal(seedDetail.context.weaponBlock.values[2].condition,'无精通药剂、诅咒及其他特殊修正');
  seedDetail.context.weaponBlock.values[1].condition='仅特殊攻击';assert.equal(seedDetail.context.equipmentAnswer({identity:'items.weapon.melee.mace'},seedDetail.context.weaponBlock),null);
  assert.equal(seedDetail.context.equipmentAnswer({identity:'items.armor.mailarmor'},seedDetail.context.weaponBlock),null);

  // An unidentified weapon keeps its identity warning while the basis follows the computed assumption.
  const unknownWeapon=harness();unknownWeapon.context.state=stamp();unknownWeapon.context.panel.rules.initRules();
  const unknownLevel=element();unknownLevel.dataset.valueKey='level';unknownLevel.value='0';
  unknownWeapon.context.$$=()=>[unknownLevel];
  unknownWeapon.context.fetch=async url=>{const level=Number(new URL(url,'http://localhost').searchParams.get('level')||0);return {ok:true,json:async()=>({status:'current',version:'4.0.2',inputs:[{key:'level',value:level,label:'等级',min:-5,max:10}],blocks:[{title:`当前 ${level>=0?'+':''}${level} 装备数值`,values:[{label:'最低基础伤害',value:3+level,unit:'HP'},{label:'最高基础伤害',value:20+4*level,unit:'HP'},{label:'力量需求',value:level===0?14:12,unit:'点',condition:'无精通药剂、诅咒及其他特殊修正'}]}]})};};
  await unknownWeapon.context.loadNumericalDetail('items.weapon.melee.sword',{},'unknown');
  assert.match(unknownWeapon.get('#detail-rules').innerHTML,/\+0 示例 · 等级未鉴定/);
  assert.match(unknownWeapon.get('#detail-rules').innerHTML,/基础力量需求/);
  unknownLevel.value='3';unknownLevel.listeners.input();
  assert(unknownWeapon.get('#values-answer').hidden);
  unknownWeapon.get('#value-calculator').listeners.submit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));
  assert.match(unknownWeapon.get('#detail-rules').innerHTML,/\+3 手填假设 · 等级未鉴定/);
  assert.match(unknownWeapon.get('#detail-rules').innerHTML,/6–32/);
  unknownWeapon.context.cancelNumericalDetail();await unknownWeapon.context.loadNumericalDetail('items.weapon.melee.sword',{},'unknown');
  assert.match(unknownWeapon.get('#detail-rules').innerHTML,/\+3 手填假设 · 等级未鉴定/);
  unknownWeapon.get('#values-use-latest').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.match(unknownWeapon.get('#detail-rules').innerHTML,/\+3 手填假设 · 等级未鉴定/);
  unknownWeapon.get('#values-undo-import').listeners.click();await new Promise(resolve=>setImmediate(resolve));
  assert.match(unknownWeapon.get('#detail-rules').innerHTML,/\+3 手填假设 · 等级未鉴定/);
  unknownLevel.value='bad';unknownLevel.listeners.input();unknownWeapon.get('#value-calculator').listeners.submit({preventDefault(){}});
  assert(unknownWeapon.get('#values-answer').hidden);assert.match(unknownWeapon.get('#values-freshness').textContent,/参数有误/);

  // A delayed risk link keeps its captured hero and full connection identity.
  const handoff=harness();handoff.context.state=stamp();handoff.context.state.settings.save_root='/original-game';handoff.context.panel.rules.initRules();

  let relatedContext;
  Object.assign(handoff.context,{showDetail(){},showDetailContext(){},setDetailEntry(){},showRelatedReferences:(rows,context)=>{relatedContext=context;},
    fetch:async()=>({ok:true,json:async()=>({status:'current',blocks:[],inputs:[{key:'hp',value:4,label:'生命',min:0,max:100}]})}),
    oldReference:{entry:'items.potions.potionofhealing',params:{hp:4},source:{mode:'save',slot:1,snapshot_at:100},stamp:[90,'/original-game','save',1,1,100]}});
  handoff.context.state.data.hero.hp=20;handoff.context.state.revision=2;
  handoff.context.openDecisionReference(handoff.context.oldReference);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(handoff.context.numericalDetail.context.hp,4);assert(!('strength' in handoff.context.numericalDetail.context));
  assert.equal(handoff.context.numericalDetail.source.revision,1);assert.equal(handoff.context.numericalDetail.source.save_root,'/original-game');
  assert.deepEqual(Array.from(relatedContext.stamp),Array.from(handoff.context.oldReference.stamp));
  assert(handoff.get('#values-freshness').textContent.includes('快照已经变化'));
  handoff.context.state.revision=1;handoff.context.state.settings.save_root='/different-game';handoff.context.refreshNumericalOrigin();
  assert(handoff.get('#values-freshness').textContent.includes('快照已经变化'),'a different connection cannot masquerade as the captured source');
  { delete handoff.context.oldReference.stamp;handoff.context.openDecisionReference(handoff.context.oldReference); };await new Promise(resolve=>setImmediate(resolve));
  assert.equal(handoff.context.numericalDetail.source,null);assert(handoff.get('#values-freshness').textContent.includes('来源未确认'));
  handoff.context.cancelNumericalDetail();await handoff.context.loadNumericalDetail('plain-library');
  assert.equal(handoff.context.numericalDetail.context.hp,20,'ordinary library opening still intentionally seeds visible hero fields');

  // Restoring a saved equipment plan preserves its exact independent conditions across polling.
  const savedComparison=await freshComparison(firstSave);
  savedComparison.context.panel.rules.initRules();
  Object.assign(savedComparison.context,{navigationSerial:0,displayNumber:String,originLabel:()=> '过去来源：固定参考',inlineError:(target,message)=>{target.textContent=message;}});
  savedComparison.get('.comparison-panel').scrollIntoView=()=>{};
  const equipmentPlan={id:'equipment',kind:'equipment',name:'力量门槛',origin:{mode:'example',fields:{level_a:'等级未知 · +0示例'}},params:{strength:11,id_a:'items.weapon.melee.shortsword',id_b:'items.weapon.melee.battleaxe',level_a:0,level_b:5,tier_a:3,tier_b:3,mastery_a:'0',mastery_b:'1',augment_a:'NONE',augment_b:'SPEED'}};
  savedComparison.context.equipmentPlan=equipmentPlan;savedComparison.context.equipmentResult={family:'weapon',choices:[{name:'短剑',level:0,upgrade_risk:0},{name:'战斧',level:5,upgrade_risk:0}],rows:[],explanation:{tradeoff:'比较力量缺口',boundary:'不是绝对推荐',choices:[{choice:'A',name:'短剑',summary:'升级不跨门槛',timing_and_accuracy:'攻击耗时 1 → 1',upgrade_changes:[{label:'伤害',before:'1–10',after:'2–12'}]}]}};
  await savedComparison.context.openEquipmentPlan(savedComparison.context.equipmentPlan,savedComparison.context.equipmentResult,false);
  savedComparison.context.state.data.hero.strength=99;savedComparison.context.state.modified=600;savedComparison.context.renderEquipmentComparison();
  assert.equal(Number(savedComparison.get('#compare-strength').value),11);assert.equal(Number(savedComparison.get('#compare-level-a').value),0);assert.equal(Number(savedComparison.get('#compare-level-b').value),5);assert(savedComparison.get('#compare-mastery-b').checked);
  assert(savedComparison.get('#compare-origin-a').textContent.includes('等级未知'));assert(savedComparison.get('#compare-result').innerHTML.includes('升级不跨门槛'));assert(savedComparison.get('#compare-result').innerHTML.includes('不是最终命中概率'));
  const conciseComparison=savedComparison.get('#compare-result').innerHTML;
  assert.equal((conciseComparison.match(/不是绝对推荐/g)||[]).length,1,'complete boundary appears once');
  assert.match(conciseComparison,/<details class="comparison-current"><summary>完整数值与适用条件<\/summary>/,'ordinary matrix defaults closed');
  assert(conciseComparison.indexOf('升级不跨门槛')<conciseComparison.indexOf('完整数值与适用条件'),'decision summary precedes full matrix');
  assert.equal(savedComparison.context.cellsText([{label:'命中率',value:12}]).trim(),'命中率：12');
  assert.equal(savedComparison.context.cellsText([{label:'命中率',value:12,unit:'点'}]).trim(),'命中率：12 点');

  function workspaceHarness(){
    const h=harness();Object.assign(h.context,{view:'overview',navigationSerial:0,detailEntry:null,token:'synthetic-token',
      inlineError:(target,message)=>{target.textContent=message;target.hidden=!message;},toast(){},
      document:{activeElement:null,createElement:()=>element(),addEventListener(){}},window:{addEventListener(){},requestAnimationFrame:fn=>fn()},panelClient:'0123456789abcdef',calculationStamp:()=>null});
    h.context.navigate=next=>{h.context.view=next;h.context.navigationSerial++;};h.context.panel.workspace.initWorkspace();return h;
  }
  const plans=workspaceHarness();const formValues=new Map();
  plans.get('#manual-form').elements={namedItem:key=>{if(!formValues.has(key))formValues.set(key,element(key));return formValues.get(key);}};
  const buffInputs=[{value:'Burning',checked:false},{value:'Roots',checked:false}],challengeInputs=[{value:'4',checked:false},{value:'1',checked:false}];
  plans.context.$$=selector=>selector.includes('name="buff"')?buffInputs:selector.includes('name="challenge"')?challengeInputs:[];
  const manualPlan={id:'manual',kind:'manual',name:'安全退路',origin:{mode:'manual',snapshot_at:90,slot:null},params:{class:'WARRIOR',hp:8,ht:30,depth:7,branch:0,level:5,strength:12,healing:1,hunger:null,buffs:['Roots'],challenges:4}};
  let manualPosts=0;plans.context.post=async()=>{manualPosts++;};plans.context.fetch=async()=>({ok:true,json:async()=>({plan:manualPlan,result:{},rules_changed:false})});
  await plans.context.openPlan('manual');
  assert.equal(formValues.get('hp').value,'8');assert.equal(formValues.get('hunger').value,'unknown');
  assert(buffInputs[1].checked);assert(!buffInputs[0].checked);assert(challengeInputs[0].checked);assert.equal(manualPosts,0,'opening a manual plan never applies session state');
  let finishPlan;plans.context.fetch=()=>new Promise(resolve=>finishPlan=resolve);const stalePlan=plans.context.openPlan('manual');plans.context.navigate('library');formValues.get('hp').value='17';finishPlan({ok:true,json:async()=>({plan:manualPlan})});await stalePlan;
  assert.equal(formValues.get('hp').value,'17','late plan reply cannot overwrite form after navigation');
  plans.context.numericalDetail=null;
  plans.context.numericDetail={inputs:[{key:'hp',value:7},{key:'vial',value:-1}],context:{hp:999,strength:1000}};
  assert.deepEqual(JSON.parse(JSON.stringify(plans.context.actualNumericalParams(plans.context.numericDetail))),{hp:7,vial:-1});
  let savedPayload;plans.context.post=async(path,payload)=>{savedPayload=payload;throw new Error('controlled full store');};
  plans.context.savedNumeric={id:'record',name:'原方案',record_revision:'opened-revision'};
  plans.context.openPlanSave({kind:'numeric',entry:'example',params:{hp:7},source:{mode:'example',snapshot_at:null,slot:null}},plans.context.savedNumeric);
  plans.get('#plan-name').value='修订方案';plans.get('#plan-note').value='条件待核对\n用于首领前';await plans.context.savePlan(true);
  assert.equal(savedPayload.expected_record_revision,'opened-revision');assert.equal(savedPayload.record_id,'record');assert.equal(savedPayload.name,'修订方案');assert.equal(savedPayload.note,'条件待核对\n用于首领前');assert.equal(plans.get('#plan-name').value,'修订方案');assert(plans.get('#plan-error').textContent.includes('full store'));
  let finishSave;plans.context.post=()=>new Promise(resolve=>finishSave=resolve);const staleSave=plans.context.savePlan();
  plans.get('#plan-dialog').listeners.close();plans.context.openPlanSave({kind:'numeric',entry:'other',params:{level:3},source:{mode:'example'}},null,'新的草稿');finishSave({});await staleSave;
  assert(plans.get('#plan-dialog').open);assert.equal(plans.get('#plan-name').value,'新的草稿','late save cannot close a newer dialog');
  plans.context.numericalDetail=null;plans.context.loadWorkspace=async()=>{};
  let finishMetadata;plans.context.post=()=>new Promise(resolve=>finishMetadata=resolve);
  plans.context.openPlanSave({kind:'numeric',entry:'metadata',params:{hp:7}},null,'提交时名称');
  plans.get('#plan-note').value='提交时备注';const metadataSave=plans.context.savePlan();
  plans.get('#plan-name').value='保存途中名称';plans.get('#plan-note').value='保存途中备注';plans.get('#plan-form').listeners.input();
  finishMetadata({plan:{id:'metadata-record',name:'提交时名称',note:'提交时备注',kind:'numeric',entry:'metadata',record_revision:'new-revision'}});await metadataSave;
  assert(plans.get('#plan-dialog').open);assert.equal(plans.get('#plan-note').value,'保存途中备注');
  assert.equal(plans.context.planDraft.existing.id,'metadata-record');assert.equal(plans.context.planNoteDrafts.get('metadata-record'),'保存途中备注');
  assert(!plans.context.planNameDrafts.has('numeric:metadata'),'a save reply must move the newer draft to its new record identity without an orphan draft');

  const origin=plans.context.cleanStoredOrigin({mode:'save',snapshot_at:80,slot:2,kind:'saved_reference',fields:{level:'等级未知 · +0示例'},token:'secret'});
  assert.deepEqual(JSON.parse(JSON.stringify(origin)),{mode:'save',snapshot_at:80,slot:2,fields:{level:'等级未知 · +0示例'}});

  // Diagnostic preview independently excludes arbitrary backend strings and nested data.
  const help=harness();Object.assign(help.context,{view:'overview',getJSON:async()=>({}),inlineError(){},names:{},sourceURL:()=>null});help.context.panel.help.initHelp();
  help.context.privateFixture={application_version:'/home/private-account',reference_version:'4.0.2',platform:'Windows',token:'opaque-secret',path:'C:\\private-account',connection:{mode:'save',state:'saved',active_slot:1,readable_slots:1,snapshot_age_seconds:40,version_mismatch:false,inventory:['private sword']},backup:{state:'waiting',error:'private log'},desktop:{play_available:true,hotkeys_unavailable_count:1},plans:[{params:{hp:4}}]};
  const diagnostic=help.context.diagnosticText(help.context.privateFixture);
  for(const secret of ['private-account','opaque-secret','private sword','private log','plans','inventory','token'])assert(!diagnostic.includes(secret));
  assert(diagnostic.includes('4.0.2'));assert(diagnostic.includes('snapshot_age_seconds'));assert(diagnostic.includes('unknown'));

  // Every PlayPreferences field is writable, while revision conflicts retain independent edits.
  // Recovered settings retain their original scope and compare actual saved values,
  // even when a new process starts its preference generation at zero again.
  dashboard.context.panel.workspace.initWorkspace();
  // A recovered spoiler preference must describe what it reveals before loading.
  const revealChoice=dashboard.context.chooseSettingsRecovery([{key:'reveal',original:false,current:false,draft:true,conflict:true}],false);
  const revealRecoveryHTML=dashboard.get('#settings-recovery-fields').innerHTML;
  assert.match(revealRecoveryHTML,/<legend>[^<]*未鉴定物品[^<]*身份[^<]*数值[^<]*剧透/);
  assert.match(revealRecoveryHTML,/aria-label="[^"]*未鉴定物品[^"]*剧透[^"]*载入选择"/);
  assert(!revealRecoveryHTML.includes('地图显示'));
  assert.equal(dashboard.get('#reveal').checked,false,'opening recovery must not enable spoilers');
  dashboard.context.finishSettingsRecoveryChoice({reveal:'current'});await revealChoice;

  let recoveryConnection={settings_revision:'recovery-original',settings:{save_root:'/synthetic/original',slot:'auto',mode:'save',startup_surface:'native',always_on_top:false,reveal:false,stop_at:''}};
  dashboard.context.recoveryConnection=recoveryConnection;dashboard.context.loadSettings(true,dashboard.context.recoveryConnection);
  dashboard.get('#always-top').checked=true;dashboard.get('#settings-form').listeners.input({target:dashboard.get('#always-top')});
  const connectionDraft=JSON.parse(JSON.stringify(dashboard.context.captureSettingsDraft()));assert.deepEqual(connectionDraft.changed,['always-top']);
  recoveryConnection={settings_revision:'recovery-current',settings:{...recoveryConnection.settings,save_root:'/synthetic/current',slot:2,reveal:true}};
  dashboard.context.fetch=async()=>({ok:true,json:async()=>structuredClone(recoveryConnection)});
  dashboard.context.settingsDrafts.clear();dashboard.context.recoveredConnectionDraft=connectionDraft;
  dashboard.context.preparedConnection=await dashboard.context.prepareSettingsRecovery('connection',dashboard.context.recoveredConnectionDraft);
  await dashboard.context.verifySettingsRecovery(dashboard.context.preparedConnection);dashboard.context.applySettingsRecovery(dashboard.context.preparedConnection);
  assert.equal(dashboard.get('#save-root').value,'/synthetic/current');assert.equal(dashboard.get('#settings-slot').value,'2');assert(dashboard.get('#reveal').checked);assert(dashboard.get('#always-top').checked);
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard.context.captureSettingsDraft().changed)),['always-top']);assert.equal(recoveryConnection.settings.always_on_top,false,'recovery cannot apply preferences');
  dashboard.context.recoveryConnection=recoveryConnection;dashboard.context.loadSettings(true,dashboard.context.recoveryConnection);
  dashboard.get('#save-root').value='/synthetic/draft-root';dashboard.get('#settings-form').listeners.input({target:dashboard.get('#save-root')});
  const rootDraft=JSON.parse(JSON.stringify(dashboard.context.captureSettingsDraft()));dashboard.context.settingsDrafts.clear();
  recoveryConnection={settings_revision:'recovery-competing',settings:{...recoveryConnection.settings,save_root:'/synthetic/another-window'}};
  dashboard.context.rootRecoveryDraft=rootDraft;
  const rootChoice=dashboard.context.prepareSettingsRecovery('connection',dashboard.context.rootRecoveryDraft);await new Promise(resolve=>setImmediate(resolve));
  assert(dashboard.context.settingsRecoveryChoice!==null);assert(dashboard.get('#settings-recovery-fields').innerHTML.includes('/synthetic/draft-root'));
  dashboard.context.finishSettingsRecoveryChoice({'save-root':'draft'});dashboard.context.preparedRoot=await rootChoice;
  recoveryConnection={settings_revision:'recovery-too-late',settings:{...recoveryConnection.settings,save_root:'/synthetic/newest'}};
  await assert.rejects(dashboard.context.verifySettingsRecovery(dashboard.context.preparedRoot),/又有变化/);
  assert.equal(dashboard.get('#save-root').value,'/synthetic/draft-root');
  const cancelledChoice=dashboard.context.prepareSettingsRecovery('connection',dashboard.context.rootRecoveryDraft);await new Promise(resolve=>setImmediate(resolve));dashboard.context.finishSettingsRecoveryChoice(null);await assert.rejects(cancelledChoice,/取消载入/);
  dashboard.context.legacySettings=Object.fromEntries(Object.entries(rootDraft.raw).map(([key,value])=>[key,[{value:String(value),checked:typeof value==='boolean'?value:false}]]));
  assert.equal(dashboard.context.checkedSettingsRecovery(dashboard.context.legacySettings,dashboard.context.settingsFormValues()).changed.length,7);
  dashboard.context.unknownBaseline={format:2,raw:{'save-root':'/synthetic/early-edit'},baseline:null,changed:['save-root']};
  assert(dashboard.context.checkedSettingsRecovery(dashboard.context.unknownBaseline,dashboard.context.settingsFormValues()).legacy);
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard.context.checkedSettingsRecovery(dashboard.context.unknownBaseline,dashboard.context.settingsFormValues()).changed)),['save-root']);
  dashboard.context.partialLegacy={'save-root':[{value:'/synthetic/old-partial'}]};
  assert.deepEqual(JSON.parse(JSON.stringify(dashboard.context.checkedSettingsRecovery(dashboard.context.partialLegacy,dashboard.context.settingsFormValues()).changed)),['save-root']);
  dashboard.context.badPrototype={format:2,raw:{constructor:'inherited'},baseline:null,changed:['constructor']};
  assert.throws(()=>dashboard.context.checkedSettingsRecovery(dashboard.context.badPrototype,dashboard.context.settingsFormValues()),/字段不完整/);
  dashboard.context.invalidScope={...rootDraft,changed:['unsupported-field']};assert.throws(()=>dashboard.context.checkedSettingsRecovery(dashboard.context.invalidScope,dashboard.context.settingsFormValues()),/修改范围/);
  dashboard.context.invalidScope={...rootDraft,format:900};assert.throws(()=>dashboard.context.checkedSettingsRecovery(dashboard.context.invalidScope,dashboard.context.settingsFormValues()),/版本不兼容/);

  dashboard.context.document.createElement=()=>element();
  let relatedCalculation;
  dashboard.context.loadNumericalDetail=(id,params,origin,options)=>{relatedCalculation={id,params,origin,options};};
  dashboard.context.cancelNumericalDetail=()=>{};
  dashboard.context.numericalDetail=null;
  dashboard.context.calculationStamp=()=>({started:90,mode:'save',slot:1,revision:1,modified:100});
  dashboard.context.currentEquipment={name:'烈焰单手剑 +4',description:'已知附魔说明',location:'主武器',details:['附魔已硬化'],known:true,key:'items.weapon.melee.sword',level:4,level_applicable:true,tier:2,
    related:[{id:'items.weapon.enchantments.blazing',name:'烈焰附魔',description:'烈焰效果',conditions:'正常附魔'},
      {id:'items.scrolls.scrollofupgrade',name:'升级风险',description:'升级说明',conditions:'已硬化：先核对硬化保护损失分支'}]};
  dashboard.context.showItem(dashboard.context.currentEquipment);
  const relatedButtons=[...dashboard.get('#detail-related').children];
  assert.equal(relatedButtons.length,2);
  dashboard.context.renderDetailTools();
  assert.equal(dashboard.get('#detail-related').children.length,2,'numeric/tool refresh must preserve item-related navigation');
  relatedButtons[1].listeners.click();
  assert.equal(relatedCalculation.id,'items.scrolls.scrollofupgrade');assert.equal(relatedCalculation.params.level,4);
  assert.equal(relatedCalculation.origin,'known');assert(relatedCalculation.options.ignoreDrafts);
  assert(relatedCalculation.options.capturedContext);
  assert.equal(relatedCalculation.options.sourceStamp.modified,100);
  assert(dashboard.get('#detail-context').textContent.includes('已硬化'));
  dashboard.context.showItem({...dashboard.context.currentEquipment,name:'普通单手剑',related:[]});
  assert.equal(dashboard.get('#detail-related').children.length,0,'another item must not retain previous equipment effect links');

  const play=harness();Object.assign(play.context,{view:'overview',inlineError:(target,message)=>{target.textContent=message;target.hidden=!message;},toast(){},getJSON:null});let bindings=[];
  play.context.$$=selector=>selector.includes('data-binding')?bindings:[];
  Object.defineProperty(play.get('#play-bindings'),'innerHTML',{set(html){bindings=[...html.matchAll(/data-binding="([^"]+)"[^>]*value="([^"]*)"/g)].map(m=>{const input=element();input.dataset.binding=m[1];input.value=m[2];return input;});}});
  const playSettings={enabled:true,alerts:true,anchor:'top_left',offset_x:16,offset_y:100,font_scale:1,opacity:.9,notice_seconds:5,bindings:{capture:'Ctrl+Alt+B',library:'Ctrl+Alt+H'}};
  let playServer={settings:playSettings,revision:1,error:'',desktop_available:false,desktop_status:{hotkeys_ready:false,bindings:{}}};play.context.getJSON=async()=>structuredClone(playServer);play.context.panel.play.initPlay();await play.context.loadPlaySettings();
  assert(play.get('#play-runtime').textContent.includes('尚未确认'));assert(play.get('#play-runtime').textContent.includes('下次启用'));
  play.context.renderPlayRuntime({revision:1,desktop_available:true,desktop_status:{applied_revision:1,native_helper_ready:true,hotkeys_ready:true}});
  assert(play.get('#play-runtime').textContent.includes('已应用跟随与快捷键配置'));
  assert(play.get('#play-runtime').textContent.includes('外观与短提示参数仅供备用提示卡'));
  play.context.renderPlayRuntime({revision:1,desktop_available:true,desktop_status:{applied_revision:1,native_helper_ready:false,hotkeys_ready:true}});
  assert(play.get('#play-runtime').textContent.includes('桌面游玩窗口已应用当前保存配置'));
  assert(!play.get('#play-runtime').textContent.includes('仅供备用提示卡'));
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(play.context.playFormValues()))).sort(),Object.keys(playSettings).sort());
  play.get('#play-offset_x').value='777';play.get('#play-form').listeners.input();playServer.revision=2;await play.context.loadPlaySettings();
  assert.equal(play.get('#play-offset_x').value,'777');assert(play.context.playConflict);assert.equal(play.context.playRevision,1);
  await play.context.loadPlaySettings(true);assert.equal(Number(play.get('#play-offset_x').value),16);assert(!play.context.playDirty);
  let finishPlay,playPosted;play.context.post=(path,payload)=>new Promise(resolve=>{playPosted=payload;finishPlay=resolve;});play.get('#play-offset_x').value='120';play.get('#play-form').listeners.input();
  const pendingPlay=play.get('#play-form').listeners.submit({preventDefault(){}});play.get('#play-offset_x').value='121';play.get('#play-form').listeners.input();
  finishPlay({settings:structuredClone(playPosted.settings),revision:3,desktop_available:true,desktop_status:{applied_revision:3,hotkeys_ready:true,bindings:playSettings.bindings}});await pendingPlay;
  assert.equal(playPosted.settings.offset_x,120);assert.equal(playPosted.revision,2);assert.equal(play.get('#play-offset_x').value,'121');assert(play.context.playDirty);
  assert(play.get('[data-binding-state="capture"]').textContent.includes('已注册'));
  let finishOldPlay;play.context.getJSON=()=>new Promise(resolve=>finishOldPlay=resolve);const latePlayRead=play.context.loadPlaySettings();
  play.context.post=async(path,payload)=>({settings:structuredClone(payload.settings),revision:4,desktop_available:false,desktop_status:{}});await play.get('#play-form').listeners.submit({preventDefault(){}});
  finishOldPlay({settings:{...playSettings,offset_x:999},revision:2,desktop_available:false,desktop_status:{}});await latePlayRead;
  assert.equal(play.context.playRevision,4,'older read cannot overwrite a successful save acknowledgement');assert.equal(play.get('#play-offset_x').value,'121');
  play.context.post=async()=>{throw new Error('revision conflict，请重新读取');};await play.get('#play-form').listeners.submit({preventDefault(){}});
  assert.equal(play.get('#play-offset_x').value,'121');assert(play.context.playConflict);assert(!play.get('#play-error').hidden);
  let reloadPayload;play.context.getJSON=async()=>({...playServer,revision:12});play.context.post=async(path,payload)=>{reloadPayload={path,payload};return {...playServer,revision:13};};
  await play.get('#play-reload').listeners.click();assert.equal(reloadPayload.path,'/api/play-settings/reload');assert.equal(reloadPayload.payload.revision,12);assert.equal(play.context.playRevision,13);assert(!play.context.playDirty);assert(play.get('#play-error').hidden,'ordinary reload must not report its own read as a newer edit');
  let finishReload;play.context.post=(path,payload)=>new Promise(resolve=>finishReload=resolve);const activeReload=play.get('#play-reload').listeners.click();await new Promise(resolve=>setImmediate(resolve));play.get('#play-offset_x').value='999';play.get('#play-form').listeners.input();finishReload({...playServer,revision:14});await activeReload;
  assert.equal(play.get('#play-offset_x').value,'999');assert(play.context.playDirty,'edits during explicit disk reload must survive its response');
  play.context.post=async()=>({...playServer,revision:15,error:'游玩设置无法读取，显示已暂停',settings:{...playSettings,enabled:false}});
  await play.get('#play-reload').listeners.click();
  assert.equal(play.get('#play-offset_x').value,'999','corrupt disk reload must retain the current draft');assert.equal(play.context.playRevision,15);assert(!play.context.playConflict);assert(play.get('#play-error').textContent.includes('草稿保留'));
  const recoveredPlay=workspaceHarness();let recoveryBindings=[];
  recoveredPlay.context.$$=selector=>selector.includes('data-binding')?recoveryBindings:[];
  Object.defineProperty(recoveredPlay.get('#play-bindings'),'innerHTML',{set(html){recoveryBindings=[...html.matchAll(/data-binding="([^"]+)"[^>]*value="([^"]*)"/g)].map(m=>{const input=element();input.dataset.binding=m[1];input.value=m[2];return input;});}});
  let recoveredPlayServer={settings:structuredClone(playSettings),revision:0,error:'',desktop_status:{}};
  recoveredPlay.context.fetch=async()=>({ok:true,json:async()=>structuredClone(recoveredPlayServer)});
  recoveredPlay.context.panel.play.initPlay();await recoveredPlay.context.loadPlaySettings();
  recoveredPlay.get('#play-offset_x').value='777';recoveredPlay.get('#play-form').listeners.input();
  recoveredPlay.context.scopedPlayDraft=JSON.parse(JSON.stringify(recoveredPlay.context.capturePlayDraft()));
  assert.deepEqual(recoveredPlay.context.scopedPlayDraft.changed,['play-offset_x']);
  recoveredPlayServer={...recoveredPlayServer,settings:{...playSettings,anchor:'bottom_right',offset_y:222,bindings:{...playSettings.bindings,capture:'Ctrl+Alt+X'}}};
  await recoveredPlay.context.loadPlaySettings(true);
  recoveredPlay.context.preparedPlay=await recoveredPlay.context.prepareSettingsRecovery('play',recoveredPlay.context.scopedPlayDraft);
  const benignGeneration=recoveredPlay.context.playDraftGeneration;await recoveredPlay.context.loadPlaySettings();assert.equal(recoveredPlay.context.playDraftGeneration,benignGeneration,'identical navigation/background read cannot invalidate recovery');
  await recoveredPlay.context.verifySettingsRecovery(recoveredPlay.context.preparedPlay);recoveredPlay.context.applySettingsRecovery(recoveredPlay.context.preparedPlay);
  assert.equal(recoveredPlay.get('#play-offset_x').value,'777');assert.equal(recoveredPlay.get('#play-anchor').value,'bottom_right');assert.equal(recoveredPlay.get('#play-offset_y').value,'222');assert.equal(recoveryBindings.find(input=>input.dataset.binding==='capture').value,'Ctrl+Alt+X');
  assert.equal(recoveredPlay.context.playRevision,0);assert.deepEqual(JSON.parse(JSON.stringify(recoveredPlay.context.capturePlayDraft().changed)),['play-offset_x']);
  assert.equal(recoveredPlayServer.settings.offset_x,16,'loading a recovered form must not save it');
  recoveredPlayServer={...recoveredPlayServer,revision:1,settings:{...recoveredPlayServer.settings,offset_x:333}};await recoveredPlay.context.loadPlaySettings(true);
  const playChoice=recoveredPlay.context.prepareSettingsRecovery('play',recoveredPlay.context.scopedPlayDraft);await new Promise(resolve=>setImmediate(resolve));
  assert(recoveredPlay.context.settingsRecoveryChoice!==null);
  recoveredPlay.context.finishSettingsRecoveryChoice({'play-offset_x':'draft'});recoveredPlay.context.preparedPlay=await playChoice;
  await recoveredPlay.context.verifySettingsRecovery(recoveredPlay.context.preparedPlay);
  recoveredPlay.get('#play-offset_y').value='999';recoveredPlay.get('#play-form').listeners.input();
  assert.throws(()=>recoveredPlay.context.applySettingsRecovery(recoveredPlay.context.preparedPlay),/新设置编辑/);assert.equal(recoveredPlay.get('#play-offset_y').value,'999');
  await recoveredPlay.context.loadPlaySettings(true);
  recoveredPlay.get('#play-offset_x').value='778';recoveredPlay.get('#play-form').listeners.input();recoveredPlay.get('#play-offset_x').value='333';recoveredPlay.get('#play-form').listeners.input();assert(!recoveredPlay.context.playDirty,'editing then reverting a settings form must become clean');
  await verifyAutomaticRetention();
  console.log('PASS: existing first-launch, numeric draft, comparison and backup checks; C-01 raw/empty/partial/out-of-range draft reopening and computed-result isolation; fixed saved numeric parameters and origins; input-only plan payload; manual reopen without submission; navigation and dialog response races; explicit plan updates and retained errors; strict diagnostic redaction; all play fields, concurrent draft preservation and explicit disk reload');
})().catch(error=>{console.error(error);process.exitCode=1;});


async function verifyCore() {
  const clock = fakeClock();
  const document = fakeDocument();
  const toast = document.createElement('div');
  toast.id = 'toast';
  document.body.append(toast);
  const panel = createPanel({document, ...clock, fetch:async () => ({
    ok:false, status:409, json:async () => ({error:'已变化', code:'revision_conflict'}),
  })});
  const seen = [];
  const unsubscribe = panel.store.subscribe(snapshot => seen.push(snapshot));
  panel.store.setState({revision:1});
  unsubscribe();
  panel.store.setState(null);
  assert.deepEqual(seen, [{revision:1}]);
  panel.store.setView('manual');
  panel.store.setView('manual');
  assert.equal(panel.store.navigationSerial, 1);

  await assert.rejects(panel.api.post('/api/example'), {code:'not_connected'});
  panel.api.token = 'test';
  for (const request of [panel.api.getJSON, panel.api.post]) {
    await assert.rejects(request('/api/example'), {status:409, code:'revision_conflict', message:'已变化'});
  }
  panel.dom.toast('saved');
  clock.advance(4999);
  assert.equal(toast.hidden, false);
  clock.advance(1);
  assert.equal(toast.hidden, true);

  const form = document.createElement('form'), field = document.createElement('input');
  field.name = 'quantity';
  form.append(field);
  assert.equal(form.elements.namedItem('quantity'), field);
  const controller = new AbortController();
  let edits = 0;
  form.addEventListener('input', () => edits++, {signal:controller.signal});
  field.dispatchEvent(new Event('input', {bubbles:true}));
  controller.abort();
  field.dispatchEvent(new Event('input', {bubbles:true}));
  assert.equal(edits, 1);
  const order = [];
  for (const [node, name] of [[document,'document'],[form,'form'],[field,'field']]) {
    node.addEventListener('click', e => order.push([name,e.eventPhase,'bubble']));
    node.addEventListener('click', e => order.push([name,e.eventPhase,'capture']), {capture:true});
  }
  document.body.append(form);
  await field.click();
  assert.deepEqual(order, [
    ['document',1,'capture'],['form',1,'capture'],['field',2,'capture'],
    ['field',2,'bubble'],['form',3,'bubble'],['document',3,'bubble']
  ]);
  order.length = 0;
  form.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); }, true);
  form.addEventListener('click', () => order.push('same node'), true);
  const cancelled = new Event('click', {bubbles:true,cancelable:true});
  assert.equal(field.dispatchEvent(cancelled), false);
  assert.equal(cancelled.defaultPrevented, true);
  assert.deepEqual(order, [['document',1,'capture'],['form',1,'capture'],'same node']);
}

function verifyLayeredStyles() {
  const css = fs.readFileSync(path.join(root, 'web/style.css'), 'utf8');
  const order = '@layer tokens, base, layout, components, views, utilities;';
  assert(css.startsWith(order));
  const stack = [], rules = [];
  for (const token of css.replace(order, '').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*)([{}])/g)) {
    const text = token[1].trim();
    if (token[2] === '{') { stack.push(text); continue; }
    const selector = stack.pop();
    if (selector.startsWith('@')) continue;
    rules.push({owners:[...stack], selectors:selector.split(/,\s*(?![^()]*\))/), body:text});
  }
  assert.deepEqual(stack, []);
  for (const layer of ['tokens','base','layout','components','views','utilities']) {
    assert(rules.some(rule => rule.owners[0] === '@layer ' + layer));
  }
  const tokens = rules.find(rule => rule.selectors.includes(':root')).body;
  for (const [alias, key, color] of [
    ['bg','dh-bg-canvas','#101315'], ['gold','dh-lantern','#E8B25C'],
    ['green','dh-heal','#54C78A'], ['danger','dh-danger','#F06A62'],
  ]) {
    assert(tokens.includes('--'+key+': '+color+';'));
    assert(tokens.includes('--'+alias+': var(--'+key+');'));
  }
  const light = rules.find(rule => rule.selectors.includes('[data-theme="light"]')).body;
  for (const [key, color] of Object.entries({'bg-canvas':'#F3EFE6','bg-surface':'#FAF8F2','bg-well':'#181D20',lantern:'#9A6318'})) {
    assert(light.includes('--dh-'+key+': '+color+';'));
  }
  assert(rules.some(rule => rule.selectors.includes('[hidden]') && /display:\s*none\s*!important/.test(rule.body)));
  assert(rules.some(rule => rule.selectors.includes('button:focus-visible') && /outline:\s*2px solid/.test(rule.body)));
  for (const selector of ['#detail-dialog .numeric-answer dl','#detail-dialog .ordinary-combat-answer dl','#detail-dialog .value-calculator .form-grid']) {
    const widths = rules.filter(rule => rule.selectors.includes(selector) && rule.body.includes('grid-template-columns'));
    assert(widths.some(rule => rule.owners.includes('@media (max-width: 600px)') && /grid-template-columns:\s*1fr;/.test(rule.body)), selector);
    assert(!widths.some(rule => rule.owners.includes('@media (max-width: 650px)') && !/grid-template-columns:\s*1fr;/.test(rule.body)), selector);
  }
}

async function verifyModuleGraph(markup) {
  const entries = [...markup.matchAll(/<script\b([^>]*)><\/script>/g)].map(([,attrs]) => {
    assert.match(attrs, /\btype="module"/);
    return attrs.match(/\bsrc="([^"]+)"/)[1];
  });
  assert.deepEqual(entries, ['/main.js']);
  // Resolve in a fresh Node process so the production module cache starts empty.
  const smoke = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { registerHooks } from 'node:module';
    import { pathToFileURL, fileURLToPath } from 'node:url';
    import { relative } from 'node:path';
    import assert from 'node:assert/strict';
    import { fakeDocument, FakeNode } from './tools/test_harness/fake_dom.mjs';
    const graph = new Map();
    registerHooks({ resolve(specifier, context, next) {
      const result = next(specifier, context);
      if (result.url.startsWith('file:')) {
        const edges = graph.get(context.parentURL) || [];
        edges.push(result.url);
        graph.set(context.parentURL, edges);
      }
      return result;
    }});
    const nodes = new Map(), requests = [], timers = [];
    const document = globalThis.document = fakeDocument();
    document.defaultView = globalThis;
    document.querySelector = selector => {
      if (!nodes.has(selector)) nodes.set(selector, document.createElement('div'));
      return nodes.get(selector);
    };
    document.createElement('label').append(document.querySelector('#calc-tier'));
    globalThis.window = Object.assign(new FakeNode('window'), {
      matchMedia:()=>({matches:false}), scrollTo(){}, requestAnimationFrame() {}
    });
    globalThis.location = {search:'',hash:''};
    globalThis.history = {replaceState(){},pushState(){}};
    globalThis.requestAnimationFrame = () => {};
    globalThis.fetch = url => { requests.push(url); return new Promise(()=>{}); };
    for (const key of ['setTimeout','setInterval']) globalThis[key] = (_,ms) => timers.push([key,ms]);
    const {createPanel} = await import(pathToFileURL('web/app.js').href);
    createPanel();
    assert.deepEqual(requests, []); assert.deepEqual(timers, []);
    assert.equal(document.handlers.size, 0);
    const visited = new Set();
    function visit(url, ancestors) {
      if (ancestors.has(url)) throw Error('Cyclic module dependency at '+url);
      if (visited.has(url)) return;
      for (const child of graph.get(url) || []) visit(child, new Set([...ancestors, url]));
      visited.add(url);
    }
    for (const path of process.argv.slice(1)) {
      const entry = pathToFileURL('web'+path).href;
      await import(entry);
      visit(entry, new Set());
      assert(requests.includes('/api/status'));
      assert(timers.some(([kind, ms]) => kind === 'setInterval' && ms === 2000));
    }
    console.log(JSON.stringify([...visited].map(url => '/'+relative('web',fileURLToPath(url)).split('\\\\').join('/'))));
  `, ...entries], {cwd:root, encoding:'utf8', timeout:10000});
  assert.equal(smoke.status, 0, smoke.stderr);
  assert.equal(smoke.stderr, '');
  const modules = JSON.parse(smoke.stdout).sort();
  const files = fs.readdirSync(path.join(root,'web'), {recursive:true})
    .map(name => '/'+name.split(path.sep).join('/')).filter(name => name.endsWith('.js') && name !== '/forecast-worker.js').sort();
  assert.deepEqual(modules, files);
  const http = spawnSync(process.env.FRONTEND_TEST_PYTHON || (process.platform==='win32'?'python':'python3'), ['-B','-c', `
import sys, threading
from unittest.mock import Mock
from urllib.request import build_opener, ProxyHandler
from companion.server import Server
opener = build_opener(ProxyHandler({}))
with Server(Mock()) as server:
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    try:
        for path in sys.argv[1:]:
            with opener.open(server.origin + path, timeout=5) as response:
                assert response.status == 200
                assert response.headers['Content-Type'] == 'text/javascript; charset=utf-8'
                assert response.headers['X-Content-Type-Options'] == 'nosniff'
                assert "script-src 'self'" in response.headers['Content-Security-Policy']
    finally:
        server.shutdown()
        thread.join()
  `, ...modules, '/forecast-worker.js'], {cwd:root, encoding:'utf8', timeout:15000});
  assert.equal(http.status, 0, http.stderr);
}
