import { escapeHTML } from './core/dom.js';

export function createBackups(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    backupState: undefined,
    backupLoading: false,
    restoreTarget: null,
    backupHistoryLimit: 20,
    backupRetainedLimit: 20,
    backupContext: null,
    manageTarget: null,
    repairTarget: null,
    historyRepairTarget: null,
    restorePreview: 0,
    backupViewKeys: new Map(),
    backupMetadataDrafts: new Map(),
    manageEditRevision: 0,
    backupRecoveryTarget: null,
    backupRecoveryRequest: 0,
    backupRecoveryEdit: 0,
    nodeLabel: seconds=>seconds>=60?`${seconds/60} 分钟前`:`${seconds} 秒前`,
    classNames: {WARRIOR:'战士',MAGE:'法师',ROGUE:'盗贼',HUNTRESS:'女猎手',DUELIST:'决斗家',CLERIC:'牧师'},
    healthNames: {paused:'自动备份已暂停',blocked:'自动备份受阻',waiting:'等待新的游戏保存',protected:'最近保存已备份'},
    healthName: (health)=>health.state==='waiting'&&health.last_save_protected?'上次保存已备份 · 等待新保存':feature.healthNames[health.state]||'正在检查备份',
    ageLabel: seconds=>seconds<60?`${Math.floor(Math.max(0,seconds))}秒`:seconds<3600?`${Math.floor(seconds/60)}分钟`:seconds<86400?`${Math.floor(seconds/3600)}小时${Math.floor(seconds%3600/60)}分钟`:`${Math.floor(seconds/86400)}天`,
  };

  function renderBackupHealth(){
    const h=store.state?.backup_health, el=dom.$('#backup-health');
    if(!store.state){el.className='connection-banner error';el.textContent='服务未连接 · 自动备份状态尚未确认';return;}
    el.className='connection-banner'+(h?.state==='blocked'?' error':'');
    const detail=h?`${h.slot?`槽位 ${h.slot}：`:''}${feature.healthName(h)}${h.saved?` · 游戏保存距今 ${feature.ageLabel(env.Date.now()/1000-h.saved)}`:''}${h.last_success?` · 最近检查成功 ${dom.shortTime(h.last_success)}`:''}${h.error?` · ${h.error}`:''}${h.other_errors?` · 其他槽位：${h.other_errors}`:''}`:'自动备份状态尚未确认';
    el.title=detail;
    el.textContent=h&&!h.error&&!h.other_errors?`${h.slot?`槽位 ${h.slot} · `:''}${feature.healthName(h)}`:detail;
    if(h?.global_progress&&['warning','blocked','paused'].includes(h.global_progress.state)){
      el.textContent+=' · '+modules.globalHistory.globalProgressLabel(h.global_progress);
      if(['warning','blocked'].includes(h.global_progress.state))el.classList.add('error');
    }
  }

  function syncBackupContext(context){
    if(context===feature.backupContext)return;
    rememberBackupMetadataDraft();
    const changed=!!feature.backupContext;
    feature.backupContext=context;feature.backupState=null;feature.manageTarget=null;feature.repairTarget=null;feature.historyRepairTarget=null;feature.restorePreview++;feature.backupViewKeys.clear();
    invalidateBackupRecovery('存档连接已变化；确认草稿保留，请返回原目录并重新预览。');
    dom.$('#backup-recovery').textContent=context?'正在读取未完成的回档操作…':'服务未连接，未完成操作暂不可确认。';
    dom.$('#backup-status').textContent=context?'正在读取当前存档目录的备份状态…':'服务未连接，备份状态暂不可确认。';
    modules.backupWorkflows.resetBackupWorkflows(context);
    modules.backupLibraries.resetBackupLibraries(context);
    dom.$('#backup-slot').value='';dom.$('#backup-slot').innerHTML='';
    dom.$('#backup-history-count').textContent=context?'正在读取当前目录的历史记录…':'服务未连接，历史数量暂不可确认。';
    dom.$('#backup-node-gaps').textContent=context?'正在读取当前目录的时间节点…':'服务未连接，时间节点暂不可确认。';feature.backupHistoryLimit=20;feature.backupRetainedLimit=20;
    dom.$('#repair-timeline').hidden=true;
    dom.$('#repair-history').hidden=true;dom.$('#history-repair-dialog').close();
    dom.$('#backup-storage').textContent=context?'正在读取当前目录的备份占用…':'服务未连接，备份占用暂不可确认。';
    dom.$('#restore-dialog').close();feature.restoreTarget=null;dom.$('#manage-dialog').close();dom.$('#repair-dialog').close();
    dom.$('#manage-form').dataset.context='';dom.$('#repair-form').dataset.context='';
    for(const selector of ['#backup-history','#backup-retained','#backup-undo','#backup-nodes'])dom.$(selector).replaceChildren();
    renderBackupMetadataDrafts();
    if(changed&&context)dom.toast('存档历史的确认状态已更新，请重新选择备份并预览。');
  }

  function backupCompatibility(row){
    if(!row||row.empty)return '';
    return Number.isInteger(row.version)?(row.version<850?`当前${escapeHTML(store.state?.catalog_version||'参考游戏')}无法继续此旧档，需对应旧版游戏。`:''):'来源版本未知，请核对来源游戏版本。';
  }

  function backupSummary(row){
    if(!row || row.empty)return `<p>没有可读取的完整进度</p>${row?.warning?`<p>${escapeHTML(row.warning)}</p>`:''}`;
    const items=(row.equipment||[]).map(i=>`${escapeHTML(i.location)}：${escapeHTML(i.name)} ${escapeHTML((i.details||[]).join(' · '))}`).join('<br>');
    return `<p><strong>${escapeHTML(feature.classNames[row.class]||row.class)} Lv.${escapeHTML(row.level??'未知')} · 第 ${escapeHTML(row.depth)} 层${row.branch?'（支线）':''}</strong><br>生命 ${escapeHTML(row.hp??'未知')}/${escapeHTML(row.ht??'未知')} · 金币 ${escapeHTML(row.gold??'未知')} · 基础力量 ${escapeHTML(row.strength??'未知')}${row.duration!=null?`<br>本局行动时间 ${escapeHTML(row.duration)} 回合`:''}<br>版本码 ${escapeHTML(row.version??'未知')} · 游戏保存 ${dom.fmtTime(row.saved)}${items?`<br>${items}`:''}</p>`;
  }

  async function loadBackups(){
    void modules.globalHistory.loadGlobalHistory();
    const context=store.state?.backup_context;
    if(feature.backupLoading||!context)return;feature.backupLoading=true;
    try{
      const response=await env.fetch('/api/backups?'+new env.URLSearchParams({context}));if(!response.ok)throw new Error((await response.json()).error||'备份状态暂时无法读取');
      const result=await response.json();if(context!==store.state?.backup_context||result.context!==context)return;
      feature.backupState=result;dom.$('#backup-enabled').checked=feature.backupState.enabled;
      dom.$('#backup-status').textContent=[feature.backupState.error,feature.backupState.notice,['blocked','paused'].includes(feature.backupState.health)?feature.healthName({...feature.backupState,state:feature.backupState.health}):''].filter(Boolean).join(' · ');
      const amount=feature.backupState.storage_bytes==null?'暂时无法读取':`${(feature.backupState.storage_bytes/1048576).toFixed(2)} MiB`;
      dom.$('#backup-storage').textContent=`活动备份 ${amount} / ${(feature.backupState.storage_limit/1048576).toFixed(0)} MiB · ${feature.backupState.records_available===false?'历史记录暂不可读取':`${feature.backupState.history.length} 份不同进度`}。达到上限会停止新增，固定的记录不能移出。`;
      const sizes=feature.backupState.storage_breakdown;
      if(sizes)dom.$('#backup-storage').textContent+=` 总占用 ${(sizes.total/1048576).toFixed(2)} MiB（活动库含索引 ${(sizes.active/1048576).toFixed(2)}、移出副本 ${(sizes.retained/1048576).toFixed(2)}、损坏隔离 ${(sizes.quarantine/1048576).toFixed(2)}、本存档目录回档前副本 ${(sizes.before_restore/1048576).toFixed(2)}、中断暂存 ${((sizes.interrupted_stage||0)/1048576).toFixed(2)}）。保留副本不会自动删除。`;
      const selected=dom.$('#backup-slot').value;
      const slots=feature.backupState.slots.map(row=>row.slot),active=store.state?.active_slot;
      if(active&&!slots.includes(active))slots.push(active);
      if(!slots.length)slots.push(1);
      slots.sort((a,b)=>a-b);
      dom.$('#backup-slot').innerHTML=slots.map(slot=>`<option value="${slot}">槽位 ${slot}${feature.backupState.slots.some(row=>row.slot===slot)?'':'（暂无活动备份）'}</option>`).join('');
      dom.$('#backup-slot').value=slots.includes(Number(selected))&&selected?selected:String(active||slots[0]);
      dom.$('#repair-timeline').hidden=!feature.backupState.repair_timeline_available;
      dom.$('#repair-history').hidden=!feature.backupState.repair_history_available;
      feature.renderBackups();
      modules.backupWorkflows.renderBackupWorkflows();
    }catch(error){if(context===store.state?.backup_context){dom.$('#backup-status').textContent=error.message;dom.$('#backup-nodes').textContent='备份信息不可用，请恢复连接后重试。';feature.backupViewKeys.delete('#backup-nodes');}}
    finally{feature.backupLoading=false;modules.workspace.renderWebExitReceipt();}
  }

  function backupCard(row, labels='', mode='history'){
    const invalid=row.integrity?.valid===false;
    const compatibility=backupCompatibility(row);
    const tags=Array.isArray(labels)?`<div class="node-tags">${labels.map(label=>`<span>${escapeHTML(label)}</span>`).join('')}</div>`:'';
    const recovered=row.metadata_recovered?'原名称和固定状态无法确认；恢复时默认全部固定，请逐份核对。':'';
    const imported=row.imported_at?`<br>导入登记 ${dom.fmtTime(row.imported_at)}`:'';
    return `<article class="panel backup-card"><span class="tiny-label">${escapeHTML(row.label||'未命名进度')}${row.locked?' · 已固定':''}</span>${tags}<p class="restore-age" data-backup-saved="${row.saved}">将回到 ${feature.ageLabel(env.Date.now()/1000-row.saved)}前保存的进度</p>${feature.backupSummary(row)}<p class="muted">${row.recovered_at?'原观察时间未知 · 最近登记':mode==='history'?'最近观察':'观察时间'} <span data-backup-observed="${row.id}" data-backup-mode="${mode}">${dom.fmtTime(mode==='history'?row.last_seen:row.time)}</span>${imported}${recovered?`<br>${recovered}`:''}${compatibility?`<br>${compatibility}`:''}${invalid?`<br>不可用：${escapeHTML(row.integrity.error)}`:''}</p><div class="backup-actions"><button class="secondary" data-restore="${row.id}" ${invalid?'disabled':''}>预览并恢复</button><button class="quiet" data-manage="${row.id}">命名 / 固定</button><button class="quiet" data-export="${row.id}" ${invalid?'disabled':''}>导出</button><button class="quiet" data-remove="${row.id}" ${row.locked?'disabled':''}>移出</button></div></article>`;
  }

  function setBackupContent(selector,key,html){
    if(feature.backupViewKeys.get(selector)===key)return false;
    const holder=dom.$(selector),active=env.document.activeElement;
    const focused=active&&holder.contains(active)?Object.entries(active.dataset).find(([name])=>['restore','manage','export','remove','rejoin','undo'].includes(name)):null;
    holder.innerHTML=html;feature.backupViewKeys.set(selector,key);
    if(focused){const [name,value]=focused;const next=[...holder.querySelectorAll('button')].find(button=>button.dataset[name]===value);next?.focus({preventScroll:true});}
    return true;
  }

  function renderBackups(){
    const context=feature.backupState?.context;
    if(!feature.backupState||context!==store.state?.backup_context)return;
    renderBackupRecovery();
    const recordsUnavailable=feature.backupState.records_available===false;
    const previousFocus=env.document.activeElement;
    const focusHolder=previousFocus&&['#backup-nodes','#backup-history','#backup-retained','#backup-undo'].map(selector=>dom.$(selector)).find(holder=>holder.contains(previousFocus));
    const focusAction=focusHolder&&Object.entries(previousFocus.dataset).find(([name])=>['restore','manage','export','remove','rejoin','undo'].includes(name));
    const focusRect=focusAction&&previousFocus.getBoundingClientRect();
    // Browser scrolling can round a visible edge by a fraction of a pixel.
    const keepFocusVisible=focusRect&&focusRect.top>=-1&&focusRect.bottom<=env.window.innerHeight+1;
    const slot=Number(dom.$('#backup-slot').value), row=feature.backupState?.slots.find(r=>r.slot===slot);
    const grouped=new Map();
    for(const node of row?[{seconds:0,backup:row.latest},...row.nodes]:[]){
      if(!node.backup)continue;
      const key=node.backup.id, historyRow=feature.backupState.history.find(r=>r.id===key && r.slot===slot);
      const prior=grouped.get(key)||{backup:{...historyRow,...node.backup,
        label:historyRow?.label||'',locked:!!historyRow?.locked,integrity:historyRow?.integrity}, labels:[]};
      let label=node.seconds?feature.nodeLabel(node.seconds):'最近备份';
      if(node.seconds && env.Date.now()/1000-node.backup.time-node.seconds>30)label+='（记录有间隔）';
      prior.labels.push(label);grouped.set(key,prior);
    }
    const changed=[];
    const nodes=[...grouped.values()];
    const nodeKey=JSON.stringify(nodes.map(r=>({...r,backup:{...r.backup,time:0,last_seen:0}})));
    if(setBackupContent('#backup-nodes',nodeKey,nodes.length?nodes.map(r=>backupCard(r.backup,r.labels,'node')).join(''):recordsUnavailable?'<p class="no-results">记录暂不可读取，备份文件仍保留。请查看上方原因，校验并恢复记录。</p>':'<p class="no-results">尚无时间节点；请在游戏中保存，让助手积累记录。</p>'))changed.push(dom.$('#backup-nodes'));
    const missing=(row?.nodes||[3600,1800,600,300,120,60,50,40,30,20,10].map(seconds=>({seconds,backup:null}))).filter(n=>!n.backup).map(n=>feature.nodeLabel(n.seconds));
    dom.$('#backup-node-gaps').textContent=recordsUnavailable?'旧时间节点暂不可确认；恢复记录后将重新积累。':missing.length?`尚未积累：${missing.join('、')}。节点按助手观察时间选择；卡片突出真正可恢复的游戏保存时间。`:'节点按助手观察时间选择；同一份游戏保存只显示一张卡片，无法回到尚未保存的画面。';
    const own=feature.backupState?.history.filter(r=>r.slot===slot)||[];
    const terms=dom.$('#backup-search').value.toLowerCase().split(/\s+/).filter(Boolean),filter=dom.$('#backup-filter').value;
    const filtered=own.filter(r=>(filter!=='locked'||r.locked)&&(filter!=='named'||r.label)&&terms.every(term=>`${r.label} ${feature.classNames[r.class]||r.class} 第${r.depth}层 ${dom.fmtTime(r.saved)} ${dom.fmtTime(r.time)} ${dom.fmtTime(r.last_seen)}`.toLowerCase().includes(term)));
    let lastGroup='';
    const visibleHistory=filtered.slice(0,feature.backupHistoryLimit);
    const historyKey=JSON.stringify(visibleHistory.map(r=>({...r,last_seen:0})));
    const historyHTML=visibleHistory.length?visibleHistory.map(r=>{
      const group=dom.fmtTime(r.time).split(' ')[0]+' · '+(feature.classNames[r.class]||r.class),heading=group!==lastGroup?`<h3 class="history-group">${escapeHTML(group)} · 记录时段</h3>`:'';lastGroup=group;
      return heading+backupCard(r);
    }).join(''):recordsUnavailable?'<p>历史记录暂不可读取；原备份文件仍保留，请先处理上方记录错误。</p>':'<p>没有符合筛选的记录；试试其他名称或取消筛选。</p>';
    if(setBackupContent('#backup-history',historyKey,historyHTML))changed.push(dom.$('#backup-history'));
    for(const age of dom.$$('[data-backup-saved]'))age.textContent=`将回到 ${feature.ageLabel(env.Date.now()/1000-Number(age.dataset.backupSaved))}前保存的进度`;
    for(const observed of dom.$$('[data-backup-observed]')){const item=observed.dataset.backupMode==='history'?own.find(r=>r.id===observed.dataset.backupObserved):grouped.get(observed.dataset.backupObserved)?.backup;if(item)observed.textContent=dom.fmtTime(observed.dataset.backupMode==='history'?item.last_seen:item.time);}
    dom.$('#backup-history-count').textContent=recordsUnavailable?`槽位 ${slot}：记录暂不可读取，数量尚未确认。`:`槽位 ${slot}：${filtered.length} / ${own.length} 份进度。重开同一种子、同职业时请按保存时间与行动进度核对。`;
    dom.$('#backup-more').hidden=filtered.length<=feature.backupHistoryLimit;
    dom.$('#backup-more').textContent=`显示更多历史（已显示 ${Math.min(feature.backupHistoryLimit,filtered.length)} / ${filtered.length}）`;
    const retained=feature.backupState?.retained||[];
    const visibleRetained=retained.slice(0,feature.backupRetainedLimit);
    if(setBackupContent('#backup-retained',JSON.stringify(visibleRetained),visibleRetained.map(r=>`<div class="retained-row"><span>${escapeHTML(r.label||'未命名保留副本')}${r.slot?` · 槽位 ${r.slot}`:''}<br>移出 ${dom.fmtTime(r.time)} · ${(r.bytes/1024).toFixed(1)} KiB · ${escapeHTML(r.file.slice(0,8))}${r.metadata_error?`<br>${escapeHTML(r.metadata_error)}`:''}</span><button class="secondary" data-rejoin="${escapeHTML(r.file)}">校验并重新加入</button></div>`).join('')||'<p>暂无移出的备份。</p>'))changed.push(dom.$('#backup-retained'));
    dom.$('#backup-retained-more').hidden=retained.length<=feature.backupRetainedLimit;
    dom.$('#backup-retained-more').textContent=`显示更多保留副本（${Math.min(feature.backupRetainedLimit,retained.length)} / ${retained.length}）`;
    const buttons=selector=>changed.flatMap(holder=>[...holder.querySelectorAll(selector)]);
    buttons('[data-rejoin]').forEach(b=>b.addEventListener('click',()=>modules.app.action(async()=>{await api.post('/api/backups',{action:'rejoin',file:b.dataset.rejoin,context});await feature.loadBackups();dom.toast(feature.backupState?.notice||'已重新加入');})));
    const undo=(feature.backupState?.undo||[]).filter(r=>r.slot===slot);
    if(setBackupContent('#backup-undo',JSON.stringify(undo),undo.map(r=>`<article class="panel"><h3>可撤回上次回档 · ${dom.fmtTime(r.time)}</h3>${feature.backupSummary(r.before)}<button class="secondary" data-undo="${r.id}">撤回上次回档</button></article>`).join('')))changed.push(dom.$('#backup-undo'));
    const find=id=>own.find(r=>r.id===id)||[...grouped.values()].find(r=>r.backup.id===id)?.backup;
    buttons('[data-restore]').forEach(b=>b.addEventListener('click',()=>modules.app.action(()=>openRestore(find(b.dataset.restore),context))));
    buttons('[data-manage]').forEach(b=>b.addEventListener('click',()=>openManage(find(b.dataset.manage),context)));
    buttons('[data-export]').forEach(b=>b.addEventListener('click',()=>modules.app.action(async()=>{
      const r=find(b.dataset.export),response=await env.fetch('/api/backups/export?'+new env.URLSearchParams({slot:r.slot,id:r.id,context}));
      if(!response.ok)throw new Error((await response.json()).error);
      const url=env.URL.createObjectURL(await response.blob()),link=env.document.createElement('a');
      link.href=url;link.download=`灯火-槽位${r.slot}-${r.label||r.id.slice(0,12)}.zip`;link.click();env.setTimeout(()=>env.URL.revokeObjectURL(url),1000);
    })));
    buttons('[data-remove]').forEach(b=>b.addEventListener('click',()=>openConfirm(find(b.dataset.remove),'remove',context)));
    buttons('[data-undo]').forEach(b=>b.addEventListener('click',()=>modules.app.action(()=>openRestore(feature.backupState.undo.find(r=>r.id===b.dataset.undo),context,'undo'))));
    const currentFocus=env.document.activeElement;
    if(keepFocusVisible&&focusHolder.contains(currentFocus)&&currentFocus.dataset[focusAction[0]]===focusAction[1]){
      const rect=currentFocus.getBoundingClientRect();
      if(rect.top<0||rect.bottom>env.window.innerHeight)currentFocus.scrollIntoView({block:'center',inline:'nearest'});
    }
  }

  async function openRestore(row,context,operation='restore'){
    const request=++feature.restorePreview;
    const endpoint=operation==='undo'?'undo-preview':'preview';
    const response=await env.fetch('/api/backups/'+endpoint+'?'+new env.URLSearchParams({slot:row.slot,id:row.id,context})),preview=await response.json();
    if(!response.ok)throw new Error(preview.error);
    if(context!==store.state?.backup_context||preview.context!==context)throw new Error('存档连接已变化，请重新选择备份并预览');
    if(request!==feature.restorePreview)return;
    openConfirm({...row,expected_current:preview.expected_current,
      summary:operation==='undo'&&preview.original_existed===false?{empty:true}:preview.target},operation,preview.context);
    const targetTitle=operation==='undo'?'撤回后回到的进度':'将恢复的进度';
    const target=operation==='undo'&&preview.original_existed===false?'<p>回档前槽位为空；撤回后当前进度会完整保留，活动槽位将恢复为空。</p>':feature.backupSummary(preview.target);
    dom.$('#restore-description').innerHTML=`<div class="restore-comparison"><section><h3>现在的进度</h3>${feature.backupSummary(preview.current)}</section><section><h3>${targetTitle}</h3>${target}</section></div><p>${preview.same_run?'种子和职业一致，请核对是否同一局冒险。':'不同冒险或无法确认是否同一局，请核对目标。'} ${backupCompatibility(preview.target)}</p>`;
  }

  function backupReceiptSummary(row){
    if(!row||typeof row!=='object')return null;
    const fields=['class','level','depth','branch','hp','ht','gold','strength','duration','saved','version','equipment','empty','warning'];
    const known=fields.filter(key=>Object.prototype.hasOwnProperty.call(row,key));
    return known.length?JSON.parse(JSON.stringify(Object.fromEntries(known.map(key=>[key,row[key]])))):null;
  }

  function openConfirm(row, operation,context){
    if(context!==store.state?.backup_context){dom.toast('存档连接已变化，请重新选择备份。',true);return;}
    feature.restorePreview++;feature.restoreTarget={...row,summary:backupReceiptSummary(row.summary??(operation==='undo'?row.before:row)),
      operation,context,root:feature.backupState?.save_root||store.state.settings.save_root};
    dom.$('#restore-repreview').hidden=!['restore','undo'].includes(operation);
    const phrase={restore:'恢复槽位',undo:'撤回槽位',remove:'移出备份'}[operation];
    dom.$('#restore-title').textContent={restore:'恢复前，核对这份进度',undo:'撤回上次回档',remove:'移出活动备份库'}[operation];
    dom.$('#restore-description').innerHTML=operation==='undo'?`<h3>撤回后回到</h3>${feature.backupSummary(row.before)}<p>当前进度会另行完整保留。请先完全退出游戏。</p>`:operation==='remove'?`${feature.backupSummary(row)}<p>文件会移到本机备份保留目录；可重新导入。此操作可释放活动备份库容量。</p>`:feature.backupSummary(row);
    dom.$('#restore-confirm').checked=false;dom.$('#restore-error').hidden=true;
    dom.$('#restore-submit').disabled=false;
    dom.$('#restore-warning').textContent=operation==='remove'?'只移出所选备份，不改动当前游戏进度；保留副本可在下方重新加入。':operation==='undo'?'请先完全退出游戏。撤回前的当前进度也会完整保留；保存发生变化时需要重新预览。':'请先完全退出游戏。当前槽位会完整保留，再换成选中的备份；保存发生变化时需要重新预览。';
    dom.$('#close-restore').setAttribute('aria-label',{restore:'取消恢复',undo:'取消撤回',remove:'取消移出'}[operation]);
    dom.$('#restore-directory').textContent='存档目录：'+(feature.backupState?.save_root||store.state.settings.save_root);
    dom.$('#restore-phrase').textContent=`我确认${phrase} ${row.slot}，并已核对上方进度${operation==='remove'?'':'、完全退出游戏'}。`;
    dom.$('#restore-submit').textContent={restore:'确认恢复',undo:'确认撤回',remove:'确认移出'}[operation];
    dom.$('#restore-dialog').showModal();
  }

  function backupMetadataKey(record){return JSON.stringify([record.save_root,record.slot,record.id]);}

  function backupMetadataRaw(){return {label:dom.$('#backup-label').value,locked:dom.$('#backup-locked').checked};}

  function sameBackupMetadata(a,b){return a?.label===b?.label&&a?.locked===b?.locked;}

  function rememberBackupMetadataDraft(){
    if(!feature.manageTarget)return;
    const raw=backupMetadataRaw(),key=backupMetadataKey(feature.manageTarget);
    if(sameBackupMetadata(raw,feature.manageTarget.baseline))feature.backupMetadataDrafts.delete(key);
    else feature.backupMetadataDrafts.set(key,{format:1,id:feature.manageTarget.id,slot:feature.manageTarget.slot,save_root:feature.manageTarget.save_root,
      expected_metadata_revision:feature.manageTarget.expected_metadata_revision,baseline:{...feature.manageTarget.baseline},raw});
  }

  function captureBackupMetadataDrafts(){rememberBackupMetadataDraft();return Array.from(feature.backupMetadataDrafts.values(),record=>({...record,raw:{...record.raw},baseline:{...record.baseline}}));}

  function backupMetadataDraftLabel(){return captureBackupMetadataDrafts().length?'备份名称 / 固定标记':'';}

  function checkedBackupMetadataDrafts(records){
    if(!Array.isArray(records)||records.length>200)throw new Error('备份编辑草稿数量不正确；原副本仍保留。');
    const keys=new Set();
    for(const record of records){
      if(!record||record.format!==1||Object.keys(record).some(key=>!['format','id','slot','save_root','expected_metadata_revision','baseline','raw'].includes(key))||typeof record.id!=='string'||! /^[a-f0-9]{64}$/.test(record.id)||!Number.isInteger(record.slot)||record.slot<1||record.slot>6||typeof record.save_root!=='string'||record.save_root.length>16384||/[\u0000-\u001f]/.test(record.save_root)||typeof record.expected_metadata_revision!=='string'||! /^[a-f0-9]{64}$/.test(record.expected_metadata_revision))throw new Error('备份编辑草稿身份或版本不正确；原副本仍保留。');
      for(const value of [record.baseline,record.raw])if(!value||Object.keys(value).length!==2||typeof value.label!=='string'||value.label.length>80||/[\u0000-\u001f]/.test(value.label)||typeof value.locked!=='boolean')throw new Error('备份名称或固定标记草稿格式不正确；原副本仍保留。');
      const key=backupMetadataKey(record);if(keys.has(key))throw new Error('备份编辑草稿包含重复记录；原副本仍保留。');keys.add(key);
      const existing=feature.backupMetadataDrafts.get(key);if(existing&&JSON.stringify(existing)!==JSON.stringify(record))throw new Error('当前已有这份备份的不同编辑；双方均保留，请先保存当前草稿。');
    }
    return records;
  }

  function restoreBackupMetadataDrafts(records){
    checkedBackupMetadataDrafts(records);
    for(const record of records)feature.backupMetadataDrafts.set(backupMetadataKey(record),{...record,raw:{...record.raw},baseline:{...record.baseline}});
    renderBackupMetadataDrafts();
  }

  function renderBackupMetadataDrafts(){
    const holder=dom.$('#backup-metadata-drafts');if(!holder)return;
    const rows=Array.from(feature.backupMetadataDrafts.values());
    const html=rows.length?`<h3>未保存的备份编辑 · ${rows.length} 份</h3><p>关闭弹窗会保留编辑；退出时可保存为会话草稿副本。载入后请重新核对目录和备份。</p>`+rows.map((row,index)=>`<div class="retained-row"><span>槽位 ${row.slot} · ${escapeHTML(row.raw.label||'未命名进度')} · ${row.raw.locked?'固定保留':'未固定'}<br>${escapeHTML(row.save_root)} · ${row.id.slice(0,12)}</span><button type="button" class="secondary" data-metadata-resume="${index}">继续编辑</button></div>`).join(''):'';
    const revision=JSON.stringify(rows);
    if(holder.dataset.revision===revision)return;holder.dataset.revision=revision;holder.innerHTML=html;holder.hidden=!rows.length;
    holder.querySelectorAll('[data-metadata-resume]').forEach(button=>button.addEventListener('click',()=>modules.app.action(()=>resumeBackupMetadataDraft(rows[Number(button.dataset.metadataResume)]))));
  }

  function showManageTarget(target){
    feature.manageTarget=target;feature.manageEditRevision++;dom.$('#manage-latest')?.remove();dom.$('#manage-error').hidden=true;
    dom.$('#manage-form').dataset.id=target.id;dom.$('#manage-form').dataset.slot=target.slot;dom.$('#manage-form').dataset.context=target.context||'';
    dom.$('#backup-label').value=target.raw.label;dom.$('#backup-locked').checked=target.raw.locked;
    dom.$('#manage-directory').textContent=`槽位 ${target.slot} · 备份 ${target.id.slice(0,12)} · 原目录：${target.save_root}`;
    dom.$('#manage-submit').disabled=!target.context;dom.$('#manage-dialog').showModal();
  }

  function openManage(row,context){
    if(context!==store.state?.backup_context){dom.toast('存档连接已变化，请重新选择备份。',true);return;}
    rememberBackupMetadataDraft();
    const target={id:row.id,slot:row.slot,save_root:feature.backupState?.save_root||store.state.settings.save_root,context,
      expected_metadata_revision:row.metadata_revision,baseline:{label:row.label||'',locked:!!row.locked},raw:{label:row.label||'',locked:!!row.locked}};
    const previous=feature.backupMetadataDrafts.get(backupMetadataKey(target));
    showManageTarget(previous?{...previous,context}:target);renderBackupMetadataDrafts();
  }

  async function resumeBackupMetadataDraft(record){
    rememberBackupMetadataDraft();const generation=feature.manageEditRevision,context=store.state?.backup_context;
    if(!context)throw new Error('请先恢复连接；备份编辑仍保留。');
    const response=await env.fetch('/api/backups?'+new env.URLSearchParams({context})),latest=await response.json();
    if(!response.ok)throw new Error(latest.error||'备份暂时无法读取');
    if(context!==store.state?.backup_context||latest.context!==context||generation!==feature.manageEditRevision)throw new Error('读取期间连接或编辑有变化；草稿仍保留，请重试。');
    const row=latest.history.find(row=>row.id===record.id&&row.slot===record.slot);
    if(!row)throw new Error('当前目录没有这份备份；请切换至原目录，或先导入对应备份。原始编辑仍保留。');
    const matched=latest.save_root===record.save_root;
    showManageTarget({...record,context:matched?context:null});
    if(!matched)showBackupMetadataRebind(feature.manageTarget,latest,row);else if(row.metadata_revision!==record.expected_metadata_revision)await showLatestBackupMetadata(feature.manageTarget);
  }

  function showBackupMetadataRebind(target,latest,row){
    const panel=env.document.createElement('section');panel.id='manage-latest';panel.className='support-step';
    const info=env.document.createElement('p');info.textContent=`草稿来自不同目录或搬机副本，尚未关联。当前目录：${latest.save_root}；槽位 ${row.slot}；同一备份 ${row.id.slice(0,12)}；当前名称：${row.label||'未命名进度'}；固定保留：${row.locked?'已开启':'未开启'}。请核对后再关联。`;panel.append(info);
    const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='已确认是这份备份，将编辑关联到当前目录';
    button.addEventListener('click',()=>{
      if(feature.manageTarget!==target||latest.context!==store.state?.backup_context)return;
      rememberBackupMetadataDraft();const raw=backupMetadataRaw(),next={...target,context:latest.context,save_root:latest.save_root,expected_metadata_revision:row.metadata_revision,baseline:{label:row.label||'',locked:!!row.locked},raw};
      const existing=feature.backupMetadataDrafts.get(backupMetadataKey(next));if(existing&&!sameBackupMetadata(existing.raw,raw)){dom.toast('当前目录已有不同编辑；双方均保留，请先处理该草稿。',true);return;}
      feature.backupMetadataDrafts.delete(backupMetadataKey(target));feature.manageTarget=next;feature.manageEditRevision++;rememberBackupMetadataDraft();renderBackupMetadataDrafts();panel.remove();dom.$('#manage-submit').disabled=false;
      dom.$('#manage-directory').textContent=`槽位 ${next.slot} · 备份 ${next.id.slice(0,12)} · 已关联目录：${next.save_root}`;dom.toast('已关联，尚未保存；请核对后点击保存。');
    });panel.append(button);dom.$('#manage-form').append(panel);
  }

  async function showLatestBackupMetadata(target){
    const response=await env.fetch('/api/backups?'+new env.URLSearchParams({context:target.context}));
    const latest=await response.json();if(!response.ok)throw new Error(latest.error||'最新备份信息暂不可读');
    if(feature.manageTarget!==target||latest.context!==target.context||store.state?.backup_context!==target.context)return;
    const row=latest.history.find(row=>row.id===target.id&&row.slot===target.slot);
    dom.$('#manage-latest')?.remove();const panel=env.document.createElement('section');panel.id='manage-latest';panel.className='support-step';
    const info=env.document.createElement('p');info.textContent=row?`最新名称：${row.label||'未命名进度'}；永久保留：${row.locked?'已开启':'未开启'}。上方仍是你原来的编辑，请对照核对。`:'这份备份已不在当前活动历史。编辑仍保留；请核对空间清单。';panel.append(info);
    if(row){const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='已核对最新信息，保留上方编辑并重新确认';
      button.addEventListener('click',()=>{if(feature.manageTarget!==target||store.state?.backup_context!==target.context)return;feature.manageTarget={...target,expected_metadata_revision:row.metadata_revision,baseline:{label:row.label||'',locked:!!row.locked}};feature.manageEditRevision++;rememberBackupMetadataDraft();renderBackupMetadataDrafts();panel.remove();dom.$('#manage-error').hidden=true;dom.toast('最新信息已核对；尚未保存，请点击保存。');});panel.append(button);}
    dom.$('#manage-form').append(panel);
  }

  function initializeBackups(){
    initializeBackupRecovery();
    dom.$('#repair-history').addEventListener('click',async()=>{
      const context=feature.backupState?.context;if(!context||context!==store.state?.backup_context)return;
      const target=feature.historyRepairTarget={context};
      dom.$('#history-repair-submit').disabled=true;dom.$('#history-repair-confirm').checked=false;
      dom.$('#history-repair-error').hidden=true;dom.$('#history-repair-preview').textContent='正在逐份校验备份…';
      dom.$('#history-repair-dialog').showModal();
      try{
        const result=await api.post('/api/backups',{action:'repair_history_preview',context});
        if(feature.historyRepairTarget!==target||context!==store.state?.backup_context)return;
        const preview=result.preview;target.expected=preview.expected;
        dom.$('#history-repair-preview').innerHTML=`<p>已校验 ${preview.valid_archives} 份有效备份，将恢复 ${preview.records_count} 条历史记录。${escapeHTML(preview.message)}</p>`+
          (preview.unavailable.length?'<p>以下原件会保留，无法作为有效备份恢复：</p><ul>'+preview.unavailable.map(row=>`<li>${escapeHTML(row.file)}：${escapeHTML(row.error)}</li>`).join('')+'</ul>':'<p>本次检查未发现不可用ZIP。</p>');
        dom.$('#history-repair-submit').disabled=false;
      }catch(error){if(feature.historyRepairTarget===target){dom.$('#history-repair-error').hidden=false;dom.$('#history-repair-error').textContent=error.message;}}
    });
    dom.$('#close-history-repair').addEventListener('click',()=>{feature.historyRepairTarget=null;dom.$('#history-repair-dialog').close();});
    dom.$('#history-repair-dialog').addEventListener('cancel',()=>{feature.historyRepairTarget=null;});
    dom.$('#history-repair-form').addEventListener('submit',async event=>{
      event.preventDefault();const target=feature.historyRepairTarget;if(!target?.expected)return;
      const button=dom.$('#history-repair-submit');button.disabled=true;dom.$('#history-repair-error').hidden=true;
      try{
        if(!dom.$('#history-repair-confirm').checked)throw new Error('请先确认保留原件并将恢复记录全部固定');
        const result=await api.post('/api/backups',{action:'repair_history',context:target.context,expected:target.expected,confirm:'恢复备份历史'});
        if(feature.historyRepairTarget!==target)return;
        feature.historyRepairTarget=null;dom.$('#history-repair-dialog').close();await modules.app.poll();await feature.loadBackups();
        dom.toast('备份历史已恢复；原记录已保留，恢复的备份默认全部固定。');
      }catch(error){if(feature.historyRepairTarget===target){dom.$('#history-repair-error').hidden=false;dom.$('#history-repair-error').textContent=error.message;}}
      finally{if(feature.historyRepairTarget===target)button.disabled=false;}
    });
    dom.$('#backup-slot').addEventListener('change',()=>{feature.backupHistoryLimit=20;feature.renderBackups();});
    for(const id of ['#backup-search','#backup-filter'])dom.$(id).addEventListener('input',()=>{feature.backupHistoryLimit=20;feature.renderBackups();});
    dom.$('#backup-more').addEventListener('click',()=>{feature.backupHistoryLimit+=20;feature.renderBackups();});
    dom.$('#backup-retained-more').addEventListener('click',()=>{feature.backupRetainedLimit+=20;feature.renderBackups();});
    dom.$('#backup-enabled').addEventListener('change',()=>modules.app.action(async()=>{try{await api.post('/api/backups',{action:'enable',enabled:dom.$('#backup-enabled').checked});await feature.loadBackups();}catch(error){dom.$('#backup-enabled').checked=!!feature.backupState?.enabled;throw error;}}));
    dom.$('#capture-backup').addEventListener('click',()=>modules.app.action(async()=>{await api.post('/api/backups',{action:'capture'});await feature.loadBackups();dom.toast('已备份当前磁盘存档');}));
    dom.$('#validate-backups').addEventListener('click',()=>modules.app.action(async()=>{await api.post('/api/backups',{action:'validate',context:feature.backupState?.context});await feature.loadBackups();dom.toast(feature.backupState?.notice||'检查完成');}));
    dom.$('#repair-timeline').addEventListener('click',()=>{
      const context=feature.backupState?.context;if(!context||context!==store.state?.backup_context)return;
      feature.repairTarget={context};dom.$('#repair-submit').disabled=false;
      dom.$('#repair-form').dataset.context=context;dom.$('#repair-confirm').checked=false;dom.$('#repair-error').hidden=true;dom.$('#repair-dialog').showModal();
    });
    dom.$('#close-repair').addEventListener('click',()=>{feature.repairTarget=null;dom.$('#repair-dialog').close();});
    dom.$('#repair-dialog').addEventListener('cancel',()=>{feature.repairTarget=null;});
    dom.$('#repair-form').addEventListener('submit',event=>{
      event.preventDefault();const target=feature.repairTarget;if(!target)return;const context=target.context;
      (async()=>{const button=dom.$('#repair-submit');button.disabled=true;dom.$('#repair-error').hidden=true;
        try{if(!dom.$('#repair-confirm').checked)throw new Error('请先确认保留原记录并校验恢复');
          await api.post('/api/backups',{action:'repair_timeline',context,confirm:'恢复时间记录'});
          if(feature.repairTarget!==target)return;
          dom.$('#repair-dialog').close();feature.repairTarget=null;await modules.app.poll();await feature.loadBackups();dom.toast(feature.backupState?.notice||'时间记录已恢复，旧时间节点将重新积累');
        }catch(error){if(feature.repairTarget===target){dom.$('#repair-error').hidden=false;dom.$('#repair-error').textContent=error.message;}}finally{if(feature.repairTarget===target||feature.repairTarget===null)button.disabled=false;}
      })();
    });
    dom.$('#import-backup').addEventListener('change',()=>modules.app.action(async()=>{
      const input=dom.$('#import-backup'),file=input.files[0],context=feature.backupState?.context;if(!file)return;
      const ticket=modules.backupWorkflows.backupFlowTicket();
      try{if(!context)throw new Error('请等待存档历史连接后再导入');if(file.size>64*1048576)throw new Error('备份需要小于64 MiB');const response=await env.fetch('/api/backups/import',{method:'POST',headers:{'Content-Type':'application/zip','X-Companion-Token':api.token,'X-Companion-Backup-Context':context},body:file});const result=await response.json();if(!response.ok)throw new Error(result.error);modules.backupWorkflows.recordBackupReceipt('single-import',ticket,{results:[{...result,file:file.name,ok:true}],success_count:1,failure_count:0,restored:false},{file_name:file.name},!modules.backupWorkflows.backupFlowCurrent(ticket)||input.files[0]!==file);await modules.backupWorkflows.refreshBackupReceiptScope(ticket);dom.toast('导入完成；请选择对应槽位预览，尚未恢复游戏存档');}finally{if(input.files[0]===file)input.value='';}
    }));
    dom.$('#restore-repreview').addEventListener('click',()=>{const target=feature.restoreTarget;if(['restore','undo'].includes(target?.operation))modules.app.action(()=>openRestore(target,target.context,target.operation));});
    dom.$('#close-restore').addEventListener('click',()=>{dom.$('#restore-dialog').close();feature.restoreTarget=null;feature.restorePreview++;});
    dom.$('#restore-dialog').addEventListener('cancel',()=>{feature.restoreTarget=null;feature.restorePreview++;});
    dom.$('#restore-form').addEventListener('submit',async event=>{
      event.preventDefault();if(!feature.restoreTarget)return;
      const target=feature.restoreTarget,preview=feature.restorePreview,button=dom.$('#restore-submit');
      if(button.disabled)return;
      if(!dom.$('#restore-confirm').checked){dom.$('#restore-error').hidden=false;dom.$('#restore-error').textContent='请先勾选目标槽位确认';return;}
      const phrase={restore:'恢复槽位',undo:'撤回槽位',remove:'移出备份'}[target.operation];
      const submitted=modules.backupWorkflows.freezeBackupReceipt({action:target.operation,root:target.root,context:target.context,
        scope:{root:target.root,context:target.context},slot:target.slot,id:target.id,
        expected_current:target.expected_current,confirm:`${phrase} ${target.slot}`,label:target.label||'',summary:target.summary});
      const ticket=Object.freeze({...modules.backupWorkflows.backupFlowTicket(),context:submitted.context,root:submitted.root});
      const current=()=>feature.restoreTarget===target&&feature.restorePreview===preview&&modules.backupWorkflows.backupFlowCurrent(ticket);
      button.disabled=true;dom.$('#restore-error').hidden=true;
      let result;
      try{
        result=await api.post('/api/backups',{action:submitted.action,slot:submitted.slot,id:submitted.id,
          context:submitted.context,expected_current:submitted.expected_current,confirm:submitted.confirm});
      }catch(error){
        const message=error.status?error.message+'。请求返回失败；请核对原目录与错误后重新预览。':error.message+'。结果尚未确认，请先返回原目录核对进度，不要直接重复操作。';
        modules.backupWorkflows.recordBackupReceipt(submitted.action,ticket,{ok:false,outcome:error.status?'failed':'unknown',
          results:[{...submitted,ok:false,error:message}],message},submitted,!current());
        if(current()){dom.$('#restore-confirm').checked=false;dom.$('#restore-error').hidden=false;dom.$('#restore-error').textContent=message;button.disabled=false;}
        return;
      }
      // Completion belongs to the immutable submission even after close/Esc/repreview/reconnect.
      modules.backupWorkflows.recordBackupReceipt(submitted.action,ticket,{...result,
        results:(result?.results||[{ok:true}]).map(row=>({...submitted,...row}))},submitted,!current());
      if(current()){dom.$('#restore-dialog').close();feature.restoreTarget=null;feature.restorePreview++;dom.toast(result?.message||'操作已完成，结果已保留在提交回执。');}
      try{await modules.backupWorkflows.refreshBackupReceiptScope(ticket);}catch(error){if(modules.backupWorkflows.backupFlowCurrent(ticket))dom.toast('操作回执已保留，历史刷新失败：'+error.message,true);}
    });
    const closeManage=()=>{rememberBackupMetadataDraft();feature.manageTarget=null;feature.manageEditRevision++;renderBackupMetadataDrafts();};
    dom.$('#close-manage').addEventListener('click',()=>{closeManage();dom.$('#manage-dialog').close();});
    dom.$('#manage-dialog').addEventListener('cancel',closeManage);
    for(const id of ['#backup-label','#backup-locked'])dom.$(id).addEventListener('input',()=>{feature.manageEditRevision++;rememberBackupMetadataDraft();renderBackupMetadataDrafts();});
    dom.$('#manage-form').addEventListener('submit',event=>{
      event.preventDefault();const target=feature.manageTarget;if(!target)return;
      if(!target.context||target.context!==store.state?.backup_context){dom.$('#manage-error').hidden=false;dom.$('#manage-error').textContent='连接已变化；编辑仍保留，请从未保存编辑中重新核对。';return;}
      rememberBackupMetadataDraft();const raw=backupMetadataRaw(),generation=feature.manageEditRevision,key=backupMetadataKey(target);
      const payload={action:'manage',id:target.id,slot:target.slot,context:target.context,expected_metadata_revision:target.expected_metadata_revision,...raw};
      dom.$('#manage-submit').disabled=true;
      (async()=>{try{const result=await api.post('/api/backups',payload),saved=result.metadata;
        if(!saved||saved.id!==target.id||saved.slot!==target.slot||typeof saved.label!=='string'||typeof saved.locked!=='boolean'||! /^[a-f0-9]{64}$/.test(saved.metadata_revision)||result.context!==target.context||result.save_root!==target.save_root)throw new Error('保存回执无法核对；编辑仍保留，请读取最新信息。');
        const pending=feature.backupMetadataDrafts.get(key);
        if(pending&&pending.expected_metadata_revision===target.expected_metadata_revision){
          const baseline={label:saved.label,locked:saved.locked};
          if(sameBackupMetadata(pending.raw,raw)||sameBackupMetadata(pending.raw,baseline))feature.backupMetadataDrafts.delete(key);
          else feature.backupMetadataDrafts.set(key,{...pending,baseline,expected_metadata_revision:saved.metadata_revision});
        }
        if(feature.manageTarget!==target){renderBackupMetadataDrafts();return;}
        feature.manageTarget={...target,baseline:{label:saved.label,locked:saved.locked},expected_metadata_revision:saved.metadata_revision};
        if(generation===feature.manageEditRevision&&sameBackupMetadata(backupMetadataRaw(),raw)){
          dom.$('#backup-label').value=saved.label;dom.$('#backup-locked').checked=saved.locked;rememberBackupMetadataDraft();feature.manageTarget=null;dom.$('#manage-dialog').close();dom.toast('已保存备份名称与保留设置');
        }else{rememberBackupMetadataDraft();dom.$('#manage-error').hidden=false;dom.$('#manage-error').textContent='本次提交已保存；之后的新编辑仍未保存。';}
        renderBackupMetadataDrafts();await feature.loadBackups();
      }catch(error){if(feature.manageTarget===target){dom.$('#manage-error').hidden=false;dom.$('#manage-error').textContent=error.message+'。原编辑保留；请先核对最新名称与保护状态。';try{await showLatestBackupMetadata(target);}catch(readError){if(feature.manageTarget===target)dom.$('#manage-error').textContent+=' 最新信息读取失败：'+readError.message;}}}
      finally{if(feature.manageTarget?.context===store.state?.backup_context)dom.$('#manage-submit').disabled=false;}})();
    });
  }

  function recoveryError(message){const el=dom.$('#backup-recovery-error');el.hidden=!message;el.textContent=message;}

  function recoveryScopeCurrent(target){return target.context===store.state?.backup_context&&target.root===(feature.backupState?.save_root||store.state?.settings?.save_root||'')&&target.settings_revision===store.state?.settings_revision;}

  function invalidateBackupRecovery(message){
    feature.backupRecoveryRequest++;
    if(feature.backupRecoveryTarget){feature.backupRecoveryTarget.preview=null;recoveryError(message);renderBackupRecoveryControls();}
  }

  function renderBackupRecovery(){
    const holder=dom.$('#backup-recovery'),recovery=feature.backupState?.recovery;
    if(!recovery){feature.backupViewKeys.delete('#backup-recovery');holder.textContent='未完成回档状态暂不可确认；请重新读取备份状态。';return;}
    const rows=recovery.pending||[];
    if(recovery.available!==true){feature.backupViewKeys.delete('#backup-recovery');holder.innerHTML=`<h3>回档恢复记录无法核对</h3><p class="rule-warning" role="alert">${escapeHTML(recovery.error||'恢复记录不可读取，已暂停存档交换。')} 全部相关原件保留，请保留恢复记录和副本。</p>`;invalidateBackupRecovery('恢复记录无法核对；确认草稿与全部原件保留。');return;}
    const key=JSON.stringify(recovery);
    if(setBackupContent('#backup-recovery',key,rows.length?`<h3>有未完成的回档操作</h3><p>相关槽位暂缓备份和回档。先核对保留的两份进度，再明确选择；所有副本保留。</p>`+rows.map(row=>`<article class="panel"><h4>槽位 ${row.slot} · ${row.kind==='undo'?'中断的撤回':'中断的回档'}</h4><p>开始 ${dom.fmtTime(row.time)}</p><button class="secondary" type="button" data-recovery="${escapeHTML(row.id)}">预览保留进度与恢复选择</button></article>`).join(''):'')){
      holder.querySelectorAll('[data-recovery]').forEach(button=>button.addEventListener('click',()=>openBackupRecovery(rows.find(row=>row.id===button.dataset.recovery))));
    }
    if(feature.backupRecoveryTarget&&!recoveryScopeCurrent(feature.backupRecoveryTarget))invalidateBackupRecovery('连接或设置已变化；确认草稿保留，请重新预览。');
    else if(feature.backupRecoveryTarget&&!rows.some(row=>row.id===feature.backupRecoveryTarget.id&&row.slot===feature.backupRecoveryTarget.slot))invalidateBackupRecovery('这份恢复关联已结束或变化；确认草稿保留，请重新读取原目录状态。');
  }

  function renderBackupRecoveryControls(){
    const target=feature.backupRecoveryTarget,choice=target?.preview?.choices.find(row=>row.choice===dom.$('#backup-recovery-choice').value);
    const checked=dom.$('#backup-recovery-confirm').checked;
    const confirmed=!!target?.preview&&target.confirmation?.expected===target.preview.expected&&target.confirmation?.settings_revision===target.settings_revision;
    dom.$('#backup-recovery-phrase').textContent=(choice?`请原样输入：${choice.confirm_phrase}`:'先选择本次操作，再输入对应确认短语。')+(checked&&target?.preview&&!confirmed?' 当前预览已变化，请取消勾选并重新勾选确认当前进度。':'');
    dom.$('#backup-recovery-submit').disabled=!target?.preview||target.busy||!recoveryScopeCurrent(target)||!choice||!checked||!confirmed||dom.$('#backup-recovery-text').value!==choice.confirm_phrase;
    dom.$('#backup-recovery-repreview').disabled=!target||!!target.busy;
  }

  async function openBackupRecovery(row){
    if(!row)return;
    feature.backupRecoveryRequest++;feature.backupRecoveryEdit++;
    feature.backupRecoveryTarget={id:row.id,slot:row.slot,context:feature.backupState.context,root:feature.backupState.save_root,settings_revision:store.state?.settings_revision,preview:null,confirmation:null,busy:false};
    dom.$('#backup-recovery-choice').innerHTML='<option value="">请先预览并选择</option>';dom.$('#backup-recovery-choice').value='';
    dom.$('#backup-recovery-text').value='';dom.$('#backup-recovery-confirm').checked=false;
    dom.$('#backup-recovery-description').textContent='正在核对恢复关联和实际目录…';recoveryError('');renderBackupRecoveryControls();
    dom.$('#backup-recovery-dialog').showModal();await previewBackupRecovery();
  }

  async function previewBackupRecovery(){
    const target=feature.backupRecoveryTarget;if(!target||target.busy)return;
    const root=feature.backupState?.save_root||store.state?.settings?.save_root||'';
    if(target.context!==store.state?.backup_context||target.root!==root){invalidateBackupRecovery('这份确认草稿属于原存档目录；请返回原目录后重新预览。');return;}
    const request=++feature.backupRecoveryRequest,edit=feature.backupRecoveryEdit,revision=store.state?.settings_revision;
    const selected=dom.$('#backup-recovery-choice').value;
    target.preview=null;target.settings_revision=revision;renderBackupRecoveryControls();recoveryError('正在校验保留副本…');
    try{
      const result=await api.post('/api/backups',{action:'recovery_preview',id:target.id,slot:target.slot,context:target.context,expected_settings_revision:revision});
      if(target!==feature.backupRecoveryTarget||request!==feature.backupRecoveryRequest)return;
      if(edit!==feature.backupRecoveryEdit){recoveryError('预览期间有新输入；确认草稿保留，请重新预览。');return;}
      const view=result.preview;
      if(result.context!==target.context||result.save_root!==target.root||result.settings_revision!==revision||revision!==store.state?.settings_revision||target.context!==store.state?.backup_context||!view||view.id!==target.id||view.slot!==target.slot||!['restore','undo'].includes(view.kind)||! /^[a-f0-9]{64}$/.test(view.expected)||view.originals_retained!==true||!Array.isArray(view.copies)||!Array.isArray(view.choices)||!view.choices.length||view.choices.some(row=>!['continue','cancel','finish'].includes(row.choice)||typeof row.label!=='string'||typeof row.confirm_phrase!=='string'))throw new Error('恢复预览与当前连接无法核对；草稿与原件保留。');
      target.settings_revision=revision;target.preview=modules.backupWorkflows.freezeBackupReceipt(view);
      const priorUnavailable=selected&&!view.choices.some(row=>row.choice===selected);
      dom.$('#backup-recovery-choice').innerHTML='<option value="">请明确选择本次操作</option>'+(priorUnavailable?`<option value="${escapeHTML(selected)}" disabled>原选择现已不可执行；请重新选择</option>`:'')+view.choices.map(row=>`<option value="${row.choice}">${escapeHTML(row.label)}</option>`).join('');
      dom.$('#backup-recovery-choice').value=selected;
      const layouts={ready:'尚未交换',gap:'原进度已保留，目标尚未放入槽位',target:'目标已放入槽位，提交尚待确认',committed:'提交已确认，等待结束记录'};
      dom.$('#backup-recovery-description').innerHTML=`<p>存档目录：${escapeHTML(target.root)}<br>槽位 ${view.slot} · ${escapeHTML(layouts[view.layout]||view.layout)}</p><p>${escapeHTML(view.message)}</p>${view.current_changed?'<p class="rule-warning">当前进度后来发生变化。只结束记录不会移动目录或覆盖当前保存。</p>':''}<h3>操作开始前的进度</h3>${feature.backupSummary(view.before)}<h3>原计划目标</h3>${feature.backupSummary(view.target)}<h3>当前槽位</h3>${feature.backupSummary(view.current)}<h3>所保留的副本</h3><ul>${view.copies.map(row=>`<li>${row.role==='incoming'?'准备目标':'操作前原件'}：${escapeHTML(row.file)} · ${row.exists?'已核对并保留':'该路径当前无目录'}</li>`).join('')}</ul><p>${view.journal_state==='after'?'本次只结束已提交记录，当前保存不会修改，也不会重复添加撤回关系。':'继续或恢复原进度会交换目录；请先完全退出游戏。外部变化会拒绝操作并保留副本。'}</p>`;
      recoveryError('');
    }catch(error){if(target===feature.backupRecoveryTarget&&request===feature.backupRecoveryRequest){target.preview=null;recoveryError(error.message+' 请保留原件；当前确认输入保持。');}}
    finally{if(target===feature.backupRecoveryTarget&&request===feature.backupRecoveryRequest)renderBackupRecoveryControls();}
  }

  async function executeBackupRecovery(event){
    event.preventDefault();const target=feature.backupRecoveryTarget,button=dom.$('#backup-recovery-submit');
    renderBackupRecoveryControls();if(!target||button.disabled)return;
    const choice=target.preview.choices.find(row=>row.choice===dom.$('#backup-recovery-choice').value),edit=feature.backupRecoveryEdit;
    const submitted=modules.backupWorkflows.freezeBackupReceipt({action:'recovery_execute',id:target.id,slot:target.slot,context:target.context,root:target.root,expected_settings_revision:target.settings_revision,expected:target.preview.expected,choice:choice.choice,confirmed:true,confirm:dom.$('#backup-recovery-text').value});
    const ticket=Object.freeze({...modules.backupWorkflows.backupFlowTicket(),context:target.context,root:target.root}),request=feature.backupRecoveryRequest;
    const current=()=>target===feature.backupRecoveryTarget&&request===feature.backupRecoveryRequest&&edit===feature.backupRecoveryEdit&&recoveryScopeCurrent(target);
    target.busy=true;renderBackupRecoveryControls();recoveryError('');
    try{
      const {root,...payload}=submitted,result=await api.post('/api/backups',payload),row=result.recovery;
      if(result.context!==submitted.context||result.save_root!==submitted.root||result.settings_revision!==submitted.expected_settings_revision||!row||row.ok!==true||row.id!==submitted.id||row.slot!==submitted.slot||row.choice!==submitted.choice||row.originals_retained!==true)throw new Error('完成回执无法核对；结果尚未确认，请重新读取原目录的恢复状态，勿直接重复提交。');
      modules.backupWorkflows.recordBackupReceipt('回档中断恢复',ticket,{...result,results:[{...submitted,...row}]},submitted,!current());
      if(current()){dom.$('#backup-recovery-dialog').close();feature.backupRecoveryTarget=null;feature.backupRecoveryRequest++;dom.toast(result.message||row.message);}
      else if(target===feature.backupRecoveryTarget){target.preview=null;recoveryError('本次提交已完成，回执已保留；之后的新输入保持，请重新读取恢复状态。');}
    }catch(error){
      const message=error.message+(error.status?'。请求返回失败；请核对后重新预览。':'。结果尚未确认；请先重新读取原目录的恢复状态，勿直接重复提交。');
      modules.backupWorkflows.recordBackupReceipt('回档中断恢复',ticket,{ok:false,outcome:error.status?'failed':'unknown',message,results:[{...submitted,ok:false,error:message}]},submitted,!current());
      if(target===feature.backupRecoveryTarget){target.preview=null;recoveryError(message+' 当前确认草稿保持。');}
    }finally{
      target.busy=false;if(target===feature.backupRecoveryTarget)renderBackupRecoveryControls();
      try{await modules.backupWorkflows.refreshBackupReceiptScope(ticket);}catch(error){dom.toast('提交回执已保留，恢复状态刷新失败：'+error.message,true);}
    }
  }

  function initializeBackupRecovery(){
    dom.$('#backup-recovery-repreview').addEventListener('click',previewBackupRecovery);
    dom.$('#backup-recovery-form').addEventListener('submit',executeBackupRecovery);
    for(const [selector,event] of [['#backup-recovery-choice','change'],['#backup-recovery-text','input'],['#backup-recovery-confirm','change']])dom.$(selector).addEventListener(event,()=>{
      feature.backupRecoveryEdit++;
      if(selector==='#backup-recovery-confirm'&&feature.backupRecoveryTarget){
        const target=feature.backupRecoveryTarget;
        target.confirmation=dom.$('#backup-recovery-confirm').checked&&target.preview&&recoveryScopeCurrent(target)?{expected:target.preview.expected,settings_revision:target.settings_revision}:null;
      }
      renderBackupRecoveryControls();
    });
    const close=()=>{feature.backupRecoveryTarget=null;feature.backupRecoveryRequest++;};
    dom.$('#close-backup-recovery').addEventListener('click',()=>{close();dom.$('#backup-recovery-dialog').close();});
    dom.$('#backup-recovery-dialog').addEventListener('cancel',close);
  }

  return Object.assign(feature, {
    renderBackupHealth, syncBackupContext, backupSummary, loadBackups, backupCard, renderBackups,
    openRestore, openConfirm, captureBackupMetadataDrafts, backupMetadataDraftLabel,
    checkedBackupMetadataDrafts, restoreBackupMetadataDrafts, openManage, resumeBackupMetadataDraft,
    showLatestBackupMetadata, initializeBackups, invalidateBackupRecovery, renderBackupRecovery,
    openBackupRecovery, previewBackupRecovery, initializeBackupRecovery,
  });
}
