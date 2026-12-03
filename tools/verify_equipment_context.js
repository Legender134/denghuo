import path from 'node:path';
import assert from 'node:assert/strict';
import { createPanel } from '../web/app.js';
import { createFixture, element as fakeElement } from './test_harness/fake_dom.mjs';

// Production functions in a synthetic DOM/transport. No browser or game access.

const root=path.join(import.meta.dirname,'..');
function harness(sharedCharacter=false){
  const nodes=new Map(),pending=[];
  const get=key=>{
    if(!nodes.has(key)){const row=fakeElement(key.replace(/^#/,''));row.value='0';row.closest=()=>row;row.querySelector=()=>fakeElement();nodes.set(key,row);}
    return nodes.get(key);
  };
  const context=createFixture(createPanel, {webEditorVersion:()=>0,URLSearchParams,JSON,console,$:get,$$:()=>[],state:{data:null},navigationSerial:0,compareCharacterReference:null,
    document:{addEventListener(){},createElement:()=>({})},window:{addEventListener(){}},calculationStamp:()=>null,fmtTime:String,escapeHTML:String,
    inlineError:(node,text)=>{node.textContent=text;},characterClone:value=>value==null?null:JSON.parse(JSON.stringify(value)),
    originLabel:()=> '保存参考',cleanStoredOrigin:value=>value||{},planSource:()=>({mode:'manual'}),
    openPlanSave:(...args)=>{context.saveArgs=args;},fetch:()=>new Promise(resolve=>pending.push(resolve)),getJSON:async()=>({inputs:[]})});

  context.panel.compare.initCompare();
  if(sharedCharacter){
    context.document.createElement=()=>({});
    get('#character-result').append=()=>{};
    context.numericalDetail=null;
    context.navigate=()=>context.renderEquipmentComparison();
    context.panel.character.initCharacter();
  }else context.refreshComparisonOrigin=()=>{};
  context.catalog=[{id:'items.weapon.melee.sword',name:'单手剑'},{id:'items.weapon.melee.dagger',name:'匕首'}];
  { context.compareCatalog=context.catalog;context.compareCatalogState='ready';context.compareCatalogPending=null; };
  get('#compare-kind').value='weapon';get('#compare-investment-mode').value='all';
  return {context,get};
}
async function verifySharedCharacterSubmit(){
  const {context,get}=harness(true);
  const event={preventDefault(){}},form=get('#equipment-comparison'),button=get('#compare-submit'),level=get('#compare-level-a');
  const inactive={disabled:true};
  form.querySelectorAll=()=>[level,inactive];
  context.validRawNumericForm=()=>true;
  context.exampleHTML=block=>block.title;
  context.post=async(_url,{params})=>({params,strength:{usable:true,effective:14,components:{base:14,might_rings:0,strongman:0,adrenaline:0}}});
  get('#character-base').value='14';
  await get('#character-form').listeners.submit(event);
  get('#character-to-comparison').listeners.click();
  assert.equal(context.compareFixed && context.compareSavedPlan===null && context.compareResultArgs===null,true);
  assert.equal(context.compareCharacterReference.params.base_strength,14);
  let requests=0;
  context.fetch=async url=>{
    requests++;
    const params=new URL(url,'http://localhost').searchParams;
    assert.equal(JSON.parse(params.get('character_scene')).base_strength,14);
    return {ok:true,json:async()=>({family:'weapon',version:'4.0.2',choices:[{name:'单手剑',level:0},{name:'匕首',level:0}],rows:[]})};
  };
  const first=form.listeners.submit(event);
  assert(button.disabled && level.disabled && context.comparePending);
  await form.listeners.submit(event);
  assert.equal(requests,1);
  await first;
  assert.equal(context.compareError,'');
  assert.equal(context.compareResultArgs.strength,14);
  assert.match(context.compareResultFields.strength,/共享角色/);
  assert.match(get('#compare-copy-text').textContent,/单手剑/);
  assert(!button.disabled && !level.disabled && !context.comparePending);
  assert(inactive.disabled);

  const stamp=context.calculationStamp;
  context.calculationStamp=()=>{throw new Error('测试来源读取失败');};
  await form.listeners.submit(event);
  assert.match(get('#compare-status').textContent,/测试来源读取失败/);
  assert.equal(requests,1);
  assert(!button.disabled && !level.disabled && !context.comparePending);
  assert(inactive.disabled);
  context.calculationStamp=stamp;
  level.id='compare-level-a';level.value='3';
  form.listeners.input({target:level});
  await form.listeners.submit(event);
  assert.equal(requests,2);
  assert.equal(context.compareResultArgs.level_a,3);
  assert.equal(context.compareError,'');
}
await (async()=>{
  await verifySharedCharacterSubmit();
  const h=harness();
  h.context.plan={id:'1'.repeat(32),kind:'equipment',name:'旧方案',note:'原备注',rules_version:'3.0.0',origin:{mode:'save',slot:2,fields:{level_a:'原等级来源'}},
    params:{strength:14,id_a:'items.weapon.melee.retiredsword',id_b:'items.weapon.melee.sword',level_a:3,level_b:2,tier_a:3,tier_b:3,mastery_a:'0',mastery_b:'0',augment_a:'SPEED',augment_b:'NONE'}};
  const original=JSON.stringify(h.context.plan);
  assert.equal(await h.context.openEquipmentPlan(h.context.plan,null,true,'原装备身份不支持'),true);
  assert.match(h.get('#compare-original-plan').textContent,/旧方案.*3\.0\.0/);
  assert.match(h.get('#compare-original-plan').textContent,/原备注/);
  assert.match(h.get('#compare-original-plan').textContent,/原等级来源/);
  assert.equal(h.get('#compare-level-a').value,'3');assert.equal(h.get('#compare-augment-a').value,'SPEED');
  assert(h.context.compareItems[Number(h.context.$('#compare-a').value)].unavailable);
  assert.throws(()=>h.context.readComparisonArgs(),/替换装备/);
  assert.equal(h.get('#compare-combat-enabled').checked,false); // Legacy plans stay on their original model.
  h.get('#compare-a').value=String(h.context.compareItems.findIndex(item=>item.key==='items.weapon.melee.dagger'));
  h.get('#compare-a').listeners.change();h.get('#compare-level-a').value='4';
  assert.equal(h.context.readComparisonArgs().id_a,'items.weapon.melee.dagger');
  { h.context.compareResultArgs=h.context.canonicalComparisonParams(h.context.readComparisonArgs());h.context.compareDirty=false;h.context.compareError=""; };
  h.get('#compare-save').listeners.click();assert.equal(h.context.saveArgs[1],null);assert.equal(h.context.saveArgs[2],'旧方案 · 修正版');
  assert.equal(h.context.saveArgs[0].note,'原备注');assert.equal(JSON.stringify(h.context.plan),original);
  h.get('#compare-combat-enabled').checked=true;h.get('#compare-target-enabled').checked=true;
  h.get('#compare-target-name').value='首领前';h.get('#compare-target-base_accuracy').value='17';h.get('#compare-target-evasion').value='';h.get('#compare-target-dr_min').value='2';h.get('#compare-target-dr_max').value='';
  const first=h.context.canonicalComparisonParams(h.context.readComparisonArgs());assert.equal(first.combat_model,'ordinary-v1');
  assert.equal(first.target_context.evasion,null);assert.equal(first.target_context.dr_max,null);assert.equal(first.target_context.base_accuracy,17);
  h.get('#compare-target-name').value='另一目标';const second=h.context.canonicalComparisonParams(h.context.readComparisonArgs());
  assert.equal(first.target_context.name,'首领前');assert.equal(second.target_context.name,'另一目标');
  // Raw import undo carries both target fields and the repair-only save guard.
  { h.context.rememberComparisonImport();h.context.compareRepairOriginal=null; };
  h.get('#compare-undo-import').listeners.click();assert.equal(h.context.compareRepairOriginal.id,h.context.plan.id);
  let release;h.context.waiting=new Promise(resolve=>{release=resolve;});h.context.initializeEquipmentComparison=()=>h.context.waiting;
  const opening=h.context.openEquipmentPlan(h.context.plan,null,true,'原装备身份不支持');
  h.get('#compare-level-a').value='19';h.context.compareEditGeneration++;release(true);
  assert.equal(await opening,false);assert.equal(h.get('#compare-level-a').value,'19');
  const revealed=harness();
  revealed.context.state={started:1,active_slot:1,data:{hero:{strength:10},items:[{key:'items.rings.ringofmight',name:'根骨之戒 +3',location:'背包',level:3,known:false,revealed:true,game_level_known:false,available:true,cursed:false}]}};
  revealed.context.catalog=[{id:'items.rings.ringofmight',name:'根骨之戒'}];
  { revealed.context.compareCatalog=revealed.context.catalog;revealed.context.$('#compare-kind').value='ring';revealed.context.renderEquipmentComparison(); };
  assert(revealed.context.compareItems[0].owned);
  assert.equal(Number(revealed.get('#compare-level-a').value),3);
  assert.match(revealed.get('#compare-origin-a').textContent,/主动揭示/);
  assert.match(revealed.get('#compare-a').innerHTML,/主动揭示/);
  assert.equal(revealed.context.state.data.items[0].known,false);
  revealed.context.state.data.items[0].revealed=false;
  { revealed.context.compareSignature='';revealed.context.renderEquipmentComparison(); };
  assert.equal(revealed.context.compareItems.some(item=>item.owned),false);

  const calls=[],metadata=[];
  const detail=createFixture(createPanel, {hydrateReference(){},$:revealed.get,showDetail:(name,description,location,meta)=>{revealed.get('#detail-dialog .game-description').open=true;metadata.push(meta);},showItemNote:()=>{},visibleCalculationContext:()=>({}),setDetailEntry:()=>{},currentSkillContext:()=>null,loadNumericalDetail:(...args)=>calls.push(args),showRelatedReferences:()=>{},lookupCalculationOptions:()=>({}),comparisonFamily:()=>null});

  assert.equal(typeof detail.showItemState,'function');

  const item={...revealed.context.state.data.items[0],revealed:true,details:[],level_applicable:true};
  detail.showItem(item,{stamp:null});
  assert.equal(calls.length,1);assert.equal(calls[0][1].level,3);assert.equal(calls[0][2],'revealed');
  assert.match(metadata[0],/已主动揭示/);assert.doesNotMatch(metadata[0],/保留未知身份/);
  assert.equal(revealed.get('#detail-dialog .game-description').open,false);
  assert.equal(revealed.get('#detail-item-state').hidden,false);assert.match(revealed.get('#detail-item-state').textContent,/已主动揭示/);
  detail.showItem({...item,revealed:false},{stamp:null});
  assert.equal(calls.length,1);assert.match(metadata[1],/保留未知身份/);
  assert.equal(revealed.get('#detail-item-state').hidden,true);assert.equal(revealed.get('#detail-item-state').textContent,'');
  // Exercise the production unfinished-draft loader with mixed manual/reference cells.
  const recovered=harness(),controls=[];
  const cell=(id,value,manual='',edited='')=>{const input=recovered.get('#'+id);input.id=id;input.value=value;input.dataset={manual,edited};controls.push(input);return {value,checked:false,manual,edited};};
  const form={'compare-kind':cell('compare-kind','weapon'),'compare-strength':cell('compare-strength','14')};
  for(const side of ['a','b'])for(const [key,value] of Object.entries({level:side==='a'?'+':'2',mastery:'0',augment:side==='a'?'SPEED':'DAMAGE',tier:'3',resin:'0',infusion:'1',hardened:'1'})){
    const manual=side==='a'&&['level','augment'].includes(key)?'true':'';
    form['compare-'+key+'-'+side]=cell('compare-'+key+'-'+side,value,manual,manual);
  }
  recovered.context.$$=selector=>selector.startsWith('#equipment-comparison input')?controls:[];
  const references=Object.fromEntries(['a','b'].map(side=>[side,{id:'items.weapon.melee.sword',name:'保存的单手剑 +2',effect_id:null,user_note:null}]));
  recovered.context.draftResponse={draft:{draft_kind:'web-session',draft:{format:2,schema:'denghuo-web-session',comparison:{form,choices:{a:references.a.id,b:references.b.id},references}}}};
  Object.assign(recovered.context,{unfinishedDraftRequest:0,draftRecoveryEditGeneration:0,webEditingFrozen:false,webDirtySummary:()=>[],post:async()=>recovered.context.draftResponse,
    planNameDrafts:new Map(),planNoteDrafts:new Map(),planMetaOriginals:new Map(),verifySettingsRecovery:async()=>{},applySettingsRecovery:()=>{},toast:()=>{},navigate:()=>{recovered.context.navigationSerial++;}});

  assert.equal(typeof recovered.context.loadUnfinishedDraft,'function');
  await recovered.context.loadUnfinishedDraft('a'.repeat(32),'b'.repeat(64));
  assert.equal(recovered.get('#draft-error').textContent,'');
  for(const [id,expected] of Object.entries(form)){
    assert.equal(recovered.get('#'+id).value,expected.value,id+' raw value');
    assert.equal(recovered.get('#'+id).dataset.manual,expected.manual,id+' manual origin');
    assert.equal(recovered.get('#'+id).dataset.edited,'true',id+' restored input is deliberately held');
  }
  assert.match(recovered.get('#compare-origin-a').textContent,/手填/);
  assert.match(recovered.get('#compare-origin-b').textContent,/保存的装备参考/);
  assert.doesNotMatch(recovered.get('#compare-origin-b').textContent,/存档的已知/);
  assert.equal(recovered.context.compareDirty,true);assert.equal(recovered.context.compareResultArgs,null);
  // A newer inventory rebuilds select options; it must not take ownership of restored inputs.
  for(const side of ['a','b']){
    const augment=recovered.get('#compare-augment-'+side);
    Object.defineProperty(augment,'innerHTML',{set(){this.value='NONE';},get(){return '';},configurable:true});
  }
  const newer={started:2,active_slot:2,data:{hero:{strength:19},items:[{key:'items.weapon.melee.sword',name:'新长剑 +7',location:'主武器',level:7,known:true,available:true,cursed:false}]}};
  for(const snapshot of [newer,{...newer,data:null},newer]){
    recovered.context.state=snapshot;recovered.context.renderEquipmentComparison();
    for(const [id,expected] of Object.entries(form)){
      assert.equal(String(recovered.get('#'+id).value),expected.value,id+' survives snapshot refresh');
      assert.equal(recovered.get('#'+id).dataset.manual,expected.manual,id+' retains provenance');
    }
    assert.equal(recovered.context.compareItems[Number(recovered.context.$('#compare-b').value)].reference,true);
  }
  // Explicitly choosing current equipment still replaces the held conditions.
  recovered.get('#compare-b').value=String(recovered.context.compareItems.findIndex(item=>item.owned));
  recovered.get('#compare-b').listeners.change();
  assert.equal(String(recovered.get('#compare-level-b').value),'7');
  assert.equal(recovered.get('#compare-augment-b').value,'NONE');
  assert.equal(recovered.get('#compare-strength').value,'14');
  assert.match(recovered.get('#compare-origin-b').textContent,/已带入已知/);
  { recovered.context.compareFixed=true;recovered.context.compareSavedPlan={params:{level_a:2},origin:{fields:{level_a:'旧方案等级'}}};recovered.context.$('#compare-level-a').value='2';recovered.context.refreshCompareChoiceOrigin('a'); };
  assert.match(recovered.get('#compare-origin-a').textContent,/手填/,'manual augmentation must not be hidden by an unchanged saved level');
  console.log('equipment context: shared character submit and retry, original placeholder, field/source retention, replacement, copy-only save, named/null target, undo and late-open guard passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
