import { checkAlchemyPlanMetadata } from './alchemy.js';
import { checkedBackupDestinationDraft } from './backup-destination.js';
import { sameNumericalParams, numericalSaveSignature } from './rules.js';
import { escapeHTML } from './core/dom.js';

export function filterWorkspacePlans(plans,query='',kind='all',sort='updated'){
  query=query.trim().toLocaleLowerCase();
  const byName=(a,b)=>a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id);
  return plans.filter(plan=>(!query||(plan.name+'\n'+(plan.note||'')).toLocaleLowerCase().includes(query))&&(kind==='all'||plan.kind===kind)).sort((a,b)=>sort==='name'?byName(a,b):b.updated-a.updated||byName(a,b));
}

export function createWorkspace(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    workspaceState: null,
    workspaceRequest: 0,
    workspaceSeenRevision: null,
    planRequest: 0,
    planDialogSerial: 0,
    planDraft: null,
    workspaceConfirmation: null,
    workspaceConfirmSerial: 0,
    manualSavedPlan: null,
    workspaceSeenContext: '',
    decisionRequest: 0,
    decisionSignature: '',
    decisionState: null,
    planLabels: {numeric:'数值计算',equipment:'装备比较',manual:'手动局势草稿',alchemy:'炼金规划',character:'共享角色条件'},
    planNameDrafts: new Map(),
    planNoteDrafts: new Map(),
    planMetaOriginals: new Map(),
    workspaceDetailReturn: null,
    manualUnsaved: false,
    manualAppliedRaw: null,
    webSurfaceId: null,
    webDraftRevision: 0,
    webDraftFingerprint: '',
    webExitState: null,
    webExitBusy: false,
    webExitRequesting: false,
    webExitHandling: false,
    webEditingFrozen: false,
    webExitCompletionWatch: null,
    webDraftReceipt: null,
    webReportQueued: false,
    webInputVersion: 0,
    webExitGeneration: 0,
    webExitDecision: null,
    webFrozenControls: new Map(),
    settingsRecoveryChoice: null,
    settingsRecoveryLabels: {'save-root':'存档目录','settings-slot':'槽位','source-mode':'局势来源','startup-surface':'启动入口','always-top':'管理窗口置顶',reveal:'显示未鉴定物品的真实身份和数值（剧透模式）','stop-at':'结束时间','play-enabled':'启用游玩显示','play-alerts':'新风险提醒','play-anchor':'显示角落','play-offset_x':'横向边距','play-offset_y':'纵向边距','play-font_scale':'字号倍率','play-opacity':'背景不透明度','play-notice_seconds':'短提醒时长'},
    exitDraftListRequest: 0,
    unfinishedDraftRequest: 0,
    draftRecoveryEditGeneration: 0,
  };

  function planDraftKey(draft){
    return draft.existing?.id??draft.key;
  }

  function planSource(stamp=modules.rules.calculationStamp()){
    return {mode:stamp?.mode||'example',snapshot_at:stamp?.modified||null,slot:stamp?.slot??null};
  }

  function originLabel(origin){
    if(!origin||origin.mode==='example')return '过去来源：示例或手填参数';
    return `过去来源：${origin.mode==='manual'?'手动局势':`槽位 ${origin.slot??'—'} 的快照`}${origin.snapshot_at?' · '+dom.fmtTime(origin.snapshot_at):''}；固定参考，不绑定当前角色`;
  }

  async function loadWorkspace(){
    const seq=++feature.workspaceRequest,context=workspaceContextKey();
    try{const result=await api.getJSON('/api/workspace');if(seq!==feature.workspaceRequest)return;feature.workspaceState=result;feature.workspaceSeenRevision=result.revision;feature.workspaceSeenContext=context;renderWorkspace();}
    catch(error){if(seq!==feature.workspaceRequest)return;dom.inlineError(dom.$('#workspace-error'),error.message);dom.inlineError(dom.$('#library-home-error'),error.message);}
  }

  function workspaceContextKey(){return JSON.stringify([store.state?.started,store.state?.settings?.save_root,store.state?.revision,store.state?.modified,store.state?.settings?.mode,store.state?.active_slot,store.state?.error]);}

  function lookupCalculationOptions(context){
    const params=context.params||{},fieldOrigins={};
    const stamp=context.stamp,source=context.source;
    const sourceStamp=Array.isArray(stamp)&&stamp.length===6?{started:stamp[0],save_root:stamp[1],mode:stamp[2],slot:stamp[3],revision:stamp[4],modified:stamp[5]}:source?null:undefined;
    for(const key of ['dew_volume','vial','current_shield'])if(key in params)fieldOrigins[key]=sourceStamp===null?'参考来源未确认':(sourceStamp?.mode||modules.rules.calculationStamp()?.mode)==='manual'?'手动局势记录':'快照记录 · '+(key==='dew_volume'?'水袋露珠量':key==='current_shield'?'公开当前护盾':'凝血试管条件');
    for(const [key,label] of Object.entries(context.field_origins||{}))if(key in params)fieldOrigins[key]=(sourceStamp===null?'参考来源未确认':sourceStamp?.mode==='manual'?'手动局势记录':'快照记录')+' · '+label;
    return {fieldOrigins,sourceStamp,...(context.skill_state?{skillConditions:context.conditions,skillState:context.skill_state}:{})};
  }

  function referenceList(target,rows,empty){
    const signature=JSON.stringify([rows,empty]);if(target.dataset.references===signature)return;target.dataset.references=signature;
    const focused=target.contains(env.document.activeElement)?env.document.activeElement.dataset.referenceKey:null;
    const compact=target.id.startsWith('library-');
    target.replaceChildren();if(!rows?.length){target.innerHTML=`<p class="muted">${escapeHTML(empty)}</p>`;return;}
    for(const row of rows){
      if(row.available===false){
        const retained=env.document.createElement('div');retained.className='workspace-reference';retained.innerHTML=`<span><strong>${escapeHTML(row.id)}</strong><small>当前资料不可用 · 原收藏保留，占用 1 项收藏名额</small></span><button type="button" class="secondary">取消这项收藏</button>`;
        const remove=retained.querySelector('button');remove.addEventListener('click',async()=>{remove.disabled=true;try{await api.post('/api/workspace',{action:'favorite',entry:row.id,enabled:false});await feature.loadWorkspace();}catch(error){dom.inlineError(dom.$('#workspace-error'),error.message);dom.inlineError(dom.$('#library-home-error'),error.message);}finally{if(remove.isConnected)remove.disabled=false;}});target.append(retained);continue;
      }
      const identity=row.id||row.entry,name=row.name||identity,context=row.lookup_context||{};
      const button=env.document.createElement('button');button.type='button';button.className='workspace-reference'+(compact?' library-entry':'');button.dataset.referenceId=identity;button.dataset.referenceKey=JSON.stringify([identity,context.params,context.conditions]);
      const contextual=target.id==='library-current';
      const note=[row.numeric_status==='legacy'?'已从当前版本移除':null,...(contextual?[context.level_unknown?'等级未知':context.level_origin==='revealed'?'已主动揭示':null,context.mode==='manual'?'手填条件':null]:[])].filter(Boolean).join(' · ');
      button.innerHTML=compact?`${modules.references.referenceImageHTML(identity,name)}<span class="library-entry-text"><strong class="reference-name">${escapeHTML(name)}</strong>${row.display_hint?`<span class="library-entry-hint">${escapeHTML(row.display_hint)}</span>`:''}${note?`<span class="library-entry-note">${escapeHTML(note)}</span>`:''}</span>`:`<span><strong>${modules.references.referenceNameHTML(identity,name)}</strong><small>${escapeHTML(context.source_label||row.type_label||row.category||'资料参考')}${row.opened?' · '+escapeHTML(dom.fmtTime(row.opened)):''}</small>${context.conditions?`<small>${escapeHTML(Array.isArray(context.conditions)?context.conditions.join('；'):context.conditions)}</small>`:''}</span><span aria-hidden="true">→</span>`;
      const selected=modules.app.detailLibraryReturn;
      if(compact&&selected?.container===target.id&&selected.key===button.dataset.referenceKey&&dom.$('#detail-dialog')?.open)button.setAttribute('aria-current','true');
      button.addEventListener('click',()=>modules.app.showReference({...row,id:identity},store.state?.catalog_version,button));modules.references.bindReferencePreview(button,{...row,id:identity},{params:context.params||{}});target.append(button);
      if(focused&&button.dataset.referenceKey===focused)button.focus({preventScroll:true});
    }
  }

  function renderWorkspace(){
    const ws=feature.workspaceState;if(!ws)return;
    try{modules.alchemy.initializeAlchemy(ws.alchemy);}catch(error){dom.inlineError(dom.$('#alchemy-error'),'炼金表单暂时不可用：'+error.message);}
    try{modules.character.initializeCharacterScene(ws.character_scene);}catch(error){dom.inlineError(dom.$('#character-error'),'角色条件表单暂时不可用：'+error.message);}
    dom.inlineError(dom.$('#workspace-error'),ws.error||ws.recovery_warning||'');dom.inlineError(dom.$('#library-home-error'),ws.error||ws.recovery_warning||'');
    dom.$('#workspace-repair').hidden=ws.available!==false;
    dom.$('#workspace-repair').textContent=ws.primary_missing?'预览现有副本与恢复':'预览损坏记录与恢复';
    dom.$('#workspace-status').textContent=ws.available===false?(ws.primary_missing?'资料库主文件缺失；现有副本保留，收藏和方案写入暂停，资料查询仍可使用。':'资料查询仍可使用；收藏和方案写入暂停，原文件保留。'):`${ws.plans?.length||0} 个方案 · ${ws.favorite_ids?.length||0} 项收藏`;
    const emptyQuery=modules.app.libraryIsHome();
    dom.$('#library-home').hidden=!emptyQuery;dom.$('#library-results').hidden=emptyQuery;if(emptyQuery){dom.$('#library-more').hidden=true;dom.$('#library-results-label').textContent='';dom.$('#library-results-label').setAttribute('role','status');dom.$('#library-home-button').setAttribute('aria-pressed','true');dom.$('#library-browse-all').setAttribute('aria-pressed','false');}
    referenceList(dom.$('#workspace-favorites'),ws.favorites,'尚无收藏；在资料详情中点击收藏。');
    referenceList(dom.$('#workspace-recent'),ws.recent,'打开资料后会显示最近查看。');
    const seen=new Set(),unique=rows=>(rows||[]).filter(row=>{const id=row.id||row.entry;if(seen.has(id))return false;seen.add(id);return true;});
    const favorites=unique(ws.favorites),common=unique(ws.common),recent=unique(ws.recent);
    referenceList(dom.$('#library-favorites'),favorites,'尚无收藏。');dom.$('#library-favorites-section').hidden=!favorites.length;
    referenceList(dom.$('#library-common'),common,'可用上方分类浏览资料。');
    referenceList(dom.$('#library-recent'),recent,'尚无最近查看。');dom.$('#library-recent-section').hidden=!recent.length;
    const derived=new Set((ws.current||[]).flatMap(row=>row.related||[]).map(row=>JSON.stringify(row)));
    const current=(ws.current||[]).filter(row=>!derived.has(JSON.stringify(row)));
    referenceList(dom.$('#library-current'),current,'暂无已确认的随身资料。');
    dom.$('#library-current-count').textContent=current.length?`· ${current.length} 项`:'';
    const sources=[...new Set(current.map(row=>row.lookup_context?.source_label).filter(Boolean))];
    dom.$('#library-current-source').textContent=sources.length?sources.join('；')+'。未知身份与遗落物品未计入；逐项条件见详情。':'读取已知物品、状态与已学技能的条件，供当前局势参考。';
    renderPendingPlanNames();
    const plans=dom.$('#workspace-plans');plans.replaceChildren();
    const query=dom.$('#workspace-search').value.trim().toLocaleLowerCase(),kind=dom.$('#workspace-kind').value,sort=dom.$('#workspace-sort').value;
    const filtered=filterWorkspacePlans(ws.plans||[],query,kind,sort);
    dom.$('#workspace-results-status').textContent=`${filtered.length} / ${ws.plans?.length||0} 个方案`;
    if(ws.plans?.length&&!filtered.length)plans.innerHTML='<p class="muted">没有匹配的方案。可修改名称或类型条件，或重置筛选。</p>';
    if(!ws.plans?.length)plans.innerHTML='<p class="muted">还没有命名方案。计算之后保存，或先填写并保存局势草稿。</p>';
    for(const plan of filtered){const row=env.document.createElement('article');row.className='plan-row';row.dataset.planId=plan.id;row.innerHTML=`<div><span class="tiny-label">${escapeHTML(feature.planLabels[plan.kind])} · 规则 ${escapeHTML(plan.rules_version)}</span><h3>${escapeHTML(plan.name)}</h3><p class="muted">${escapeHTML(feature.originLabel(plan.origin))}</p><small>更新于 ${escapeHTML(dom.fmtTime(plan.updated))}</small>${plan.note?`<p class="user-note">用户用途 / 假设：${escapeHTML(plan.note)}</p>`:''}</div><div class="backup-actions"><button class="secondary" data-open>打开${plan.kind==='manual'?'草稿':'固定参考'}</button><button class="secondary" data-copy>另存副本</button><button class="danger-button" data-remove>删除方案</button></div>`;
      row.querySelector('[data-open]').addEventListener('click',()=>openPlan(plan.id,{trigger:true}));
      row.querySelector('[data-copy]').addEventListener('click',()=>feature.openPlanSave({kind:plan.kind,entry:plan.entry,params:plan.params,source:feature.cleanStoredOrigin(plan.origin),note:plan.note||''},null,plan.name+' 副本'));
      row.querySelector('[data-remove]').addEventListener('click',()=>openWorkspaceConfirmation({action:'remove',id:plan.id,expected_record_revision:plan.record_revision,confirmed:true},'删除命名方案',`确认删除「${plan.name}」？这只删除资料库中的方案，不修改游戏、已打开的参数或备份。`));plans.append(row);
    }
    renderDetailTools();
  }

  function cleanStoredOrigin(origin){return {mode:origin?.mode||'example',snapshot_at:origin?.snapshot_at??null,slot:origin?.slot??null,...(origin?.fields?{fields:{...origin.fields}}:{}),...(origin?.references?{references:JSON.parse(JSON.stringify(origin.references))}:{})};}

  function setDetailEntry(entry){modules.app.detailEntry=entry;renderDetailTools();api.post('/api/workspace',{action:'remember',entry}).then(()=>{if(store.view==='library'||store.view==='workspace')feature.loadWorkspace();}).catch(error=>{if(modules.app.detailEntry===entry)dom.inlineError(dom.$('#detail-workspace-error'),error.message);});}

  function renderDetailTools(){
    const target=dom.$('#detail-tools');if(!target||!modules.app.detailEntry)return;const entry=modules.app.detailEntry,favorite=feature.workspaceState?.favorite_ids?.includes(entry);
    const alchemy=modules.rules.numericalDetail?.identity===entry?modules.rules.numericalDetail.result?.alchemy_recipes||[]:[];
    let recipes=dom.$('#detail-alchemy');const newRecipeSurface=!recipes;
    if(!recipes){recipes=env.document.createElement('details');recipes.id='detail-alchemy';recipes.className='recipe-handoff';recipes.setAttribute('aria-label','配方炼金目标');dom.$('#detail-rules').append(recipes);}
    if(recipes.dataset.entry!==entry){recipes.open=false;recipes.dataset.entry=entry;}
    const recipeAnchor=dom.$('#detail-rules').querySelector('.numeric-editor')||dom.$('#detail-rules').querySelector('.numeric-full');if(recipeAnchor)recipeAnchor.before(recipes);
    const signature=JSON.stringify([entry,favorite,alchemy.map(r=>r.id)]);if(target.dataset.tools===signature&&target.childElementCount&&!newRecipeSurface)return;target.dataset.tools=signature;
    target.innerHTML=`<button class="secondary" id="detail-favorite" aria-pressed="${favorite}">${favorite?'★ 已收藏 · 点击取消':'☆ 收藏资料'}</button><button class="secondary" id="detail-save-numeric" type="button">命名保存计算</button><p id="detail-workspace-error" class="rule-warning" role="alert" hidden></p>`;
    dom.$('#detail-favorite').addEventListener('click',async()=>{const button=dom.$('#detail-favorite');button.disabled=true;try{await api.post('/api/workspace',{action:'favorite',entry,enabled:!favorite});await feature.loadWorkspace();}catch(error){if(modules.app.detailEntry===entry)dom.inlineError(dom.$('#detail-workspace-error'),error.message);}finally{if(button.isConnected)button.disabled=false;}});
    dom.$('#detail-save-numeric').addEventListener('click',()=>{
      const d=modules.rules.numericalDetail;if(!d?.inputs?.length||!d.result){dom.inlineError(dom.$('#detail-workspace-error'),'这个条目还没有可保存的计算条件；可以先收藏资料。');return;}
      if(d.pending||d.dirty){dom.inlineError(dom.$('#detail-workspace-error'),'请先完成重新计算，再保存此次结果的实际参数。');return;}
      feature.openPlanSave({kind:'numeric',entry:d.identity,params:actualNumericalParams(d),note:d.userNote??d.savedPlan?.note??'',source:{...(d.fixed?feature.cleanStoredOrigin(d.savedPlan?.origin):feature.planSource(d.source)),fields:Object.fromEntries(d.inputs.map(input=>[input.key,d.origins[input.key]||'示例 · 请核对']))}},d.savedPlan,dom.$('#detail-title').textContent);
    });
    if(recipes){recipes.replaceChildren();recipes.hidden=!alchemy.length;
      if(alchemy.length){const label=env.document.createElement('summary');label.textContent='炼金配方 · '+alchemy.length;recipes.append(label);}
      for(const recipe of alchemy){const button=env.document.createElement('button');button.className='secondary';button.type='button';button.textContent='添加目标：'+recipe.name;button.addEventListener('click',async()=>{button.disabled=true;try{await modules.alchemy.loadAlchemy();if(modules.app.detailEntry!==entry)return;modules.alchemy.addAlchemyTarget(recipe.id);dom.$('#detail-dialog').close();modules.app.navigate('alchemy');dom.$('#alchemy-targets')?.focus();}catch(error){if(modules.app.detailEntry===entry){const message=env.document.createElement('p');message.className='rule-warning';message.setAttribute('role','alert');message.textContent=error.message;recipes.append(message);}}finally{if(button.isConnected)button.disabled=false;}});recipes.append(button);}
    }
  }

  function actualNumericalParams(detail){return Object.fromEntries(detail.inputs.map(input=>[input.key,input.value]));}

  function manualSaveSignature(params=manualPayload()){
    const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;
    return JSON.stringify(ordered({raw:captureNamedForm('#manual-form'),params}));
  }

  function openPlanSave(payload,existing=null,name='',owner=null,resumeKey=null){
    feature.planDialogSerial++;
    const key=existing?.id??resumeKey??(modules.app.panelClient+':'+feature.planDialogSerial);
    // Adopt a pre-session-key draft only once, before creating another independent name.
    const legacy=payload.kind+':'+(payload.entry||'draft');
    if(!existing&&!resumeKey&&feature.planNameDrafts.has(legacy)){
      for(const cache of [feature.planNameDrafts,feature.planNoteDrafts,feature.planMetaOriginals]){
        if(cache.has(legacy)){cache.set(key,cache.get(legacy));cache.delete(legacy);}
      }
    }
    feature.planDraft={payload:JSON.parse(JSON.stringify(payload)),existing,key};
    if(owner==='manual'&&payload.kind==='manual'&&manualSaveSignature(payload.params)===manualSaveSignature()){
      feature.planDraft.manualSignature=manualSaveSignature();feature.planDraft.manualGeneration=modules.app.manualFormGeneration;
    }
    if(payload.kind==='numeric'&&modules.rules.numericalDetail?.identity===payload.entry&&sameNumericalParams(actualNumericalParams(modules.rules.numericalDetail),payload.params)){
      feature.planDraft.numericOwner=modules.rules.numericalDetail;feature.planDraft.numericSignature=numericalSaveSignature(modules.rules.numericalDetail);
    }
    dom.$('#plan-title').textContent=existing?'另存或明确更新方案':'命名保存方案';dom.$('#plan-name').value=feature.planNameDrafts.get(key)??existing?.name??name;
    const original=feature.planMetaOriginals.get(key)??{name:existing?.name??name,note:existing?.note??payload.note??''};
    if(!existing&&payload.kind!=='alchemy')original.payload=feature.planDraft.payload;
    feature.planMetaOriginals.set(key,original);
    dom.$('#plan-note').value=feature.planNoteDrafts.get(key)??existing?.note??payload.note??'';
    dom.$('#plan-description').textContent=`${feature.planLabels[payload.kind]}。${feature.originLabel(payload.source)}。保存只包含此次实际使用的参数。`;
    dom.$('#plan-reload').hidden=!existing;dom.$('#plan-update').hidden=!existing;dom.$('#plan-update').disabled=false;dom.$('#plan-submit').disabled=false;dom.$('#plan-submit').textContent=existing?'另存为新方案':'保存新方案';dom.inlineError(dom.$('#plan-error'),'');if(!dom.$('#plan-dialog').open)dom.$('#plan-dialog').showModal();dom.$('#plan-name').focus();
  }

  function renderPendingPlanNames(){
    const target=dom.$('#workspace-naming-drafts');target.replaceChildren();
    for(const [key,name] of feature.planNameDrafts){
      const original=feature.planMetaOriginals.get(key),note=feature.planNoteDrafts.get(key)??'';
      if(!original?.payload||name===original.name&&note===original.note)continue;
      const button=env.document.createElement('button');button.className='secondary';
      button.textContent='继续命名 · '+(name||original.name||feature.planLabels[original.payload.kind]);
      button.addEventListener('click',()=>feature.openPlanSave(original.payload,null,original.name,null,key));
      target.append(button);
    }
    target.hidden=!target.children.length;
  }

  async function savePlan(update=false){
    if(!feature.planDraft||!dom.$('#plan-form').reportValidity())return;const serial=feature.planDialogSerial,draft=feature.planDraft,name=dom.$('#plan-name').value,note=dom.$('#plan-note').value,comparisonGeneration=modules.compare.compareEditGeneration;
    const {kind,entry,params,source}=draft.payload;
    const payload={action:'save',kind,entry,params,source,name,note,...(update?{record_id:draft.existing.id,expected_record_revision:draft.existing.record_revision}:{})};
    dom.$('#plan-submit').disabled=true;dom.$('#plan-update').disabled=true;
    try{const result=await api.post('/api/workspace',payload);if(serial!==feature.planDialogSerial)return;
      const priorId=draft.existing?.id;
      if(draft.payload.kind==='numeric'&&draft.numericOwner&&modules.rules.numericalDetail===draft.numericOwner&&(!priorId||modules.rules.numericalDetail.savedPlan?.id===priorId))modules.rules.associateNumericalPlan(modules.rules.numericalDetail,result.plan,draft.payload.params,draft.numericSignature);
      if(draft.payload.kind==='equipment'&&(!priorId||modules.compare.compareSavedPlan?.id===priorId)&&comparisonGeneration===modules.compare.compareEditGeneration&&JSON.stringify(draft.payload.params)===JSON.stringify(modules.compare.compareResultArgs)){modules.compare.compareSavedPlan=result.plan;modules.compare.compareSessionUnsaved=modules.compare.compareDirty;modules.compare.updateComparisonSavedNote();}
      if(draft.payload.kind==='manual'&&draft.manualSignature&&draft.manualGeneration===modules.app.manualFormGeneration&&draft.manualSignature===manualSaveSignature()&&(!priorId||feature.manualSavedPlan?.id===priorId)){feature.manualSavedPlan=result.plan;feature.manualUnsaved=false;feature.manualAppliedRaw=captureNamedForm('#manual-form');}
      if(draft.payload.kind==='character')modules.character.characterPlanSaved(result.plan,draft.payload);
      if(draft.payload.kind==='alchemy')modules.alchemy.alchemyPlanSaved(result.plan,draft.payload);
      if(dom.$('#plan-name').value!==name||dom.$('#plan-note').value!==note){const oldKey=feature.planDraftKey(draft);draft.existing=result.plan;const newKey=feature.planDraftKey(draft);if(oldKey!==newKey){feature.planNameDrafts.delete(oldKey);feature.planNoteDrafts.delete(oldKey);feature.planMetaOriginals.delete(oldKey);}feature.planNameDrafts.set(newKey,dom.$('#plan-name').value);feature.planNoteDrafts.set(newKey,dom.$('#plan-note').value);feature.planMetaOriginals.set(newKey,{name:result.plan.name,note:result.plan.note||''});if(draft.payload.kind==='alchemy'){modules.alchemy.clearAlchemyPlanMetadata(oldKey);modules.alchemy.rememberAlchemyPlanMetadata(draft,dom.$('#plan-name').value,dom.$('#plan-note').value);}dom.$('#plan-update').hidden=false;dom.$('#plan-reload').hidden=false;dom.inlineError(dom.$('#plan-error'),'已保存提交时的内容；新修改的名称或备注仍是本地草稿。');await feature.loadWorkspace();return;}
      if(draft.payload.kind==='alchemy')modules.alchemy.clearAlchemyPlanMetadata(feature.planDraftKey(draft));
      feature.planNameDrafts.delete(feature.planDraftKey(draft));feature.planNoteDrafts.delete(feature.planDraftKey(draft));feature.planMetaOriginals.delete(feature.planDraftKey(draft));feature.planDraft=null;dom.$('#plan-dialog').close();dom.toast(update?'原方案已明确更新':'已保存独立方案');await feature.loadWorkspace();}
    catch(error){if(serial===feature.planDialogSerial)dom.inlineError(dom.$('#plan-error'),error.message);}
    finally{if(serial===feature.planDialogSerial){dom.$('#plan-submit').disabled=false;dom.$('#plan-update').disabled=false;}}
  }

  async function confirmReloadSavedPlan(id){
    openWorkspaceConfirmation({localReload:id},'重新读取最新已保存方案','确认放弃此方案的本地参数、计算结果和名称 / 备注草稿，读取最新已保存版本？尚未保存的内容不会写入资料库。');
  }

  function rememberWorkspaceDetailFocus(id){
    const rows=Array.from(dom.$('#workspace-plans').children),row=rows.find(el=>el.dataset.planId===id);
    feature.workspaceDetailReturn={id,index:Math.max(0,rows.indexOf(row)),action:'open'};
  }

  function returnWorkspaceDetailFocus(){
    const saved=feature.workspaceDetailReturn;if(!saved)return;feature.workspaceDetailReturn=null;
    env.window.requestAnimationFrame(()=>{if(env.document.querySelector('dialog[open]')||store.view!=='workspace')return;
      const rows=Array.from(dom.$('#workspace-plans').children),row=rows.find(el=>el.dataset.planId===saved.id)||rows[Math.min(saved.index,rows.length-1)];
      (row?.querySelector('[data-open]')||dom.$('#workspace-search')).focus({preventScroll:true});
    });
  }

  async function openPlan(id,preloaded=null,allowReplace=false){
    if(preloaded?.trigger){feature.rememberWorkspaceDetailFocus(id);preloaded=null;}
    else if(store.view==='workspace')feature.rememberWorkspaceDetailFocus(id);
    const seq=++feature.planRequest,nav=store.navigationSerial;
    try{
      const opened=preloaded||await api.getJSON('/api/workspace/plan?'+new env.URLSearchParams({id}));if(seq!==feature.planRequest||nav!==store.navigationSerial)return false;
      const plan=opened.plan;
      if(!allowReplace&&((plan.kind==='equipment'&&modules.compare.compareSessionUnsaved)||(plan.kind==='manual'&&feature.manualUnsaved)||(plan.kind==='character'&&modules.character.characterDraftLabel())||(plan.kind==='alchemy'&&modules.alchemy.alchemyDraftLabel()))){openWorkspaceConfirmation({localOpenPlan:{id,opened}},'保留当前草稿，再打开所选方案','当前对应表单有尚未保存的编辑。勾选并确认后，先保存全部未完成原始表单副本，再打开所选方案。取消则继续保留当前表单。副本可在「未完成的会话草稿」中找回，不会应用到游戏或设置。');return;}
      if(plan.kind!=='numeric'&&dom.$('#detail-dialog').open)dom.$('#detail-dialog').close();
      if(dom.$('#plan-dialog').open)dom.$('#plan-dialog').close();
      if(plan.kind==='numeric'){
        if(!opened.result){openUnavailableNumericPlan(plan,opened.calculation_error);return true;}
        modules.app.showDetail(plan.name,'这是按保存参数重新计算的固定参考。确认适用条件后，再决定是否带入最新角色状态。','保存的数值方案',feature.originLabel(plan.origin));feature.setDetailEntry(plan.entry);
        modules.app.showPlanNote(plan.note);
        await modules.rules.loadNumericalDetail(plan.entry,plan.params,'saved',{fixed:true,savedPlan:plan,result:opened.result,rulesChanged:opened.rules_changed});
      }else if(plan.kind==='equipment'){
        modules.app.navigate('inventory');if(await modules.compare.openEquipmentPlan(plan,opened.result,opened.rules_changed,opened.calculation_error)===false)return false;
      }else if(plan.kind==='character'){
        if(!opened.result){openUnavailableStoredPlan(plan,opened.calculation_error);return true;}
        if(await modules.character.openCharacterPlan(plan,opened.result,opened.rules_changed)===false)return false;
      }else if(plan.kind==='alchemy'){
        modules.app.navigate('alchemy');if(await modules.alchemy.openAlchemyPlan(plan,opened.result,opened.rules_changed,opened.calculation_error)===false)return false;
      }else if(plan.kind==='manual'){
        if(!opened.result){openUnavailableStoredPlan(plan,opened.calculation_error);return true;}
        fillManualDraft(plan.params);feature.manualSavedPlan=plan;feature.manualUnsaved=true;modules.app.navigate('manual');dom.$('#manual-draft-status').textContent=`已打开「${plan.name}」草稿。${feature.originLabel(plan.origin)}。还没有提交，不改变当前局势。${plan.note?' 用户用途 / 假设：'+plan.note:''}`;dom.$('#manual-form').querySelector('input,select')?.focus();
      }
    }catch(error){if(seq===feature.planRequest)dom.inlineError(dom.$('#workspace-error'),error.message);dom.$('#workspace-refresh').focus();}
  }

  function openUnavailableStoredPlan(plan,error){
    modules.app.showDetail(plan.name,'当前版本无法计算：'+(error||'此方案的条件已不受支持')+'。原参数、来源、规则版本与备注完整保留；可复制下列原记录，或从方案库导出。\n\n'+JSON.stringify(plan,null,2),'保存的'+feature.planLabels[plan.kind],feature.originLabel(plan.origin));
    const target=dom.$('#detail-rules'),label=env.document.createElement('label'),input=env.document.createElement('textarea'),button=env.document.createElement('button'),status=env.document.createElement('p');
    label.textContent='原参数 JSON · 可明确修改后另存；原方案保持保留';input.value=JSON.stringify(plan.params,null,2);input.setAttribute('aria-label','编辑旧方案参数 JSON');button.textContent='编辑参数并另存';button.type='button';status.setAttribute('role','alert');
    button.addEventListener('click',()=>{try{const params=JSON.parse(input.value);if(!params||typeof params!=='object'||Array.isArray(params))throw new Error('请填写参数对象');const source=feature.cleanStoredOrigin(plan.origin);source.fields=Object.fromEntries(Object.entries(source.fields||{}).filter(([key])=>key in params));feature.openPlanSave({kind:plan.kind,entry:plan.entry,params,source,note:plan.note||''},null,plan.name+' 副本');}catch(error){status.textContent='参数未读取：'+error.message+'；原记录和输入仍保留。';}});
    label.append(input);target.append(label,button,status);
  }

  function openUnavailableNumericPlan(plan,error){
    modules.app.showDetail(plan.name,'当前版本无法计算：'+(error||'此条目的计算条件已不受支持')+'。原参数、来源、规则版本与备注完整保留；可复制下列原记录，或从方案库导出。\n\n'+JSON.stringify(plan,null,2),'保存的数值方案',feature.originLabel(plan.origin));
    const target=dom.$('#detail-rules'),label=env.document.createElement('label'),input=env.document.createElement('textarea'),button=env.document.createElement('button'),status=env.document.createElement('p');
    label.textContent='原参数 JSON · 可明确修改后另存；原方案保持保留';input.value=JSON.stringify(plan.params,null,2);input.setAttribute('aria-label','编辑旧方案参数 JSON');button.textContent='编辑参数并另存';button.type='button';status.setAttribute('role','alert');
    button.addEventListener('click',()=>{try{const params=JSON.parse(input.value);if(!params||typeof params!=='object'||Array.isArray(params))throw new Error('请填写参数对象');const source=feature.cleanStoredOrigin(plan.origin);source.fields=Object.fromEntries(Object.entries(source.fields||{}).filter(([key])=>key in params));feature.openPlanSave({kind:'numeric',entry:plan.entry,params,source,note:plan.note||''},null,plan.name+' 副本');}catch(error){status.textContent='参数未读取：'+error.message+'；原记录和输入仍保留。';}});
    label.append(input);target.append(label,button,status);
  }

  function manualPayload(){
    const form=new env.FormData(dom.$('#manual-form')),payload={class:form.get('class'),buffs:form.getAll('buff'),challenges:form.getAll('challenge').reduce((a,b)=>a|Number(b),0)};
    for(const key of ['hp','ht','depth','branch','level','strength','healing'])payload[key]=Number(form.get(key));payload.hunger=form.get('hunger')==='unknown'?null:Number(form.get('hunger'));if(modules.character.manualCharacterReference){payload.character_scene=modules.character.characterClone(modules.character.manualCharacterReference.params);payload.character_scene.base_strength=payload.strength;}return payload;
  }

  function fillManualDraft(params){
    modules.app.manualFormGeneration++;
    modules.character.setManualCharacterReference(params.character_scene?{params:params.character_scene,source:{mode:'manual',snapshot_at:null,slot:null},stamp:null,label:'保存的共享角色条件'}:null);
    const form=dom.$('#manual-form');for(const key of ['class','hp','ht','depth','branch','level','strength','healing','hunger'])form.elements.namedItem(key).value=params[key]===null?'unknown':String(params[key]);
    dom.$$('#manual-form input[name="buff"]').forEach(input=>input.checked=(params.buffs||[]).includes(input.value));dom.$$('#manual-form input[name="challenge"]').forEach(input=>input.checked=!!(params.challenges&Number(input.value)));
  }

  function openWorkspaceConfirmation(payload,title,description){
    dom.$('#workspace-confirm').querySelector('.workspace-recovery-preview')?.remove();
    feature.workspaceConfirmSerial++;feature.workspaceConfirmation=payload;dom.$('#workspace-confirm-title').textContent=title;dom.$('#workspace-confirm-description').textContent=description;dom.$('#workspace-confirm-check').checked=false;dom.inlineError(dom.$('#workspace-confirm-error'),'');dom.$('#workspace-confirm-submit').disabled=false;dom.$('#workspace-confirm').showModal();
  }

  function showWorkspaceRecoveryPreview(preview){
    const missing=preview.primary_missing===true,canRepair=preview.can_repair!==false;
    const title=!canRepair?'选择健康副本并重新预览':missing?(preview.mode==='recover'?'从所选健康副本恢复资料库':'确认建立空资料库'):preview.mode==='recover'?'保留原件并恢复健康记录':'保留原件并建立空资料库';
    openWorkspaceConfirmation({action:'repair',expected:preview.expected,source:preview.source||'current',confirmed:true},title,`${preview.message}。${missing?'当前没有主文件可保留；已有副本原字节仍保留。':`原件 ${preview.bytes} 字节；`}游戏存档和自动备份不会改动。${missing?'主文件重新出现或所选副本变化会停止操作。':'预览后原文件变化会停止操作。'}`);
    dom.$('#workspace-confirm-submit').disabled=!canRepair;
    const serial=feature.workspaceConfirmSerial,details=env.document.createElement('div');details.className='workspace-recovery-preview';
    if(preview.healthy_copies?.length){
      const label=env.document.createElement('label'),select=env.document.createElement('select');label.textContent='恢复来源 · 选择后重新预览并确认';select.id='workspace-recovery-source';
      const current=env.document.createElement('option');current.value='current';current.textContent=missing?(canRepair?'主文件缺失 · 核对后建立空资料库':'主文件缺失 · 请先选择健康副本'):'从当前损坏原件挽救可证明健康的记录';current.disabled=missing&&!canRepair;select.append(current);
      for(const copy of preview.healthy_copies){const option=env.document.createElement('option');option.value=copy.id;option.disabled=!copy.available;option.textContent=copy.available?`${dom.fmtTime(copy.time)} · ${copy.counts.plans} 个方案、${copy.counts.favorites} 项收藏 · ${copy.id.slice(0,12)}`:`不可核验的副本 ${copy.id.slice(0,12)} · 原件保留`;select.append(option);}
      select.value=preview.source||'current';label.append(select);details.append(label);
      select.addEventListener('change',async()=>{select.disabled=true;dom.$('#workspace-confirm-submit').disabled=true;dom.$('#workspace-confirm-check').checked=false;const buttons=[...details.querySelectorAll('button')];for(const button of buttons)button.disabled=true;const source=select.value;try{const next=await api.post('/api/workspace',{action:'repair-preview',source});if(serial!==feature.workspaceConfirmSerial)return;showWorkspaceRecoveryPreview(next);}catch(error){if(serial===feature.workspaceConfirmSerial){select.value=preview.source||'current';dom.inlineError(dom.$('#workspace-confirm-error'),error.message);}}finally{if(serial===feature.workspaceConfirmSerial){select.disabled=false;dom.$('#workspace-confirm-submit').disabled=!canRepair;for(const button of buttons)button.disabled=false;}}});
    }
    if(preview.copy_warning){const warning=env.document.createElement('p');warning.textContent=preview.copy_warning;warning.className='rule-warning';details.append(warning);}
    const labels={favorites:'收藏',recent:'最近查看',plans:'方案',library:'资料库'};
    for(const [key,counts] of Object.entries(preview.categories||{})){const summary=env.document.createElement('p');summary.textContent=`${labels[key]}：健康 ${counts.healthy}，损坏 ${counts.invalid}，重复冲突 ${counts.ambiguous}${Number.isInteger(counts.total)?'；原类别合计 '+counts.total+' 条':''}${counts.blocked?'；整类不可判断，保留在原件':''}`;details.append(summary);}
    if(preview.issues?.length){const disclosure=env.document.createElement('details'),title=env.document.createElement('summary');title.textContent=`核对 ${preview.issues.length} 项未恢复原因`;disclosure.append(title);for(const issue of preview.issues){const row=env.document.createElement('p');row.textContent=`${labels[issue.category]||issue.category}${issue.index?' 第 '+issue.index+' 条':''}${issue.identity?' · '+issue.identity:''}：${issue.reason}`;disclosure.append(row);}details.append(disclosure);}
    if(preview.can_export){const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='仅导出健康记录 · 不改资料库';button.addEventListener('click',async()=>{button.disabled=true;try{const result=await api.post('/api/workspace',{action:'repair-export',expected:preview.expected,source:preview.source||'current'});if(serial!==feature.workspaceConfirmSerial)return;const url=env.URL.createObjectURL(new env.Blob([result.content],{type:'application/json'})),link=env.document.createElement('a');link.href=url;link.download=result.filename;link.click();env.URL.revokeObjectURL(url);dom.toast('已导出健康记录；原资料库字节保持不变。');}catch(error){if(serial===feature.workspaceConfirmSerial)dom.inlineError(dom.$('#workspace-confirm-error'),error.message);}finally{if(serial===feature.workspaceConfirmSerial&&button.isConnected)button.disabled=false;}});details.append(button);}
    dom.$('#workspace-confirm-form').before(details);
  }

  async function loadDecisions(force=false){
    if(store.view!=='overview'||!store.state)return;
    const signature=JSON.stringify([store.state.started,store.state.revision,store.state.modified,store.state.error,store.state.settings.mode,store.state.stale]);if(!force&&signature===feature.decisionSignature)return;
    const seq=++feature.decisionRequest;feature.decisionSignature=signature;
    try{const result=await api.getJSON('/api/decisions');if(seq!==feature.decisionRequest||signature!==feature.decisionSignature)return;feature.decisionState=result;renderDecisions();dom.inlineError(dom.$('#decision-error'),'');}catch(error){if(seq===feature.decisionRequest){feature.decisionSignature='';dom.inlineError(dom.$('#decision-error'),error.message);}}
  }

  function renderDecisions(){
    const result=feature.decisionState;if(!result)return;dom.$('#decision-message').textContent=result.message;
    const target=dom.$('#decision-options'),owner=modules.app.snapshotViewOwner(),previous=new Map();let focused=null;
    if(target._lampResourceOwner===owner)for(const card of target.querySelectorAll('.resource-card')){const key=card.dataset.resourceKey;if(previous.has(key)){previous.set(key,null);continue;}previous.set(key,card.querySelector('details')?.open);if(card.querySelector('button')===env.document.activeElement)focused=[key,'button'];else if(card.querySelector('summary')===env.document.activeElement)focused=[key,'summary'];}
    target.replaceChildren();if(!result.options?.length)target.innerHTML='<p class="overview-empty">当前没有已确认可用的相关资源。</p>';
    const keys=(result.options||[]).map(option=>JSON.stringify([option.entry,option.name,option.fruit_state||null]));
    for(const [index,option] of (result.options||[]).entries()){
      const card=env.document.createElement('article');card.className='resource-card overview-resource';card.dataset.resourceKey=keys[index];
      const summary=modules.app.overviewResourceSummary(option),assumption=modules.app.overviewResourceAssumption(option);
      card.innerHTML=`<h3>${modules.references.referenceImageHTML(option.entry,option.name)}${escapeHTML(option.name)} <span>库存 ${escapeHTML(option.quantity)}</span></h3>${summary!==option.purpose?`<p class="overview-lead${option.restriction?' resource-restriction':''}">${escapeHTML(summary)}</p>`:''}${assumption?`<p class="resource-assumption">${escapeHTML(assumption)}</p>`:''}<details class="overview-resource-details"><summary>完整条件与数值</summary><p>${escapeHTML(option.source?.label||'资料参考')}${option.source?.snapshot_at?' · '+escapeHTML(dom.fmtTime(option.source.snapshot_at)):''}</p>${option.values?.length?modules.rules.exampleHTML({title:'已核对条件下的数值',values:option.values}):''}<p>${escapeHTML(option.note)}</p></details><button class="text-button">${escapeHTML(option.purpose)} · 阅读与计算 →</button>`;
      card.querySelector('button').dataset.resourceIndex=String(index);target.append(card);
      if(keys.filter(key=>key===keys[index]).length===1&&previous.get(keys[index])!=null){card.querySelector('details').open=previous.get(keys[index]);if(focused?.[0]===keys[index])card.querySelector(focused[1]).focus({preventScroll:true});}
    }
    target._lampResourceOwner=owner;
    const tips=store.state?.data?.tips||[];
    dom.$$('#advice-list .advice').forEach((card,index)=>{
      card.querySelector('.risk-links')?.remove();
      const risk=result.risks?.find(row=>row.id===(card.dataset.tipId||tips[index]?.id));
      if(!risk?.references?.length)return;
      if(risk.id==='boss_next'&&risk.references.length===1&&risk.references[0].entry.startsWith('actors.mobs.'))
        card.querySelector('.advice-head strong').textContent='下一层：'+risk.references[0].name;
      const links=env.document.createElement('div');links.className='backup-actions risk-links';
      risk.references.forEach((ref,position)=>{
        const button=env.document.createElement('button');button.className='secondary';
        button.dataset.riskId=risk.id;button.dataset.referenceIndex=String(position);
        button.textContent=isEquipmentRisk(risk,ref)?'带入此装备比较':'查 '+ref.name;links.append(button);
      });
      card.append(links);
    });
    dom.$$('#hero-tags .tag.warn').forEach((tag,index)=>{const buff=store.state?.data?.buffs?.[index];if(!buff)return;tag.dataset.buffIndex=String(index);tag.tabIndex=0;tag.setAttribute('role','button');tag.setAttribute('aria-label',`查看${buff.name}资料`);});
  }

  function isEquipmentRisk(risk,ref){
    return risk.id.startsWith('strength_')&&/^(items\.weapon\.melee\.|items\.armor\.)/.test(ref.entry);
  }

  function activateBuffTag(event){
    const tag=event.target.closest?.('[data-buff-index]');
    if(!tag||event.type==='keydown'&&event.key!=='Enter'&&event.key!==' ')return;
    const buff=store.state?.data?.buffs?.[Number(tag.dataset.buffIndex)];
    if(buff){if(event.type==='keydown')event.preventDefault();feature.openBuffReference(buff);}
  }

  async function openBuffReference(buff){
    const nav=store.navigationSerial,detailSeq=modules.rules.numericalRequest;
    try{const identity=buff.reference_id||'actors.buffs.'+buff.kind.toLowerCase();const result=await api.getJSON('/api/library?'+new env.URLSearchParams({q:identity,category:'全部'}));if(nav!==store.navigationSerial||detailSeq!==modules.rules.numericalRequest)return;const row=result.entries.find(r=>r.id===identity);if(!row){modules.app.navigate('library');dom.$('#library-search').value=buff.name;dom.$('#library-category').value='全部';modules.app.searchLibrary();return;}modules.app.showReference(row,result.version);}catch(error){dom.inlineError(dom.$('#decision-error'),error.message);}
  }

  function openDecisionReference(ref,kind='reference'){
    modules.app.showDetail(ref.name,kind==='resource'?(ref.note||'核对当前游戏画面中的资源与条件；阅读不会执行游戏行动。'):'参考相关游戏机制；资源是否可用需要另行核对。','当前局势的资料入口',ref.food_reference?'':ref.source_label||'资料参考');
    modules.app.showDetailContext([ref.restriction?'主动行动限制：'+ref.restriction:'',ref.calculation_missing?'未确认条件：'+ref.calculation_missing:'',kind==='resource'&&!ref.food_reference?'以下是资料与所填条件的参考计算，阅读入口不会确认此刻可用或执行游戏行动。':''].filter(Boolean).join('；'));
    modules.app.showRelatedReferences(ref.related,{params:ref.params,source:ref.source,stamp:ref.stamp,level_origin:ref.level_origin||'not_applicable'});
    {
      modules.references.setReferencePortrait(ref.entry,ref.name);
      void modules.references.hydrateReference({id:ref.entry,name:ref.name,context_description:kind==='resource'?ref.note:''},modules.references.detailReferenceSerial);
    }
    feature.setDetailEntry(ref.entry);modules.rules.loadNumericalDetail(ref.entry,ref.params||{},ref.level_origin||'example',{ignoreDrafts:true,capturedContext:true,...feature.lookupCalculationOptions(ref),foodReference:kind==='resource'?ref.food_reference:null});
  }

  function refreshWorkspaceViews(){
    if((store.view==='workspace'||store.view==='library')&&(store.state?.workspace_revision!==feature.workspaceSeenRevision||store.view==='library'&&feature.workspaceSeenContext!==workspaceContextKey()))feature.loadWorkspace();
    modules.character.renderCharacterOrigin();
    if(store.view==='alchemy')modules.alchemy.renderAlchemyOrigin();
    if(store.view==='overview')loadDecisions();if(store.view==='play-settings')modules.play.refreshPlaySettings();
  }

  function webEditorVersion(){
    // Programmatic imports, save completions and undo also change the editor state.
    return [feature.webInputVersion,modules.app.manualFormGeneration,feature.manualUnsaved,modules.app.settingsFormGeneration,modules.app.settingsDrafts.size,
      feature.planDialogSerial,!!feature.planDraft,feature.planNameDrafts.size,modules.rules.numericalRequest,modules.rules.numericalDetail?.sessionUnsaved,
      modules.rules.numericalFormDrafts.size,modules.rules.numericalCalculated.size,modules.compare.compareRequest,modules.compare.compareEditGeneration,modules.compare.compareSessionUnsaved,
      modules.character.characterRequest,modules.character.characterUnsaved,
      modules.alchemy.alchemyGeneration,modules.alchemy.alchemyUnsaved,
      modules.play.playDraftGeneration,modules.play.playDirty,
      modules.backups.manageEditRevision,modules.backups.backupMetadataDrafts.size,
      modules.backupDestination.backupDestinationGeneration,
      modules.migration.migrationGeneration,modules.migration.migrationDirty].join('|');
  }

  function queueWebDraftReport(){
    feature.webInputVersion++;
    if(feature.webReportQueued||!api.token||feature.webEditingFrozen)return;
    feature.webReportQueued=true;
    env.setTimeout(()=>{if(feature.webReportQueued&&!feature.webExitBusy){feature.webReportQueued=false;void feature.reportWebExitSurface();}},0);
  }

  function captureNamedForm(selector){
    const form=dom.$(selector),raw={};if(!form)return raw;
    for(const input of form.querySelectorAll('input,select,textarea')){const key=input.id|| (input.dataset.binding?'binding.'+input.dataset.binding:input.name);if(!key)continue;
      (raw[key]??=[]).push({value:input.value,checked:!!input.checked});}
    return raw;
  }

  function prepareNamedForm(selector,raw,extraOptions={}){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('草稿表单格式不正确');
    const groups=new Map(),updates=[];
    for(const input of dom.$(selector).querySelectorAll('input,select,textarea')){
      const key=input.id||(input.dataset.binding?'binding.'+input.dataset.binding:input.name);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(input);
    }
    for(const [key,cells] of Object.entries(raw)){
      const inputs=groups.get(key);
      if(!inputs||!Array.isArray(cells)||cells.length!==inputs.length)throw new Error('这份草稿含当前表单不支持的字段；原副本保留。');
      cells.forEach((cell,index)=>{
        const input=inputs[index];
        if(!cell||typeof cell.value!=='string'||cell.value.length>4000||typeof cell.checked!=='boolean')throw new Error('草稿字段格式不正确，原副本保留。');
        if(input.tagName==='SELECT'&&!Array.from(input.options).some(option=>option.value===cell.value)&&!extraOptions[key]?.includes(cell.value))throw new Error('草稿中的选项在当前版本不受支持，原副本保留。');
        updates.push({input,cell});
      });
    }
    return ()=>{for(const {input,cell} of updates){input.value=cell.value;input.checked=cell.checked;}};
  }

  function restoreNamedForm(selector,raw){prepareNamedForm(selector,raw)();}

  function settingRecoveryLabel(key){return feature.settingsRecoveryLabels[key]||(key.startsWith('binding.')?(modules.play.bindingLabels[key.slice(8)]||key.slice(8))+'快捷键':key);}

  function settingsRecoveryDisplay(value){return typeof value==='boolean'?(value?'启用':'关闭'):String(value);}

  function chooseSettingsRecovery(rows,legacy){
    if(feature.settingsRecoveryChoice)throw new Error('请先完成当前设置草稿的核对。');
    dom.$('#settings-recovery-description').textContent=legacy?'副本未记录完整的原保存值或修改范围。请逐项选择，默认保留当前值；原副本不会改动。':'仅核对原来修改的字段。发生冲突时默认保留当前保存值；载入后仍需另行保存。';
    dom.$('#settings-recovery-fields').innerHTML=rows.map(row=>`<fieldset><legend>${escapeHTML(settingRecoveryLabel(row.key))}${row.conflict?' · 需要核对':''}</legend><p>原保存值：${escapeHTML(legacy?'旧版未记录':settingsRecoveryDisplay(row.original))}</p><p>当前保存值：${escapeHTML(settingsRecoveryDisplay(row.current))}</p><p>找回的原始输入：${escapeHTML(settingsRecoveryDisplay(row.draft))}</p><label>载入选择<select data-settings-recovery-key="${escapeHTML(row.key)}" aria-label="${escapeHTML(settingRecoveryLabel(row.key))}载入选择"><option value="current"${row.conflict?' selected':''}>保留当前值</option><option value="draft"${row.conflict?'':' selected'}>找回草稿值</option>${legacy?'':'<option value="original">恢复原保存值</option>'}</select></label></fieldset>`).join('');
    return new Promise(resolve=>{feature.settingsRecoveryChoice=resolve;dom.$('#settings-recovery-dialog').showModal();});
  }

  function finishSettingsRecoveryChoice(choices){const resolve=feature.settingsRecoveryChoice;feature.settingsRecoveryChoice=null;dom.$('#settings-recovery-dialog').close();if(resolve)resolve(choices);}

  function checkedSettingsRecovery(snapshot,current){
    if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))throw new Error('设置草稿格式不正确；原副本保留。');
    const keys=Object.keys(current),oldWire=!('format' in snapshot),legacy=oldWire||snapshot.baseline===null,raw={},baseline={};
    if(!oldWire&&(snapshot.format!==2||Object.keys(snapshot).some(key=>!['format','raw','baseline','changed'].includes(key))))throw new Error('设置草稿版本不兼容；原副本保留。');
    const source=oldWire?snapshot:snapshot.raw;
    if(!source||typeof source!=='object'||Array.isArray(source)||!Object.keys(source).length||!legacy&&Object.keys(source).length!==keys.length||Object.keys(source).some(key=>!Object.hasOwn(current,key)))throw new Error('设置草稿字段不完整；原副本保留。');
    if(!legacy&&(!snapshot.baseline||typeof snapshot.baseline!=='object'||Array.isArray(snapshot.baseline)||Object.keys(snapshot.baseline).length!==keys.length||Object.keys(snapshot.baseline).some(key=>!Object.hasOwn(current,key))))throw new Error('设置草稿缺少原保存值；原副本保留。');
    for(const key of Object.keys(source)){
      if(oldWire&&(!Array.isArray(source[key])||source[key].length!==1||!source[key][0]||typeof source[key][0]!=='object'))throw new Error('旧版设置草稿字段格式不正确；原副本保留。');
      raw[key]=oldWire?source[key][0][typeof current[key]==='boolean'?'checked':'value']:source[key];
      baseline[key]=legacy?null:snapshot.baseline[key];
      for(const value of legacy?[raw[key]]:[raw[key],baseline[key]])if(typeof value!==typeof current[key]||typeof value==='string'&&(value.length>16384||/[\u0000-\u0008\u000b-\u001f]/.test(value)))throw new Error('设置草稿原始输入格式不正确；原副本保留。');
    }
    const declared=oldWire?Object.keys(source):snapshot.changed;
    if(!Array.isArray(declared)||declared.some(key=>typeof key!=='string'||!Object.hasOwn(source,key))||new Set(declared).size!==declared.length)throw new Error('设置草稿修改范围不正确；原副本保留。');
    const changed=legacy?Object.keys(source):declared;
    return {raw,baseline,changed,legacy};
  }

  async function prepareSettingsRecovery(kind,snapshot){
    const isPlay=kind==='play',generation=isPlay?modules.play.playDraftGeneration:modules.app.settingsFormGeneration;
    const saved=await api.getJSON(isPlay?'/api/play-settings':'/api/status');
    if(generation!==(isPlay?modules.play.playDraftGeneration:modules.app.settingsFormGeneration)||(isPlay?modules.play.playDirty:modules.app.settingsDrafts.size))throw new Error('读取期间有新设置编辑；当前输入和原副本都保留，请先处理当前草稿。');
    const current=isPlay?modules.play.playSavedRaw(saved.settings):modules.app.settingsSavedValues(saved.settings),checked=checkedSettingsRecovery(snapshot,current);
    const rows=checked.changed.map(key=>({key,original:checked.baseline[key],current:current[key],draft:checked.raw[key],conflict:checked.legacy||current[key]!==checked.baseline[key]&&checked.raw[key]!==current[key]}));
    const ready={kind,current,saved,revision:isPlay?saved.revision:saved.settings_revision,generation:isPlay?modules.play.playDraftGeneration:modules.app.settingsFormGeneration,checked};
    const choices=rows.some(row=>row.conflict)?await chooseSettingsRecovery(rows,checked.legacy):Object.fromEntries(rows.map(row=>[row.key,'draft']));
    if(choices===null)throw new Error('已取消载入设置草稿；当前保存值和原副本保持不变。');
    if(Object.keys(choices).length!==rows.length||rows.some(row=>!['current','draft','original'].includes(choices[row.key])||checked.legacy&&choices[row.key]==='original'))throw new Error('设置载入选择不完整；原副本保留。');
    ready.merged={...current};for(const [key,choice] of Object.entries(choices)){if(choice==='draft')ready.merged[key]=checked.raw[key];else if(choice==='original')ready.merged[key]=checked.baseline[key];}
    for(const key of Object.keys(ready.merged)){
      const field=key.startsWith('binding.')?dom.$('#play-bindings'):dom.$('#'+key);
      if(!field)throw new Error('设置表单已经变化；原副本仍保留。');
    }
    return ready;
  }

  async function verifySettingsRecovery(ready){
    if(!ready)return;
    const isPlay=ready.kind==='play',saved=await api.getJSON(isPlay?'/api/play-settings':'/api/status');
    const current=isPlay?modules.play.playSavedRaw(saved.settings):modules.app.settingsSavedValues(saved.settings);
    if(ready.generation!==(isPlay?modules.play.playDraftGeneration:modules.app.settingsFormGeneration)||ready.revision!==(isPlay?saved.revision:saved.settings_revision)||Object.keys(ready.current).some(key=>ready.current[key]!==current[key]))throw new Error('核对期间设置又有变化；当前编辑和原副本仍保留，请重新载入核对。');
  }

  function applySettingsRecovery(ready){
    if(!ready)return;
    const isPlay=ready.kind==='play';
    if(ready.generation!==(isPlay?modules.play.playDraftGeneration:modules.app.settingsFormGeneration))throw new Error('载入期间产生了新设置编辑；当前编辑和原副本保留。');
    if(isPlay)modules.play.applyPlayRead(ready.saved,true);else modules.app.loadSettings(true,ready.saved);
    for(const [key,value] of Object.entries(ready.merged)){const input=key.startsWith('binding.')?dom.$(`#play-bindings [data-binding="${key.slice(8)}"]`):dom.$('#'+key);if(!input)throw new Error('设置表单已经变化；原副本仍保留。');input[typeof value==='boolean'?'checked':'value']=value;}
    if(isPlay){modules.play.playRevision=ready.revision;modules.play.playRawBaseline={...ready.current};modules.play.playDirty=modules.play.capturePlayDraft().changed.length>0;modules.play.playConflict=false;modules.play.playDraftGeneration++;modules.play.renderPlayDraftNotice();}
    else {modules.app.settingsRevision=ready.revision;modules.app.settingsBaseline={...ready.current};modules.app.settingsDrafts.clear();for(const key of Object.keys(ready.merged))if(ready.merged[key]!==ready.current[key])modules.app.settingsDrafts.add(key);modules.app.settingsConflict=false;modules.app.settingsFormGeneration++;modules.app.settingsDraftNotice();}
  }

  function compactNumeric(detail,key){
    if(!detail)return null;
    const raw={...(detail.rawDraft||modules.rules.numericalFormDrafts.get(key)||{})};
    if(detail===modules.rules.numericalDetail)for(const input of dom.$$('[data-value-key]'))raw[input.dataset.valueKey]=input.value;
    return {identity:detail.identity,key,params:{...(detail.calculated?.params||detail.context||{})},raw,origins:{...detail.origins},source:detail.source||null,
      levelSource:detail.levelSource||null,character_reference:detail.characterReference||null,fixed:!!detail.fixed,levelOrigin:detail.levelOrigin||'manual',saved_id:detail.savedPlan?.id||null,saved_revision:detail.savedPlan?.record_revision||null,saved_name:detail.savedPlan?.name??null,saved_origin:detail.savedPlan?.origin||null,note:detail.userNote??detail.savedPlan?.note??'',dirty:!!detail.dirty,sessionUnsaved:!!detail.sessionUnsaved};
  }

  function webDirtySummary(){
    const labels=[];
    const numericRaw=Array.from(modules.rules.numericalFormDrafts.values()).some(raw=>Object.keys(raw).length);
    const numericCalculated=Array.from(modules.rules.numericalCalculated.values()).some(item=>item.sessionUnsaved);
    const numericCommitted=Array.from(modules.rules.numericalDrafts).some(([key,raw])=>!key.startsWith('plan:')&&Object.keys(raw).length);
    if(numericRaw||numericCommitted||numericCalculated||modules.rules.numericalDetail?.dirty||modules.rules.numericalDetail?.sessionUnsaved||Array.from(modules.rules.fixedNumericalDrafts.values()).some(d=>d.dirty||d.sessionUnsaved))labels.push('数值试算');
    if(modules.compare.compareSessionUnsaved)labels.push('装备比较');
    if(feature.manualUnsaved)labels.push('局势表单');
    if(modules.character.characterDraftLabel())labels.push('共享角色条件');
    if(modules.app.settingsDrafts.size)labels.push('连接设置');
    if(modules.backupDestination.backupDestinationDirty())labels.push('备份存放位置');
    if(modules.play.playDirty)labels.push('游玩设置');
    {const backupLabel=modules.backups.backupMetadataDraftLabel();if(backupLabel)labels.push(backupLabel);}
    if(modules.alchemy.alchemyDraftLabel())labels.push('炼金规划');
    if(modules.migration.migrationDraftLabel())labels.push('搬机迁移');
    if(Array.from(feature.planNameDrafts.keys()).some(key=>{const baseline=feature.planMetaOriginals.get(key);return !baseline||feature.planNameDrafts.get(key)!==baseline.name||(feature.planNoteDrafts.get(key)||'')!==baseline.note;}))labels.push('方案名称 / 备注');
    return labels;
  }

  function collectWebDraft(){
    const labels=feature.webDirtySummary(),numeric=new Map();
    for(const [key,detail] of modules.rules.fixedNumericalDrafts)if(detail.dirty||detail.sessionUnsaved||Object.keys(modules.rules.numericalFormDrafts.get('plan:'+key)||{}).length)numeric.set('plan:'+key,compactNumeric(detail,'plan:'+key));
    for(const key of new Set([...modules.rules.numericalDrafts.keys(),...modules.rules.numericalFormDrafts.keys(),...Array.from(modules.rules.numericalCalculated).filter(([,item])=>item.sessionUnsaved).map(([key])=>key)]))if(!numeric.has(key)&&!key.startsWith('plan:')){const calculated=modules.rules.numericalCalculated.get(key);numeric.set(key,{identity:key,key,params:{...(calculated?.params||modules.rules.numericalDrafts.get(key)||{})},raw:{...(modules.rules.numericalFormDrafts.get(key)||{})},origins:calculated?.origins||{},source:calculated?.source||null,levelSource:calculated?.levelSource||null,character_reference:calculated?.characterReference||null,fixed:false,levelOrigin:'manual',dirty:true,sessionUnsaved:true});}
    if(modules.rules.numericalDetail&&(modules.rules.numericalDetail.dirty||modules.rules.numericalDetail.sessionUnsaved||labels.includes('数值试算'))){const key=modules.rules.numericalDetail.savedPlan?'plan:'+modules.rules.numericalDetail.savedPlan.id:modules.rules.numericalDetail.identity;numeric.set(key,compactNumeric(modules.rules.numericalDetail,key));}
    const draft={format:2,schema:'denghuo-web-session',numeric:Array.from(numeric.values()),
      manual:feature.manualUnsaved?captureNamedForm('#manual-form'):null,
      manual_character:feature.manualUnsaved?modules.character.characterClone(modules.character.manualCharacterReference):null,
      character:modules.character.captureCharacterDraft(),
      comparison:modules.compare.compareSessionUnsaved?{form:modules.compare.captureComparisonRaw(),references:modules.compare.comparisonReferences(),choices:{a:modules.compare.compareItems[Number(dom.$('#compare-a').value)]?.key,b:modules.compare.compareItems[Number(dom.$('#compare-b').value)]?.key},repair_original:modules.compare.compareRepairOriginal,fixed:modules.compare.compareFixed,saved_id:modules.compare.compareSavedPlan?.id||null,saved_revision:modules.compare.compareSavedPlan?.record_revision||null,saved_name:modules.compare.compareSavedPlan?.name??null,saved_origin:modules.compare.compareSavedPlan?.origin||null,note:modules.compare.compareSavedPlan?.note||'',budget_origin:modules.compare.compareBudgetOrigin,budget_stamp:modules.compare.compareBudgetStamp,stamp:modules.compare.compareStamp,character_reference:modules.character.characterClone(modules.character.compareCharacterReference)}:null,
      settings:modules.app.settingsDrafts.size?modules.app.captureSettingsDraft():null,
      backup_destination:modules.backupDestination.captureBackupDestinationDraft(),
      play:modules.play.playDirty?modules.play.capturePlayDraft():null,
      backup_metadata:modules.backups.captureBackupMetadataDrafts(),
      alchemy:modules.alchemy.captureAlchemyDraft(),
      alchemy_plan_meta:modules.alchemy.captureAlchemyPlanMetadata(),
      migration:modules.migration.captureMigrationDraft(),
      plan_meta:Array.from(feature.planNameDrafts,([key,name])=>({key,name,note:feature.planNoteDrafts.get(key)||'',original:feature.planMetaOriginals.get(key)||null})),
      open_plan:feature.planDraft?{key:feature.planDraft.key,payload:feature.planDraft.payload,existing_id:feature.planDraft.existing?.id||null,existing_revision:feature.planDraft.existing?.record_revision||null,existing_name:feature.planDraft.existing?.name??null,existing_note:feature.planDraft.existing?.note||'',existing_origin:feature.planDraft.existing?.origin||null,manual_signature:feature.planDraft.manualSignature||null,name:dom.$('#plan-name').value,note:dom.$('#plan-note').value}:null};
    return {draft,dirty:labels.length>0,labels};
  }

  function currentWebDraft(){const captured=collectWebDraft(),fingerprint=JSON.stringify(captured.draft);if(fingerprint!==feature.webDraftFingerprint){feature.webDraftFingerprint=fingerprint;feature.webDraftRevision++;}return {...captured,revision:feature.webDraftRevision};}

  function freezeWebEditing(frozen){
    feature.webEditingFrozen=frozen;
    if(frozen){for(const input of dom.$$('form input,form select,form textarea,form button')){if(!feature.webFrozenControls.has(input))feature.webFrozenControls.set(input,input.disabled);input.disabled=true;}}
    else {for(const [input,disabled] of feature.webFrozenControls)if(input.isConnected)input.disabled=disabled;feature.webFrozenControls.clear();}
  }

  function renderWebExitReceipt(showToast=false){
    if(!['backing-up','finished'].includes(feature.webExitState?.phase))return false;
    const finished=feature.webExitState.phase==='finished',result=feature.webExitState.backup_result;
    const title=finished?'本次辅助已结束':'正在结束本次辅助';
    let warning=finished,message=finished?'最后备份结果尚未确认，请在下次启动核对退出回执。':'正在检查最后备份，结果尚未确认，请等待。';
    if(finished){
      const completed=Array.isArray(result?.captured)?result.captured.filter(row=>Number.isInteger(row?.slot)&&row.slot>=1&&row.slot<=6&&typeof row.id==='string'&&/^[a-f0-9]{64}$/.test(row.id)):[];
      const global=result?.global_progress,validGlobal=global?.raw_retained===true&&typeof global.snapshot_id==='string'&&/^[a-f0-9]{64}$/.test(global.snapshot_id)&&Array.isArray(global.files)&&global.files.length&&global.files.every(name=>['badges.dat','rankings.dat'].includes(name));
      const globalCompleted=validGlobal&&global.protected===true&&global.state==='protected';
      const globalLabel=validGlobal?'全局进度：'+global.files.map(name=>name==='badges.dat'?'成就':'排行').join('、')+'（'+global.snapshot_id.slice(0,12)+'）':'';
      const completedText=[...completed.map(row=>`槽位 ${row.slot}（${row.id.slice(0,12)}）`),...(globalCompleted?[globalLabel]:[])].join('、');
      if(feature.webExitState.error||result?.ok===false)message=feature.webExitState.error||result.error||'最后备份未完成；已有备份与活动存档原件仍保留。';
      else if(result?.ok===true&&result.state==='captured'&&completedText){
        warning=false;message='最后备份已完成：'+completedText+'。';
      }else if(result?.ok===true&&result.state==='no-save'){warning=false;message='本次没有游戏存档需要备份。';}
      else if(result?.ok===true&&result.state==='paused'){warning=false;message='自动备份已暂停，本次结束未执行最后备份。';}
      if((feature.webExitState.error||result?.ok===false)&&completedText)message+=' 已完成的备份：'+completedText+'。';
      if(validGlobal&&!globalCompleted)message+=' 已保留原始副本：'+globalLabel+'；内容可恢复性尚未确认。';
      if(result?.receipt_error){warning=true;message+=' '+result.receipt_error;}
      message+=' 明确保存的未完成草稿可在下次启动后找回。';
    }
    dom.$('#connection-banner').className='connection-banner'+(warning?' error':'');dom.$('#connection-banner').textContent=title+'。'+message;
    dom.$('#connection-short').textContent=finished?'已结束':'正在结束';dom.$('#empty-title').textContent=title;dom.$('#empty-description').textContent=message;
    dom.$('#backup-health').className='connection-banner'+(warning?' error':'');dom.$('#backup-health').textContent=message;dom.$('#backup-status').textContent=message;
    if(showToast)dom.toast(message,warning);return true;
  }

  async function watchWebExitCompletion(){
    if(feature.webExitCompletionWatch)return feature.webExitCompletionWatch;
    feature.webExitCompletionWatch=(async()=>{
      const deadline=env.Date.now()+10000;
      while(feature.webExitState?.phase==='backing-up'&&env.Date.now()<deadline){
        await new Promise(resolve=>env.setTimeout(resolve,200));
        try{const current=await api.getJSON('/api/status');if(current.exit?.id!==feature.webExitState.id)return;await handleWebExitState(current.exit);}
        catch(error){if(feature.webExitState?.phase==='backing-up')dom.toast('连接中断，结束结果暂未确认；已明确保存的草稿可在下次启动后读取。',true);renderWebExitReceipt();return;}
      }
      if(feature.webExitState?.phase==='backing-up')dom.toast('结束结果仍在等待；已保存草稿保持保留，请核对下次启动的最后备份回执。',true);
    })();
    try{await feature.webExitCompletionWatch;}finally{feature.webExitCompletionWatch=null;}
  }

  function updateWebRecoveryStatus(exit,message=''){
    const own=exit?.participants?.find(row=>row.surface_id===feature.webSurfaceId);
    const status=dom.$('#draft-recovery-status');if(!status)return;
    const error=message||own?.recovery_error||'',text=error||(own?.dirty&&own?.recovery_pending?'未完成输入正在自动保留；磁盘写入完成前尚未确认保存。':'')||store.state?.draft_recovery_notice||'';
    if(status.textContent!==text)status.textContent=text;
    status.className=error?'rule-warning':'connection-banner';status.hidden=!text;
  }

  async function reportWebExitSurface(){
    if(['backing-up','finished'].includes(feature.webExitState?.phase)){
      if(store.state?.exit?.id===feature.webExitState.id)await handleWebExitState(store.state.exit);
      return;
    }

    if(!api.token||feature.webExitBusy)return;
    feature.webExitBusy=true;
    let captured;
    const generation=feature.webExitGeneration,sessionToken=api.token,started=store.state?.started;
    try{
      const edit=feature.webEditorVersion();
      const ack=feature.webDraftReceipt;
      let result;
      if(ack&&ack.token===api.token&&ack.started===started&&ack.edit===edit&&ack.revision===feature.webDraftRevision&&!feature.webEditingFrozen){
        result=await api.post('/api/session-exit',{action:'heartbeat',surface_id:feature.webSurfaceId,revision:ack.revision});
        if(result.need_full_draft){feature.webDraftReceipt=null;result=null;}
      }
      if(generation!==feature.webExitGeneration||api.token!==sessionToken)return;
      if(!result){
        captured=feature.currentWebDraft();
        result=await api.post('/api/session-exit',{action:'report',surface_id:feature.webSurfaceId,kind:'web',label:'完整网页面板',revision:captured.revision,dirty:captured.dirty,draft:captured.draft});
        const own=result.exit?.participants?.find(row=>row.surface_id===feature.webSurfaceId);
        if(generation===feature.webExitGeneration&&api.token===sessionToken&&own?.has_reported_draft&&own.revision===captured.revision&&own.dirty===captured.dirty)
          feature.webDraftReceipt={revision:captured.revision,dirty:captured.dirty,edit,token:sessionToken,started};
      }
      if(generation!==feature.webExitGeneration||api.token!==sessionToken)return;
      updateWebRecoveryStatus(result.exit);await handleWebExitState(result.exit);
    }catch(error){
      if(generation!==feature.webExitGeneration)return;
      if(captured?.dirty||feature.webDraftReceipt?.dirty)updateWebRecoveryStatus(null,'未完成输入尚未确认自动保留：'+error.message+'。当前窗口输入仍保留，可明确保存草稿副本。');
      if(feature.webEditingFrozen)dom.inlineError(dom.$('#session-exit-error'),error.message);
    }finally{
      feature.webExitBusy=false;
      if(feature.webReportQueued){feature.webReportQueued=false;void feature.reportWebExitSurface();}
    }
  }

  async function requestWebSessionExit(){
    if(feature.webExitRequesting)return;
    if(['confirming','backing-up','finished'].includes(feature.webExitState?.phase)){await handleWebExitState(feature.webExitState);return;}
    feature.webExitRequesting=true;let captured;
    try{
      if(!api.token)throw new Error('连接尚未确认，当前输入仍保留；请连接后再结束本次辅助。');
      // Background reports may be busy or swallow errors. Exit needs its own confirmed current report.
      captured=feature.currentWebDraft();
      const reported=await api.post('/api/session-exit',{action:'report',surface_id:feature.webSurfaceId,kind:'web',label:'完整网页面板',revision:captured.revision,dirty:captured.dirty,draft:captured.draft});
      const own=reported.exit?.participants?.find(row=>row.surface_id===feature.webSurfaceId);
      if(!own||own.revision!==captured.revision||own.dirty!==captured.dirty||own.has_reported_draft!==true)throw new Error('当前窗口草稿尚未确认上报，输入仍保留；请重试。');
      updateWebRecoveryStatus(reported.exit);
      if(feature.currentWebDraft().revision!==captured.revision)throw new Error('上报期间有新编辑，尚未请求退出；请核对后重试。');
      const result=await api.post('/api/session-exit',{action:'request',surface_id:feature.webSurfaceId,revision:captured.revision,reason:'网页结束本次辅助'});await handleWebExitState(result.exit);
    }catch(error){if(captured?.dirty)updateWebRecoveryStatus(null,'退出尚未确认：'+error.message);dom.toast(error.message,true);}
    finally{feature.webExitRequesting=false;}
  }

  async function handleWebExitState(exit){
    if(!exit)return;
    if(exit.id&&exit.id===feature.webExitState?.id&&(feature.webExitState.phase==='finished'||feature.webExitState.phase==='cancelled'&&exit.phase!=='cancelled'||feature.webExitState.phase==='backing-up'&&exit.phase==='confirming')){renderWebExitReceipt();return;}
    const changed=exit.id!==feature.webExitState?.id||exit.phase!==feature.webExitState?.phase;
    if(changed){feature.webExitGeneration++;feature.webExitDecision=null;if(exit.phase==='confirming')dom.inlineError(dom.$('#session-exit-error'),'');}
    feature.webExitState=exit;updateWebRecoveryStatus(exit);
    if(exit.phase!=='confirming'){feature.freezeWebEditing(exit.phase==='backing-up'||exit.phase==='finished');if(dom.$('#session-exit-dialog').open)dom.$('#session-exit-dialog').close();if(exit.phase==='cancelled'&&changed)dom.toast('已取消退出，全部草稿仍保留');if(exit.phase==='finished')renderWebExitReceipt(changed);if(exit.phase==='backing-up'){renderWebExitReceipt();void watchWebExitCompletion();}return;}
    feature.freezeWebEditing(true);renderWebExitConfirmation();
    if(feature.webExitHandling&&feature.webExitHandling.id===exit.id&&feature.webExitHandling.generation===feature.webExitGeneration||feature.webExitDecision?.id===exit.id)return;
    if(exit.participants?.find(p=>p.surface_id===feature.webSurfaceId)?.ack)return;
    const owner={id:exit.id,generation:feature.webExitGeneration},captured=feature.currentWebDraft();feature.webExitHandling=owner;renderWebExitConfirmation();
    const current=()=>feature.webExitHandling===owner&&feature.webExitGeneration===owner.generation&&feature.webExitState?.id===owner.id&&feature.webExitState.phase==='confirming';
    try{const reported=await api.post('/api/session-exit',{action:'report',surface_id:feature.webSurfaceId,kind:'web',label:'完整网页面板',revision:captured.revision,dirty:captured.dirty,draft:captured.draft});
      if(!current()||reported.exit?.id!==owner.id)return;
      if(reported.exit.phase!=='confirming'){await handleWebExitState(reported.exit);return;}
      feature.webExitState=reported.exit;updateWebRecoveryStatus(reported.exit);
      const own=reported.exit.participants?.find(p=>p.surface_id===feature.webSurfaceId);
      if(!captured.dirty&&!own?.ack){const acknowledged=await api.post('/api/session-exit',{action:'ack',request_id:owner.id,surface_id:feature.webSurfaceId,decision:'clean',revision:captured.revision});if(current()&&acknowledged.exit?.id===owner.id)await handleWebExitState(acknowledged.exit);}
    }catch(error){if(current())dom.inlineError(dom.$('#session-exit-error'),error.message);}
    finally{if(feature.webExitHandling===owner)feature.webExitHandling=false;if(feature.webExitState?.id===owner.id&&feature.webExitState.phase==='confirming')renderWebExitConfirmation();}
  }

  function renderWebExitConfirmation(){
    if(feature.webExitState?.phase!=='confirming')return;
    const captured=feature.currentWebDraft(),own=feature.webExitState.participants?.find(p=>p.surface_id===feature.webSurfaceId);
    const busy=feature.webExitDecision?.id===feature.webExitState.id||feature.webExitHandling?.id===feature.webExitState.id&&feature.webExitHandling.generation===feature.webExitGeneration;
    dom.$('#session-exit-description').textContent=captured.dirty?`当前窗口有未保存的 ${captured.labels.join('、')}。保存副本保留原始输入（含无效输入），下次载入仍需重新核对，不会提交局势或应用设置。`:'本窗口没有待保存修改；等待其他窗口确认。可以取消退出，或处理已离线窗口最近上报的草稿。';
    dom.$('#session-exit-save').disabled=!captured.dirty||!!own?.ack||busy;dom.$('#session-exit-discard').disabled=!captured.dirty||!!own?.ack||busy;
    dom.$('#session-exit-cancel').disabled=feature.webExitDecision?.id===feature.webExitState.id&&feature.webExitDecision.decision==='cancel';
    dom.$('#session-exit-status').textContent=feature.webExitDecision?.id===feature.webExitState.id?'正在保存或确认；磁盘等待期间仍可取消退出。':own?.ack==='saved'?'本窗口未完成草稿副本已保存。等待其他窗口确认。':own?.ack==='discard'?'你已明确放弃本窗口草稿。等待其他窗口确认。':feature.webExitState.error||'全部窗口确认后才结束服务并尝试最后备份。';
    feature.renderExitParticipants();if(!dom.$('#session-exit-dialog').open)dom.$('#session-exit-dialog').showModal();
  }

  function renderExitParticipants(){
    const target=dom.$('#session-exit-participants'),participants=(feature.webExitState?.participants||[]).filter(p=>p.surface_id!==feature.webSurfaceId);
    const signature=JSON.stringify([feature.webExitState?.id,participants.map(p=>[p.surface_id,p.label,p.ack,p.online,p.dirty,p.revision])]);
    const seenText=p=>`最近上报 ${dom.fmtTime(p.last_seen)}。离线副本仅含最近已上报内容，不能保证包含最后尚未上报的编辑。`;
    if(target.dataset.renderSignature===signature){for(const row of target.children){const p=participants.find(p=>p.surface_id===row.dataset.exitSurface);if(p)row.querySelector('small').textContent=seenText(p);}return;}
    target.dataset.renderSignature=signature;target.replaceChildren();
    for(const participant of participants){const row=env.document.createElement('article');row.dataset.exitSurface=participant.surface_id;row.innerHTML=`<p>${escapeHTML(participant.label)}：${participant.ack?'已确认':participant.online?'等待该窗口确认':'离线 / 暂未响应'}${participant.dirty?' · 有未保存草稿':''}</p><small>${escapeHTML(seenText(participant))}</small>`;
      if(!participant.online&&!participant.ack){for(const [decision,label] of [['save','保存其最近上报草稿并继续退出'],['discard','明确放弃其最近上报草稿']]){const button=env.document.createElement('button');button.className=decision==='save'?'secondary':'danger-button';button.textContent=label;button.addEventListener('click',async()=>{const requestId=feature.webExitState?.id,generation=feature.webExitGeneration;const current=()=>feature.webExitState?.id===requestId&&feature.webExitState.phase==='confirming'&&generation===feature.webExitGeneration;if(!current())return;button.disabled=true;try{const result=await api.post('/api/session-exit',{action:'resolve-offline',request_id:requestId,surface_id:participant.surface_id,revision:participant.revision,decision});if(current())await handleWebExitState(result.exit);}catch(error){if(current())dom.inlineError(dom.$('#session-exit-error'),error.message);}finally{if(current())button.disabled=false;}});row.append(button);}}
      target.append(row);
    }
  }

  async function decideWebExit(decision){
    if(!feature.webExitState||feature.webExitState.phase!=='confirming')return;
    if(!['saved','discard','cancel'].includes(decision)||feature.webExitDecision?.id===feature.webExitState.id&&decision!=='cancel')return;
    if(decision==='cancel')feature.webExitGeneration++;
    const captured=feature.currentWebDraft(),owner={id:feature.webExitState.id,generation:feature.webExitGeneration,decision};feature.webExitDecision=owner;renderWebExitConfirmation();
    const current=()=>feature.webExitDecision===owner&&feature.webExitGeneration===owner.generation&&feature.webExitState?.id===owner.id&&feature.webExitState.phase==='confirming';
    try{
      if(decision!=='cancel'){
        await api.post('/api/session-exit',{action:'report',surface_id:feature.webSurfaceId,kind:'web',label:'完整网页面板',revision:captured.revision,dirty:captured.dirty,draft:captured.draft});if(!current())return;
        if(decision==='saved'){await api.post('/api/session-exit',{action:'save-draft',surface_id:feature.webSurfaceId,kind:'web-session',label:'网页未完成会话草稿',draft:captured.draft});if(!current())return;if(feature.currentWebDraft().revision!==captured.revision)throw new Error('保存期间草稿已变化；新编辑保留，请重新选择保存。');}
      }
      const result=await api.post('/api/session-exit',{action:'ack',request_id:owner.id,surface_id:feature.webSurfaceId,decision,revision:captured.revision});if(current()&&result.exit?.id===owner.id)await handleWebExitState(result.exit);
    }catch(error){if(current())dom.inlineError(dom.$('#session-exit-error'),error.message);}
    finally{if(feature.webExitDecision===owner)feature.webExitDecision=null;if(feature.webExitState?.id===owner.id&&feature.webExitState.phase==='confirming')renderWebExitConfirmation();}
  }

  function sendFinalWebDraft(action){
    if(!api.token||feature.webExitState?.phase==='finished')return false;
    const captured=feature.currentWebDraft(),body=JSON.stringify({action,surface_id:feature.webSurfaceId,revision:captured.revision,dirty:captured.dirty,draft:captured.draft});
    env.fetch('/api/session-exit',{method:'POST',keepalive:new env.Blob([body]).size<=65536,headers:{'Content-Type':'application/json','X-Companion-Token':api.token},body}).catch(()=>{});
    return captured.dirty;
  }

  async function loadExitDrafts(){
    const request=++feature.exitDraftListRequest,includeArchived=dom.$('#draft-include-archived').checked;
    try{const result=await api.post('/api/session-exit',{action:'draft-list',include_archived:includeArchived});
      if(request!==feature.exitDraftListRequest)return;
      const target=dom.$('#session-drafts');target.replaceChildren();
      dom.$('#draft-count').textContent=`${result.drafts.filter(row=>row.state!=='archived').length} 份未完成 · ${result.archived_count||0} 份已归档。完整草稿可恢复；原始文件仅保留字节，可核对和获取。`;
      if(!result.drafts.length)target.innerHTML='<p class="muted">当前列表没有草稿副本。</p>';
      for(const record of result.drafts){const row=env.document.createElement('article');row.className='plan-row';row.innerHTML=`<div><h3>${escapeHTML(record.label||'无法读取的草稿')}</h3><small>${record.state==='archived'?'已归档':'未完成'} · ${escapeHTML(record.draft_kind||'')} · ${escapeHTML(dom.fmtTime(record.saved))} · ${escapeHTML(record.id.slice(0,12))}</small>${record.error?`<p>${escapeHTML(record.error)}；原件保留。</p>`:''}${record.raw_original||record.raw_preservable?`<p>原始文件 · ${Number.isInteger(record.bytes)?escapeHTML(String(record.bytes))+' 字节':'字节数尚未核对'}<br>位置：${escapeHTML(record.path||'')}<br>SHA-256：${escapeHTML(record.sha256||'尚未核对')}<br>仅保留原始字节，不能载入为表单。</p>`:''}</div>`;
        const actions=env.document.createElement('div');actions.className='backup-actions';
        if(record.raw_original){
          if(!record.error){const download=env.document.createElement('button');download.className='secondary';download.textContent='获取原始文件';download.addEventListener('click',async()=>{download.disabled=true;try{await downloadRecoveryOriginal(record);}catch(error){dom.inlineError(dom.$('#draft-error'),error.message);}finally{download.disabled=false;}});actions.append(download);}
        }else if(record.raw_preservable){
          const preserve=env.document.createElement('button');preserve.className='quiet';preserve.textContent='保留原始文件并归档';
          preserve.addEventListener('click',async()=>{if(!env.window.confirm(`此文件无法载入为表单。确认先保留独立原始副本、核验后移出未完成列表？\n${record.path}\n${record.bytes} 字节\nSHA-256：${record.sha256}\n保留后可勾选「显示已归档」核对和获取原始文件。`))return;preserve.disabled=true;try{await api.post('/api/session-exit',{action:'draft-preserve-raw',id:record.id,expected_revision:record.state_revision,confirmed:true});await loadExitDrafts();dom.toast('原始文件已独立保留并核验；勾选「显示已归档」可核对和获取。');}catch(error){dom.inlineError(dom.$('#draft-error'),error.message);}finally{preserve.disabled=false;}});actions.append(preserve);
        }else if(!record.error){
          const load=env.document.createElement('button');load.className='secondary';load.textContent='载入为未提交草稿';load.addEventListener('click',()=>feature.loadUnfinishedDraft(record.id,record.state_revision));actions.append(load);
          const archive=env.document.createElement('button');archive.className='quiet';archive.textContent=record.state==='archived'?'恢复到未完成列表':'已处理，归档副本';
          archive.addEventListener('click',async()=>{archive.disabled=true;try{await api.post('/api/session-exit',{action:'draft-state',id:record.id,state:record.state==='archived'?'active':'archived',expected_revision:record.state_revision});await loadExitDrafts();dom.toast(record.state==='archived'?'已恢复到未完成列表；原始内容保留。':'已归档；可勾选「显示已归档」找回。');}catch(error){dom.inlineError(dom.$('#draft-error'),error.message);}finally{archive.disabled=false;}});actions.append(archive);
        }if(actions.children.length)row.append(actions);target.append(row);
      }dom.inlineError(dom.$('#draft-error'),'');
    }catch(error){if(request===feature.exitDraftListRequest)dom.inlineError(dom.$('#draft-error'),error.message);}
  }

  async function downloadRecoveryOriginal(record){
    if(!api.token)throw new Error('助手未连接，请恢复后重试');
    const response=await env.fetch('/api/session-exit',{method:'POST',headers:{'Content-Type':'application/json','X-Companion-Token':api.token},body:JSON.stringify({action:'draft-original-download',id:record.id,expected_revision:record.state_revision})});
    if(!response.ok)throw new Error((await response.json()).error||'原始文件暂时无法获取；副本保留');
    const url=env.URL.createObjectURL(await response.blob()),link=env.document.createElement('a');link.href=url;link.download=record.source_name;link.click();env.setTimeout(()=>env.URL.revokeObjectURL(url),1000);
  }

  async function prepareNumericSession(item,checkRecovery=()=>{},targetKeys){
    if(!item||typeof item.identity!=='string'||!/^[a-z0-9_.\-$]{1,300}$/.test(item.identity)||!item.raw||typeof item.raw!=='object'||Array.isArray(item.raw))throw new Error('数值草稿身份或原始参数不正确');
    if(item.note!==undefined&&(typeof item.note!=='string'||item.note.length>1200||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(item.note)))throw new Error('草稿用户备注格式不正确，原副本保留。');
    if(item.character_reference&&(!item.character_reference.source||!item.character_reference.params))throw new Error('数值草稿的角色参考格式不正确');
    if(item.saved_name!=null&&(typeof item.saved_name!=='string'||item.saved_name.length>80))throw new Error('草稿关联方案名称格式不正确');
    const reference=await api.getJSON('/api/values?'+new env.URLSearchParams({id:item.identity}));checkRecovery();const keys=new Set(reference.inputs.map(input=>input.key));
    if(Object.keys(item.raw).some(key=>!keys.has(key)||typeof item.raw[key]!=='string'||item.raw[key].length>200))throw new Error('数值草稿含当前条目不支持的字段；原副本保留。');
    if(item.saved_revision&&!/^[a-f0-9]{64}$/.test(item.saved_revision))throw new Error('关联方案版本格式不正确；原副本保留。');

    let saved=null;if(item.saved_id){try{saved=(await api.getJSON('/api/workspace/plan?'+new env.URLSearchParams({id:item.saved_id}))).plan;}catch(error){if(![400,404].includes(error.status))throw error;}}
    checkRecovery();
    const key=saved?'plan:'+saved.id:item.identity;
    if(targetKeys?.has(key))throw new Error('多份数值草稿指向同一编辑位置，无法同时载入。当前表单和原始草稿均已保留。');
    targetKeys?.add(key);
    if(saved){saved={...saved,record_revision:item.saved_revision||'',name:item.saved_name??saved.name,note:item.note||'',origin:item.saved_origin||saved.origin};}
    const params=Object.fromEntries(Object.entries(item.params||{}).filter(([key,value])=>keys.has(key)&&typeof value==='number'&&Number.isFinite(value)));
    let calculated=reference,notice='';
    if(Object.keys(params).length){
      try{calculated=await api.getJSON('/api/values?'+new env.URLSearchParams({id:item.identity,...params}));}
      catch(error){if(error.status!==400)throw error;notice='上次有效参数无法在当前版本计算；原始输入仍保留且尚未计算。';}
    }
    if(!Array.isArray(calculated.inputs)||!Array.isArray(calculated.blocks))throw new Error('数值资料不完整；原副本保留。');
    checkRecovery();
    return ()=>{
      modules.app.showDetail(reference.name||'数值草稿','原始输入已找回，请重新计算。','未完成会话草稿','载入不会更新保存方案或当前游戏。');feature.setDetailEntry(item.identity);
      modules.references.setReferencePortrait(item.identity,reference.name||'数值草稿');
      // A supplied result renders synchronously with no fetch or promise suspension.
      modules.rules.loadNumericalDetail(item.identity,params,'manual',{ignoreDrafts:true,exactContext:true,sourceStamp:item.source||null,result:calculated});
      if(notice)modules.app.showDetailContext(notice);
      for(const input of dom.$$('[data-value-key]'))if(input.dataset.valueKey in item.raw)modules.rules.setNumericalRaw(input,item.raw[input.dataset.valueKey]);
      modules.rules.numericalDetail.characterReference=item.character_reference||null;
      modules.rules.numericalDetail.savedPlan=saved;modules.rules.numericalDetail.fixed=!!saved&&!!item.fixed;modules.rules.numericalDetail.source=item.source||null;modules.rules.numericalDetail.levelSource=item.levelSource||null;
      modules.rules.numericalDetail.origins=Object.fromEntries(reference.inputs.map(input=>[input.key,item.origins?.[input.key]||'找回的原始输入 · 尚未计算']));
      for(const field of modules.rules.numericalDetail.inputs){const label=dom.$(`[data-origin-key="${field.key}"]`);if(label)label.textContent=modules.rules.numericalDetail.origins[field.key]||'找回的原始输入 · 尚未计算';}
      modules.rules.numericalDetail.dirty=true;modules.rules.numericalDetail.sessionUnsaved=true;modules.rules.numericalDetail.userNote=item.note||'';modules.app.showPlanNote(item.note);
      if(saved)feature.planNoteDrafts.set(saved.id,item.note??'');
      const raw=Object.fromEntries(dom.$$('[data-value-key]').map(input=>[input.dataset.valueKey,input.value]));
      if(saved){modules.rules.numericalFormDrafts.set('plan:'+saved.id,raw);modules.rules.rememberFixedNumericalDraft();}else {modules.rules.numericalFormDrafts.set(item.identity,raw);modules.rules.numericalCalculated.set(item.identity,{...(modules.rules.numericalDetail.calculated||{params:{...params},result:calculated}),origins:{...modules.rules.numericalDetail.origins},source:modules.rules.numericalDetail.source,levelSource:modules.rules.numericalDetail.levelSource,characterReference:modules.rules.numericalDetail.characterReference,sessionUnsaved:true});}modules.rules.refreshNumericalOrigin();return modules.rules.numericalDetail;
    };
  }

  async function restoreNumericSession(item,checkRecovery=()=>{}){
    const apply=await prepareNumericSession(item,checkRecovery);checkRecovery();return apply();
  }

  async function prepareOpenPlan(old){
    if(!old.payload||!Object.hasOwn(feature.planLabels,old.payload.kind)||!old.payload.params||typeof old.payload.params!=='object'||
        Array.isArray(old.payload.params)||typeof old.name!=='string'||old.name.length>80||old.note!=null&&(typeof old.note!=='string'||old.note.length>1200)||
        old.key!=null&&(typeof old.key!=='string'||old.key.length>400)||old.existing_revision!=null&&!/^[a-f0-9]{64}$/.test(old.existing_revision))
      throw new Error('命名草稿格式或关联版本不正确；原始副本仍保留');
    let existing=null,conflict=false;
    if(old.existing_id){
      try{
        const latest=(await api.getJSON('/api/workspace/plan?'+new env.URLSearchParams({id:old.existing_id}))).plan;
        if(latest.kind===old.payload.kind){
          conflict=latest.record_revision!==old.existing_revision;
          existing={...latest,record_revision:old.existing_revision||'',name:old.existing_name??old.name??latest.name,note:old.existing_note??old.note??'',origin:old.existing_origin||old.payload.source||latest.origin};
        }else conflict=true;
      }catch(error){if(![400,404].includes(error.status))throw error;conflict=true;}
    }
    return ()=>{
      const manualOwner=old.payload.kind==='manual'&&old.manual_signature&&old.manual_signature===manualSaveSignature()?'manual':null;
      feature.openPlanSave(old.payload,existing,old.name,manualOwner,old.key);dom.$('#plan-name').value=old.name;dom.$('#plan-note').value=old.note??'';
      if(conflict)dom.inlineError(dom.$('#plan-error'),'关联方案已变化；原始条件、名称和备注按旧版本保留。可另存副本，或明确重新读取最新方案；旧草稿不能覆盖新内容。');
    };
  }

  async function loadUnfinishedDraft(id,expectedRevision){
    const request=++feature.unfinishedDraftRequest,generation=feature.draftRecoveryEditGeneration,editor=feature.webEditorVersion(),nav=store.navigationSerial;
    const checkRecovery=()=>{
      if(request!==feature.unfinishedDraftRequest||generation!==feature.draftRecoveryEditGeneration||editor!==feature.webEditorVersion()||nav!==store.navigationSerial||feature.webEditingFrozen)
        throw new Error('载入期间有新编辑、页面切换或新的操作；当前输入和原副本都保留，请核对后重新载入。');
    };
    try{
      if(feature.webDirtySummary().length)throw new Error('当前有未保存草稿；请先命名保存，或保存会话草稿副本后再载入，避免覆盖本地编辑。');
      const {draft:record}=await api.post('/api/session-exit',{action:'draft-load',id,expected_revision:expectedRevision});
      checkRecovery();
      const draft=record.draft;
      if(draft?.schema!=='denghuo-web-session'||![1,2].includes(draft.format)){
        if(record.draft_kind==='numeric'&&draft?.entry&&draft.raw_params){
          const apply=await prepareNumericSession({identity:draft.entry,raw:draft.raw_params,params:draft.calculated||{},origins:draft.origins||{},saved_id:draft.saved_plan?.id,saved_revision:draft.saved_plan?.record_revision,saved_name:draft.saved_plan?.name,saved_origin:draft.saved_plan?.origin,fixed:!!draft.saved_plan,note:draft.note??'',source:feature.lookupCalculationOptions({stamp:draft.context?.stamp,source:draft.context?.source}).sourceStamp||null},checkRecovery);
          checkRecovery();if(feature.webDirtySummary().length)throw new Error('读取期间有新编辑；原副本保留。');apply();return;
        }
        throw new Error('此副本使用原生窗口的草稿格式，请在原生管理窗口选择「载入未完成草稿」。原件保留。');
      }
      const sections='format schema numeric manual manual_character character comparison settings backup_destination play backup_metadata alchemy alchemy_plan_meta migration plan_meta open_plan'.split(' ');
      if(Object.keys(draft).some(key=>!sections.includes(key)))throw new Error('草稿含当前版本不支持的分区；原副本保留。');
      for(const key of ['manual','manual_character','character','comparison','settings','backup_destination','play','alchemy','migration','open_plan']){
        if(draft[key]!=null&&(typeof draft[key]!=='object'||Array.isArray(draft[key])))throw new Error('草稿分区格式不正确；原副本保留。');
      }
      const ready=[];
      for(const key of ['numeric','plan_meta','alchemy_plan_meta','backup_metadata']){
        if(draft[key]!=null&&!Array.isArray(draft[key]))throw new Error('草稿分区格式不正确；原副本保留。');
      }
      for(const meta of draft.plan_meta||[]){
        if(!meta||typeof meta.key!=='string'||meta.key.length>400||typeof meta.name!=='string'||meta.name.length>80||typeof meta.note!=='string'||meta.note.length>1200||
            meta.original!=null&&(typeof meta.original.name!=='string'||typeof meta.original.note!=='string'||
              meta.original.payload!=null&&(!Object.hasOwn(feature.planLabels,meta.original.payload.kind)||!meta.original.payload.params||typeof meta.original.payload.params!=='object'||Array.isArray(meta.original.payload.params))))throw new Error('方案备注草稿格式不正确');
      }
      if(draft.backup_metadata?.length)modules.backups.checkedBackupMetadataDrafts(draft.backup_metadata);
      if(draft.backup_destination)checkedBackupDestinationDraft(draft.backup_destination);
      if(draft.alchemy_plan_meta?.length)checkAlchemyPlanMetadata(draft.alchemy_plan_meta);
      if(draft.manual_character){
        const {source,params}=draft.manual_character;
        if(!draft.manual||!source||typeof source!=='object'||Array.isArray(source)||!params||typeof params!=='object'||Array.isArray(params))
          throw new Error('手填角色参考格式不正确；原副本保留。');
      }
      if(draft.manual){
        const form=prepareNamedForm('#manual-form',draft.manual);
        ready.push(()=>{
          modules.character.setManualCharacterReference(draft.manual_character||null);
          form();modules.app.manualFormGeneration++;feature.manualUnsaved=true;dom.$('#manual-draft-status').textContent='找回了尚未提交的原始局势草稿；请核对后再提交。';
        });
      }
      if(draft.character)ready.push(await modules.character.prepareCharacterDraft(draft.character,checkRecovery));
      if(draft.alchemy)ready.push(await modules.alchemy.prepareAlchemyDraft(draft.alchemy,checkRecovery));
      if(draft.migration)ready.push(await modules.migration.prepareMigrationDraft(draft.migration,checkRecovery));
      if(draft.comparison)ready.push(await modules.compare.prepareComparisonDraft(draft.comparison));
      const numeric=[], targetKeys=new Set();
      for(const item of draft.numeric||[])numeric.push(await prepareNumericSession(item,checkRecovery,targetKeys));
      const open=draft.open_plan?await prepareOpenPlan(draft.open_plan):null;
      checkRecovery();
      const settings=draft.settings?await prepareSettingsRecovery('connection',draft.settings):null;
      checkRecovery();
      const play=draft.play?await prepareSettingsRecovery('play',draft.play):null;
      await Promise.all([settings,play].filter(Boolean).map(item=>feature.verifySettingsRecovery(item)));
      checkRecovery();
      if(feature.webDirtySummary().length)throw new Error('读取期间有新编辑；当前输入和原副本都保留，请核对后重新载入。');
      for(const item of [settings,play])if(item&&item.generation!==(item.kind==='play'?modules.play.playDraftGeneration:modules.app.settingsFormGeneration))throw new Error('载入期间产生了新设置编辑；原副本保留。');

      // All lookups and validation have completed. Commit on this event-loop turn.
      for(const item of [settings,play])if(item)feature.applySettingsRecovery(item);
      for(const apply of ready)apply();
      if(draft.backup_destination)modules.backupDestination.restoreBackupDestinationDraft(draft.backup_destination);
      if(draft.backup_metadata?.length)modules.backups.restoreBackupMetadataDrafts(draft.backup_metadata);
      for(const meta of draft.plan_meta||[]){
        feature.planNameDrafts.set(meta.key,meta.name);feature.planNoteDrafts.set(meta.key,meta.note);if(meta.original)feature.planMetaOriginals.set(meta.key,meta.original);
      }
      if(draft.alchemy_plan_meta?.length)modules.alchemy.restoreAlchemyPlanMetadata(draft.alchemy_plan_meta);
      if(numeric.length){for(const apply of numeric)apply();}
      else if(draft.character)modules.app.navigate('workspace');else if(draft.alchemy||draft.alchemy_plan_meta?.length)modules.app.navigate('alchemy');else if(draft.migration)modules.app.navigate('migration');else if(draft.manual)modules.app.navigate('manual');else if(draft.comparison)modules.app.navigate('inventory');else if(draft.settings)modules.app.navigate('settings');else if(draft.backup_destination||draft.play)modules.app.navigate('play-settings');else if(draft.backup_metadata?.length)modules.app.navigate('backups');
      if(draft.plan_meta?.length)renderPendingPlanNames();
      if(open)open();
      dom.toast('已找回原始草稿；未计算、未提交局势、未应用设置。');dom.inlineError(dom.$('#draft-error'),'');
    }catch(error){dom.inlineError(dom.$('#draft-error'),error.message);dom.toast(error.message,true);}
  }

  function initExitLifecycle() {
    env.window.addEventListener('beforeunload',event=>{if(sendFinalWebDraft('report')||!api.token&&feature.webDirtySummary().length){event.preventDefault();event.returnValue='';}});
    env.window.addEventListener('pagehide',()=>{sendFinalWebDraft('unregister');feature.webDraftReceipt=null;});
  }

  function initWorkspace() {
    dom.$('#detail-dialog').addEventListener('close',returnWorkspaceDetailFocus);
    dom.$('#workspace-confirm-form').addEventListener('submit',async event=>{event.preventDefault();if(!dom.$('#workspace-confirm-check').checked||!feature.workspaceConfirmation||dom.$('#workspace-confirm-submit').disabled)return;const serial=feature.workspaceConfirmSerial,payload=feature.workspaceConfirmation;dom.$('#workspace-confirm-submit').disabled=true;try{if(payload.localOpenPlan){const captured=feature.currentWebDraft();await api.post('/api/session-exit',{action:'save-draft',surface_id:feature.webSurfaceId,kind:'web-session',label:'打开其他方案前的未完成草稿',draft:captured.draft});if(serial!==feature.workspaceConfirmSerial)return;const pending=payload.localOpenPlan;dom.$('#workspace-confirm').close();const applied=await openPlan(pending.id,pending.opened,true);dom.toast(applied===false?'原有草稿副本已保留；读取期间有新编辑，所选方案尚未载入。':'原有草稿副本已保留；所选方案已打开。');return;}if(payload.localReload){const id=payload.localReload;const opened=await api.getJSON('/api/workspace/plan?'+new env.URLSearchParams({id}));if(serial!==feature.workspaceConfirmSerial)return;if(modules.rules.numericalDetail?.savedPlan?.id===id)modules.rules.cancelNumericalDetail();modules.rules.fixedNumericalDrafts.delete(id);modules.rules.numericalFormDrafts.delete('plan:'+id);feature.planNameDrafts.delete(id);feature.planNoteDrafts.delete(id);modules.alchemy.clearAlchemyPlanMetadata(id);feature.planDraft=null;dom.$('#plan-dialog').close();dom.$('#workspace-confirm').close();await openPlan(id,opened,true);return;}const result=await api.post('/api/workspace',payload);if(serial!==feature.workspaceConfirmSerial)return;dom.$('#workspace-confirm').close();dom.toast(result.mode?(result.primary_missing?(result.mode==='recover'?`已从所选健康副本恢复 ${result.recovered_count} 条记录；现有副本仍保留。`:'已建立空资料库；现有副本原字节仍保留。'):(result.mode==='recover'?`已完整保留原件，并恢复 ${result.recovered_count} 条健康记录`:'已完整保留原件并建立空资料库')):'方案已删除');await feature.loadWorkspace();}catch(error){if(serial===feature.workspaceConfirmSerial)dom.inlineError(dom.$('#workspace-confirm-error'),error.message);}finally{if(serial===feature.workspaceConfirmSerial)dom.$('#workspace-confirm-submit').disabled=false;}});
    dom.$('#workspace-confirm-close').addEventListener('click',()=>dom.$('#workspace-confirm').close());
    dom.$('#workspace-confirm').addEventListener('close',()=>{feature.workspaceConfirmSerial++;feature.workspaceConfirmation=null;});
    dom.$('#workspace-repair').addEventListener('click',async()=>{const serial=feature.workspaceConfirmSerial;try{const preview=await api.post('/api/workspace',{action:'repair-preview'});if(serial!==feature.workspaceConfirmSerial||store.view!=='workspace')return;showWorkspaceRecoveryPreview(preview);}catch(error){if(serial===feature.workspaceConfirmSerial)dom.inlineError(dom.$('#workspace-error'),error.message);}});
    dom.$('#workspace-import').addEventListener('change',async event=>{const file=event.target.files[0];if(!file)return;try{if(file.size>1048576)throw new Error('资料库文件不能超过 1 MiB');if(!api.token)throw new Error('助手未连接，请恢复后重试');const response=await env.fetch('/api/workspace/import',{method:'POST',headers:{'Content-Type':'application/json','X-Companion-Token':api.token},body:await file.text()}),result=await response.json();if(!response.ok)throw new Error(result.error||'导入失败');await feature.loadWorkspace();dom.toast(`已合并 ${result.plans_added||0} 个方案、${result.favorites_added||0} 项收藏；冲突另存 ${result.conflicting_plans_kept_as_copies||0} 个副本；已存在跳过 ${result.plans_skipped||0} 个方案。`);}catch(error){dom.inlineError(dom.$('#workspace-error'),error.message);}finally{event.target.value='';}});
    dom.$('#workspace-refresh').addEventListener('click',feature.loadWorkspace);
    for(const id of ['workspace-search','workspace-kind','workspace-sort'])dom.$('#'+id).addEventListener(id==='workspace-search'?'input':'change',renderWorkspace);
    dom.$('#workspace-reset').addEventListener('click',()=>{dom.$('#workspace-search').value='';dom.$('#workspace-kind').value='all';dom.$('#workspace-sort').value='updated';renderWorkspace();dom.$('#workspace-search').focus();});
    dom.$('#workspace-search').addEventListener('keydown',event=>{if(event.key==='ArrowDown'){event.preventDefault();dom.$('#workspace-plans button')?.focus();}});
    dom.$('#plan-reload').addEventListener('click',()=>{if(feature.planDraft?.existing){feature.planNameDrafts.set(feature.planDraft.existing.id,dom.$('#plan-name').value);feature.confirmReloadSavedPlan(feature.planDraft.existing.id);}});
    dom.$('#plan-form').addEventListener('submit',event=>{event.preventDefault();savePlan();});
    dom.$('#plan-update').addEventListener('click',()=>savePlan(true));
    dom.$('#plan-close').addEventListener('click',()=>dom.$('#plan-dialog').close());
    dom.$('#plan-dialog').addEventListener('close',()=>{
      if(feature.planDraft){
        const key=feature.planDraftKey(feature.planDraft),name=dom.$('#plan-name').value,note=dom.$('#plan-note').value,original=feature.planMetaOriginals.get(key);
        modules.alchemy.rememberAlchemyPlanMetadata(feature.planDraft,name,note);
        if(original&&name===original.name&&note===original.note){
          feature.planNameDrafts.delete(key);feature.planNoteDrafts.delete(key);feature.planMetaOriginals.delete(key);
        }else{feature.planNameDrafts.set(key,name);feature.planNoteDrafts.set(key,note);}
      }
      feature.planDialogSerial++;feature.planDraft=null;renderPendingPlanNames();
    });
    dom.$('#manual-save').addEventListener('click',()=>{if(!dom.validRawNumericForm(dom.$('#manual-form')))return;feature.openPlanSave({kind:'manual',entry:null,params:manualPayload(),source:feature.manualSavedPlan?feature.cleanStoredOrigin(feature.manualSavedPlan.origin):{mode:'manual',snapshot_at:null,slot:null}},feature.manualSavedPlan,'手动局势','manual');});
    dom.$('#manual-form').addEventListener('input',()=>{feature.manualUnsaved=true;dom.$('#manual-draft-status').textContent='局势草稿已修改，尚未提交；切换页面、错误或重连后仍保留。';});
    dom.$('#decision-options').addEventListener('click',event=>{
      const button=event.target.closest?.('button[data-resource-index]');
      const option=button&&feature.decisionState?.options?.[Number(button.dataset.resourceIndex)];
      if(option)openDecisionReference({...option,source_label:option.source?.label},'resource');
    });
    dom.$('#advice-list').addEventListener('click',event=>{
      const button=event.target.closest?.('button[data-risk-id]');if(!button)return;
      const risk=feature.decisionState?.risks?.find(row=>row.id===button.dataset.riskId);
      const ref=risk?.references?.[Number(button.dataset.referenceIndex)];if(!ref)return;
      if(isEquipmentRisk(risk,ref))modules.compare.compareRiskReference({...ref,location:risk.id.slice('strength_'.length)});
      else openDecisionReference(ref,'reference');
    });
    for(const type of ['click','keydown'])dom.$('#hero-tags').addEventListener(type,activateBuffTag);
    dom.$('#plan-form').addEventListener('input',()=>{if(feature.planDraft){const key=feature.planDraftKey(feature.planDraft);feature.planNameDrafts.set(key,dom.$('#plan-name').value);feature.planNoteDrafts.set(key,dom.$('#plan-note').value);modules.alchemy.rememberAlchemyPlanMetadata(feature.planDraft,dom.$('#plan-name').value,dom.$('#plan-note').value);}});
    feature.webSurfaceId = 'web-'+modules.app.panelClient.replace(/-/g,'');
    dom.$('#settings-recovery-form').addEventListener('submit',event=>{event.preventDefault();finishSettingsRecoveryChoice(Object.fromEntries(dom.$$('[data-settings-recovery-key]').map(input=>[input.dataset.settingsRecoveryKey,input.value])));});
    dom.$('#settings-recovery-cancel').addEventListener('click',()=>finishSettingsRecoveryChoice(null));
    dom.$('#settings-recovery-dialog').addEventListener('cancel',event=>{event.preventDefault();finishSettingsRecoveryChoice(null);});
    dom.$('#session-exit-save').addEventListener('click',()=>decideWebExit('saved'));
    dom.$('#session-exit-discard').addEventListener('click',()=>decideWebExit('discard'));
    dom.$('#session-exit-cancel').addEventListener('click',()=>decideWebExit('cancel'));
    dom.$('#session-exit-dialog').addEventListener('cancel',event=>{event.preventDefault();decideWebExit('cancel');});
    initExitLifecycle();
    for(const name of ['input','change','submit','click'])env.document.addEventListener(name,event=>{if(feature.webEditingFrozen&&event.target.closest?.('form')){event.preventDefault();event.stopImmediatePropagation();}},true);
    for(const name of ['input','change'])env.document.addEventListener(name,event=>{
      const form=event.target.closest?.('form');
      if(form?.id==='settings-recovery-form'||feature.webEditingFrozen)return;
      if(form||event.target.closest?.('#view-migration')){feature.draftRecoveryEditGeneration++;queueWebDraftReport();}
    },true);
    env.document.addEventListener('click',()=>{
      if(api.token&&!feature.webEditingFrozen&&feature.webDraftReceipt&&feature.webDraftReceipt.edit!==feature.webEditorVersion())queueWebDraftReport();
    });
    dom.$('#draft-refresh').addEventListener('click',loadExitDrafts);
    dom.$('#draft-include-archived').addEventListener('change',loadExitDrafts);
    feature.manualAppliedRaw=captureNamedForm('#manual-form');
  }

  return Object.assign(feature, {
    initExitLifecycle, planDraftKey, planSource, originLabel, loadWorkspace,
    lookupCalculationOptions, referenceList, filterWorkspacePlans, cleanStoredOrigin,
    setDetailEntry, renderDetailTools, actualNumericalParams, openPlanSave, savePlan,
    confirmReloadSavedPlan, rememberWorkspaceDetailFocus, returnWorkspaceDetailFocus, openPlan,
    manualPayload, openWorkspaceConfirmation, showWorkspaceRecoveryPreview, renderDecisions,
    openBuffReference, openDecisionReference, refreshWorkspaceViews, webEditorVersion,
    captureNamedForm, prepareNamedForm, restoreNamedForm, chooseSettingsRecovery,
    finishSettingsRecoveryChoice, checkedSettingsRecovery, prepareSettingsRecovery,
    verifySettingsRecovery, applySettingsRecovery, compactNumeric, webDirtySummary, collectWebDraft,
    currentWebDraft, freezeWebEditing, renderWebExitReceipt, updateWebRecoveryStatus,
    reportWebExitSurface, requestWebSessionExit, handleWebExitState, renderExitParticipants,
    decideWebExit, loadExitDrafts, restoreNumericSession, loadUnfinishedDraft, initWorkspace,
  });
}
