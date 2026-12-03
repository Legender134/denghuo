import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createPanel } from '../web/app.js';
import { createFixture, element as fakeElement } from './test_harness/fake_dom.mjs';

// Synthetic DOM/transport: execute production payload and late-response paths.

const root=path.join(import.meta.dirname,'..');

function harness(kind,id,items){
  const nodes=new Map(),pending=[],payloads=[];
  const get=key=>{
    if(!nodes.has(key)){const row=fakeElement(key.replace(/^#/,''));row.value='0';row.closest=()=>row;row.querySelector=()=>fakeElement();nodes.set(key,row);}
    return nodes.get(key);
  };
  const c=createFixture(createPanel, {panelClient:'test-client',console,URLSearchParams,JSON,$:get,$$:()=>[],state:{data:{},started:1},navigationSerial:0,
    document:{addEventListener(){},createElement(){return get('new'+nodes.size);}},window:{addEventListener(){}},
    calculationStamp:()=>({mode:'save',slot:1,modified:100}),compareCharacterReference:null,
    currentCharacterStrengthLabel:()=> '公开力量',fetch:()=>new Promise(resolve=>pending.push(resolve)),
    inlineError(node,text){node.textContent=text;},escapeHTML:String,fmtTime:String,toast(){},
    exampleHTML:()=>'',cellsText:()=>'',displayNumber:String,characterSummary:()=>'',characterClone:value=>JSON.parse(JSON.stringify(value)),
    numericalDetail:null,numericalDrafts:new Map(),numericalCalculated:new Map(),numericalFormDrafts:new Map(),fixedNumericalDrafts:new Map(),settingsDrafts:new Set(),manualUnsaved:false,
    post:async(url,payload)=>{payloads.push(JSON.parse(JSON.stringify(payload)));return {plan:{id:'a'.repeat(32),record_revision:'b'.repeat(64),...payload}};},loadWorkspace:async()=>{}});

  c.panel.compare.initCompare(); // Initial catalog request deliberately stays pending.

  { c.planDialogSerial=0,c.planDraft=null;c.planNameDrafts=new Map(),c.planNoteDrafts=new Map(),c.planMetaOriginals=new Map(),c.planLabels={equipment:'装备'}; };
  c.items=items||['a','b'].map(side=>({key:id,name:side+'目录示例',owned:true,level:2}));
  { c.compareItems=c.items;c.compareCatalogState='ready';c.compareCatalogPending=null;c.compareSignature='original';c.refreshComparisonOrigin=()=>{}; };
  get('#compare-kind').value=kind;get('#compare-strength').value='14';
  for(const [index,side] of ['a','b'].entries()){
    get('#compare-'+side).value=String(index);get('#compare-context-'+side).dataset.identity=id;
    for(const [key,value] of Object.entries({level:'2',tier:'3',augment:'NONE',resin:'0',infusion:'0',hardened:'0',curse:'0','pair-level':'0','pair-curse':'0'}))get('#compare-'+key+'-'+side).value=value;
    get('#compare-level-known-'+side).checked=true;
  }
  return {c,context:c,get,pending,payloads};
}
async function generate(input){
  const h=harness(input.kind,input.id,input.items);
  if(input.planning){h.get('#compare-planning-enabled').checked=true;h.get('#compare-upgrade-budget').value='2';h.get('#compare-strength-budget').value='1';h.get('#compare-investment-mode').value=['wand','ring'].includes(input.kind)?'all':'min_strength';}
  if(input.character)h.c.compareCharacterReference={params:input.character,label:'固定角色条件'};
  const args=h.context.readComparisonArgs();
  if(input.ack)h.c.post=async(url,payload)=>{h.payloads.push(JSON.parse(JSON.stringify(payload)));return {plan:input.ack};};
  const fields=h.context.comparisonFields(),references=h.context.comparisonReferences();
  assert(Object.keys(fields).every(key=>key in args));
  h.c.args=args;h.c.fields=fields;h.c.references=references;
  { h.context.compareResultArgs=h.context.canonicalComparisonParams(h.context.args);h.context.compareResultFields=h.context.fields;h.context.compareResultReferences=h.context.references;h.context.compareDirty=false;h.context.compareError=''; };
  h.get('#compare-save').listeners.click();h.get('#plan-name').value='五家族 '+input.kind;h.get('#plan-note').value='固定备注';await h.context.savePlan(false);
  h.context.openPlanSave({kind:'equipment',entry:null,params:h.context.compareResultArgs,source:{mode:'save',slot:1,snapshot_at:100,fields:h.context.compareResultFields,references:h.context.compareResultReferences}},h.context.compareSavedPlan);
  h.get('#plan-name').value='更新 '+input.kind;h.get('#plan-note').value='更新备注';await h.context.savePlan(true);
  return {args,fields,references,payloads:h.payloads};
}
async function selfTest(){
  const id='items.weapon.melee.sword',items=['火剑','冰剑'].map((name,index)=>({key:id,name,owned:true,level:2,equipment_state:{effect_id:'items.weapon.enchantments.'+(index?'chilling':'blazing')},user_note:{title:index?'备用冰剑':'主手火剑',body:'合成用户正文',scope:'specific_item'}}));
  const h=harness('weapon',id,items),submit=h.get('#equipment-comparison').listeners.submit({preventDefault(){}});
  { h.context.compareItems=[{key:'items.weapon.melee.axe',name:'后来选择'}];h.context.compareEditGeneration++;h.context.renderComparisonResult=(r,refs)=>{h.context.renderedReferences=refs;}; };
  const pending=h.pending[h.pending.length-1];pending({ok:true,json:async()=>({params:{strength:14},choices:[]})});await submit;
  assert.equal(h.c.renderedReferences.a.name,'火剑');assert(h.context.compareDirty);assert.equal(h.context.compareResultReferences.b.user_note.title,'备用冰剑');
  h.c.refs=h.c.renderedReferences;assert.match(h.context.comparisonReferencesText(h.context.refs),/未计其额外附魔 \/ 诅咒收益/);
  assert.match(h.context.comparisonReferencesText(h.context.refs),/主手火剑/);
  { h.context.compareItems=h.context.items;h.context.rememberComparisonImport();h.context.compareResultReferences=null; };h.get('#compare-undo-import').listeners.click();assert.equal(h.context.compareResultReferences.a.name,'火剑');
  // Source cleaners must deep-copy identity and user notes.
  h.c.origin={mode:'save',references:h.c.refs};const cleaned=h.context.cleanStoredOrigin(h.context.origin);cleaned.references.a.name='changed';assert.equal(h.c.refs.a.name,'火剑');
  const saving=harness('weapon',id,items);{ saving.context.compareResultArgs=saving.context.canonicalComparisonParams(saving.context.readComparisonArgs());saving.context.compareResultFields=saving.context.comparisonFields();saving.context.compareResultReferences=saving.context.comparisonReferences();saving.context.compareDirty=false; };
  saving.get('#compare-save').listeners.click();saving.get('#plan-name').value='提交时名称';
  let accept;saving.c.post=(url,payload)=>new Promise(resolve=>{accept=()=>resolve({plan:{id:'b'.repeat(32),...payload}});});
  const savingRequest=saving.context.savePlan(false);{ saving.context.compareEditGeneration++;saving.context.compareSessionUnsaved=true;saving.context.compareDirty=true; };accept();await savingRequest;
  assert(saving.context.compareSessionUnsaved);assert.equal(saving.context.compareSavedPlan,null);
  const unfinished=harness('weapon',id,items);unfinished.c.webDirtySummary=()=>[];
  unfinished.context.compareSessionUnsaved=true;
  const draft=unfinished.context.collectWebDraft().draft;assert.equal(draft.comparison.references.b.user_note.title,'备用冰剑');
  unfinished.context.compareRepairOriginal={id:'original-old-plan',name:'旧方案',params:{id_a:'items.weapon.melee.retiredsword'},note:'原备注'};
  assert.equal(unfinished.context.collectWebDraft().draft.comparison.repair_original.id,'original-old-plan','repaired equipment draft must retain copy-only original identity');
  const unavailable=harness('weapon',id,items);unavailable.c.showDetail=(name,text)=>{unavailable.c.originalText=text;};
  unavailable.c.view='library';unavailable.c.legacy={plan:{id:'1'.repeat(32),kind:'numeric',entry:'items.weapon.missiles.boomerang',name:'原名称',params:{level:3},rules_version:'2.0.0',note:'原备注',origin:{mode:'save',slot:2,snapshot_at:100}},result:null,calculation_error:'此条目不支持计算'};
  { unavailable.context.planRequest=0; };
  assert.equal(await unavailable.context.openPlan(unavailable.context.legacy.plan.id,unavailable.context.legacy),true);assert.match(unavailable.c.originalText,/"level": 3/);assert.match(unavailable.c.originalText,/2.0.0/);
  const [label,edit,status]=unavailable.get('#detail-rules').children,input=label.children[0];input.value='invalid';edit.listeners.click();assert.match(status.textContent,/输入仍保留/);
  input.value='{"level":4}';edit.listeners.click();assert.equal(unavailable.context.planDraft.payload.params.level,4);assert.equal(unavailable.c.legacy.plan.params.level,3);
  console.log('saved plan frontend contracts: payload, late/edit, copy, undo and source snapshot passed');
}
async function reopen(input){
  const h=harness('weapon',input.plan.params.id_a);h.c.plan=input.plan;h.c.result=input.result;
  { h.context.compareCatalog=[{id:h.context.plan.params.id_a,name:'单手剑'}];h.context.navigate=()=>{}; };
  assert.equal(await h.context.openEquipmentPlan(h.context.plan,h.context.result,false),true);
  assert.match(h.get('#compare-result').innerHTML,/烈焰/);assert.match(h.get('#compare-copy-text').textContent,/备用冰剑/);
  assert.equal(h.context.comparisonReferences().a.user_note.title,'主手火剑');
  return {copy:h.get('#compare-copy-text').textContent,references:h.context.comparisonReferences()};
}
await (async()=>{if(process.argv.includes('--wire')){const input=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(await generate(input)));}else if(process.argv.includes('--reopen'))process.stdout.write(JSON.stringify(await reopen(JSON.parse(fs.readFileSync(0,'utf8')))));else await selfTest();})().catch(error=>{console.error(error);process.exitCode=1;});
