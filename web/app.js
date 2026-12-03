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
    if(!Object.hasOwn(feature.names,next))next='overview';
    const changed=store.view!==next;

    if(changed&&store.view==='library'){
      const dialog=dom.$('#detail-dialog');
      if(dialog?.open&&dialog.classList.contains('library-detail'))dialog.close();
    }
    if(changed)feature.viewPositions.set(store.view,env.window.scrollY);
    store.setView(next);
    for(const el of dom.$$('.view'))el.hidden=el.id!==`view-${next}`;
    let domain=next, visibleTabs;
    for(const group of dom.$$('[data-domain-tabs]')){
      const current=group.querySelector(`[data-view="${next}"]`);
      group.hidden=!current;
      if(current){domain=group.dataset.domainTabs;visibleTabs=group;}
      for(const button of group.querySelectorAll('[data-view]'))markNavigation(button,button===current);
    }
    for(const el of dom.$$('.nav'))markNavigation(el,el.dataset.view===domain,domain===next?'page':'location');
    const status=dom.$('#hud-status');
    if(status?.open)status.open=false;
    if(dom.$('#main-nav')?.classList.contains('expanded'))setNavigationExpanded(false);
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
      const chrome=(dom.$('.topbar')?.offsetHeight||0)+(visibleTabs?.offsetHeight||0);
      const start=narrow?Math.max(0,target.getBoundingClientRect().top+env.window.scrollY-chrome):0;
      env.window.scrollTo({top:changed?Math.max(start,feature.viewPositions.get(next)||0):start,behavior:'instant'});
      if(narrow&&heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
    }
  }

  function markNavigation(button,active,current='page'){
    button.classList.toggle('active',active);
    button.setAttribute('aria-current',active?current:'false');
  }

  function setNavigationExpanded(expanded){
    dom.$('#main-nav').classList.toggle('expanded',expanded);
    const button=dom.$('#nav-toggle');
    button.setAttribute('aria-expanded',String(expanded));
    button.setAttribute('aria-label',expanded?'收起页面导航':'展开页面导航');
  }

  function restoreNavigation(){
    const next=env.location.hash.slice(1);
    if(feature.names[next]&&store.view===next)return;
    feature.navigate(next,'restore');
  }

  function handlePageShortcut(event){
    if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.getModifierState?.('AltGraph'))return;
    const editing=[event.target,env.document.activeElement].some(node=>node?.isContentEditable||['INPUT','TEXTAREA','SELECT'].includes(node?.tagName));
    const key=event.key.toLowerCase();
    const search=(event.ctrlKey&&!event.altKey&&key==='f')||(key==='/'&&!editing&&!event.altKey&&!event.ctrlKey&&!event.metaKey);
    let page;
    if(!editing&&event.altKey&&!event.metaKey&&!event.shiftKey){
      page=event.ctrlKey?(key==='t'?'backups':null):({'1':'overview','2':'scouting','3':'inventory'})[key];
    }
    if(event.key!=='F1'&&!search&&!page)return;
    event.preventDefault();
    const dialogs=dom.$$('dialog[open]');
    if(dialogs.some(dialog=>dialog.id!=='detail-dialog'))return;
    dialogs.forEach(dialog=>dialog.close());
    if(search){feature.navigate('library');dom.$('#library-search').focus();dom.$('#library-search').select();}
    else feature.navigate(page||'help');
  }

  function initTheme(){
    const root=env.document.documentElement,button=dom.$('#theme-toggle');
    const key='denghuo.ui.theme';
    let theme='dark';
    try{if(env.window?.localStorage?.getItem(key)==='light')theme='light';}catch{/* Storage can be disabled by the browser. */}
    function apply(){
      root?.setAttribute('data-theme',theme);
      button.setAttribute('aria-pressed',String(theme==='light'));
      button.title=theme==='dark'?'切换暖石浅色主题':'切换暗石深色主题';
    }
    apply();
    button.addEventListener('click',()=>{
      theme=theme==='dark'?'light':'dark';
      apply();
      try{env.window?.localStorage?.setItem(key,theme);}catch{/* Keep the selection for this session. */}
    });
  }

  function renderStatus(){
    const banner=dom.$('#connection-banner');const isManual=store.state.settings.mode==='manual';
    const waiting=store.state.waiting_for_save;
    const refresh=dom.$('#refresh');
    refresh.title=isManual?'更新手动局势提示':'刷新存档';
    refresh.setAttribute('aria-label',refresh.title);
    const ago=store.state.age_seconds===null?'尚未读取':store.state.age_seconds<60?`${Math.floor(store.state.age_seconds)} 秒前`:store.state.age_seconds<3600?`${Math.floor(store.state.age_seconds/60)} 分钟前`:store.state.age_seconds<86400?`${Math.floor(store.state.age_seconds/3600)} 小时前`:`${Math.floor(store.state.age_seconds/86400)} 天前`;
    const origin=isManual?'手动输入':`槽位 ${store.state.active_slot ?? '—'} · 存档快照`;
    banner.className='connection-banner'+(store.state.error?' error':store.state.stale?'':' fresh');
    let text=store.state.error || (waiting?'等待游戏保存 · 自动连接，无需先配置':isManual?`手填局势 · ${ago}${store.state.stale?' · 已过期':''}`:`槽位 ${store.state.active_slot??'—'} · 第 ${store.state.data?.depth??'—'} 层 · ${dom.shortTime(store.state.modified)} 保存${store.state.stale?' · 旧快照':''}`);
    banner.title=waiting?'游戏保存后自动连接，无需先配置':isManual?'手填条件不会自动跟随游戏':`${dom.fmtTime(store.state.modified)} 保存 · ${ago} · 不是逐回合实时状态，行动前核对游戏画面`;
    if(store.state.warning && !store.state.error)text+=' '+store.state.warning;
    if(store.state.configuration_notice)text+=' '+store.state.configuration_notice;
    if(store.state.settings.reveal)text+=' · 剧透模式已开启';
    banner.textContent=text;
    const freshness=dom.$('#hud-freshness');
    const status=store.state.error?'error':waiting?'waiting':isManual?'manual':store.state.stale?'stale':'fresh';
    freshness.dataset.status=status;
    freshness.textContent={error:'读取受阻',waiting:'等待保存',manual:'手填局势',stale:'旧快照',fresh:'最近保存'}[status];
    dom.$('#hud-age').textContent=status==='stale'?ago:status==='fresh'?dom.shortTime(store.state.modified):'';
    const backup=dom.$('#hud-backup'),health=store.state.backup_health;
    backup.disabled=!api.token||['backing-up','finished'].includes(store.state.exit?.phase);
    backup.title=health?modules.backups.healthName(health)+' · 立即备份当前磁盘存档':'立即备份当前磁盘存档';
    const overviewSource=dom.$('#overview-source');
    overviewSource.dataset.status=status;
    overviewSource.textContent=overviewSourceWarning(store.state);overviewSource.hidden=!overviewSource.textContent;
    dom.$('#advice-source').textContent=store.state.error?'快照不可用；请恢复连接后重新核对。':waiting?'等待游戏保存。':`${isManual?'你填写的局势':`最近保存的状态 · ${origin}`} · ${dom.fmtTime(store.state.modified)} · ${ago}。${store.state.stale?'信息已过期，先核对游戏画面。':'行动前核对游戏画面。'}${isManual?'手填信息不会自动跟随游戏。':'不是逐回合实时状态。'}`;
    dom.$('#sidebar-dot').className='dot '+(store.state.error?'error':store.state.stale?'stale':'live');
    dom.$('#connection-short').textContent=store.state.error?'等待可读存档':waiting?'已就绪 · 等待游戏':isManual?'手动局势':store.state.stale?'旧快照 · 等待更新':'正在跟随存档';
    dom.$('#catalog-version').textContent=store.state.catalog_version;dom.$('#library-count').textContent=`${store.state.catalog_count} 条官方资料`;
    const stop=store.state.settings.stop_at;let countdown='';if(stop){const minutes=Math.max(0,Math.ceil((new env.Date(stop).getTime()-env.Date.now())/60000));countdown=`${Math.floor(minutes/60)} 时 ${minutes%60} 分后停止`;}dom.$('#stop-countdown').textContent=countdown;
    const sig=JSON.stringify([store.state.slots.map(row=>[row.id,row.valid,row.hero_class,row.depth]),store.state.settings.slot,store.state.active_slot]);
    if(sig!==feature.slotsSignature){
      feature.slotsSignature=sig;
      const auto=store.state.active_slot?`跟随 ${escapeHTML(store.state.active_slot)}`:'自动跟随';
      dom.$('#slot').innerHTML=`<option value="auto">${auto}</option>`+Array.from({length:6},(_,i)=>{const row=store.state.slots.find(row=>row.id===i+1);return `<option value="${i+1}">槽位 ${i+1}${row?.valid?` · ${escapeHTML(row.depth)}F`:' · 暂无可读角色'}</option>`;}).join('');
      dom.$('#slot').value=String(store.state.settings.slot);
    }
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
    const chosen=extra?[extra]:['首次恢复','最终实际恢复','实际新增屏障']
      .map(label=>values.find(value=>value.label===label)).filter(value=>value&&!(instant&&value.label==='最终实际恢复')&&!(value.label==='实际新增屏障'&&Number(value.value)===0));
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
    for(const tip of tips){
      const routineTip=routine.has(tip.id)&&tip.severity==='info';
      const slotTip=/^(strength|curse)_(.+)$/.exec(tip.id);
      const item=slotTip&&store.state?.data?.items?.find(row=>row.location===slotTip[2]);
      const image=item?modules.references.referenceImageHTML(publicReferenceId(item),item.name):'';
      const strength=store.state?.data?.character_scene?.strength;
      let label={critical:'优先处理',warning:'行动提醒',info:'准备'}[tip.severity]||'提示';
      if(tip.id==='boss_next')label='首领预警';
      if(slotTip?.[1]==='curse')label='已知诅咒';
      if(item&&slotTip[1]==='strength'){
        const gap=strength?.usable&&item.level_known&&Number.isFinite(item.strength_requirement)
          ?item.strength_requirement-strength.effective:0;
        label=gap>0?`力量缺口 · 差 ${gap} 点`:'力量核对';
      }
      const title=item&&slotTip[1]==='strength'?tip.title+' · '+item.name:tip.title;
      const hero=store.state?.data?.hero;
      const health=hero&&['low_hp','critical_hp'].includes(tip.id)?`生命 ${hero.hp} / ${hero.ht} · `:'';
      const row=`<article class="advice ${escapeHTML(tip.severity)}" data-tip-id="${escapeHTML(tip.id)}"${tip.severity==='critical'?' role="alert"':''}>
        <details><summary>${image}<span class="advice-head"><span class="severity">${label}</span><strong>${escapeHTML(title)}</strong></span>
          <span class="overview-lead">${escapeHTML(health+overviewAdviceLead(tip.body))}</span></summary>
          <div class="overview-advice-detail"><p>${escapeHTML(tip.body)}</p><p class="overview-tip-basis">${escapeHTML(tip.basis)}</p></div>
        </details></article>`;
      (routineTip?secondary:primary).push(row);
    }
    const count=dom.$('#advice-count');
    if(count)count.textContent=primary.length+' 项';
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

  function renderHero(data){
    const hud=dom.$('#hud-hero'),compact=dom.$('#hud-compact-profile');
    const mobileHero=dom.$('#hud-mobile-hero');
    hud.hidden=compact.hidden=mobileHero.hidden=!data;
    if(!data){
      mobileHero.textContent=compact.textContent='';
      for(const id of ['hud-identity','hud-floor','hud-hp','hud-strength','hud-gold','hud-energy'])dom.$('#'+id).textContent='';
      dom.$('#hud-hp-bar').value=0;
      return;
    }
    const hero=data.hero,manual=store.state.settings.mode==='manual';
    const effective=data.character_scene?.strength;
    const strength=effective?.usable&&Number.isFinite(effective.effective)?effective.effective:null;
    const strengthLabel=strength==null?'基础力量':'有效力量';
    const points=strength??hero.strength??'—';
    const gold=manual?'—':data.gold?.toLocaleString('zh-CN')??'未确认';
    const energy=manual?'—':data.energy??'未确认';
    const identity=`${hero.class} Lv.${hero.level}`,floor=`第 ${data.depth} 层`,hp=`${hero.hp} / ${hero.ht}`;
    const percent=hero.ht>0?Math.max(0,Math.min(100,100*hero.hp/hero.ht)):0;
    for(const id of ['health-bar','hud-hp-bar']){
      const bar=dom.$('#'+id);
      bar.value=percent;
      bar.classList.toggle('low',percent<50);
    }
    mobileHero.textContent=hero.class+' '+data.depth+'F';
    dom.$('#hud-identity').textContent=identity;
    dom.$('#hud-floor').textContent=`${data.depth}F ${data.region}`;
    dom.$('#hud-hp').textContent=hp;
    dom.$('#hud-strength').textContent=(strength==null?'基础 ':'力量 ')+points;
    dom.$('#hud-strength').title=strengthLabel;
    dom.$('#hud-gold').textContent='金 '+gold;
    dom.$('#hud-energy').textContent='能量 '+energy;
    compact.textContent=`${identity} · ${data.region} ${floor} · 生命 ${hp} · ${strengthLabel} ${points} · 金币 ${gold} · 炼金能量 ${energy}`;
    dom.$('#overview-character-brief').textContent=identity;
    dom.$('#hero-icon').textContent=feature.icons[hero.class_id]||'✦';
    dom.$('#hero-title').textContent=identity;
    dom.$('#hero-subtitle').textContent=[data.region+' '+floor,manual?'手填局势':'槽位 '+store.state.active_slot,data.version?'版本码 '+data.version:''].filter(Boolean).join(' · ');
    dom.$('#health').textContent=hp;
    const badge=dom.$('#health-percent');
    badge.textContent=Math.round(percent)+'% HP';
    badge.classList.toggle('low',percent<50);
    dom.$('#depth').textContent=floor;
    dom.$('#region').textContent=data.region;
    dom.$('#strength-label').textContent=strengthLabel;
    dom.$('#strength').textContent=points;
    dom.$('#hunger').textContent=hero.hunger_label;
    dom.$('#hero-gold').textContent=gold;
    dom.$('#hero-energy').textContent=energy;
    dom.$('#resources').textContent=manual?'金币与炼金能量未填写':`金币 ${gold} · 炼金能量 ${energy}`;
  }

  function equipmentButton(item){
    const image=modules.references.referenceImageHTML(publicReferenceId(item),item.name);
    const level=item.level_known&&Number.isInteger(item.level)?`<b class="socket-level">${item.level>=0?'+':''}${item.level}</b>`:'';
    const state=item.cursed===true?' cursed':item.known===false?' unknown':'';
    return `<button type="button" class="equipment-row${state}"><span class="equipment-art">${image}${level}</span>
      <span class="equipment-copy"><strong class="reference-name">${escapeHTML(item.name)}</strong>${itemNoteLabel(item)}
      <small>${escapeHTML(item.details.join(' · '))||(item.known?'查看物品说明':'未鉴定')}</small></span>
      <span class="item-place">${escapeHTML(item.location)}</span></button>`;
  }

  function render(){
    modules.updates.renderUpdate();
    feature.renderStatus();const key=JSON.stringify([feature.snapshotViewOwner(),store.state.revision,store.state.modified,store.state.error,store.state.waiting_for_save]);if(key===feature.lastRender)return;feature.lastRender=key;
    const data=store.state.error?null:store.state.data;dom.$('#empty-state').hidden=!!data;dom.$('#adventure').hidden=!data;
    dom.$('#empty-title').textContent=store.state.error?'暂时读不到冒险状态':'等待游戏保存';
    dom.$('#empty-description').textContent=store.state.error || '保存一局后显示相关提示，也可先查图鉴。';
    dom.$('#empty-options').open=!!store.state.error;
    renderHero(data);
    if(!data){feature.renderInventory();return;}
    const hero=data.hero;
    dom.$('#hero-tags').innerHTML=[...data.buffs.map(b=>`<span class="tag warn">${escapeHTML(buffReferenceLabel(b,hero))}</span>`),...data.challenges.map(c=>`<span class="tag">${escapeHTML(c)}</span>`)].join('');
    const urgentTips=data.tips.filter(tip=>tip.severity==='critical');dom.$('#overview-urgent').hidden=!urgentTips.length;dom.$('#overview-urgent-summary').textContent=urgentTips.map(tip=>tip.title).join('；');
    renderAdvice(data.tips);
    const equippedReference=itemSnapshotReference(),equipped=data.items.filter(item=>!['背包','收纳袋'].includes(item.location));
    dom.$('#overview-equipment-count').textContent=store.state.settings.mode==='manual'&&!equipped.length?'未填写':`${equipped.length} 件`;dom.$('#overview-map-brief').textContent=data.map?`第 ${data.depth} 层`:'暂无地图';
    renderItemButtons(dom.$('#equipped'),equipped,equipped.length?equipped.map(equipmentButton).join(''):`<p class="muted">${store.state.settings.mode==='manual'?'手动模式未填写装备；请在游戏中核对。':'快照中暂无装备记录；新的游戏保存到达后会自动更新。'}</p>`,equippedReference);
    const unknown=data.items.filter(item=>item.available&&item.known===false);
    dom.$('#unknown-resources').hidden=!unknown.length;
    dom.$('#unknown-count').textContent=unknown.length+' 件';
    renderItemButtons(dom.$('#unknown-items'),unknown,unknown.map(equipmentButton).join(''),equippedReference);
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

  const mapTextures=new Map();
  const mapThemes=['sewers','prison','caves','city','halls'];
  // Official flat tile indices used by the shipped atlases (companion/map_art.py).
  const flatFrames=[24,0,2,19,48,56,57,16,17,3,58,20,49,65,4,66,48,0,0,0,1,61,60,0,18,72,73,50,64,null,67,59,0,74,75,76,76,22,58,32];

  function mapTexture(file){
    if(!env.Image)return null;
    if(!mapTextures.has(file)){
      const image=new env.Image();
      mapTextures.set(file,image);
      image.onload=()=>{
        const current=store.state?.data?.map;
        if(current&&!store.state.error)feature.renderMap(current);
      };
      image.src='/map-atlas/'+file;
    }
    const image=mapTextures.get(file);
    return image.complete&&image.naturalWidth?image:null;
  }

  function renderMap(map){
    renderMapText(map);
    const canvas=dom.$('#map');
    canvas.hidden=!map;
    dom.$('#map-empty').hidden=!!map;
    dom.$('#map-caption').textContent=map?.caption||store.state?.warning||'当前没有已探索地图。';
    if(!map)return;
    const ctx=canvas.getContext('2d'),width=canvas.width,height=canvas.height;
    ctx.clearRect(0,0,width,height);
    ctx.imageSmoothingEnabled=false;
    const hero=Number.isInteger(map.hero)&&map.hero>=0&&map.hero<map.tiles.length?map.hero:null;
    const visible=map.tiles.flatMap((tile,i)=>tile>=0?[i]:[]);
    if(hero!==null)visible.push(hero);
    if(!visible.length)return;
    const xs=visible.map(i=>i%map.width),ys=visible.map(i=>Math.floor(i/map.width));
    const left=Math.min(...xs),top=Math.min(...ys);
    const columns=Math.max(...xs)-left+1,rows=Math.max(...ys)-top+1;
    const size=Math.max(1,Math.min(16,Math.floor((width-12)/columns),Math.floor((height-12)/rows)));
    const ox=Math.floor((width-columns*size)/2)-left*size,oy=Math.floor((height-rows*size)/2)-top*size;
    const theme=map.theme;
    const hasAtlas=mapThemes.includes(theme)||theme==='caves_crystal'||theme==='caves_gnoll';
    const atlas=hasAtlas?mapTexture('tiles_'+theme+'.png'):null;
    const waterIndex=mapThemes.indexOf(map.water_theme||(theme?.startsWith('caves_')?'caves':theme));
    const water=waterIndex>=0&&map.tiles.includes(29)?mapTexture('water'+waterIndex+'.png'):null;
    const css=typeof env.window?.getComputedStyle==='function'?env.window.getComputedStyle(canvas):null;
    const palette={ground:'#414640',wall:'#83877f',grass:'#577249',water:'#416d70',door:'#a68759',
      stairs:'#68cdb8',trap:'#e57168',unknown:'#a292bf',hero:'#f3c474'};
    for(const name of Object.keys(palette))palette[name]=css?.getPropertyValue('--map-'+name).trim()||palette[name];
    ctx.fillStyle=css?.getPropertyValue('--dh-bg-well').trim()||'#0b0d0f';
    ctx.fillRect(0,0,width,height);
    const pigments={2:'grass',4:'wall',5:'door',6:'door',7:'stairs',8:'stairs',10:'door',12:'wall',15:'grass',
      16:'wall',18:'trap',19:'trap',21:'stairs',22:'stairs',29:'water',30:'grass',37:'stairs',38:'door',39:'water'};
    for(const tile of [13,23,25,26,27,28,33,34,35,36])pigments[tile]='wall';
    // The overview receives only visited/mapped terrain. Hidden floors and markers require explicit disclosure elsewhere.
    map.tiles.forEach((tile,i)=>{
      if(tile<0)return;
      const x=ox+(i%map.width)*size,y=oy+Math.floor(i/map.width)*size;
      const frame=flatFrames[tile];
      ctx.fillStyle=palette[pigments[tile]||(frame==null?'unknown':'ground')];
      ctx.fillRect(x,y,size,size);
      if(tile===29&&water)ctx.drawImage(water,0,0,16,16,x,y,size,size);
      if(atlas&&frame!=null)ctx.drawImage(atlas,(frame%16)*16,Math.floor(frame/16)*16,16,16,x,y,size,size);
      if(tile===18||tile===19){
        ctx.fillStyle=palette.trap;
        ctx.fillRect(x+Math.floor(size/3),y+Math.floor(size/3),Math.max(1,Math.floor(size/3)),Math.max(1,Math.floor(size/3)));
      }
    });
    if(hero!==null){
      const x=ox+(hero%map.width)*size,y=oy+Math.floor(hero/map.width)*size;
      ctx.strokeStyle=ctx.fillStyle=palette.hero;
      ctx.fillRect(x+1,y+1,Math.max(1,size-2),Math.max(1,size-2));
      ctx.strokeRect(x-.5,y-.5,size+1,size+1);
    }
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

  function showDetail(title,text,category,meta){feature.itemDisclosure=null;{modules.references.detailReferenceSerial++;modules.references.setReferencePortrait('',title);const encounters=dom.$('#detail-encounters');if(encounters){encounters.hidden=true;encounters.replaceChildren();}const status=dom.$('#detail-reference-status');if(status)status.hidden=true;}feature.showDetailContext('');feature.showPlanNote('');modules.rules.cancelNumericalDetail();feature.detailEntry=null;dom.$('#detail-rules').replaceChildren();dom.$('#detail-tools')?.replaceChildren();dom.$('#detail-alchemy')?.replaceChildren();if(dom.$('#detail-alchemy'))dom.$('#detail-alchemy').hidden=true;dom.$('#detail-related')?.replaceChildren();dom.$('#detail-title').textContent=title;dom.$('#detail-item-state').textContent='';dom.$('#detail-item-state').hidden=true;{modules.references.setReferenceIntro(text);dom.$('#detail-intro').hidden=true;}dom.$('#detail-text').textContent=text || '此条目没有独立说明，请参考游戏中的检查界面。';dom.$('#detail-dialog .game-description').open=true;dom.$('#detail-actions').open=false;dom.$('#detail-dialog').classList.toggle('monster-detail',false);dom.$('#detail-dialog').classList.toggle('npc-detail',false);dom.$('#detail-category').textContent=category;dom.$('#detail-meta').textContent=meta;modules.references.openReferenceDialog();dom.$('#detail-dialog').scrollTop=0;}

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

  function showReference(row,version,trigger=env.document.activeElement){
    if((store.view==='library'||!dom.$('#detail-dialog').open)&&trigger?.matches('button.workspace-reference,button.library-card')){
      feature.detailLibraryReturn={id:trigger.dataset.referenceId,key:trigger.dataset.referenceKey,view:store.view,container:trigger.closest('.workspace-list,.library-grid')?.id};
      if(store.view==='library')modules.references.markLibrarySelection(trigger.dataset.referenceId,trigger.dataset.referenceKey);
    }
    feature.showDetail(row.name,(row.description||'')+(row.hint?'\n\n'+row.hint:''),row.display_hint||row.category,`游戏版本 ${version||store.state?.catalog_version||'以条目为准'}`);{modules.references.setReferencePortrait(row.id,row.name);void modules.references.hydrateReference(row,modules.references.detailReferenceSerial);}modules.workspace.setDetailEntry(row.id);const context=row.lookup_context||{};feature.showDetailContext([context.source_label,Array.isArray(context.conditions)?context.conditions.join('；'):context.conditions].filter(Boolean).join('；'));feature.showRelatedReferences(row.related,context);feature.showItemNote(row.user_note||context.user_note);modules.rules.loadNumericalDetail(row.id,context.params||{},context.level_origin||'manual',{...(modules.workspace.lookupCalculationOptions(context)),ignoreDrafts:context.ignore_drafts===true,capturedContext:context.capture_context===true||Array.isArray(context.stamp)||!!context.source});}

  function libraryHome(){env.clearTimeout(feature.searchTimer);feature.libraryBrowseAll=false;dom.$('#library-search').value='';dom.$('#library-category').value='全部';return searchLibrary();}

  function libraryEntryButton(row,version){
    const button=env.document.createElement('button');button.type='button';button.className='library-card library-entry';button.dataset.referenceId=row.id;
    const status=row.numeric_status==='legacy'?'<span class="reference-badge">已从当前版本移除</span>':'';
    button.innerHTML=`${modules.references.referenceImageHTML(row.id,row.name)}<span class="library-entry-text"><strong class="reference-name">${escapeHTML(row.name)}</strong>${row.display_hint?`<span class="library-entry-hint">${escapeHTML(row.display_hint)}</span>`:''}${row.match_reason?`<span class="match-reason">${escapeHTML(row.match_reason)}</span>`:''}${status}</span>`;
    button.addEventListener('click',()=>feature.showReference(row,version,button));modules.references.bindReferencePreview(button,row);return button;
  }

  async function searchLibrary(reset=true){
    modules.references.syncLibraryCategory();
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
    renderHero(null);
    dom.$('#hud-freshness').dataset.status='error';
    dom.$('#overview-source').dataset.status='error';
    dom.$('#hud-freshness').textContent='服务未连接';
    dom.$('#hud-age').textContent='';
    dom.$('#hud-backup').disabled=true;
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
    initTheme();
    dom.$$('[data-view]').forEach(el=>el.addEventListener('click',()=>feature.navigate(el.dataset.view)));
    const menu=dom.$('#nav-toggle'),status=dom.$('#hud-status');
    menu.addEventListener('click',()=>{status.open=false;setNavigationExpanded(menu.getAttribute('aria-expanded')!=='true');});
    env.document.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.isComposing||event.keyCode===229||dom.$$('dialog[open]').length)return;
      if(menu.getAttribute('aria-expanded')==='true'){
        event.preventDefault();setNavigationExpanded(false);menu.focus();
      }else if(status.open){
        event.preventDefault();status.open=false;status.querySelector('summary').focus();
      }
    });
    env.document.addEventListener('click',event=>{
      if(status.open&&!status.contains(event.target))status.open=false;
      if(menu.getAttribute('aria-expanded')==='true'&&!dom.$('#main-nav').contains(event.target)&&!menu.contains(event.target))setNavigationExpanded(false);
    });
    dom.$$('[data-goto]').forEach(el=>el.addEventListener('click',()=>{
      feature.navigate(el.dataset.goto);
      if(el.id==='hud-search'){dom.$('#library-search').focus();dom.$('#library-search').select();}
    }));
    dom.$('#hud-backup').addEventListener('click',()=>dom.$('#capture-backup').click());
    dom.$('.brand').addEventListener('click',event=>{event.preventDefault();feature.navigate('overview');});
    feature.navigationBreakpoint = env.window.matchMedia('(max-width:800px)');
    feature.navigationBreakpoint.addEventListener?.('change',()=>env.requestAnimationFrame(()=>{
      const target=dom.$(`#view-${store.view}`),active=env.document.activeElement;
      if(target?.contains(active)&&['INPUT','TEXTAREA','SELECT'].includes(active.tagName))active.scrollIntoView({block:'nearest'});
      else if(!feature.navigationBreakpoint.matches)setNavigationExpanded(false);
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
    // The source sprites are tightly cropped. Select whole-number scales by their actual longest edge.
    env.document.addEventListener('load',event=>{
      const image=event.target;
      if(!image.matches?.('.reference-image img'))return;
      const edge=Math.max(image.naturalWidth,image.naturalHeight);
      image.dataset.pixelSize=edge<=12?'tiny':edge<=18?'small':edge<=26?'medium':edge<=38?'large':'wide';
    },true);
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
      if(dom.$('#detail-dialog').open)return;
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
