import { escapeHTML } from './core/dom.js';

import { createBackups } from './backups.js';
import { createReferences, publicReferenceId } from './references.js';
import { createRules } from './rules.js';
import { createCompare } from './compare.js';
import { createCharacter } from './character.js';
import { createWorkspace } from './workspace.js';
import { createAlchemy } from './alchemy.js';
import { createHelp } from './help.js';
import { createUpdates } from './updates.js';
import { createPlay } from './play.js';
import { createBackupWorkflows } from './backup-workflows.js';
import { createBackupLibraries } from './backup-libraries.js';
import { createBackupDestination } from './backup-destination.js';
import { createGlobalHistory } from './global-history.js';
import { createMigration } from './migration.js';
import { createScouting } from './scouting.js';
import { createFloorGuide } from './floor-guide.js';
import { createForecast } from './forecast.js';
import { createApi } from './core/api.js';
import { createDom } from './core/dom.js';
import { createStore } from './core/store.js';

export function createApp(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    names: {overview:'局势',inventory:'背包',scouting:'楼层探查',library:'图鉴',alchemy:'炼金计划',workspace:'方案与收藏',backups:'存档历史',migration:'搬机迁移',manual:'角色推演',settings:'连接设置',help:'帮助与关于','play-settings':'游戏跟随与快捷键'},
    icons: {WARRIOR:'⚔',MAGE:'✦',ROGUE:'◐',HUNTRESS:'➶',DUELIST:'⚔',CLERIC:'✧'},
    initialPanelPlan: null,
    initialPanelPlanHandled: false,
    lastRender: '',
    slotsSignature: '',
    libraryRequest: 0,
    libraryBrowseAll: false,
    viewPositions: new Map(),
    navigationBreakpoint: null,
    itemDisclosure: null,
    detailEntry: null,
    detailLibraryReturn: null,
    backupDialogTriggers: new Map(),
    manualFormGeneration: 0,
    searchTimer: undefined,
    libraryOffset: 0,
    settingsWriteGeneration: 0,
    settingsDrafts: new Set(),
    settingsRevision: null,
    settingsConflict: false,
    settingsFormGeneration: 0,
    settingsRequestSerial: 0,
    settingsBaseline: null,
    settingsChecks: new Set(['always-top','reveal']),
    directoryPickerBusy: false,
    polling: false,
    panelClient: null,
    panelAcknowledged: null,
    panelHandling: null,
    panelHeartbeatPending: false,
  };

  function libraryIsHome(){return !feature.libraryBrowseAll&&!dom.$('#library-search').value.trim()&&dom.$('#library-category').value==='全部';}

  async function action(work,target=null){try{await work();if(target)dom.inlineError(target,'');await feature.poll();}catch(error){if(target)dom.inlineError(target,error.message);else dom.toast(error.message,true);}}

  function navigate(next,historyMode='push'){
    if(!feature.names[next])next='overview';
    const changed=store.view!==next;

    if(changed)feature.viewPositions.set(store.view,env.window.scrollY);
    store.setView(next);
    for(const el of dom.$$('.view'))el.hidden=el.id!==`view-${next}`;
    for(const el of dom.$$('.nav')){el.classList.toggle('active',el.dataset.view===next);el.setAttribute('aria-current',el.dataset.view===next?'page':'false');}
    dom.$('#page-name').textContent=feature.names[next];
    env.document.title=feature.names[next]+' · 灯火';
    const hash=`#${next}`;
    if(changed&&historyMode==='push')env.history.pushState(null,'',hash);
    else if(env.location.hash!==hash||historyMode==='replace')env.history.replaceState(null,'',hash);
    if(next==='library'&&libraryIsHome())modules.workspace.loadWorkspace();
    else if(next==='library'&&!dom.$('#library-results').childElementCount)searchLibrary();
    if(next==='inventory')feature.renderInventory();if(next==='settings')loadSettings();if(next==='backups')modules.backups.loadBackups();
    if(next==='scouting')modules.scouting.loadScouting();
    if(next==='workspace')modules.workspace.loadWorkspace();
    if(next==='migration')modules.migration.loadMigration();
    if(next==='alchemy')modules.alchemy.loadAlchemy();
    if(next==='help')modules.help.loadHelp();
    if(next==='play-settings'){modules.play.loadPlaySettings();modules.backupDestination.loadBackupDestination();}
    if(changed||historyMode==='push'){
      const target=dom.$(`#view-${next}`),heading=target.querySelector('h1');
      const narrow=env.window.matchMedia('(max-width:800px)').matches;
      const start=narrow?target.getBoundingClientRect().top+env.window.scrollY:0;
      env.window.scrollTo({top:changed?Math.max(start,feature.viewPositions.get(next)||0):start,behavior:'instant'});
      if(narrow&&heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
    }
  }

  function setNavigationExpanded(expanded){dom.$('#main-nav').classList.toggle('expanded',expanded);dom.$('#nav-toggle').setAttribute('aria-expanded',String(expanded));dom.$('#nav-toggle').textContent=expanded?'收起 ▴':'页面 ▾';dom.$('#nav-toggle').setAttribute('aria-label',expanded?'收起全部页面':`展开全部${Object.keys(feature.names).length}个页面`);}

  function restoreNavigation(){
    const next=env.location.hash.slice(1);
    if(feature.names[next]&&store.view===next)return;
    feature.navigate(next,'restore');
  }

  function handlePageShortcut(event){
    const search=(event.ctrlKey&&!event.altKey&&event.key.toLowerCase()==='f')||(event.key==='/'&&!['INPUT','TEXTAREA','SELECT'].includes(env.document.activeElement?.tagName));
    if(event.key!=='F1'&&!search)return;
    event.preventDefault();
    const dialogs=dom.$$('dialog[open]');
    if(dialogs.some(dialog=>dialog.id!=='detail-dialog'))return;
    dialogs.forEach(dialog=>dialog.close());
    if(event.key==='F1')feature.navigate('help');
    else{feature.navigate('library');dom.$('#library-search').focus();dom.$('#library-search').select();}
  }

  function renderStatus(){
    const banner=dom.$('#connection-banner');const isManual=store.state.settings.mode==='manual';
    const waiting=store.state.waiting_for_save;
    dom.$('#refresh').textContent=isManual?'↻ 更新提示':'↻ 刷新存档';
    const ago=store.state.age_seconds===null?'尚未读取':store.state.age_seconds<60?`${Math.floor(store.state.age_seconds)} 秒前`:store.state.age_seconds<3600?`${Math.floor(store.state.age_seconds/60)} 分钟前`:store.state.age_seconds<86400?`${Math.floor(store.state.age_seconds/3600)} 小时前`:`${Math.floor(store.state.age_seconds/86400)} 天前`;
    const origin=isManual?'手动输入':`槽位 ${store.state.active_slot ?? '—'} · 存档快照`;
    banner.className='connection-banner'+(store.state.error?' error':store.state.stale?'':' fresh');
    let text=store.state.error || (waiting?'等待游戏保存 · 自动连接，无需先配置':isManual?`手填局势 · ${ago}${store.state.stale?' · 已过期':''}`:`槽位 ${store.state.active_slot??'—'} · 第 ${store.state.data?.depth??'—'} 层 · ${dom.shortTime(store.state.modified)} 保存${store.state.stale?' · 旧快照':''}`);
    banner.title=waiting?'游戏保存后自动连接，无需先配置':isManual?'手填条件不会自动跟随游戏':`${dom.fmtTime(store.state.modified)} 保存 · ${ago} · 不是逐回合实时状态，行动前核对游戏画面`;
    if(store.state.warning && !store.state.error)text+=' '+store.state.warning;
    if(store.state.configuration_notice)text+=' '+store.state.configuration_notice;
    if(store.state.settings.reveal)text+=' · 剧透模式已开启';
    banner.textContent=text;
    const overviewSource=dom.$('#overview-source');
    overviewSource.textContent=overviewSourceWarning(store.state);overviewSource.hidden=!overviewSource.textContent;
    dom.$('#advice-source').textContent=store.state.error?'快照不可用；请恢复连接后重新核对。':waiting?'等待游戏保存。':`${isManual?'你填写的局势':`最近保存的状态 · ${origin}`} · ${dom.fmtTime(store.state.modified)} · ${ago}。${store.state.stale?'信息已过期，先核对游戏画面。':'行动前核对游戏画面。'}${isManual?'手填信息不会自动跟随游戏。':'不是逐回合实时状态。'}`;
    dom.$('#sidebar-dot').className='dot '+(store.state.error?'error':store.state.stale?'stale':'live');
    dom.$('#connection-short').textContent=store.state.error?'等待可读存档':waiting?'已就绪 · 等待游戏':isManual?'手动局势':store.state.stale?'旧快照 · 等待更新':'正在跟随存档';
    dom.$('#catalog-version').textContent=store.state.catalog_version;dom.$('#library-count').textContent=`${store.state.catalog_count} 条官方资料`;
    const stop=store.state.settings.stop_at;let countdown='';if(stop){const minutes=Math.max(0,Math.ceil((new env.Date(stop).getTime()-env.Date.now())/60000));countdown=`${Math.floor(minutes/60)} 时 ${minutes%60} 分后停止`;}dom.$('#stop-countdown').textContent=countdown;
    const sig=JSON.stringify(store.state.slots.map(row=>[row.id,row.valid,row.hero_class,row.depth]))+store.state.settings.slot;
    if(sig!==feature.slotsSignature){feature.slotsSignature=sig;dom.$('#slot').innerHTML='<option value="auto">自动跟随最新存档</option>'+Array.from({length:6},(_,i)=>{const row=store.state.slots.find(row=>row.id===i+1);return `<option value="${i+1}">槽位 ${i+1}${row?.valid?` · 第 ${escapeHTML(row.depth)} 层`:' · 暂无可读角色'}</option>`;}).join('');dom.$('#slot').value=String(store.state.settings.slot);}
  }

  function buffReferenceLabel(buff,hero){
    if(buff.reference_id!=='actors.buffs.healing')return buff.name;
    const source=store.state.settings.mode==='manual'?'手动局势':'最近保存';
    const remaining=Number.isInteger(buff.left)?`剩余治疗 ${buff.left}`:'治疗条件不完整';
    const next=Number.isInteger(buff.next_heal)?`；按该局势下一次可回 ${Math.min(buff.next_heal,Math.max(0,hero.ht-hero.hp))} 生命`:'';
    return `${buff.name} · ${source}：${remaining}${next}`;
  }

  function snapshotViewOwner(){return JSON.stringify([store.state?.started,store.state?.settings?.save_root,store.state?.settings?.mode,store.state?.active_slot,store.state?.run_id]);}

  function overviewAdviceLead(body){
    const sentences=String(body||'').match(/[^。！？\n]+[。！？]?/g)||[];
    return (sentences.find(text=>/不能|无法|不恢复|未确认|需要回合/.test(text))||sentences[0]||'').trim();
  }

  function overviewResourceUse(identity){
    return {
      'items.potions.exotic.potionofshielding':['获得逐渐衰减的护盾','不恢复生命；受伤会消耗护盾'],
      'items.potions.potionofinvisibility':['暂时隐形，便于脱离接触','多数攻击和施法会解除隐形'],
      'items.scrolls.scrollofteleportation':['转移到本层另一处','落点不能指定；特殊楼层另有限制'],
      'items.stones.stoneofblink':['向所选位置定向转移','需核对距离与障碍，不能保证安全'],
    }[identity];
  }

  function overviewResourceSummary(option){
    if(option.restriction||option.calculation_missing)return [option.restriction,option.calculation_missing&&'计算前需核对：'+option.calculation_missing].filter(Boolean).join('；');
    const values=option.values||[],extra=values.find(value=>value.label==='再次喝药的额外实际恢复');
    if(option.comparison&&extra){
      const wait=values.find(value=>value.label==='等待当前治疗 · 首次实际恢复'),drink=values.find(value=>value.label==='再次喝已知治疗药剂 · 首次实际恢复');
      return [wait&&drink&&`再喝一瓶 · 首次恢复 ${wait.value} → ${drink.value} HP`,`${wait&&drink?'最终额外恢复':'再喝一瓶 · 额外恢复'} ${extra.value} HP`].filter(Boolean).join(' · ');
    }
    if(option.entry?.startsWith('items.food.')){
      const nutrition=['已知诅咒丰饶之角下的参考恢复','饥饿游戏基础饱食恢复','恢复饱食'].map(label=>values.find(value=>value.label===label)).find(Boolean);
      const cost=values.find(value=>value.label==='进食耗时');
      return [nutrition&&`每份参考饱食 ${nutrition.value}${nutrition.unit?' '+nutrition.unit:''}`,cost&&`基础进食耗时 ${cost.value} ${cost.unit||'回合'}`].filter(Boolean).join(' · ')||option.purpose||'查看资料与条件';
    }
    const instant=option.healing_timing==='instant',gradual=option.healing_timing==='gradual';
    const chosen=extra?[extra]:values.filter(value=>['首次恢复','最终实际恢复','实际新增屏障'].includes(value.label)
      &&!(instant&&value.label==='最终实际恢复')&&!(value.label==='实际新增屏障'&&Number(value.value)===0));
    const healing=option.entry==='items.potions.potionofhealing';
    const selected=chosen.length?chosen:values.slice(0,2),labels={'首次恢复':`${healing?'单瓶':'本次使用'} · ${instant?'即时恢复':'首次恢复'}`,'最终实际恢复':healing||gradual?'逐回合合计':'最终恢复','再次喝药的额外实际恢复':'再喝一瓶 · 额外恢复'};
    let summary=selected.map(value=>`${labels[value.label]||value.label} ${value.value}${value.unit?' '+value.unit:''}`).join(' · ');
    if(option.entry==='items.waterskin'){
      const consumed=values.find(value=>value.label==='本次消耗露珠'),remaining=values.find(value=>value.label==='饮用后剩余露珠');
      if(consumed&&remaining){
        if(Number(consumed.value)===0&&Number(remaining.value)===0)return '水袋已空';
        summary+=`${summary?' · ':''}消耗 ${consumed.value} 滴，剩 ${remaining.value} 滴`;
      }
    }
    return summary||overviewResourceUse(option.entry)?.[0]||option.purpose||'查看资料与条件';
  }

  function overviewResourceAssumption(option){
    if(option.restriction||option.calculation_missing)return '';
    const use=overviewResourceUse(option.entry);if(use)return use[1];
    if(!option.values?.length)return '';
    if(option.entry==='items.waterskin'&&option.values.some(value=>value.label==='本次消耗露珠'&&Number(value.value)===0)&&option.values.some(value=>value.label==='饮用后剩余露珠'&&Number(value.value)===0))return '';
    if(option.entry==='items.waterskin')return option.healing_timing==='gradual'?'假设期间不再受伤；不含已有治疗，不能直接相加。':'不含已有治疗。';
    if(option.entry==='items.potions.potionofhealing')return '逐回合生效；假设期间不再受伤。';
    if(option.entry?.startsWith('items.food.')){
      if(option.food_reference?.summary_note)return option.food_reference.summary_note;
      const labels=new Set(option.values.map(value=>value.label)),conditions=[];
      if(labels.has('饥饿游戏基础饱食恢复'))conditions.push('饥饿游戏');
      if(labels.has('已知诅咒丰饶之角下的参考恢复'))conditions.push('已知诅咒丰饶之角');
      if(option.entry.endsWith('mysterymeat'))conditions.push('生肉可能附带负面状态');
      else if(/\.(pasty|blandfruit|frozencarpaccio|phantommeat)$/.test(option.entry))conditions.push('特殊效果另见说明');
      conditions.push('非即时回血，进食时敌人仍会行动');
      return conditions.join('；');
    }
    return '';
  }

  function overviewSourceWarning(snapshot){
    if(!snapshot)return '助手连接已中断，上一局势已失效。';
    if(snapshot.error)return '存档读取受阻 · '+snapshot.error;
    if(snapshot.waiting_for_save)return '';
    if(snapshot.settings.mode==='manual')return '手填局势 · 不会自动跟随游戏。';
    return [snapshot.stale?`旧快照 · ${dom.shortTime(snapshot.modified)} 保存，行动前请核对游戏。`:'',snapshot.warning].filter(Boolean).join(' ');
  }

  function renderAdvice(tips){
    const target=dom.$('#advice-list'),owner=feature.snapshotViewOwner(),signature=JSON.stringify([owner,tips]);
    if(target._lampAdviceSignature===signature)return;
    const sameOwner=target._lampAdviceOwner===owner,previous=new Map();let focused=null;
    if(sameOwner)for(const article of target.querySelectorAll('article')){
      const id=article.dataset.tipId,details=article.querySelector('details');
      if(previous.has(id)){previous.set(id,null);continue;}
      previous.set(id,details.open);if(details.querySelector('summary')===env.document.activeElement)focused=id;
    }
    const priorSecondary=target.querySelector('.overview-secondary'),secondaryOpen=sameOwner&&priorSecondary?.open,secondaryFocus=sameOwner&&priorSecondary?.querySelector('summary')===env.document.activeElement;
    const routine=new Set(['class','unknown','strength_potion','upgrade_scroll']),primary=[],secondary=[];
    const row=t=>`<article class="advice ${escapeHTML(t.severity)}" data-tip-id="${escapeHTML(t.id)}"${t.severity==='critical'?' role="alert"':''}><details><summary><span class="advice-head">${t.severity==='critical'?'<span class="severity">优先处理</span>':''}<strong>${escapeHTML(t.title)}</strong></span><span class="overview-lead">${escapeHTML(overviewAdviceLead(t.body))}</span></summary><div class="overview-advice-detail"><p>${escapeHTML(t.body)}</p><p class="overview-tip-basis">${escapeHTML(t.basis)}</p></div></details></article>`;
    for(const tip of tips)(routine.has(tip.id)&&tip.severity==='info'?secondary:primary).push(row(tip));
    const preparation=[...new Set(tips.filter(t=>routine.has(t.id)&&t.severity==='info').map(t=>t.id==='class'?'职业准备':t.id==='unknown'?'鉴定与未知':'装备准备'))].join(' · ');
    target.innerHTML=(primary.length?primary.join(''):'<p class="overview-empty">当前没有额外行动提示。</p>')+(secondary.length?`<details class="overview-secondary"><summary>${escapeHTML(preparation)}</summary>${secondary.join('')}</details>`:'');
    const nextSecondary=target.querySelector('.overview-secondary');if(nextSecondary){nextSecondary.open=!!secondaryOpen;if(secondaryFocus)nextSecondary.querySelector('summary').focus({preventScroll:true});}
    const counts=new Map();for(const tip of tips)counts.set(String(tip.id),(counts.get(String(tip.id))||0)+1);
    for(const article of target.querySelectorAll('article')){
      const id=article.dataset.tipId,details=article.querySelector('details');
      if(counts.get(id)!==1||previous.get(id)==null)continue;
      details.open=previous.get(id);if(id===focused)details.querySelector('summary').focus({preventScroll:true});
    }
    target._lampAdviceOwner=owner;target._lampAdviceSignature=signature;
  }

  function renderItemButtons(target,items,markup,reference){
    const owner=feature.snapshotViewOwner(),sameOwner=target._lampItemOwner===owner;
    const identity=item=>JSON.stringify([item.key,item.name,item.location,item.user_note||null]);
    let focused=null;const prior=target._lampItems||[],oldButtons=Array.from(target.querySelectorAll('button'));
    const oldIndex=oldButtons.indexOf(env.document.activeElement);
    if(sameOwner&&oldIndex>=0&&prior[oldIndex]){
      const key=identity(prior[oldIndex]);if(prior.filter(item=>identity(item)===key).length===1)focused=key;
    }
    if(target._lampItemMarkup!==markup||!sameOwner){target.innerHTML=markup;target._lampItemMarkup=markup;}
    const buttons=Array.from(target.querySelectorAll('button'));
    buttons.forEach((button,index)=>{button.onclick=()=>feature.showItem(items[index],reference);modules.references.bindReferencePreview(button,{id:items[index].key,name:items[index].name},{item:items[index]});});
    // Rebind unchanged nodes to the new snapshot too: their click must not use an old source stamp.
    if(focused!==null){const matches=items.map((item,index)=>identity(item)===focused?index:-1).filter(index=>index>=0);if(matches.length===1&&buttons[matches[0]]!==env.document.activeElement)buttons[matches[0]]?.focus({preventScroll:true});}
    target._lampItemOwner=owner;target._lampItems=items;
  }

  function render(){
    modules.updates.renderUpdate();
    feature.renderStatus();const key=JSON.stringify([store.state.revision,store.state.error,store.state.active_slot,store.state.settings.mode,store.state.waiting_for_save]);if(key===feature.lastRender)return;feature.lastRender=key;
    const data=store.state.data;dom.$('#empty-state').hidden=!!data;dom.$('#adventure').hidden=!data;
    dom.$('#empty-title').textContent=store.state.error?'暂时读不到冒险状态':'等待游戏保存';
    dom.$('#empty-description').textContent=store.state.error || '保存一局后显示相关提示，也可先查图鉴。';
    dom.$('#empty-options').open=!!store.state.error;
    if(!data){feature.renderInventory();return;}
    const hero=data.hero;dom.$('#overview-character-brief').textContent=`${hero.class} · 等级 ${hero.level}`;dom.$('#hero-icon').textContent=feature.icons[hero.class_id] || '✦';dom.$('#hero-title').textContent=`${hero.class} · 等级 ${hero.level}`;dom.$('#hero-subtitle').textContent=`${data.region} / ${store.state.settings.mode==='manual'?'手动局势':`存档槽位 ${store.state.active_slot}`} / ${data.version?`存档版本码 ${data.version}`:'手动数据'}`;
    dom.$('#hero-tags').innerHTML=[...data.buffs.map(b=>`<span class="tag warn">${escapeHTML(buffReferenceLabel(b,hero))}</span>`),...data.challenges.map(c=>`<span class="tag">${escapeHTML(c)}</span>`)].join('');
    const ratio=Math.max(0,Math.min(1,hero.hp/hero.ht));dom.$('#health').textContent=`${hero.hp} / ${hero.ht}`;dom.$('#health-percent').textContent=`${Math.round(ratio*100)}%`;dom.$('#health-bar').style.width=`${ratio*100}%`;dom.$('#health-bar').classList.toggle('low',ratio<.5);dom.$('#depth').textContent=`第 ${data.depth} 层`;dom.$('#region').textContent=data.region;dom.$('#strength').textContent=hero.strength;dom.$('#hunger').textContent=hero.hunger_label;dom.$('#resources').textContent=store.state.settings.mode==='manual'?'金币与炼金能量未填写':`金币 ${data.gold} · 炼金能量 ${data.energy ?? '未确认'}`;
    const urgentTips=data.tips.filter(tip=>tip.severity==='critical');dom.$('#overview-urgent').hidden=!urgentTips.length;dom.$('#overview-urgent-summary').textContent=urgentTips.map(tip=>tip.title).join('；');
    renderAdvice(data.tips);
    const equippedReference=itemSnapshotReference(),equipped=data.items.filter(item=>!['背包','收纳袋'].includes(item.location));
    dom.$('#overview-equipment-count').textContent=store.state.settings.mode==='manual'&&!equipped.length?'未填写':`${equipped.length} 件`;dom.$('#overview-map-brief').textContent=data.map?`第 ${data.depth} 层`:'暂无地图';
    renderItemButtons(dom.$('#equipped'),equipped,equipped.length?equipped.map(item=>`<button class="equipment-row">${modules.references.referenceImageHTML(publicReferenceId(item),item.name)}<span><strong class="reference-name">${escapeHTML(item.name)}</strong>${itemNoteLabel(item)}<small>${escapeHTML(item.details.join(' · ')) || '查看物品说明'}</small></span><span class="item-place">${escapeHTML(item.location)}</span></button>`).join(''):`<p class="muted">${store.state.settings.mode==='manual'?'手动模式未填写装备；请在游戏中核对。':'快照中暂无装备记录；新的游戏保存到达后会自动更新。'}</p>`,equippedReference);
    dom.$('#history').innerHTML=store.state.history.length?store.state.history.slice(0,5).map(row=>`<div class="history-row">${escapeHTML(row.text)}<time>${escapeHTML(dom.fmtTime(row.time))}</time></div>`).join(''):store.state.settings.mode==='manual'?'<p class="muted">手动局势不会自动跟随游戏；恢复自动读取后，会在这里记录保存时的血量和楼层变化。</p>':'<p class="muted">新的存档快照到达后，会在这里记录血量和楼层变化。</p>';
    feature.renderMap(data.map);feature.renderInventory();
  }

  function renderMapText(map){
    const summary=dom.$('#map-summary'),list=dom.$('#map-coordinate-list'),signature=JSON.stringify(map);dom.$('#map-coordinates').hidden=!map;
    if(list._lampMapSignature===signature)return;list._lampMapSignature=signature;list.replaceChildren();
    if(!map){summary.textContent='当前没有可用的地图快照；无位置或地形可读取。';return;}
    const labels={0:'深渊',1:'地面',2:'草地',3:'干涸水井',4:'墙壁',5:'门',6:'开启的门',7:'上行楼梯',8:'下行楼梯',9:'余烬',10:'锁住的门',11:'基座',12:'墙壁',13:'障碍物',14:'地面',15:'高草',16:'墙壁',17:'地面',18:'已发现陷阱',19:'失效陷阱',20:'地面',21:'锁住的楼梯',22:'解锁的楼梯',23:'不可通行的装饰',24:'水井',25:'雕像',26:'雕像',27:'书架',28:'炼金装置',29:'水地',30:'茂密犁草',31:'水晶门',32:'地面装饰',33:'不可通行的区域装饰',34:'不可通行的区域装饰',35:'矿晶',36:'巨石',37:'上行楼梯',38:'锁住的门',39:'水面装饰（不可通行）'};
    const coordinate=i=>`(${i%map.width+1}, ${Math.floor(i/map.width)+1})`;
    const hero=Number.isInteger(map.hero)&&map.hero>=0&&map.hero<map.tiles.length?map.hero:null,nearby=[];let count=0;
    map.tiles.forEach((tile,i)=>{if(tile<0)return;count++;const label=labels[tile]||`未知地形（编号 ${tile}，通行情况未确认）`;const li=env.document.createElement('li');li.textContent=`${coordinate(i)}：${label}${i===hero?' · 英雄位置':''}`;list.append(li);if(hero!==null&&[7,8,18,19,21,22,29,37].includes(tile)&&Math.max(Math.abs(i%map.width-hero%map.width),Math.abs(Math.floor(i/map.width)-Math.floor(hero/map.width)))<=3)nearby.push(`${label} ${coordinate(i)}`);});
    summary.textContent=`${hero===null?'英雄位置不可用':`英雄位置 ${coordinate(hero)}`}。已探索 ${count} 格。${nearby.length?'坐标附近：'+nearby.join('；'):'坐标附近没有已公开的水地、楼梯或陷阱记录'}。${map.caption||'最近保存的快照，非实时地图'}。`;
  }

  function renderMap(map){
    renderMapText(map);
    const canvas=dom.$('#map');canvas.hidden=!map;dom.$('#map-empty').hidden=!!map;dom.$('#map-caption').textContent=map?.caption || store.state.warning || '手动模式不提供地图。';if(!map)return;
    const ctx=canvas.getContext('2d');const width=460,height=320;ctx.fillStyle='#121914';ctx.fillRect(0,0,width,height);
    const visible=map.tiles.map((t,i)=>t>=0?i:-1).filter(i=>i>=0);if(map.hero!==null)visible.push(map.hero);if(!visible.length)return;
    const xs=visible.map(i=>i%map.width),ys=visible.map(i=>Math.floor(i/map.width));const minX=Math.max(0,Math.min(...xs)-2),maxX=Math.min(map.width-1,Math.max(...xs)+2),minY=Math.max(0,Math.min(...ys)-2),maxY=Math.min(map.height-1,Math.max(...ys)+2);const size=Math.max(2,Math.min(14,Math.floor(Math.min((width-30)/(maxX-minX+1),(height-30)/(maxY-minY+1)))));const ox=Math.floor((width-(maxX-minX+1)*size)/2),oy=Math.floor((height-(maxY-minY+1)*size)/2);
    const colors={0:'#080e0b',1:'#344133',2:'#42563a',3:'#51635a',4:'#687463',5:'#a2875d',6:'#645d42',7:'#8bb39d',8:'#d5bd82',9:'#78664d',10:'#a87e50',11:'#7c8168',12:'#687463',13:'#74604a',14:'#344133',15:'#527944',16:'#687463',17:'#344133',18:'#b57464',19:'#6f6152',20:'#344133',21:'#a87e50',22:'#d5bd82',23:'#74604a',24:'#698c88',25:'#74604a',26:'#74604a',27:'#74604a',28:'#74604a',29:'#426874',30:'#527944',31:'#a87e50',32:'#344133',33:'#74604a',34:'#74604a',35:'#74604a',36:'#74604a',37:'#8bb39d',38:'#a87e50',39:'#74604a'};
    for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++){const tile=map.tiles[y*map.width+x];if(tile<0)continue;ctx.fillStyle=colors[tile] || '#845c9e';ctx.fillRect(ox+(x-minX)*size,oy+(y-minY)*size,size-1,size-1);}
    if(map.hero!==null){const x=ox+(map.hero%map.width-minX)*size,y=oy+(Math.floor(map.hero/map.width)-minY)*size;ctx.fillStyle='#f4d69c';ctx.fillRect(x,y,size-1,size-1);ctx.strokeStyle='#fff0c9';ctx.lineWidth=1;ctx.strokeRect(x-2,y-2,size+3,size+3);}
  }

  function itemSnapshotReference(){return {items:store.state?.data?.items,inventorySnapshot:store.state?.inventory_snapshot,stamp:modules.rules.calculationStamp()};}

  function sameItemSnapshot(reference){const current=itemSnapshotReference();return !!store.state&&!store.state.error&&reference.inventorySnapshot===current.inventorySnapshot&&JSON.stringify(reference.stamp)===JSON.stringify(current.stamp);}

  function refreshItemDisclosure(){
    const disclosure=feature.itemDisclosure;if(!disclosure||!dom.$('#detail-dialog').open)return;
    if(!disclosure.expired&&sameItemSnapshot(disclosure.reference))return;
    disclosure.expired=true;if(disclosure.compareButton)disclosure.compareButton.disabled=true;
    feature.showDetailContext('这件物品的主动揭示已过期；下方仅保留旧参数试算。请重新从背包选择并主动揭示，不会自动揭示新快照。');
    feature.showItemNote(disclosure.reference.disclosedItem.user_note);
  }

  function itemNoteLabel(item){return item.user_note?`<small class="user-note">${escapeHTML('用户记录：'+(item.user_note.title||'查看备注'))}</small>`:'';}

  function showItemNote(note){
    const target=dom.$('#detail-user-note');if(!target)return;target.replaceChildren();target.hidden=!note;if(!note)return;
    const heading=env.document.createElement('h3');heading.textContent='游戏中的用户记录';
    const scope=env.document.createElement('p');scope.className='muted';scope.textContent=(note.scope==='item_type'?'此种物品的备注':'此件物品的备注')+' · 由玩家填写，非游戏规则';
    const title=env.document.createElement('strong');title.textContent=note.title;
    const body=env.document.createElement('p');body.className='user-note';body.textContent=note.body;target.append(heading,scope,title,body);
  }

  function renderInventory(){
    const reference=itemSnapshotReference(),query=dom.$('#inventory-search').value.toLowerCase();const items=(reference.items || []).filter(item=>(item.name+' '+item.kind+' '+item.location+' '+(item.user_note?.title||'')+' '+(item.user_note?.body||'')).toLowerCase().includes(query));dom.$('#item-count').textContent=store.state?.settings.mode==='manual'?`已填写 ${items.length} 项物品`:`${items.length} 项物品`;
    renderItemButtons(dom.$('#inventory-list'),items,items.length?items.map(item=>`<button class="item-card"><span class="item-meta">${escapeHTML(item.location)} · ×${item.quantity}</span><h3>${modules.references.referenceNameHTML(publicReferenceId(item),item.name)}</h3>${itemNoteLabel(item)}<p>${escapeHTML(item.details.join(' · ')) || (item.known?'已知种类':'效果未知')}</p></button>`).join(''):'<p class="no-results">没有匹配的背包物品。连接有效存档后可查看。</p>',reference);
  }

  function showDetailContext(text){feature.showItemNote(null);const target=dom.$('#detail-context');if(target){target.textContent=text||'';target.hidden=!text;}}

  function showPlanNote(note){const target=dom.$('#detail-plan-note');if(target){target.textContent=note?'用户用途 / 假设（自行记录）：'+note:'';target.hidden=!note;}}

  function showItemState(item,extra=[]){
    const parts=[...(item.tier?[`${item.tier} 阶`]:[]),...(item.details||[]).filter(detail=>!detail.startsWith('等级')&&!/^\d+ 阶 · 力量/.test(detail)),...(item.revealed?['已主动揭示']:[]),...extra];
    dom.$('#detail-item-state').textContent=parts.join(' · ');dom.$('#detail-item-state').hidden=!parts.length;
  }

  function showDetail(title,text,category,meta){feature.itemDisclosure=null;{modules.references.detailReferenceSerial++;modules.references.setReferencePortrait('',title);const encounters=dom.$('#detail-encounters');if(encounters){encounters.hidden=true;encounters.replaceChildren();}const status=dom.$('#detail-reference-status');if(status)status.hidden=true;}feature.showDetailContext('');feature.showPlanNote('');modules.rules.cancelNumericalDetail();feature.detailEntry=null;dom.$('#detail-rules').replaceChildren();dom.$('#detail-tools')?.replaceChildren();dom.$('#detail-alchemy')?.replaceChildren();if(dom.$('#detail-alchemy'))dom.$('#detail-alchemy').hidden=true;dom.$('#detail-related')?.replaceChildren();dom.$('#detail-title').textContent=title;dom.$('#detail-item-state').textContent='';dom.$('#detail-item-state').hidden=true;{modules.references.setReferenceIntro(text);dom.$('#detail-intro').hidden=true;}dom.$('#detail-text').textContent=text || '此条目没有独立说明，请参考游戏中的检查界面。';dom.$('#detail-dialog .game-description').open=true;dom.$('#detail-actions').open=false;dom.$('#detail-dialog').classList.toggle('monster-detail',false);dom.$('#detail-dialog').classList.toggle('npc-detail',false);dom.$('#detail-category').textContent=category;dom.$('#detail-meta').textContent=meta;if(!dom.$('#detail-dialog').open)dom.$('#detail-dialog').showModal();dom.$('#detail-dialog').scrollTop=0;}

  function showRelatedReferences(rows,context={}){const target=dom.$('#detail-related');if(!target)return;target.replaceChildren();for(const row of rows||[]){const button=env.document.createElement('button');button.className='secondary';button.textContent='查看 '+row.name;button.addEventListener('click',()=>feature.showReference({...row,lookup_context:row.lookup_context||{...context,ignore_drafts:true,capture_context:true,conditions:row.conditions}}));target.append(button);}}

  function showItem(item,reference=itemSnapshotReference()){
    const canReveal=item.has_hidden_details&&item.revealed!==true&&reference.inventorySnapshot&&reference.stamp?.mode==='save';
    const record=[...item.details,item.revealed?'已主动揭示存档资料；游戏鉴定状态未改变':item.known?'':'未鉴定物品保留未知身份',item.available===false?'当前记录中不可用；仅供阅读参考':''].filter(Boolean).join(' · ');
    feature.showDetail(item.name,item.description,item.location,(record?'原物品记录：'+record:'')+(canReveal?'。揭示只读取这件物品的身份、等级、诅咒和已保存数值；不改变游戏鉴定或全局设置。':''));
    dom.$('#detail-dialog .game-description').open=false;
    showItemState(item,item.available===false?['当前记录不可用']:[]);
    feature.showItemNote(item.user_note);{modules.references.setReferencePortrait(publicReferenceId(item),item.name);if(item.known||item.revealed)void modules.references.hydrateReference({id:item.key,name:item.name,appearance_id:publicReferenceId(item),preserve_description:true},modules.references.detailReferenceSerial);}
    if(reference.disclosedItem===item)feature.itemDisclosure={reference,expired:false};
    if(item.known||item.revealed===true){const params={...(modules.rules.visibleCalculationContext(item.key)),...(item.level==null?{}:{level:item.level}),...(item.tier?{tier:item.tier}:{}),...(Number.isInteger(item.volume)&&item.volume>=0&&item.volume<=20?{dew_volume:item.volume}:{})},origin=item.level_applicable===false?'not_applicable':item.level==null?'unknown':item.revealed&&!item.game_level_known?'revealed':'known',stamp=reference.stamp;
      modules.workspace.setDetailEntry(item.key);const skill=modules.rules.currentSkillContext(item.key),context={params,conditions:skill?.conditions,skill_state:skill?.state,level_origin:origin,stamp:stamp?[stamp.started,stamp.save_root,stamp.mode,stamp.slot,stamp.revision,stamp.modified]:undefined};modules.rules.loadNumericalDetail(item.key,params,origin,{capturedContext:true,...(modules.workspace.lookupCalculationOptions(context))});feature.showRelatedReferences(item.related,context);
      if(item.available===true&&modules.compare.comparisonFamily(item.key)){const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='比较这件装备与升级预算';button.addEventListener('click',()=>modules.compare.compareInventoryItem(item,reference));dom.$('#detail-related')?.append(button);if(feature.itemDisclosure)feature.itemDisclosure.compareButton=button;}
    }
    if(canReveal){
      const reveal=env.document.createElement('button'),status=env.document.createElement('p'),request=modules.rules.numericalRequest;
      reveal.type='button';reveal.className='secondary';reveal.textContent='揭示这件物品的真实资料（剧透）';
      status.className='muted';status.hidden=true;status.setAttribute('role','status');
      dom.$('#detail-related')?.append(reveal,status);
      reveal.addEventListener('click',async()=>{
        reveal.disabled=true;status.hidden=false;status.textContent='正在核对所选背包快照…';
        try{
          const result=await api.post('/api/inventory/reveal',{expected:reference.inventorySnapshot,instance_key:item.instance_key,reveal:true});
          if(request!==modules.rules.numericalRequest||!dom.$('#detail-dialog').open)return;
          if(result.source?.expected!==reference.inventorySnapshot||result.item?.instance_key!==item.instance_key)throw new Error('返回资料与所选物品不一致，请重新选择。');
          if(!sameItemSnapshot(reference))throw new Error('背包快照已变化，请重新选择并主动揭示。');
          feature.showItem(result.item,{...reference,disclosedItem:result.item,disclosedFrom:item});feature.showDetailContext(result.note);feature.showItemNote(result.item.user_note);
        }catch(error){if(request===modules.rules.numericalRequest&&dom.$('#detail-dialog').open){status.textContent=error.message;status.className='rule-warning';reveal.disabled=false;}}
      });
    }
  }

  function showReference(row,version){if(!dom.$('#detail-dialog').open&&env.document.activeElement?.matches('button.workspace-reference,button.library-card'))feature.detailLibraryReturn={id:env.document.activeElement.dataset.referenceId,key:env.document.activeElement.dataset.referenceKey,view: store.view,container:env.document.activeElement.closest('.workspace-list,.library-grid')?.id};feature.showDetail(row.name,(row.description||'')+(row.hint?'\n\n'+row.hint:''),row.display_hint||row.category,`游戏版本 ${version||store.state?.catalog_version||'以条目为准'}`);{modules.references.setReferencePortrait(row.id,row.name);void modules.references.hydrateReference(row,modules.references.detailReferenceSerial);}modules.workspace.setDetailEntry(row.id);const context=row.lookup_context||{};feature.showDetailContext([context.source_label,Array.isArray(context.conditions)?context.conditions.join('；'):context.conditions].filter(Boolean).join('；'));feature.showRelatedReferences(row.related,context);feature.showItemNote(row.user_note||context.user_note);modules.rules.loadNumericalDetail(row.id,context.params||{},context.level_origin||'manual',{...(modules.workspace.lookupCalculationOptions(context)),ignoreDrafts:context.ignore_drafts===true,capturedContext:context.capture_context===true||Array.isArray(context.stamp)||!!context.source});}

  function libraryHome(){env.clearTimeout(feature.searchTimer);feature.libraryBrowseAll=false;dom.$('#library-search').value='';dom.$('#library-category').value='全部';return searchLibrary();}

  function libraryEntryButton(row,version){
    const button=env.document.createElement('button');button.type='button';button.className='library-card library-entry';button.dataset.referenceId=row.id;
    const status=row.numeric_status==='legacy'?'<span class="reference-badge">已从当前版本移除</span>':'';
    button.innerHTML=`${modules.references.referenceImageHTML(row.id,row.name)}<span class="library-entry-text"><strong class="reference-name">${escapeHTML(row.name)}</strong>${row.display_hint?`<span class="library-entry-hint">${escapeHTML(row.display_hint)}</span>`:''}${row.match_reason?`<span class="match-reason">${escapeHTML(row.match_reason)}</span>`:''}${status}</span>`;
    button.addEventListener('click',()=>feature.showReference(row,version));modules.references.bindReferencePreview(button,row);return button;
  }

  async function searchLibrary(reset=true){
    const seq=++feature.libraryRequest,query=dom.$('#library-search').value,category=dom.$('#library-category').value,home=libraryIsHome();
    dom.$('#library-home').hidden=!home;dom.$('#library-results').hidden=home;dom.$('#library-more').hidden=true;
    dom.$('#library-results-label').setAttribute('role','status');dom.$('#library-home-button').setAttribute('aria-pressed',String(home));dom.$('#library-browse-all').setAttribute('aria-pressed',String(!home&&!query.trim()&&category==='全部'));
    if(home){dom.$('#library-results-label').textContent='';await modules.workspace.loadWorkspace();return;}
    if(reset){feature.libraryOffset=0;dom.$('#library-results').replaceChildren();}
    const offset=feature.libraryOffset;dom.$('#library-more').disabled=true;dom.$('#library-results').setAttribute('aria-busy','true');dom.$('#library-results-label').textContent='正在查找…';
    try{
      const response=await env.fetch('/api/library?'+new env.URLSearchParams({q:query,category,offset}));if(!response.ok)throw new Error('图鉴暂时无法读取');
      const result=await response.json();if(seq!==feature.libraryRequest)return;
      for(const row of result.entries)dom.$('#library-results').append(libraryEntryButton(row,result.version));
      feature.libraryOffset=offset+result.entries.length;
      dom.$('#library-results-label').textContent=`${result.total} 条资料 · 已显示 ${feature.libraryOffset} 条${(result.explanation||result.query_interpretation)?' · '+(result.explanation||result.query_interpretation):''}`;
      dom.$('#library-more').hidden=feature.libraryOffset>=result.total;
      if(!result.total){
        dom.$('#library-results').innerHTML='<div class="no-results"><p>没有匹配资料。试试名称、别称或效果。</p><div id="library-suggestions" class="quick-searches"></div></div>';
        for(const q of result.suggestions?.length?result.suggestions:['治疗','力量','隐形']){const button=env.document.createElement('button');button.type='button';button.textContent=typeof q==='string'?q:q.query||q.name;button.addEventListener('click',()=>{dom.$('#library-search').value=button.textContent;searchLibrary();});dom.$('#library-suggestions').append(button);}
      }
    }catch(error){if(seq===feature.libraryRequest){dom.$('#library-results-label').textContent=error.message;dom.$('#library-results-label').setAttribute('role','alert');dom.$('#library-more').hidden=offset===0;}}
    finally{if(seq===feature.libraryRequest){dom.$('#library-more').disabled=false;dom.$('#library-results').setAttribute('aria-busy','false');}}
  }

  function visibleLibraryButtons(){const container=dom.$('#library-results').hidden?dom.$('#library-home'):dom.$('#library-results');return Array.from(container.querySelectorAll('button.workspace-reference,button.library-card')).filter(button=>button.getClientRects().length);}

  async function postSettings(patch,expected=store.state?.settings_revision){const result=await api.post('/api/settings',{...patch,expected_revision:expected});feature.settingsWriteGeneration++;return result;}

  async function chooseLocalDirectory(kind){
    if(feature.directoryPickerBusy)return;
    const save=kind==='save',input=dom.$(save?'#save-root':'#backup-destination-root'),error=dom.$(save?'#settings-error':'#backup-destination-error');
    const identity=()=>JSON.stringify(save?[feature.settingsFormGeneration,feature.settingsRequestSerial,feature.settingsRevision,store.state?.settings_revision]:[modules.backupDestination.backupDestinationGeneration,modules.backupDestination.backupDestinationState?.settings_revision,modules.backupDestination.backupDestinationState?.context,store.state?.settings_revision]);
    const captured=identity(),initial=input.value;
    feature.directoryPickerBusy=true;dom.$('#save-root-select').disabled=true;dom.$('#backup-destination-select').disabled=true;dom.inlineError(error,'');
    try{
      const result=await api.post('/api/select-directory',{kind,initial});
      if(result.cancelled)return;
      if(identity()!==captured||input.value!==initial){dom.inlineError(error,'选择期间设置或草稿已变化，保留最新输入；需要时请重新选择。');return;}
      input.value=result.path;input.dispatchEvent(new env.Event('input',{bubbles:true}));
    }catch(failure){dom.inlineError(error,failure.message);}
    finally{feature.directoryPickerBusy=false;dom.$('#save-root-select').disabled=false;dom.$('#backup-destination-select').disabled=false;}
  }

  function settingsFormValues(){return Object.fromEntries(['save-root','settings-slot','source-mode','startup-surface','always-top','reveal','stop-at'].map(id=>[id,dom.$('#'+id)[feature.settingsChecks.has(id)?'checked':'value']]));}

  function settingsSavedValues(settings){return {'save-root':settings.save_root,'settings-slot':String(settings.slot),'source-mode':settings.mode,'startup-surface':settings.startup_surface||'panel','always-top':settings.always_on_top,reveal:settings.reveal,'stop-at':settings.stop_at.slice(0,16)};}

  function captureSettingsDraft(){return {format:2,raw:settingsFormValues(),baseline:feature.settingsBaseline?{...feature.settingsBaseline}:null,changed:Array.from(feature.settingsDrafts)};}

  function settingsDraftNotice(){dom.$('#settings-draft-status').textContent=feature.settingsConflict?'已保存设置发生变化；尚未保存的草稿仍保留。请重新载入已保存设置，再应用需要的修改。':feature.settingsDrafts.size?'有尚未保存的修改，切换页面后会保留。点击「保存设置」应用。':'已按当前设置显示，需要时再调整。';}

  function loadSettings(force=false,saved=store.state){
    if(!saved)return;
    if(force)feature.settingsDrafts.clear();
    if(!feature.settingsDrafts.size){feature.settingsRevision=saved.settings_revision;feature.settingsConflict=false;feature.settingsBaseline=settingsSavedValues(saved.settings);}
    else if(saved.settings_revision!==feature.settingsRevision)feature.settingsConflict=true;
    const values=settingsSavedValues(saved.settings);
    for(const [id,value] of Object.entries(values))if(!feature.settingsDrafts.has(id))dom.$('#'+id)[feature.settingsChecks.has(id)?'checked':'value']=value;
    settingsDraftNotice();
  }

  function calculate(){const axe=dom.$('#calc-kind').value==='greataxe';dom.$('#calc-tier').disabled=axe;dom.$('#calc-tier').closest('label').hidden=axe;const tier=axe?6:Number(dom.$('#calc-tier').value),input=dom.$('#calc-level'),level=Number(input.value);if(input.value.trim()===''||!Number.isInteger(level)||level< -10||level>100){dom.$('#calc-result').textContent='—';dom.$('#calc-note').textContent='请填写 -10 至 100 的整数等级；未鉴定装备请以游戏中的参考说明为准。';return;}dom.$('#calc-result').textContent=8+2*tier-Math.floor((Math.sqrt(8*Math.max(0,level)+1)-1)/2)-(dom.$('#calc-mastery').checked?2:0);dom.$('#calc-note').textContent=(axe?'巨斧固定为五阶，力量需求比普通五阶武器高 2 点。':'按所选阶数和已知等级计算；升级并非每次都降低需求。')+(dom.$('#calc-mastery').checked?' 已计入精通药剂降低的 2 点需求。':'');}

  async function followPanelRequest(){
    if(feature.panelHeartbeatPending)return;
    feature.panelHeartbeatPending=true;
    const controller=new env.AbortController(),timeout=env.setTimeout(()=>controller.abort(),1500);
    try{
      const result=await api.post('/api/panel',{action:'heartbeat',client:feature.panelClient,ack:feature.panelAcknowledged},controller.signal);
      if(result.command&&feature.panelHandling!==result.command.serial){
        feature.panelHandling=result.command.serial;
        try{feature.navigate(result.command.page);if(result.command.plan_id)await modules.workspace.openPlan(result.command.plan_id);feature.panelAcknowledged=result.command.serial;env.window.focus();}
        finally{feature.panelHandling=null;}
      }
    }catch(error){env.console.warn('面板心跳未完成',error);}
    finally{env.clearTimeout(timeout);feature.panelHeartbeatPending=false;}
  }

  function showDisconnected(){
    store.setState(null);api.token=null;modules.workspace.webDraftReceipt=null;modules.updates.renderUpdate();modules.backups.syncBackupContext(null);modules.scouting.refreshScoutingContext();modules.backups.renderBackupHealth();feature.lastRender='';feature.slotsSignature='';dom.$('#connection-banner').className='connection-banner error';dom.$('#connection-banner').textContent='助手服务已停止或连接中断。重新打开「灯火」；也可从随行窗口的更多菜单打开完整面板。';dom.$('#connection-short').textContent='服务未连接';dom.$('#overview-source').textContent=overviewSourceWarning(null);dom.$('#overview-source').hidden=false;dom.$('#sidebar-dot').className='dot error';dom.$('#stop-countdown').textContent='';dom.$('#adventure').hidden=true;dom.$('#empty-state').hidden=false;dom.$('#empty-title').textContent='助手连接已中断';dom.$('#empty-description').textContent='连接中断，上一局势已失效。恢复连接后重新读取。';feature.renderInventory();refreshItemDisclosure();modules.rules.refreshNumericalOrigin();{modules.workspace.decisionRequest++;modules.workspace.decisionSignature='';modules.workspace.decisionState=null;dom.$('#decision-options').replaceChildren();} dom.$('#restore-dialog').close();modules.backups.restoreTarget=null;modules.backups.backupState=null;modules.backups.backupViewKeys.clear();dom.$('#backup-history').replaceChildren();dom.$('#backup-retained').replaceChildren();dom.$('#backup-undo').replaceChildren();dom.$('#backup-nodes').textContent='连接中断，请重新启动助手后查看备份。';dom.$('#backup-status').textContent='自动备份状态尚未确认。';modules.workspace.renderWebExitReceipt();
  }

  function updatePanelView(renderView){
    const failed=error=>env.console.error('面板视图更新失败',error);
    try{const pending=renderView();if(pending?.catch)pending.catch(failed);}catch(error){failed(error);}
  }

  async function poll(){
    if(feature.polling)return;
    feature.polling=true;
    const writeGeneration=feature.settingsWriteGeneration;
    try{
      let next;
      try{const response=await env.fetch('/api/status');if(!response.ok)throw new Error('连接失败');next=await response.json();}
      catch(error){showDisconnected();return;}
      if(writeGeneration!==feature.settingsWriteGeneration)return;
      store.setState(next);api.token=store.state.token;
      updatePanelView(()=>modules.backups.syncBackupContext(store.state.backup_context));
      updatePanelView(feature.render);updatePanelView(modules.backups.renderBackupHealth);
      if(store.view==='settings')updatePanelView(loadSettings);
      updatePanelView(refreshItemDisclosure);
      updatePanelView(modules.rules.refreshNumericalOrigin);
      updatePanelView(modules.compare.renderEquipmentComparison);
      if(store.view==='backups')updatePanelView(modules.backups.loadBackups);
      updatePanelView(modules.workspace.refreshWorkspaceViews);
      updatePanelView(modules.scouting.refreshScoutingContext);
      if(store.state.exit)void modules.workspace.handleWebExitState(store.state.exit);
      if(!['backing-up','finished'].includes(store.state.exit?.phase))void modules.workspace.reportWebExitSurface();
      void feature.followPanelRequest();
      if(!feature.initialPanelPlanHandled&&feature.initialPanelPlan){
        feature.initialPanelPlanHandled=true;
        updatePanelView(()=>{feature.navigate('workspace');return modules.workspace.openPlan(feature.initialPanelPlan);});
      }
    }finally{feature.polling=false;}
  }

  function initNavigation() {
    feature.initialPanelPlan = new env.URLSearchParams(env.location.search||'').get('plan');
    if('scrollRestoration' in env.history)env.history.scrollRestoration='manual';
    dom.$$('[data-view]').forEach(el=>el.addEventListener('click',()=>{const expanded=dom.$('#main-nav').classList.contains('expanded');if(expanded)setNavigationExpanded(false);feature.navigate(el.dataset.view);if(expanded&&!env.window.matchMedia('(max-width:800px)').matches)dom.$('#nav-toggle').focus();}));
    dom.$('#nav-toggle').addEventListener('click',()=>setNavigationExpanded(dom.$('#nav-toggle').getAttribute('aria-expanded')!=='true'));
    env.document.addEventListener('keydown',event=>{if(event.key==='Escape'&&dom.$('#nav-toggle').getAttribute('aria-expanded')==='true'&&(dom.$('#main-nav').contains(event.target)||event.target===dom.$('#nav-toggle'))){event.preventDefault();setNavigationExpanded(false);dom.$('#nav-toggle').focus();}});
    dom.$$('[data-goto]').forEach(el=>el.addEventListener('click',()=>feature.navigate(el.dataset.goto)));
    dom.$('.brand').addEventListener('click',event=>{event.preventDefault();feature.navigate('overview');});
    feature.navigationBreakpoint = env.window.matchMedia('(max-width:800px)');
    feature.navigationBreakpoint.addEventListener?.('change',()=>env.requestAnimationFrame(()=>{
      const target=dom.$(`#view-${store.view}`),active=env.document.activeElement;
      if(target?.contains(active)&&['INPUT','TEXTAREA','SELECT'].includes(active.tagName))active.scrollIntoView({block:'nearest'});
      else if(feature.navigationBreakpoint.matches&&target)env.window.scrollTo({top:target.getBoundingClientRect().top+env.window.scrollY,behavior:'instant'});
    }));
    env.window.addEventListener('popstate',restoreNavigation);
    env.window.addEventListener('hashchange',restoreNavigation);
    env.document.addEventListener('keydown',handlePageShortcut);
  }

  function initSettings() {
    dom.$('#save-root-select').addEventListener('click',()=>chooseLocalDirectory('save'));
    dom.$('#backup-destination-select').addEventListener('click',()=>chooseLocalDirectory('backup'));
    dom.$('#settings-form').addEventListener('input',event=>{feature.settingsFormGeneration++;const key=event.target.id,raw=settingsFormValues();if(key in raw){if(feature.settingsBaseline&&raw[key]===feature.settingsBaseline[key])feature.settingsDrafts.delete(key);else feature.settingsDrafts.add(key);}settingsDraftNotice();});
  }

  function initApp() {
    env.document.addEventListener('input',event=>{if(event.target.matches?.('[data-raw-number]'))event.target.setCustomValidity('');});
    initNavigation();
    env.document.addEventListener('click',event=>{
      const button=event.target.closest?.('button');if(!button)return;
      const key=['restore','undo','remove','manage','recovery'].find(key=>button.dataset[key]!==undefined);
      const dialog=key==='recovery'?'backup-recovery':key==='manage'?'manage':key?'restore':button.id==='repair-timeline'?'repair':null;
      if(dialog)feature.backupDialogTriggers.set(dialog,{button,key,value:key?button.dataset[key]:null,context:store.state?.backup_context});
    },true);
    for(const kind of ['repair','restore','manage','backup-recovery'])dom.$('#'+kind+'-dialog').addEventListener('close',()=>{
      const saved=feature.backupDialogTriggers.get(kind);if(!saved)return;
      const restore=()=>{if(dom.$('#'+kind+'-dialog').open||env.document.querySelector('dialog[open]')||store.view!=='backups'||saved.context!==store.state?.backup_context)return;
        const trigger=(saved.button.isConnected?saved.button:saved.key?Array.from(env.document.querySelectorAll('[data-'+saved.key+']')).find(button=>button.dataset[saved.key]===saved.value):dom.$('#repair-timeline'))||(kind==='backup-recovery'?dom.$('#backup-slot'):null);
        if(trigger&&!trigger.hidden&&!trigger.disabled)trigger.focus({preventScroll:true});
        feature.backupDialogTriggers.delete(kind);
      };
      env.window.requestAnimationFrame(restore);
    });
    dom.$('#close-detail').addEventListener('click',()=>dom.$('#detail-dialog').close());
    dom.$('#detail-dialog').addEventListener('close',()=>{
      const saved=feature.detailLibraryReturn;feature.detailLibraryReturn=null;if(!saved)return;
      env.requestAnimationFrame(()=>{if(store.view!==saved.view||env.document.querySelector('dialog[open]'))return;const candidates=Array.from(env.document.getElementById(saved.container)?.querySelectorAll('button[data-reference-id]')||[]),trigger=candidates.find(button=>button.dataset.referenceId===saved.id&&button.dataset.referenceKey===saved.key);(trigger||(store.view==='library'?dom.$('#library-search'):null))?.focus({preventScroll:true});});
    });
    dom.$('#detail-dialog').addEventListener('click',event=>{if(event.target===dom.$('#detail-dialog')){const rect=event.target.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)event.target.close();}});
    dom.$('#inventory-search').addEventListener('input',feature.renderInventory);
    dom.$('#manual-form').addEventListener('input',()=>feature.manualFormGeneration++);
    dom.$('#library-search').addEventListener('input',()=>{env.clearTimeout(feature.searchTimer);feature.searchTimer=env.setTimeout(()=>searchLibrary(),180);});
    dom.$('#library-category').addEventListener('change',()=>{feature.libraryBrowseAll=false;searchLibrary();});
    dom.$('#library-more').addEventListener('click',()=>searchLibrary(false));
    dom.$('#library-clear').addEventListener('click',()=>{libraryHome();dom.$('#library-search').focus();});
    dom.$('#library-home-button').addEventListener('click',()=>libraryHome());
    dom.$('#library-browse-all').addEventListener('click',()=>{env.clearTimeout(feature.searchTimer);feature.libraryBrowseAll=true;dom.$('#library-search').value='';dom.$('#library-category').value='全部';searchLibrary();});
    dom.$('#library-current-open').addEventListener('click',()=>{void modules.workspace.loadWorkspace();const section=dom.$('#library-current-section');section.open=true;section.scrollIntoView({block:'nearest'});section.querySelector('summary').focus({preventScroll:true});});
    dom.$$('[data-query]').forEach(button=>button.addEventListener('click',()=>{dom.$('#library-search').value=button.dataset.query;dom.$('#library-category').value='全部';searchLibrary();}));
    dom.$('#library-search').addEventListener('keydown',event=>{
      if(!['Enter','ArrowDown'].includes(event.key))return;event.preventDefault();env.clearTimeout(feature.searchTimer);
      const query=dom.$('#library-search').value,category=dom.$('#library-category').value,nav=store.navigationSerial;
      searchLibrary().then(()=>{if(query!==dom.$('#library-search').value||category!==dom.$('#library-category').value||nav!==store.navigationSerial||dom.$('#library-results-label').getAttribute('role')==='alert')return;const first=visibleLibraryButtons()[0];if(event.key==='Enter')first?.click();else first?.focus();});
    });
    for(const selector of ['#library-results','#library-home'])dom.$(selector).addEventListener('keydown',event=>{
      if(!['ArrowDown','ArrowUp'].includes(event.key))return;const buttons=visibleLibraryButtons(),index=buttons.indexOf(env.document.activeElement);if(index<0)return;
      event.preventDefault();if(index===0&&event.key==='ArrowUp')dom.$('#library-search').focus();else buttons[Math.max(0,Math.min(buttons.length-1,index+(event.key==='ArrowDown'?1:-1)))].focus();
    });
    dom.$('#refresh').addEventListener('click',()=>feature.action(async()=>{await api.post('/api/refresh');dom.toast(store.state?.settings.mode==='manual'?'手动局势需要重新填写；刷新不会更新输入内容或时间。':'已重新读取磁盘上的存档。若未更新，请先在游戏内保存。');}));
    dom.$('#slot').addEventListener('change',()=>feature.action(()=>postSettings({slot:dom.$('#slot').value==='auto'?'auto':Number(dom.$('#slot').value),mode:'save'})));
    initSettings();
    dom.$('#settings-reset').addEventListener('click',()=>feature.action(async()=>{
      const serial=++feature.settingsRequestSerial,generation=feature.settingsFormGeneration;
      const saved=await api.post('/api/settings/reload',{expected_revision:store.state?.settings_revision});feature.settingsWriteGeneration++;if(serial!==feature.settingsRequestSerial)return;
      if(generation!==feature.settingsFormGeneration)throw new Error('读取期间产生了新修改，草稿仍保留；需要时再次点击重新载入。');
      loadSettings(true,saved);
    },dom.$('#settings-error')));
    dom.$('#settings-form').addEventListener('submit',event=>{
      event.preventDefault();const submitted=settingsFormValues(),expected=feature.settingsRevision,serial=++feature.settingsRequestSerial;
      return feature.action(async()=>{
        let result;try{result=await postSettings({save_root:submitted['save-root'],slot:submitted['settings-slot']==='auto'?'auto':Number(submitted['settings-slot']),mode:submitted['source-mode'],startup_surface:submitted['startup-surface'],always_on_top:submitted['always-top'],reveal:submitted.reveal,stop_at:submitted['stop-at']?submitted['stop-at']+':00+08:00':''},expected);}
        catch(error){if(error.status===409){feature.settingsConflict=true;settingsDraftNotice();await feature.poll();}throw error;}
        if(serial!==feature.settingsRequestSerial)return;
        feature.settingsRevision=result.settings_revision;feature.settingsConflict=false;
        const current=settingsFormValues(),saved=result.settings?settingsSavedValues(result.settings):submitted;feature.settingsBaseline={...saved};
        for(const [id,value] of Object.entries(submitted)){if(current[id]===value){dom.$('#'+id)[feature.settingsChecks.has(id)?'checked':'value']=saved[id];feature.settingsDrafts.delete(id);}else if(current[id]===saved[id])feature.settingsDrafts.delete(id);else feature.settingsDrafts.add(id);}
        settingsDraftNotice();dom.toast(feature.settingsDrafts.size?'设置已保存；新的修改尚未保存':'设置已保存');
      },dom.$('#settings-error'));
    });
    dom.$$('[data-return-save]').forEach(button=>button.addEventListener('click',()=>feature.action(async()=>{await postSettings({mode:'save'});dom.toast('已恢复存档读取，保留当前槽位选择');feature.navigate('overview');})));
    dom.$('#manual-form').addEventListener('submit',event=>{event.preventDefault();if(!dom.validRawNumericForm(dom.$('#manual-form')))return;const payload=modules.workspace.manualPayload();const nav=store.navigationSerial,generation=feature.manualFormGeneration;feature.action(async()=>{await api.post('/api/manual',payload);if(generation===feature.manualFormGeneration){modules.workspace.manualUnsaved=false;modules.workspace.manualAppliedRaw=modules.workspace.captureNamedForm('#manual-form');}dom.toast(generation===feature.manualFormGeneration?'已根据提交的手动局势生成建议':'已按刚才提交的局势生成建议；新的表单修改仍是草稿');if(nav===store.navigationSerial&&generation===feature.manualFormGeneration)feature.navigate('overview');},dom.$('#manual-error'));});
    dom.$('#copy-current').addEventListener('click',()=>{if(!store.state?.data){dom.toast('还没有可读局势',true);return;}feature.manualFormGeneration++;modules.workspace.manualUnsaved=true;const data=store.state.data,form=dom.$('#manual-form');const values={class:data.hero.class_id,hp:data.hero.hp,ht:data.hero.ht,level:data.hero.level,strength:data.hero.strength,depth:data.depth,branch:data.branch?1:0,hunger:data.hero.hunger===null?'unknown':data.hero.hunger>=450?450:data.hero.hunger>=300?300:0,healing:data.items.filter(i=>i.kind==='PotionOfHealing' && i.known && i.available).reduce((a,b)=>a+b.quantity,0)};for(const [key,value] of Object.entries(values))form.elements.namedItem(key).value=value;dom.$$('#manual-form input[name="buff"]').forEach(input=>input.checked=data.buffs.some(b=>b.kind===input.value && (b.kind!=='Berserk' || b.active)));dom.$$('#manual-form input[name="challenge"]').forEach(input=>input.checked=({1:'饥饿游戏',2:'信念护体',4:'药水恐惧',8:'荒芜之地',16:'集群智慧',32:'深入黑暗',64:'禁忌符文',128:'精英强敌',256:'绝命头目'}[input.value] && data.challenges.includes({1:'饥饿游戏',2:'信念护体',4:'药水恐惧',8:'荒芜之地',16:'集群智慧',32:'深入黑暗',64:'禁忌符文',128:'精英强敌',256:'绝命头目'}[input.value])));modules.character.setManualCharacterReference(data.character_scene?{params:data.character_scene.params,source:modules.workspace.planSource(),stamp:modules.rules.calculationStamp(),label:'当前公开角色条件'}:null);dom.toast('已带入快照，请对照游戏修正后提交');});
    ['#calc-kind','#calc-tier','#calc-level','#calc-mastery'].forEach(id=>dom.$(id).addEventListener('input',feature.calculate));
    dom.$('#stop-service').addEventListener('click',()=>modules.workspace.requestWebSessionExit());
    feature.panelClient = env.crypto.randomUUID();
  }

  return Object.assign(feature, {
    initSettings, initNavigation, libraryIsHome, action, navigate, handlePageShortcut, renderStatus,
    buffReferenceLabel, snapshotViewOwner, overviewResourceSummary, overviewResourceAssumption,
    overviewSourceWarning, renderAdvice, renderItemButtons, render, renderMapText, renderMap,
    refreshItemDisclosure, showItemNote, renderInventory, showDetailContext, showPlanNote,
    showItemState, showDetail, showRelatedReferences, showItem, showReference, searchLibrary,
    settingsFormValues, settingsSavedValues, captureSettingsDraft, settingsDraftNotice,
    loadSettings, calculate, followPanelRequest, poll, initApp,
  });
}

