export function characterOptionalInteger(value,label,min,max){
  const raw=String(value).trim();if(!raw)return null;
  if(!/^[+-]?\d{1,7}$/.test(raw)||Number(raw)<min||Number(raw)>max)throw new Error(`${label}需要 ${min}–${max} 的整数，未确认请留空。`);
  return Number(raw);
}

export function createCharacter(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    characterLatest: null,
    characterCatalog: [],
    characterResult: null,
    characterSavedPlan: null,
    characterSource: {mode:'example',snapshot_at:null,slot:null},
    characterStamp: null,
    characterDirty: false,
    characterUnsaved: false,
    characterRequest: 0,
    characterImportUndo: null,
    manualCharacterReference: null,
    manualCharacterUndo: null,
    compareCharacterReference: null,
    characterCatalogLoading: null,
    characterCatalogLoaded: false,
    characterCatalogError: '',
    characterClone: value=>value==null?null:JSON.parse(JSON.stringify(value)),
  };

  function blankCharacterScene(){return {format:2,base_strength:10,rings:[],strongman:0,adrenaline:0,magic_immune:false,enhanced_rings:false,spirit_form:false,spirit_ring:null,spirit_level:null,spirit_cursed:null};}

  function characterBoolean(value){if(value==='unknown')return null;if(value==='yes')return true;if(value==='no')return false;throw new Error('角色状态选项不正确');}

  function readCharacterScene(){
    const optional=(id,label,min,max)=>characterOptionalInteger(dom.$('#character-'+id).value,label,min,max);
    const params={format:2,base_strength:optional('base','基础力量',1,1000),strongman:optional('strongman','力大无穷天赋',0,3),adrenaline:optional('adrenaline','激素涌动力量',0,1000),
      enhanced_rings:characterBoolean(dom.$('#character-enhanced').value),
      magic_immune:characterBoolean(dom.$('#character-immune').value),spirit_form:characterBoolean(dom.$('#character-spirit').value),
      spirit_ring:dom.$('#character-spirit-ring').value==='unknown'?null:dom.$('#character-spirit-ring').value,
      spirit_level:optional('spirit-level','精神形态戒指等级',0,4),spirit_cursed:characterBoolean(dom.$('#character-spirit-curse').value),rings:[]};
    for(let index=0;index<2;index++){
      const identity=dom.$('#character-ring-'+index).value;if(identity==='absent')continue;
      if(index!==params.rings.length)throw new Error('先填写戒指条件1，再填写条件2；未装备时请选择无戒指。');
      params.rings.push({identity:identity==='unknown'?null:identity,
        level:optional('ring-level-'+index,'戒指等级',-100,100),cursed:characterBoolean(dom.$('#character-ring-curse-'+index).value)});
    }
    return params;
  }

  function fillCharacterScene(params){
    const boolean=value=>value===null?'unknown':value?'yes':'no';
    for(const [key,id] of [['base_strength','base'],['strongman','strongman'],['adrenaline','adrenaline'],['spirit_level','spirit-level']])dom.$('#character-'+id).value=params[key]??'';
    for(const [key,id] of [['magic_immune','immune'],['spirit_form','spirit'],['spirit_cursed','spirit-curse']])dom.$('#character-'+id).value=boolean(params[key]);
    dom.$('#character-enhanced').value=boolean(params.enhanced_rings??(params.format===1?false:null));
    ensureCharacterIdentity(dom.$('#character-spirit-ring'),params.spirit_ring);dom.$('#character-spirit-ring').value=params.spirit_ring??'unknown';
    for(let index=0;index<2;index++){
      const ring=params.rings[index],select=dom.$('#character-ring-'+index);ensureCharacterIdentity(select,ring?.identity);
      select.value=ring?(ring.identity??'unknown'):'absent';dom.$('#character-ring-level-'+index).value=ring?.level??'';dom.$('#character-ring-curse-'+index).value=boolean(ring?.cursed??null);
    }
  }

  function ensureCharacterIdentity(select,identity){
    if(identity&&!Array.from(select.options).some(option=>option.value===identity)){
      const option=env.document.createElement('option');option.value=identity;option.textContent=feature.characterCatalog.find(row=>row.id===identity)?.name||identity;select.append(option);
    }
  }

  async function readCharacterRings(){
    const result=await api.getJSON('/api/library?'+new env.URLSearchParams({q:'items.rings.ringof',category:'物品'}));
    return result.entries.filter(row=>/^items\.rings\.ringof[a-z]+$/.test(row.id));
  }

  function installCharacterRings(rows){
    feature.characterCatalog=rows;
    for(const select of [dom.$('#character-ring-0'),dom.$('#character-ring-1'),dom.$('#character-spirit-ring')]){
      const current=select.value;for(const row of rows)ensureCharacterIdentity(select,row.id);select.value=current;
    }
    feature.characterCatalogLoaded=true;
  }

  function loadCharacterCatalog(){
    if(feature.characterCatalogLoaded)return Promise.resolve(true);
    if(feature.characterCatalogLoading)return feature.characterCatalogLoading;
    feature.characterCatalogLoading=(async()=>{try{
      installCharacterRings(await readCharacterRings());
      if(feature.characterCatalogError&&dom.$('#character-error').textContent===feature.characterCatalogError)dom.inlineError(dom.$('#character-error'),'');
      feature.characterCatalogError='';return true;
    }catch(error){const previous=feature.characterCatalogError;feature.characterCatalogError='戒指资料暂时未读取，已有身份和草稿保留；可以重新刷新资料库。';
      if(!dom.$('#character-error').textContent||dom.$('#character-error').textContent===previous)dom.inlineError(dom.$('#character-error'),feature.characterCatalogError);return false;
    }finally{feature.characterCatalogLoading=null;}})();
    return feature.characterCatalogLoading;
  }

  function initializeCharacterScene(context){feature.characterLatest=context||null;loadCharacterCatalog();renderCharacterOrigin();}

  function characterContextLabel(source=feature.characterSource,stamp=feature.characterStamp){
    const prefix=source.mode==='save'?`槽位 ${source.slot??'—'} 已知快照`:source.mode==='manual'?'手填角色条件':'手填示例条件';
    return prefix+(source.snapshot_at?' · '+dom.fmtTime(source.snapshot_at):'')+(stamp&&(store.state?.stale||JSON.stringify(stamp)!==JSON.stringify(modules.rules.calculationStamp()))?' · 原快照已变化或过期，请核对':'')+'；固定参考';
  }

  function characterSummary(result){
    if(!result)return '尚未计算。';const strength=result.strength;
    if(!strength.usable)return strength.state==='pending'?'总力量待确认：'+strength.missing.join('、'):'总力量超出当前计算支持范围。';
    const values=strength.components;return `总力量 ${strength.effective} = 基础 ${values.base} + 根骨之戒 ${values.might_rings} + 力大无穷天赋 ${values.strongman} + 激素涌动 ${values.adrenaline}`;
  }

  function renderCharacterOrigin(){
    if(!dom.$('#character-status'))return;
    dom.$('#character-status').textContent=characterContextLabel()+(feature.characterSavedPlan?' · 方案「'+feature.characterSavedPlan.name+'」':'')+(feature.characterDirty?'；表单已修改，下方结果属于修改前条件。':'；条件保持固定，快照刷新不会覆盖。');
    dom.$('#character-use-current').disabled=!store.state?.data?.character_scene;
    dom.$('#character-save').disabled=!feature.characterResult||feature.characterDirty;
    for(const id of ['character-to-manual','character-to-comparison','character-to-numeric'])dom.$('#'+id).disabled=!feature.characterResult||feature.characterDirty||(id!=='character-to-manual'&&!feature.characterResult.strength.usable);
    dom.$('#character-to-numeric').disabled||=!modules.rules.numericalDetail?.result?.inputs?.some(field=>field.key==='strength');
    dom.$('#character-reload-saved').hidden=!feature.characterSavedPlan;
    dom.$('#character-undo').disabled=!feature.characterImportUndo;
    renderManualCharacterReference();feature.renderComparisonCharacterReference();
  }

  function renderCharacterResult(){
    const target=dom.$('#character-result');target.replaceChildren();
    const summary=env.document.createElement('p');summary.textContent=feature.characterSummary(feature.characterResult);summary.className=feature.characterResult&&!feature.characterResult.strength.usable?'rule-warning':'';target.append(summary);
    if(feature.characterResult){const note=env.document.createElement('p');note.className='muted';note.textContent=feature.characterResult.boundary+' 未确认的状态保留为待确认，不用0替代。';target.append(note);}
    renderCharacterOrigin();
  }

  function characterReference(){
    if(!feature.characterResult||feature.characterDirty)throw new Error('先按当前表单计算角色条件。');
    return {params:feature.characterClone(feature.characterResult.params),source:feature.characterClone(feature.characterSource),stamp:feature.characterClone(feature.characterStamp),saved:feature.characterClone(feature.characterSavedPlan),label:feature.characterSavedPlan?'共享方案「'+feature.characterSavedPlan.name+'」':'共享角色条件',signature:JSON.stringify(feature.characterResult.params)};
  }

  function characterDraftLabel(){return feature.characterUnsaved?'共享角色条件':'';}

  function captureCharacterDraft(){
    if(!feature.characterUnsaved)return null;
    return {format:1,form:modules.workspace.captureNamedForm('#character-form'),source:feature.characterClone(feature.characterSource),stamp:feature.characterClone(feature.characterStamp),undo:feature.characterImportUndo?{...feature.characterClone(feature.characterImportUndo),result:null,dirty:true,unsaved:true}:null,saved:feature.characterSavedPlan?{id:feature.characterSavedPlan.id,record_revision:feature.characterSavedPlan.record_revision,name:feature.characterSavedPlan.name,note:feature.characterSavedPlan.note||'',origin:feature.characterSavedPlan.origin}:null};
  }

  function showCharacterEditor(){
    dom.$('#character-disclosure').open=true;
    dom.$('#character-editor').scrollIntoView({block:'start'});
    dom.$('#character-base').focus();
  }

  async function prepareCharacterDraft(raw,checkRecovery=()=>{}){
    if(!raw||raw.format!==1)throw new Error('角色条件草稿格式不正确');
    const serial=feature.characterRequest,rings=feature.characterCatalogLoaded?feature.characterCatalog:await readCharacterRings();checkRecovery();
    if(serial!==feature.characterRequest)throw new Error('载入期间角色条件已修改；当前输入和原副本都保留。');
    let saved=null;
    if(raw.saved){if(!/^[a-f0-9]{32}$/.test(raw.saved.id)||raw.saved.record_revision&&!/^[a-f0-9]{64}$/.test(raw.saved.record_revision))throw new Error('角色条件关联版本不正确');
      try{const latest=(await api.getJSON('/api/workspace/plan?'+new env.URLSearchParams({id:raw.saved.id}))).plan;if(latest.kind==='character')saved={...latest,...raw.saved,record_revision:raw.saved.record_revision||''};}catch(error){if(![400,404].includes(error.status))throw error;}
    }
    checkRecovery();if(serial!==feature.characterRequest)throw new Error('载入期间角色条件已修改；当前输入和原副本都保留。');
    const options=Object.fromEntries(['character-ring-0','character-ring-1','character-spirit-ring'].map(key=>[key,rings.map(row=>row.id)]));
    const applyForm=modules.workspace.prepareNamedForm('#character-form',raw.form,options);
    return ()=>{
      installCharacterRings(rings);applyForm();feature.characterRequest++;feature.characterSource=raw.source||{mode:'manual',snapshot_at:null,slot:null};feature.characterStamp=raw.stamp||null;feature.characterSavedPlan=saved;
      feature.characterImportUndo=raw.undo||null;feature.characterResult=null;feature.characterDirty=true;feature.characterUnsaved=true;renderCharacterResult();dom.$('#character-disclosure').open=true;
    };
  }

  async function restoreCharacterDraft(raw,checkRecovery=()=>{}){
    const apply=await prepareCharacterDraft(raw,checkRecovery);checkRecovery();apply();
  }

  async function openCharacterPlan(plan,result,rulesChanged){
    const serial=++feature.characterRequest,nav=store.navigationSerial;await loadCharacterCatalog();
    if(serial!==feature.characterRequest||nav!==store.navigationSerial){if(nav===store.navigationSerial)dom.inlineError(dom.$('#character-error'),'读取期间角色条件已有新编辑；当前输入仍保留，请核对后重新打开方案。');return false;}
    fillCharacterScene(plan.params);feature.characterSavedPlan=plan;feature.characterSource=modules.workspace.cleanStoredOrigin(plan.origin);feature.characterStamp=null;
    feature.characterResult=result;feature.characterDirty=false;feature.characterUnsaved=false;feature.characterImportUndo=null;renderCharacterResult();
    dom.inlineError(dom.$('#character-error'),rulesChanged?'规则版本已有变化；当前资料按保存条件重新计算，请核对。':'');
    modules.app.navigate('workspace');showCharacterEditor();return true;
  }

  function characterPlanSaved(plan,payload){
    if(feature.characterSavedPlan&&feature.characterSavedPlan.id!==plan.id&&feature.characterSavedPlan.id!==modules.workspace.planDraft?.existing?.id)return;
    feature.characterSavedPlan=plan;feature.characterUnsaved=feature.characterDirty||JSON.stringify(feature.characterResult?.params)!==JSON.stringify(payload.params);renderCharacterOrigin();
  }

  function rememberCharacterImport(){feature.characterImportUndo={form:modules.workspace.captureNamedForm('#character-form'),result:feature.characterClone(feature.characterResult),saved:feature.characterClone(feature.characterSavedPlan),source:feature.characterClone(feature.characterSource),stamp:feature.characterClone(feature.characterStamp),dirty:feature.characterDirty,unsaved:feature.characterUnsaved};}

  function renderManualCharacterReference(){
    const target=dom.$('#manual-character-status');if(!target)return;
    target.textContent=feature.manualCharacterReference?`${feature.manualCharacterReference.label} · ${characterContextLabel(feature.manualCharacterReference.source,feature.manualCharacterReference.stamp)}。基础力量单独填写，提交时重新计算总力量，不重复相加。`:'尚未带入共享角色条件；基础力量只作基础参考。';
    dom.$('#manual-character-clear').hidden=!feature.manualCharacterReference;dom.$('#manual-character-undo').hidden=!feature.manualCharacterUndo;
  }

  function setManualCharacterReference(reference){feature.manualCharacterReference=feature.characterClone(reference);renderManualCharacterReference();}

  function editAttachedCharacter(reference,baseRaw){
    if(reference){rememberCharacterImport();feature.characterRequest++;fillCharacterScene(reference.params);
      feature.characterSource=feature.characterClone(reference.source)||{mode:'manual',snapshot_at:null,slot:null};feature.characterStamp=feature.characterClone(reference.stamp);feature.characterSavedPlan=feature.characterClone(reference.saved);feature.characterResult=null;feature.characterDirty=true;feature.characterUnsaved=true;
      if(baseRaw!==undefined){dom.$('#character-base').value=baseRaw;if(baseRaw!==String(reference.params.base_strength))feature.characterSource.mode='manual';}
      renderCharacterResult();
    }
    modules.app.navigate('workspace');showCharacterEditor();
  }

  function currentCharacterStrength(){const value=store.state?.data?.character_scene?.strength;return value?.usable?value.effective:store.state?.data?.hero?.strength??10;}

  function currentCharacterStrengthLabel(){const value=store.state?.data?.character_scene?.strength;return value?.usable?'角色条件已知总力量':value?.state==='pending'?'基础力量参考；总力量待确认：'+value.missing.join('、'):'基础力量参考；额外条件未确认';}

  function renderComparisonCharacterReference(){
    const target=dom.$('#compare-character-status');if(!target)return;
    target.textContent=feature.compareCharacterReference?`${feature.compareCharacterReference.label} · ${characterContextLabel(feature.compareCharacterReference.source,feature.compareCharacterReference.stamp)}。戒指比较按选定条件替换；其余比较共用角色力量。`:'独立有效力量输入。可从「收藏与方案」带入共享角色条件。';
    dom.$('#compare-character-clear').hidden=!feature.compareCharacterReference;dom.$('#compare-scene-slot-label').hidden=!feature.compareCharacterReference||dom.$('#compare-kind').value!=='ring';
    dom.$('#compare-strength').readOnly=!!feature.compareCharacterReference;
    if(feature.compareCharacterReference&&dom.$('#compare-kind').value==='ring'){
      const slot=Number(dom.$('#compare-scene-slot').value),other=feature.compareCharacterReference.params.rings.find((ring,index)=>index!==slot);
      for(const side of ['a','b']){
        const identity=modules.compare.compareItems[Number(dom.$('#compare-'+side).value)]?.key,pair=!!other&&!!identity&&other.identity===identity;
        dom.$('#compare-pair-'+side).checked=!!pair;dom.$('#compare-pair-'+side).disabled=true;
        dom.$('#compare-pair-level-'+side).value=pair?(other.level??''):'0';dom.$('#compare-pair-level-'+side).disabled=true;
        dom.$('#compare-pair-curse-'+side).value=pair?(other.cursed===null?'unknown':other.cursed?'1':'0'):'0';dom.$('#compare-pair-curse-'+side).disabled=true;
      }
    }else for(const side of ['a','b'])dom.$('#compare-pair-'+side).disabled=modules.compare.comparePending;
  }

  function followComparisonCharacter(){
    const scene=store.state?.data?.character_scene;if(!scene){feature.compareCharacterReference=null;feature.renderComparisonCharacterReference();return;}
    feature.compareCharacterReference={params:feature.characterClone(scene.params),source:modules.workspace.planSource(),stamp:modules.rules.calculationStamp(),label:'当前角色公开条件',signature:JSON.stringify(scene.params)};feature.renderComparisonCharacterReference();
  }

  function numericCharacterLabel(reference){return (reference.label+' · '+characterContextLabel(reference.source,reference.stamp)).slice(0,120);}

  function applyCharacterToNumeric(){
    const detail=modules.rules.numericalDetail;if(!detail?.result?.inputs?.some(input=>input.key==='strength'))throw new Error('先打开一个含力量参数的数值试算，再带入共享条件。');
    const reference=feature.characterReference();if(!feature.characterResult.strength.usable)throw new Error('总力量尚未确认。');
    const key=detail.savedPlan?'plan:'+detail.savedPlan.id:detail.identity;
    const oldDetail=feature.characterClone({...detail,importUndo:null});
    detail.importUndo={detail:oldDetail,raw:Object.fromEntries(dom.$$('[data-value-key]').map(input=>[input.dataset.valueKey,input.value])),formDraft:modules.rules.numericalFormDrafts.has(key)?{...modules.rules.numericalFormDrafts.get(key)}:null,draft:modules.rules.numericalDrafts.has(key)?{...modules.rules.numericalDrafts.get(key)}:null,calculated:modules.rules.numericalCalculated.get(key)||null};
    const input=dom.$('[data-value-key="strength"]');input.value=String(feature.characterResult.strength.effective);input.setCustomValidity?.('');
    detail.origins.strength=feature.numericCharacterLabel(reference);detail.characterReference=reference;detail.dirty=true;detail.sessionUnsaved=true;
    modules.rules.numericalFormDrafts.set(key,Object.fromEntries(dom.$$('[data-value-key]').map(input=>[input.dataset.valueKey,input.value])));
    dom.$('[data-origin-key="strength"]').textContent=detail.origins.strength;modules.rules.refreshNumericalOrigin();
    if(!dom.$('#values-undo-import')){const button=env.document.createElement('button');button.id='values-undo-import';button.className='secondary';button.type='button';button.textContent='撤回本次带入';button.addEventListener('click',()=>restoreCharacterNumericImport());dom.$('#value-calculator .backup-actions').append(button);}
    if(!dom.$('#detail-dialog').open)dom.$('#detail-dialog').showModal();dom.toast('共享总力量已带入；其他原始参数保留，点击重新计算后使用。');
  }

  function restoreCharacterNumericImport(){
    const detail=modules.rules.numericalDetail,old=detail?.importUndo;if(!old)return;
    const key=detail.savedPlan?'plan:'+detail.savedPlan.id:detail.identity;
    modules.rules.numericalDetail={...old.detail,importUndo:null};
    for(const [store,value] of [[modules.rules.numericalFormDrafts,old.formDraft],[modules.rules.numericalDrafts,old.draft],[modules.rules.numericalCalculated,old.calculated]]){if(value===null)store.delete(key);else store.set(key,value);}
    for(const input of dom.$$('[data-value-key]'))if(input.dataset.valueKey in old.raw)input.value=old.raw[input.dataset.valueKey];
    for(const cell of dom.$$('[data-origin-key]'))cell.textContent=modules.rules.numericalDetail.origins[cell.dataset.originKey]||'手填参考';
    dom.$('#values-undo-import')?.remove();modules.rules.refreshNumericalOrigin();
  }

  function initCharacterTransfers() {
    dom.$('#character-to-comparison').addEventListener('click',()=>{try{const reference=feature.characterReference();modules.compare.compareEditGeneration++;modules.compare.rememberComparisonImport();feature.compareCharacterReference=reference;dom.$('#compare-strength').value=String(feature.characterResult.strength.effective);dom.$('#compare-strength').dataset.edited='true';modules.compare.compareFixed=true;modules.compare.compareDirty=true;modules.compare.compareSessionUnsaved=true;modules.compare.compareError='';modules.app.navigate('inventory');dom.$('.comparison-panel').open=true;feature.renderComparisonCharacterReference();modules.compare.refreshComparisonOrigin();dom.$('#compare-submit').focus();}catch(error){dom.inlineError(dom.$('#character-error'),error.message);}});
    dom.$('#compare-character-clear').addEventListener('click',()=>{modules.compare.compareEditGeneration++;modules.compare.rememberComparisonImport();feature.compareCharacterReference=null;dom.$('#compare-strength').dataset.edited='true';modules.compare.compareDirty=true;modules.compare.compareSessionUnsaved=true;feature.renderComparisonCharacterReference();modules.compare.refreshComparisonOrigin();dom.$('#compare-strength').focus();});
  }

  function initCharacter() {
    dom.$('#workspace-character-open').addEventListener('click',showCharacterEditor);
    dom.$('#character-back-to-plans').addEventListener('click',()=>{
      dom.$('#character-disclosure').open=false;
      dom.$('#workspace-plans').scrollIntoView({block:'start'});
      if(modules.workspace.workspaceDetailReturn)modules.workspace.returnWorkspaceDetailFocus();
      else dom.$('#workspace-search').focus({preventScroll:true});
    });
    dom.$('#character-form').addEventListener('input',()=>{feature.characterRequest++;feature.characterDirty=true;feature.characterUnsaved=true;feature.characterSource={...feature.characterSource,mode:'manual'};renderCharacterOrigin();});
    dom.$('#character-form').addEventListener('submit',async event=>{
      event.preventDefault();const serial=++feature.characterRequest;let params;
      try{params=readCharacterScene();dom.inlineError(dom.$('#character-error'),'');const result=await api.post('/api/workspace',{action:'character-calculate',params});if(serial!==feature.characterRequest)return;
        feature.characterResult=result;feature.characterDirty=false;feature.characterUnsaved=true;renderCharacterResult();
      }catch(error){if(serial===feature.characterRequest)dom.inlineError(dom.$('#character-error'),error.message);}
    });
    dom.$('#character-use-current').addEventListener('click',()=>{
      const scene=store.state?.data?.character_scene;if(!scene)return;rememberCharacterImport();feature.characterRequest++;fillCharacterScene(scene.params);
      feature.characterSource=modules.workspace.planSource();feature.characterStamp=modules.rules.calculationStamp();feature.characterResult=feature.characterClone(scene);feature.characterSavedPlan=null;feature.characterDirty=false;feature.characterUnsaved=true;renderCharacterResult();
    });
    dom.$('#character-new').addEventListener('click',()=>{rememberCharacterImport();feature.characterRequest++;fillCharacterScene(blankCharacterScene());feature.characterResult=null;feature.characterSource={mode:'example',snapshot_at:null,slot:null};feature.characterStamp=null;feature.characterSavedPlan=null;feature.characterDirty=true;feature.characterUnsaved=true;renderCharacterResult();dom.$('#character-base').focus();});
    dom.$('#character-undo').addEventListener('click',()=>{const old=feature.characterImportUndo;if(!old)return;feature.characterRequest++;modules.workspace.restoreNamedForm('#character-form',old.form);feature.characterResult=old.result;feature.characterSavedPlan=old.saved;feature.characterSource=old.source;feature.characterStamp=old.stamp;feature.characterDirty=old.dirty;feature.characterUnsaved=old.unsaved;feature.characterImportUndo=null;renderCharacterResult();});
    dom.$('#character-save').addEventListener('click',()=>{if(!feature.characterResult||feature.characterDirty)return;modules.workspace.openPlanSave({kind:'character',entry:null,params:feature.characterResult.params,source:feature.characterSource},feature.characterSavedPlan,'角色力量条件');});
    dom.$('#character-reload-saved').addEventListener('click',()=>{if(feature.characterSavedPlan)modules.workspace.confirmReloadSavedPlan(feature.characterSavedPlan.id);});
    dom.$('#character-to-manual').addEventListener('click',()=>{try{const reference=feature.characterReference();feature.manualCharacterUndo={reference:feature.characterClone(feature.manualCharacterReference),base:dom.$('#manual-form').elements.namedItem('strength').value};setManualCharacterReference(reference);dom.$('#manual-form').elements.namedItem('strength').value=String(reference.params.base_strength??'');modules.workspace.manualUnsaved=true;modules.app.manualFormGeneration++;modules.app.navigate('manual');dom.$('#manual-character-status').scrollIntoView({block:'center'});}catch(error){dom.inlineError(dom.$('#character-error'),error.message);}});
    dom.$('#manual-character-open').addEventListener('click',()=>editAttachedCharacter(feature.manualCharacterReference,dom.$('#manual-form').elements.namedItem('strength').value));
    dom.$('#manual-character-clear').addEventListener('click',()=>{feature.manualCharacterUndo={reference:feature.characterClone(feature.manualCharacterReference),base:dom.$('#manual-form').elements.namedItem('strength').value};setManualCharacterReference(null);modules.workspace.manualUnsaved=true;modules.app.manualFormGeneration++;});
    dom.$('#manual-character-undo').addEventListener('click',()=>{const old=feature.manualCharacterUndo;if(!old)return;feature.manualCharacterReference=old.reference;dom.$('#manual-form').elements.namedItem('strength').value=old.base;feature.manualCharacterUndo=null;modules.workspace.manualUnsaved=true;modules.app.manualFormGeneration++;renderManualCharacterReference();});
    initCharacterTransfers();
    dom.$('#compare-character-open').addEventListener('click',()=>editAttachedCharacter(feature.compareCharacterReference));
    dom.$('#character-to-numeric').addEventListener('click',()=>{try{applyCharacterToNumeric();}catch(error){dom.inlineError(dom.$('#character-error'),error.message);}});
    fillCharacterScene(blankCharacterScene());
    renderCharacterResult();
  }

  return Object.assign(feature, {
    initCharacterTransfers, loadCharacterCatalog, initializeCharacterScene, characterSummary,
    renderCharacterOrigin, characterReference, characterDraftLabel, captureCharacterDraft,
    prepareCharacterDraft, restoreCharacterDraft, openCharacterPlan, characterPlanSaved,
    setManualCharacterReference, currentCharacterStrength, currentCharacterStrengthLabel,
    renderComparisonCharacterReference, followComparisonCharacter, numericCharacterLabel,
    applyCharacterToNumeric, initCharacter,
  });
}
