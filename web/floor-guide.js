import { escapeHTML } from './core/dom.js';

export function createFloorGuide(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    floorGuide: {context:null,key:null,level:null,catalog:null,serial:0,signature:null,revealed:false,referenceStamp:null,nodes:new Map()},
  };

  function floorGuideContext(){return JSON.stringify([modules.app.snapshotViewOwner(),store.state?.revision,store.state?.settings_revision,store.state?.error,store.state?.stale,store.state?.data?.depth,store.state?.data?.branch,store.state?.data?.version,store.state?.data?.challenges_mask,store.state?.data?.challenges_known,store.state?.data?.hero?.level]);}

  function floorGuideKey(){return JSON.stringify([modules.app.snapshotViewOwner(),store.state?.data?.depth,store.state?.data?.branch,store.state?.data?.version,store.state?.data?.challenges_mask,store.state?.data?.challenges_known]);}

  function hideFloorContents(message='隐藏门、陷阱和未见物品需主动揭示。'){
    feature.floorGuide.revealed=false;dom.$('#floor-hidden-content').replaceChildren();dom.$('#floor-hidden-content').hidden=true;
    dom.$('#floor-hidden-count').textContent='尚未揭示';dom.$('#floor-hidden-status').textContent=message;dom.$('#floor-hidden-open').textContent='揭示本层隐藏内容';
  }

  function refreshFloorGuide(force=false){
    const context=floorGuideContext();if(!force&&context===feature.floorGuide.context)return;
    const key=floorGuideKey(),same=key===feature.floorGuide.key;feature.floorGuide.context=context;feature.floorGuide.key=key;feature.floorGuide.catalog=null;
    const level=store.state?.data?.hero?.level,levelChanged=level!==feature.floorGuide.level;feature.floorGuide.level=level;
    const serial=++feature.floorGuide.serial;hideFloorContents('保存快照更新后，隐藏内容需重新主动揭示。');dom.$('#floor-hidden-open').disabled=true;
    dom.inlineError(dom.$('#floor-guide-error'),'');
    if(!same){feature.floorGuide.signature=null;feature.floorGuide.nodes.clear();dom.$('#floor-monsters-list').replaceChildren();dom.$('#floor-monsters-count').textContent='';}
    else if(levelChanged){
      feature.floorGuide.signature=null;
      for(const row of feature.floorGuide.nodes.values())if(row.content){
        if(row.content.contains(env.document.activeElement))row.summary.focus();
        row.content.replaceChildren();row.content.textContent='角色等级已变化，正在更新数值与掉落条件…';
      }
    }
    if(!store.state?.data||store.state.error||store.state.settings.mode!=='save'){
      feature.floorGuide.signature=null;feature.floorGuide.nodes.clear();dom.$('#floor-monsters-list').replaceChildren();dom.$('#floor-monsters-count').textContent='';
      dom.$('#floor-guide-title').textContent='当前楼层';dom.$('#floor-guide-source').textContent=store.state?.settings?.mode==='manual'?'手动局势不提供本层探查。':'游戏保存后，自动显示本层资料。';
      dom.$('#floor-monsters-note').textContent='连接有效存档后显示本层生成规则。';dom.$('#floor-monsters-brief').textContent=dom.$('#floor-guide-source').textContent;return;
    }
    dom.$('#floor-guide-title').textContent=`第 ${store.state.data.depth} 层${store.state.data.branch?' · 支线 '+store.state.data.branch:''}`;
    dom.$('#floor-guide-source').textContent='正在读取本层资料…';dom.$('#floor-monsters-brief').textContent='正在核对本层生成规则…';
    void loadFloorGuide(serial,context,key);
  }

  async function loadFloorGuide(serial,context,key){
    try{
      const catalog=await api.post('/api/scouting',{action:'catalog'});
      if(serial!==feature.floorGuide.serial||context!==floorGuideContext())return;
      if(catalog.source.depth!==store.state.data.depth||catalog.source.branch!==store.state.data.branch)throw new Error('角色正在换层，请等待保存完成后刷新。');
      if((catalog.source.challenges_mask??null)!==(store.state.data.challenges_mask??null)||Boolean(catalog.source.challenges_known)!==Boolean(store.state.data.challenges_known))throw new Error('挑战条件已变化，请等待保存快照更新后刷新。');
      feature.floorGuide.catalog=catalog;
      dom.$('#floor-guide-source').textContent=`槽位 ${catalog.source.slot} · ${dom.fmtTime(catalog.source.modified)} 保存${store.state.stale?' · 旧快照':''}`;
      dom.$('#floor-monsters-note').textContent=catalog.encounters.note;dom.$('#floor-monsters-brief').textContent=catalog.encounters.rows.length?'生成候选，非已在场。展开看数值、掉落与条件。':catalog.encounters.note;
      dom.$('#floor-hidden-open').disabled=!catalog.supported||!catalog.floors.some(f=>f.current&&f.available);
      renderFloorMonsters(catalog,key);
    }catch(error){if(serial===feature.floorGuide.serial){dom.inlineError(dom.$('#floor-guide-error'),error.message);dom.$('#floor-guide-source').textContent='本层资料尚未读取；可点击刷新重试。';dom.$('#floor-monsters-brief').textContent='本层怪物资料尚未确认，请刷新重试。';}}
  }

  function renderFloorMonsters(catalog,key){
    const rows=catalog.encounters.rows,signature=JSON.stringify([key,catalog.source.hero_level,rows]);
    feature.floorGuide.referenceStamp=[store.state.started,store.state.settings.save_root,store.state.settings.mode,catalog.source.slot,store.state.revision,catalog.source.modified];
    dom.$('#floor-monsters-count').textContent=`${rows.length} 种`;
    if(signature===feature.floorGuide.signature)return;
    const previous=new Map([...feature.floorGuide.nodes].map(([id,row])=>[id,{open:row.node.open,focused:row.node.contains(env.document.activeElement)}]));
    feature.floorGuide.signature=signature;feature.floorGuide.nodes=new Map();const target=dom.$('#floor-monsters-list');target.replaceChildren();
    let focus=null;const reopen=[];
    function remember(id,node,summary,content=null){const before=previous.get(id);node.open=Boolean(before?.open);feature.floorGuide.nodes.set(id,{node,summary,content});if(before?.focused)focus=summary;}
    const groups=new Map();
    for(const row of rows){
      if(!row.fold_group||groups.has(row.fold_group))continue;
      const wrapper=env.document.createElement('details');wrapper.className='floor-monster-group';
      const heading=env.document.createElement('summary');heading.textContent=`${row.fold_group} · ${rows.filter(r=>r.fold_group===row.fold_group).length} 种`;
      const content=env.document.createElement('div');wrapper.append(heading,content);remember('group:'+row.fold_group,wrapper,heading);groups.set(row.fold_group,{wrapper,content,attached:false});
    }
    for(const row of rows){
      let container=target;
      if(row.fold_group){const group=groups.get(row.fold_group);if(!group.attached){target.append(group.wrapper);group.attached=true;}container=group.content;}
      const card=env.document.createElement('details');card.className='floor-monster';
      const hero=catalog.source.hero_level??1,referenceDepth=row.reference_depth??catalog.source.depth,referenceParams={depth:referenceDepth,hero_level:hero,loot_count:0,...(row.reference_params||{})};
      function openMonsterReference(){
        if(key!==feature.floorGuide.key||signature!==feature.floorGuide.signature)return;
        const fieldOrigins=row.reference_depth==null?{}:{depth:'召唤规则固定等效层数，非当前楼层'};
        for(const challenge of ['stronger_bosses','no_herbalism'])if(row.reference_params?.[challenge]!=null)fieldOrigins[challenge]=catalog.source.challenges_known?'所选存档已保存的挑战条件':'挑战未知，按关闭此挑战假设';
        modules.app.showReference({id:row.id,name:row.name,lookup_context:{capture_context:true,ignore_drafts:true,stamp:feature.floorGuide.referenceStamp,params:referenceParams,field_origins:fieldOrigins,conditions:row.condition+'；累计生成示例0次（含成功偷取），未读取本局计数或敌人临时状态。'}},'4.0.2');
      }
      const summary=env.document.createElement('summary'),name=env.document.createElement('button'),brief=env.document.createElement('span');
      name.type='button';name.className='reference-link';name.setAttribute('aria-label',`打开${row.name}完整图鉴`);
      name.innerHTML=modules.references.referenceNameHTML(row.id,row.name);
      name.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();openMonsterReference();});
      modules.references.bindReferencePreview(name,row,{params:referenceParams});
      brief.textContent=`${row.group==='普通轮换'?'':row.group+' · '}生命 ${row.hp} · 普攻 ${row.damage} · 减伤 ${row.dr}`;summary.append(name,brief);
      const condition=env.document.createElement('p');condition.className='muted';condition.textContent=row.group+' · '+row.condition;
      const content=env.document.createElement('div'),retry=env.document.createElement('button');retry.type='button';retry.className='text-button';retry.textContent='重新读取怪物资料';retry.hidden=true;
      card.append(summary,condition,content,retry);container.append(card);
      let loaded=false,busy=false;
      async function load(){
        if(loaded||busy||key!==feature.floorGuide.key||signature!==feature.floorGuide.signature)return;
        busy=true;retry.hidden=true;content.textContent='正在读取数值与掉落概率…';
        try{
          const query=new env.URLSearchParams({id:row.id,...referenceParams});
          const response=await env.fetch('/api/values?'+query);const detail=await response.json();if(!response.ok)throw new Error(detail.error||'怪物资料读取失败');
          if(key!==feature.floorGuide.key||signature!==feature.floorGuide.signature)return;
          const calculationParams=(detail.inputs||[]).filter(field=>!['depth','hero_level','loot_count','wealth_bonus','stronger_bosses'].includes(field.key));
          const parameterNote=calculationParams.length?`<details class="numeric-note-details"><summary>参考参数与适用边界</summary><p class="muted">本次参考参数：${escapeHTML(calculationParams.map(field=>`${field.label}：${field.value}`).join('；'))}。未读取敌人的当前状态，可在完整资料调整。</p></details>`:'';
          const herbalismNote=row.reference_params?.no_herbalism==null?'':catalog.source.challenges_known?(row.reference_params.no_herbalism===1?' · 已确认荒芜之地，露珠可取得概率为0':' · 已确认未开启荒芜之地'):' · 挑战未知，暂按未开启荒芜之地参考';
          content.innerHTML=`<p class="muted">${row.reference_params?.stronger_bosses===1?'绝命头目初始生命及明确列出分支':'普通基础状态参考'}${herbalismNote} · 角色等级 ${hero}${catalog.source.hero_level==null?'（示例）':''} · 累计生成次数（含成功偷取）与财富有效加成都按0参考。完整资料可调整适用的次数、财富和挑战条件。</p>`+parameterNote+detail.blocks.map(modules.rules.exampleHTML).join('');
          const button=env.document.createElement('button');button.type='button';button.className='text-button';button.textContent='调整掉落次数等条件 / 查看来源';
          button.addEventListener('click',openMonsterReference);
          content.append(button);loaded=true;
        }catch(error){if(key===feature.floorGuide.key&&signature===feature.floorGuide.signature){content.textContent=error.message;retry.hidden=false;}}
        finally{busy=false;}
      }
      card.addEventListener('toggle',()=>{if(card.open)void load();});retry.addEventListener('click',load);
      remember('monster:'+(row.reference_key||row.id),card,summary,content);if(card.open)reopen.push(load);
    }
    if(focus)focus.focus();for(const load of reopen)void load();
  }

  async function revealFloorContents(){
    if(feature.floorGuide.revealed){hideFloorContents('隐藏内容已收起；游戏文件未改变。');return;}
    const catalog=feature.floorGuide.catalog;if(!catalog||dom.$('#floor-hidden-open').disabled)return;
    const serial=feature.floorGuide.serial,context=feature.floorGuide.context;dom.$('#floor-hidden-open').disabled=true;dom.inlineError(dom.$('#floor-guide-error'),'');
    dom.$('#floor-hidden-status').textContent='正在只读解析本层保存内容…';
    try{
      const result=await api.post('/api/scouting',{action:'floor',depth:catalog.source.depth,branch:catalog.source.branch,expected:catalog.source.expected,reveal:true});
      if(serial!==feature.floorGuide.serial||context!==floorGuideContext())return;
      renderFloorContents(result);feature.floorGuide.revealed=true;dom.$('#floor-hidden-open').textContent='收起本层隐藏内容';
    }catch(error){if(serial===feature.floorGuide.serial){hideFloorContents('本次未揭示；请刷新后重试。');dom.inlineError(dom.$('#floor-guide-error'),error.message);}}
    finally{if(serial===feature.floorGuide.serial)dom.$('#floor-hidden-open').disabled=false;}
  }

  function renderFloorContents(result){
    const target=dom.$('#floor-hidden-content');target.replaceChildren();target.hidden=false;
    const hidden=result.features.filter(row=>row.hidden),unseen=result.traps.filter(row=>!row.visible);
    dom.$('#floor-hidden-count').textContent=`${hidden.filter(r=>r.terrain===16).length} 门 · ${unseen.length} 未显陷阱`;
    dom.$('#floor-hidden-status').textContent=`已主动揭示 · 楼层保存于 ${dom.fmtTime(result.source.floor_modified)} · 非实时视野`;
    const lines=[...hidden.filter(r=>r.terrain===16).map(r=>`${modules.scouting.scoutCoordinate(r)} ${r.name}`),...unseen.map(r=>`${modules.scouting.scoutCoordinate(r)} ${r.name}${r.active?'':' · 已失效'}`)];
    const list=env.document.createElement('ul');for(const text of lines.length?lines:['没有保存隐藏门或未显示的陷阱。']){const li=env.document.createElement('li');li.textContent=text;list.append(li);}target.append(list);
    const heaps=env.document.createElement('details'),heapHeading=env.document.createElement('summary');
    heaps.id='floor-hidden-heaps';heapHeading.textContent=`地上物品与容器 · ${result.heaps.length} 处`;heaps.append(heapHeading);
    if(result.heaps.length)target.append(heaps);
    for(const heap of result.heaps){
      const card=env.document.createElement('details'),heading=env.document.createElement('summary');heading.textContent=`${heap.name} ${modules.scouting.scoutCoordinate(heap)} · ${heap.items.length} 项${heap.seen?'':' · 未见'}${heap.hidden?' · 隐藏':''}`;card.append(heading);
      for(const item of heap.items){const button=env.document.createElement('button');button.type='button';button.className='text-button';button.textContent=`${item.name} ×${item.quantity}${item.cursed===true?' · 诅咒':''}`;button.addEventListener('click',()=>modules.scouting.showScoutedItem(item,result));card.append(button);}heaps.append(card);
    }
    const saved=env.document.createElement('details'),heading=env.document.createElement('summary');heading.textContent=`本层保存的生物 · ${result.mobs.length} 个`;saved.append(heading);
    const container=env.document.createElement('div');container.id='floor-saved-mobs';saved.append(container);target.append(saved);
    modules.scouting.scoutingCards('floor-saved-mobs',result.mobs,result,row=>`${row.hp==null?'生命未确认':'保存生命 '+row.hp}${row.ht==null?'':' / '+row.ht} · 所列物品为随身保存记录`,'没有保存生物。');
    const captured=modules.scouting.scoutingContext(),catalog=feature.floorGuide.catalog;
    const full=env.document.createElement('button');
    full.type='button';full.className='text-button';full.textContent='查看本层完整地图与资料';
    full.addEventListener('click',()=>{
      if(!feature.floorGuide.revealed||!target.contains(full)||catalog!==feature.floorGuide.catalog||captured!==modules.scouting.scoutingContext())return;
      modules.app.navigate('scouting');modules.forecast.showForecastWorkspace(false);
      modules.scouting.scoutSerial++;modules.scouting.scoutBusy=false;
      modules.scouting.renderScoutingCatalog(catalog);modules.scouting.scoutContext=captured;
      dom.inlineError(dom.$('#scout-error'),'');
      dom.$('#scout-floor').value=`${result.depth}:${result.branch}`;
      dom.$('#scout-reveal').checked=true;
      modules.scouting.renderScouting(result);modules.scouting.scoutingControls();
      dom.$('#scout-status').textContent='已揭示 · 仅存档内容';
      dom.$('#scout-note').textContent=result.note;
    });
    target.append(full);
  }

  function initFloorGuide() {
    dom.$('#floor-guide-refresh').addEventListener('click',()=>refreshFloorGuide(true));
    dom.$('#floor-hidden-open').addEventListener('click',revealFloorContents);
    if(store.state)refreshFloorGuide();
  }

  return Object.assign(feature, {
    refreshFloorGuide, revealFloorContents, initFloorGuide,
  });
}