// Construct every controller before any listener or request can call into another view.
export function createPanel(env = globalThis) {
  const modules = { env, dom: createDom(env), api: createApi(env), store: createStore() };
  modules.backups = createBackups(modules);
  modules.references = createReferences(modules);
  modules.app = createApp(modules);
  modules.rules = createRules(modules);
  modules.compare = createCompare(modules);
  modules.character = createCharacter(modules);
  modules.workspace = createWorkspace(modules);
  modules.alchemy = createAlchemy(modules);
  modules.help = createHelp(modules);
  modules.updates = createUpdates(modules);
  modules.play = createPlay(modules);
  modules.backupWorkflows = createBackupWorkflows(modules);
  modules.backupLibraries = createBackupLibraries(modules);
  modules.backupDestination = createBackupDestination(modules);
  modules.globalHistory = createGlobalHistory(modules);
  modules.migration = createMigration(modules);
  modules.scouting = createScouting(modules);
  modules.floorGuide = createFloorGuide(modules);
  modules.forecast = createForecast(modules);
  return modules;
}

export function startPanel(env = globalThis) {
  const panel = createPanel(env);
  panel.references.initReferences();
  panel.app.initApp();
  panel.rules.initRules();
  panel.compare.initCompare();
  panel.character.initCharacter();
  panel.workspace.initWorkspace();
  panel.alchemy.initAlchemy();
  panel.help.initHelp();
  panel.updates.initUpdates();
  panel.play.initPlay();

  panel.backupLibraries.initBackupLibraries();
  panel.backupDestination.initBackupDestination();
  panel.globalHistory.initGlobalHistory();
  panel.migration.initMigration();
  panel.scouting.initScouting();
  panel.floorGuide.initFloorGuide();
  panel.forecast.initForecast();
  panel.backups.initializeBackups();
  panel.app.calculate();
  panel.app.navigate(env.location.hash.slice(1) || 'overview', 'replace');
  panel.app.poll().then(() => { if (panel.store.view === 'settings') panel.app.loadSettings(); });
  env.setInterval(panel.app.poll, 2000);
  return panel;
}
