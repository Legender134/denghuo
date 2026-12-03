import { escapeHTML } from './core/dom.js';

export function createGlobalHistory(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    globalHistoryState: null,
    globalHistoryPreview: null,
    globalHistoryBusy: false,
    globalHistoryRestoring: false,
    globalHistoryLoading: false,
    globalHistoryRequest: 0,
    globalHistoryPreviewRequest: 0,
    globalHistoryLoadedAt: 0,
    globalHistoryLimit: 20,
    globalHistoryRenderedSource: null,
    globalHistoryContentKeys: new Map(),
    globalHistoryPortable: null,
    globalHistoryExporting: false,
    globalHistoryMaintenance: null,
    globalHistoryMaintenanceRequest: 0,
    globalHistoryMaintaining: false,
    globalHistoryOperation: 0,
    globalFileNames: {'badges.dat':'成就记录','rankings.dat':'排行榜与每日记录'},
  };

  function globalProgressLabel(health){
    const labels={protected:'成就与排行榜最近文件已备份',warning:'全局进度结构不支持，原始字节已保留',blocked:'全局历史新增受阻',paused:'全局自动历史已暂停',waiting:'等待游戏产生成就与排行榜文件',working:'正在核对全局历史',unknown:'全局历史尚未确认',archived:'正在查看其他存档目录的全局历史'};
    const present=Object.keys(health?.files||{});
    const label=health?.state==='protected'&&present.length===1?`${feature.globalFileNames[present[0]]||'已有全局文件'}最近文件已备份`:labels[health?.state]||labels.unknown;
    return label+(health?.error?' · '+health.error:'');
  }

  function globalSummary(name,summary){
    if(!summary)return '捕获时结构不支持，仅保留原始字节';
    return name==='badges.dat'?`${summary.badges} 项成就`:`累计 ${summary.total} 局，获胜 ${summary.won} 局，排行榜 ${summary.records} 项，每日记录 ${summary.daily_history} 项`;
  }

  function globalHistoryFileSummary(name,item){return item.integrity==='damaged'?'当前历史原件损坏，无法校验':item.integrity==='verified'&&!item.valid?'原始字节完整，当前结构校验不支持':globalSummary(name,item.summary);}

  function globalHistoryCurrent(context){return !store.state?.backup_context||store.state.backup_context===context;}

  function globalHistoryScopeCurrent(value){return !!value&&globalHistoryCurrent(value.context)&&(!dom.$('#global-history-library').value||dom.$('#global-history-library').value===value.library)&&(dom.$('#global-history-archive').value||null)===(value.archive||null);}

  function globalHistoryBytes(value){return `${Number(value||0).toLocaleString()} 字节（${(Number(value||0)/1048576).toFixed(2)} MiB）`;}

  function globalHistorySource(value){return {context:value.context,library:value.library,...value.archive?{archive:value.archive}:{}};}

  function filterGlobalHistory(value,query='',file='all',health='all'){
    const terms=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const matches=text=>terms.every(term=>text.toLocaleLowerCase().includes(term));
    const history=value.history.filter(row=>{
      const entries=Object.entries(row.files).filter(([name])=>file==='all'||name===file);
      if(!entries.length)return false;
      if(health==='restorable'&&!entries.some(([,item])=>item.valid))return false;
      if(health==='damaged'&&!entries.some(([,item])=>item.integrity==='damaged'))return false;
      if(health==='raw-only'&&!entries.every(([,item])=>item.integrity==='verified'&&!item.valid))return false;
      const date=new env.Date(row.time*1000);
      return matches([row.id,dom.fmtTime(row.time),Number.isNaN(date.getTime())?'':date.toISOString(),...entries.map(([name,item])=>`${name} ${feature.globalFileNames[name]} ${globalHistoryFileSummary(name,item)} ${item.error||''}`)].join(' '));
    });
    // A damaged manifest cannot prove which files it contains.
    const damaged=(value.damaged_rows||[]).filter(row=>file==='all'&&(health==='all'||health==='damaged')&&matches(`${row.id} ${row.error||''} 损坏历史清单`));
    return {history,damaged,total:value.history.length+(value.damaged_rows||[]).length};
  }

  function invalidateGlobalHistoryDialogs(){
    const message='存档连接已变化或所选历史库已变化，请重新读取并预览；原选择仍保留。';
    if(feature.globalHistoryPreview&&!globalHistoryScopeCurrent(feature.globalHistoryPreview)){dom.$('#global-history-confirm').checked=false;dom.inlineError(dom.$('#global-history-restore-error'),message);}
    if(feature.globalHistoryPortable&&!globalHistoryScopeCurrent(feature.globalHistoryPortable)){dom.$('#global-history-export-version').checked=false;dom.inlineError(dom.$('#global-history-export-error'),message);}
    if(feature.globalHistoryMaintenance&&!globalHistoryScopeCurrent(feature.globalHistoryMaintenance)){feature.globalHistoryMaintenance.stale=true;dom.$('#global-history-maintenance-confirm').checked=false;dom.inlineError(dom.$('#global-history-maintenance-error'),message);}
  }

  function renderGlobalHistoryControls(){
    dom.$('#global-history-library').disabled=feature.globalHistoryBusy;dom.$('#global-history-reload').disabled=feature.globalHistoryBusy;
    dom.$('#global-history-archive').disabled=feature.globalHistoryBusy;
    dom.$('#global-history-maintenance-open').disabled=feature.globalHistoryBusy||!feature.globalHistoryState||!!feature.globalHistoryState.archive||!!feature.globalHistoryState.pending_maintenance||!globalHistoryScopeCurrent(feature.globalHistoryState);
    dom.$('#global-history-maintenance-pending').disabled=feature.globalHistoryBusy||!!feature.globalHistoryState?.archive||!feature.globalHistoryState?.pending_maintenance||!globalHistoryScopeCurrent(feature.globalHistoryState);
    dom.$('#global-history-more').disabled=feature.globalHistoryBusy;dom.$('#global-history-close').disabled=feature.globalHistoryRestoring;
    dom.$('#global-history-recovery').disabled=feature.globalHistoryRestoring;
    dom.$('#global-history-repreview').disabled=feature.globalHistoryBusy||!feature.globalHistoryPreview;
    for(const button of dom.$$('[data-global-history-export],[data-global-history-preview],[data-global-history-portable],[data-global-history-file],[data-global-damaged-export]'))button.disabled=feature.globalHistoryBusy||button.dataset.invalid==='true';
    for(const input of dom.$$('[data-global-restore-name]'))input.disabled=feature.globalHistoryRestoring||input.dataset.invalid==='true';
    dom.$('#global-history-version').disabled=feature.globalHistoryRestoring;dom.$('#global-history-confirm').disabled=feature.globalHistoryRestoring;
    const chosen=dom.$$('[data-global-restore-name]').some(input=>input.checked&&!input.disabled);
    dom.$('#global-history-restore').disabled=feature.globalHistoryBusy||!globalHistoryScopeCurrent(feature.globalHistoryPreview)||!chosen||!dom.$('#global-history-version').checked||!dom.$('#global-history-confirm').checked;
    dom.$('#global-history-export-close').disabled=feature.globalHistoryExporting;dom.$('#global-history-export-version').disabled=feature.globalHistoryExporting;
    for(const input of dom.$$('[data-global-portable-name]'))input.disabled=feature.globalHistoryExporting||input.dataset.invalid==='true';
    dom.$('#global-history-portable-export').disabled=feature.globalHistoryBusy||!globalHistoryScopeCurrent(feature.globalHistoryPortable)||!dom.$('#global-history-export-version').checked||!dom.$$('[data-global-portable-name]').some(input=>input.checked&&!input.disabled);
    dom.$('#global-history-archive-export').disabled=feature.globalHistoryBusy||!feature.globalHistoryState?.archive||!globalHistoryScopeCurrent(feature.globalHistoryState);
    dom.$('#global-history-maintenance-close').disabled=feature.globalHistoryMaintaining;
    for(const id of ['global-history-maintenance-choice','global-history-maintenance-confirm'])dom.$('#'+id).disabled=feature.globalHistoryBusy;
    dom.$('#global-history-maintenance-repreview').disabled=feature.globalHistoryBusy||!feature.globalHistoryMaintenance;
    const maintenanceChoice=dom.$('#global-history-maintenance-choice').value,maintenance=feature.globalHistoryMaintenance;
    const allowed=maintenance?.kind==='recovery'?maintenanceChoice==='continue'&&maintenance.can_continue||maintenanceChoice==='cancel'&&maintenance.can_cancel:maintenanceChoice==='retain-local';
    dom.$('#global-history-maintenance-submit').disabled=feature.globalHistoryBusy||!globalHistoryScopeCurrent(maintenance)||maintenance.stale||!allowed||!dom.$('#global-history-maintenance-confirm').checked;
  }

  function renderGlobalHistory(){
    const value=feature.globalHistoryState;if(!value)return;
    const holders=['#global-history-list','#global-history-damaged'].map(selector=>dom.$(selector)),active=env.document.activeElement;
    const action=active&&holders.some(holder=>holder.contains(active))&&Object.entries(active.dataset).find(([name])=>['globalHistoryExport','globalHistoryPreview','globalHistoryPortable','globalHistoryFile','globalDamagedExport'].includes(name));
    const source=JSON.stringify(globalHistorySource(value)),sameSource=source===feature.globalHistoryRenderedSource;
    const filtered=filterGlobalHistory(value,dom.$('#global-history-search').value,dom.$('#global-history-file-filter').value,dom.$('#global-history-health-filter').value);
    dom.$('#global-history-health').textContent=globalProgressLabel(value.health);
    dom.$('#global-history-brief').textContent=`${value.history.length} 份历史 · ${globalProgressLabel(value.health)}`+(value.pending_maintenance?' · 有未完成维护，请展开核对':'');
    if(value.pending_maintenance)dom.$('#global-history-panel').open=true;
    const selectedArchive=(value.archives||[]).find(row=>row.id===value.archive),selectedCount=value.archive?selectedArchive?.count??value.history.length+(value.damaged_rows||[]).length:value.storage.active_count??value.history.length;
    dom.$('#global-history-storage').textContent=`${value.archive?'所选归档':'活动库'} ${selectedCount} 份历史，占用 ${globalHistoryBytes(value.storage.bytes)}。活动额度 ${value.storage.active_count??value.history.length} / ${value.snapshot_limit} 份、${globalHistoryBytes(value.storage.active_bytes??value.storage.bytes)} / ${(value.storage.limit/1048576).toFixed(0)} MiB。内容不变时不重复保存，达到活动容量后停止新增。普通导出不会释放活动额度。`+(value.storage.pending_originals?` 另有 ${value.storage.pending_originals} 份中断暂存原件保留，未计作已保护快照。`:'')+(value.storage.total_local_bytes!=null?` 本地活动库与保留归档${value.storage.inventory_complete===false?'已核对至少 ': '合计 '}${globalHistoryBytes(value.storage.total_local_bytes)}。`:'')+(value.storage.inventory_complete===false?` 另有 ${value.storage.unaccounted_containers||1} 处保留原件未能核对、未计入上述下限；其字节数未知。`:'')+(value.archives||[]).filter(row=>row.state!=='completed').map(row=>` 保留归档 ${row.id.slice(0,12)} 尚不可核对，数量/字节未知（未完整核验），原件保留：${row.error||'需要核对维护状态'}。`).join('');
    dom.$('#global-history-library').innerHTML=value.libraries.map(row=>`<option value="${escapeHTML(row.id)}">${row.current?'当前存档目录':'其他存档目录'} · ${escapeHTML(row.id.slice(0,12))}</option>`).join('');
    dom.$('#global-history-library').value=value.library;
    dom.$('#global-history-archive').innerHTML='<option value="">活动历史库</option>'+(value.archives||[]).map(row=>`<option value="${escapeHTML(row.id)}" ${row.state!=='completed'?'disabled':''}>保留归档 ${escapeHTML(row.id.slice(0,12))} · ${row.state==='completed'?`${row.count} 份 · ${globalHistoryBytes(row.bytes)}`:`${row.state==='unassociated'?'未完成关联':'原件暂不可核对'} · 数量/字节未知（未完整核验）`}</option>`).join('');
    dom.$('#global-history-archive').value=value.archive||'';
    dom.$('#global-history-archive-export').hidden=!value.archive;
    dom.$('#global-history-maintenance-pending').hidden=!value.pending_maintenance;
    const damagedHTML=filtered.damaged.map(row=>`<article class="backup-card"><h3>隔离的损坏历史清单 · ${escapeHTML(row.id.slice(0,12))}</h3><p>${escapeHTML(row.error)} · ${row.bytes==null?'字节数暂不可核对':globalHistoryBytes(row.bytes)}</p><p class="muted">该清单不能作为恢复依据；其他独立健康历史与健康文件仍可使用。${row.available===false?'此原件目前不可读取，未自动覆盖或移除。':'原始字节仍保留。'}</p><button type="button" class="secondary" data-global-damaged-export="${escapeHTML(row.id)}" data-invalid="${row.available===false}" ${row.available===false?'disabled':''}>导出损坏清单原件</button></article>`).join('');
    const historyHTML=filtered.history.slice(0,feature.globalHistoryLimit).map(row=>{
      const entries=Object.entries(row.files),valid=entries.some(([,item])=>item.valid);
      return `<article class="backup-card"><h3>${escapeHTML(dom.fmtTime(row.time))}</h3>${entries.map(([name,item])=>`<p>${escapeHTML(feature.globalFileNames[name])} · ${escapeHTML(globalHistoryFileSummary(name,item))}${item.error?' · '+escapeHTML(item.error):''}${!item.valid?' · 此文件不可恢复，其他健康文件可独立使用':''}</p>`).join('')}<div class="form-actions"><button type="button" class="secondary" data-global-history-export="${escapeHTML(row.id)}">导出原始副本</button>${entries.filter(([,item])=>item.valid).map(([name])=>`<button type="button" class="secondary" data-global-history-file="${escapeHTML(row.id)}" data-file="${escapeHTML(name)}">仅导出${escapeHTML(feature.globalFileNames[name])}原始副本</button>`).join('')}<button type="button" class="secondary" data-global-history-portable="${escapeHTML(row.id)}" data-invalid="${!valid}" ${valid?'':'disabled'}>选择文件导出搬机迁移包</button><button type="button" class="secondary" data-global-history-preview="${escapeHTML(row.id)}" data-invalid="${!valid}" ${valid?'':'disabled'}>预览健康文件恢复</button></div></article>`;
    }).join('')||(filtered.damaged.length?'':filtered.total?'<p class="muted">没有符合条件的历史。可修改搜索、筛选或清除条件；原历史仍保留。</p>':'<p class="muted">游戏产生全局文件后，灯火会自动保留历史。现有局内存档历史仍在下方。</p>');
    const changed=[];
    for(const [selector,html] of [['#global-history-damaged',damagedHTML],['#global-history-list',historyHTML]]){
      const key=source+'\n'+html;
      if(feature.globalHistoryContentKeys.get(selector)!==key){const holder=dom.$(selector);holder.innerHTML=html;feature.globalHistoryContentKeys.set(selector,key);changed.push(holder);}
    }
    dom.$('#global-history-count').textContent=`当前库共 ${filtered.total} 份，符合条件 ${filtered.history.length+filtered.damaged.length} 份，已显示 ${Math.min(filtered.history.length,feature.globalHistoryLimit)+filtered.damaged.length} 份。搜索与筛选覆盖当前所选库或归档的全部历史。`;
    dom.$('#global-history-more').hidden=filtered.history.length<=feature.globalHistoryLimit;
    for(const button of dom.$$('[data-global-history-export]').filter(button=>changed.some(holder=>holder.contains(button))))button.addEventListener('click',()=>exportGlobalHistory(button.dataset.globalHistoryExport));
    for(const button of dom.$$('[data-global-history-preview]').filter(button=>changed.some(holder=>holder.contains(button))))button.addEventListener('click',()=>previewGlobalHistory(button.dataset.globalHistoryPreview));
    for(const button of dom.$$('[data-global-history-portable]').filter(button=>changed.some(holder=>holder.contains(button))))button.addEventListener('click',()=>openGlobalHistoryPortable(button.dataset.globalHistoryPortable));
    for(const button of dom.$$('[data-global-history-file]').filter(button=>changed.some(holder=>holder.contains(button))))button.addEventListener('click',()=>exportGlobalHistory(button.dataset.globalHistoryFile,null,[button.dataset.file]));
    for(const button of dom.$$('[data-global-damaged-export]').filter(button=>changed.some(holder=>holder.contains(button))))button.addEventListener('click',()=>exportGlobalHistory(button.dataset.globalDamagedExport,null,null,'damaged-export'));
    renderGlobalHistoryControls();
    feature.globalHistoryRenderedSource=source;
    if(action){const [name,id]=action;const next=sameSource&&holders.flatMap(holder=>[...holder.querySelectorAll('button')]).find(button=>button.dataset[name]===id&&button.dataset.file===active.dataset.file&&!button.disabled);(next||dom.$('#global-history-search')).focus({preventScroll:true});}
  }

  async function loadGlobalHistory(force=false){
    if(feature.globalHistoryState&&!globalHistoryCurrent(feature.globalHistoryState.context)){
      feature.globalHistoryLoadedAt=0;dom.$('#global-history-library').value='';dom.$('#global-history-archive').value='';feature.globalHistoryPreviewRequest++;feature.globalHistoryMaintenanceRequest++;feature.globalHistoryOperation++;
      invalidateGlobalHistoryDialogs();
      dom.$('#global-history-health').textContent='存档连接已变化，正在重新读取全局历史。';renderGlobalHistoryControls();
    }
    if(feature.globalHistoryBusy||feature.globalHistoryLoading&&!force||!force&&env.Date.now()-feature.globalHistoryLoadedAt<10000)return;
    feature.globalHistoryLoading=true;const request=++feature.globalHistoryRequest,context=store.state?.backup_context;
    const library=dom.$('#global-history-library').value,archive=dom.$('#global-history-archive').value;
    try{
      const value=await api.getJSON('/api/global-history?'+new env.URLSearchParams({...library?{library}:{},...archive?{archive}:{},...context?{context}:{}}));
      if(request!==feature.globalHistoryRequest||context&&!globalHistoryCurrent(context)||dom.$('#global-history-library').value!==library||dom.$('#global-history-archive').value!==archive)return;
      feature.globalHistoryState=value;feature.globalHistoryLoadedAt=env.Date.now();
      invalidateGlobalHistoryDialogs();
      renderGlobalHistory();dom.inlineError(dom.$('#global-history-error'),'');
    }catch(error){if(request===feature.globalHistoryRequest){dom.$('#global-history-health').textContent='全局历史状态尚未确认';dom.inlineError(dom.$('#global-history-error'),error.message);}}
    finally{if(request===feature.globalHistoryRequest)feature.globalHistoryLoading=false;}
  }

  async function exportGlobalHistory(id,portable=null,selected=null,action='export'){
    if(feature.globalHistoryBusy||!feature.globalHistoryState)return;
    const value=portable||feature.globalHistoryState,operation=++feature.globalHistoryOperation;feature.globalHistoryBusy=true;feature.globalHistoryExporting=!!portable;renderGlobalHistoryControls();
    try{
      if(!globalHistoryScopeCurrent(value))throw new Error('连接或历史库已变化，请重新读取全局历史。');
      const response=await env.fetch('/api/global-history',{method:'POST',headers:{'Content-Type':'application/json','X-Companion-Token':api.token},body:JSON.stringify({action:portable?'portable-export':action,...globalHistorySource(value),...id?{id}:{},...selected?{selected}:{},...portable?{selected:portable.selected,version:'4.0.2',version_confirmed:true}:{}})});
      if(!response.ok)throw new Error((await response.json()).error||'全局历史导出未完成');
      const blob=await response.blob();if(operation!==feature.globalHistoryOperation||!globalHistoryScopeCurrent(value))throw new Error('连接或历史库已变化，请重新选择并导出。');
      const url=env.URL.createObjectURL(blob),link=env.document.createElement('a');link.href=url;link.download=`灯火-${portable?'全局迁移包':action==='archive-export'?'保留归档':'全局原件'}-${(id||value.archive).slice(0,12)}.zip`;link.click();env.setTimeout(()=>env.URL.revokeObjectURL(url),1000);
      dom.inlineError(dom.$('#global-history-error'),'');
      if(portable){feature.globalHistoryPortable=null;dom.$('#global-history-export-dialog').close();dom.$('#global-history-result').textContent='已导出全局历史迁移包。请在目标灯火的「搬机与迁移」中选择此文件，逐份核对后恢复。';}
    }catch(error){dom.inlineError(dom.$(portable?'#global-history-export-error':'#global-history-error'),error.message);}
    finally{feature.globalHistoryBusy=feature.globalHistoryExporting=false;renderGlobalHistoryControls();}
  }

  function openGlobalHistoryPortable(id){
    if(feature.globalHistoryBusy||!feature.globalHistoryState)return;
    const row=feature.globalHistoryState.history.find(row=>row.id===id);if(!row)return;
    feature.globalHistoryPortable={id,...globalHistorySource(feature.globalHistoryState)};
    dom.$('#global-history-export-choices').innerHTML=Object.entries(row.files).map(([name,item])=>`<label class="check"><input type="checkbox" data-global-portable-name="${escapeHTML(name)}" data-invalid="${!item.valid}" ${item.valid?'':'disabled'}>${escapeHTML(feature.globalFileNames[name])} · ${escapeHTML(globalHistoryFileSummary(name,item))}${item.error?' · '+escapeHTML(item.error):''}</label>`).join('');
    dom.$('#global-history-export-version').checked=false;dom.inlineError(dom.$('#global-history-export-error'),'');
    for(const input of dom.$$('[data-global-portable-name]'))input.addEventListener('change',renderGlobalHistoryControls);
    dom.$('#global-history-export-dialog').showModal();renderGlobalHistoryControls();
  }

  function renderGlobalHistoryMaintenance(value){
    const recovery=value.kind==='recovery';
    dom.$('#global-history-maintenance-title').textContent=recovery?'核对未完成的全局历史维护':'预览保留归档与恢复活动额度';
    dom.$('#global-history-maintenance-summary').textContent=recovery?
      `维护记录 ${value.id||''} · ${{prepared:'已准备保留原件',continuing:'归档维护中断',cancelling:'取消维护中断',unrecognized:'原件尚不可核对'}[value.state]||'等待核对'}\n${value.message||''}\n${value.continue_reason||''}`:
      `将保留 ${value.records} 份历史清单及其现存原件、${globalHistoryBytes(value.bytes)}；已识别损坏、结构不可用或缺失原件 ${value.damaged_count} 项（共享原件不重复计数）。${value.missing_originals?.length?` 其中 ${value.missing_originals.length} 项已缺失，无法保留或恢复；请核对下方精确列表。`:''}\n${value.message||''}\n本地轮换只恢复活动历史的记录与字节额度，磁盘释放 0 字节；所有归档仍占用本地磁盘。`;
    const latest=value.latest_usable;
    const captureNotice=value.current_library===false?'此旧库恢复活动额度后不新增当前游戏的保护；当前存档目录的保护需在其活动库核对。':'轮换完成后立即尝试保护当前游戏文件，结果另行显示。';
    dom.$('#global-history-maintenance-latest').textContent=recovery?'继续或取消只按本次预览的实际状态执行；内容变化会拒绝并保留输入与原件。':
      latest?`最近可用历史：${dom.fmtTime(latest.time)} · ${latest.id.slice(0,12)} · ${(latest.files||[]).map(name=>feature.globalFileNames[name]||name).join('、')}。此历史会保留在归档中；${captureNotice}`:`没有可验证的健康历史；现存不可用原件仍完整保留。${captureNotice}`;
    dom.$('#global-history-maintenance-originals').innerHTML=(value.originals||[]).map(row=>`<li>${escapeHTML(row.path)}${row.damaged?' · 损坏或结构不可用原件仍保留':''} · ${globalHistoryBytes(row.bytes)} · SHA-256 ${escapeHTML(row.sha256)}</li>`).join('')+(value.missing_originals||[]).map(name=>`<li>${escapeHTML(name)} · 关联原件已缺失，无法保留或恢复</li>`).join('');
    dom.$('#global-history-maintenance-choice').innerHTML='<option value="">预览后选择本次操作</option>'+(recovery?
      `${value.can_continue?'<option value="continue">继续已保留原件的维护，恢复活动额度</option>':''}${value.can_cancel?'<option value="cancel">取消维护，按预览保留或还原原件</option>':''}`:
      '<option value="retain-local">将此库全部历史保留为本地归档，恢复活动额度</option>');
    dom.$('#global-history-maintenance-confirm').checked=false;
  }

  async function previewGlobalHistoryMaintenance(recovery=false,refresh=false){
    if(feature.globalHistoryBusy||!feature.globalHistoryState||feature.globalHistoryState.archive)return;
    const scope={context:feature.globalHistoryState.context,library:feature.globalHistoryState.library,archive:null,current_library:feature.globalHistoryState.current_library!==false},request=++feature.globalHistoryMaintenanceRequest;
    const previousChoice=refresh?dom.$('#global-history-maintenance-choice').value:'';
    feature.globalHistoryBusy=true;renderGlobalHistoryControls();
    try{
      if(!globalHistoryScopeCurrent(scope))throw new Error('连接或历史库已变化，请重新读取后预览。');
      const result=await api.post('/api/global-history',{action:recovery?'maintenance-recovery-preview':'maintenance-preview',...globalHistorySource(scope)});
      if(request!==feature.globalHistoryMaintenanceRequest||!globalHistoryScopeCurrent(scope))return;
      if(recovery&&!result?.pending)throw new Error('当前没有未完成的全局历史维护，请关闭预览后重新读取历史。');
      feature.globalHistoryMaintenance={...result,...scope,kind:recovery?'recovery':'retain-local',stale:false};
      renderGlobalHistoryMaintenance(feature.globalHistoryMaintenance);
      if(previousChoice&&(!recovery&&previousChoice==='retain-local'||recovery&&(previousChoice==='continue'&&result.can_continue||previousChoice==='cancel'&&result.can_cancel)))dom.$('#global-history-maintenance-choice').value=previousChoice;
      dom.inlineError(dom.$('#global-history-maintenance-error'),'');
      if(!dom.$('#global-history-maintenance-dialog').open)dom.$('#global-history-maintenance-dialog').showModal();
    }catch(error){
      if(request===feature.globalHistoryMaintenanceRequest){
        if(feature.globalHistoryMaintenance)feature.globalHistoryMaintenance.stale=true;
        dom.$('#global-history-maintenance-confirm').checked=false;
        dom.inlineError(dom.$('#global-history-error'),error.message);if(dom.$('#global-history-maintenance-dialog').open)dom.inlineError(dom.$('#global-history-maintenance-error'),error.message);
      }
    }finally{feature.globalHistoryBusy=false;renderGlobalHistoryControls();}
  }

  function closeGlobalHistoryMaintenance(){if(!feature.globalHistoryMaintaining){feature.globalHistoryMaintenanceRequest++;feature.globalHistoryMaintenance=null;dom.$('#global-history-maintenance-dialog').close();}}

  async function previewGlobalHistory(id,library=feature.globalHistoryState?.library,archive=feature.globalHistoryState?.archive){
    if(feature.globalHistoryBusy||!feature.globalHistoryState)return;
    const context=feature.globalHistoryState.context,request=++feature.globalHistoryPreviewRequest,scope={context,library,archive};
    const row=feature.globalHistoryState.history.find(row=>row.id===id),selected=row?Object.entries(row.files).filter(([,item])=>item.valid).map(([name])=>name):null;
    feature.globalHistoryBusy=true;renderGlobalHistoryControls();
    try{
      if(!globalHistoryScopeCurrent(scope))throw new Error('连接或历史库已变化，请重新读取后预览。');
      const result=await api.post('/api/global-history',{action:'restore-preview',...globalHistorySource(scope),id,...selected?{selected}:{}});
      if(request!==feature.globalHistoryPreviewRequest||!globalHistoryScopeCurrent(scope))return;
      feature.globalHistoryPreview={...result,archive:archive||null,selected:selected||result.files.filter(row=>row.valid).map(row=>row.name)};
      dom.$('#global-history-target').textContent=`恢复目标：${result.target_root}\n${result.message}`;
      dom.$('#global-history-choices').innerHTML=result.files.map(row=>`<label class="check"><input type="checkbox" data-global-restore-name="${escapeHTML(row.name)}" data-invalid="${!row.valid}" ${row.valid?'':'disabled'}>恢复${escapeHTML(feature.globalFileNames[row.name])} · ${escapeHTML(globalSummary(row.name,row.source))} · ${row.target_exists?'当前文件存在，先保留原件':'目标尚无此文件'}${row.same_bytes?' · 与当前字节相同':''}${row.error?' · '+escapeHTML(row.error):''}</label>`).join('');
      dom.$('#global-history-version').checked=false;dom.$('#global-history-confirm').checked=false;
      for(const input of dom.$$('[data-global-restore-name]'))input.addEventListener('change',renderGlobalHistoryControls);
      dom.inlineError(dom.$('#global-history-restore-error'),'');if(!dom.$('#global-history-dialog').open)dom.$('#global-history-dialog').showModal();
    }catch(error){if(request===feature.globalHistoryPreviewRequest){dom.inlineError(dom.$('#global-history-error'),error.message);if(dom.$('#global-history-dialog').open)dom.inlineError(dom.$('#global-history-restore-error'),error.message);}}
    finally{feature.globalHistoryBusy=false;renderGlobalHistoryControls();}
  }

  function globalHistoryScopeChanged(){feature.globalHistoryLimit=20;feature.globalHistoryPreviewRequest++;feature.globalHistoryMaintenanceRequest++;feature.globalHistoryOperation++;feature.globalHistoryRequest++;feature.globalHistoryLoadedAt=0;invalidateGlobalHistoryDialogs();renderGlobalHistoryControls();loadGlobalHistory(true);}

  function globalHistoryFilterChanged(){feature.globalHistoryLimit=20;renderGlobalHistory();}

  function initGlobalHistory() {
    dom.$('#global-history-export-version').addEventListener('change',renderGlobalHistoryControls);
    dom.$('#global-history-export-close').addEventListener('click',()=>{if(!feature.globalHistoryExporting){feature.globalHistoryPortable=null;dom.$('#global-history-export-dialog').close();}});
    dom.$('#global-history-export-dialog').addEventListener('cancel',event=>{if(feature.globalHistoryExporting)event.preventDefault();else feature.globalHistoryPortable=null;});
    dom.$('#global-history-export-form').addEventListener('submit',async event=>{
      event.preventDefault();renderGlobalHistoryControls();if(dom.$('#global-history-portable-export').disabled)return;
      const value={...feature.globalHistoryPortable,selected:dom.$$('[data-global-portable-name]').filter(input=>input.checked&&!input.disabled).map(input=>input.dataset.globalPortableName)};
      await exportGlobalHistory(value.id,value);
    });
    dom.$('#global-history-archive-export').addEventListener('click',()=>exportGlobalHistory(null,null,null,'archive-export'));
    dom.$('#global-history-maintenance-open').addEventListener('click',()=>previewGlobalHistoryMaintenance(false));
    dom.$('#global-history-maintenance-pending').addEventListener('click',()=>previewGlobalHistoryMaintenance(true));
    dom.$('#global-history-maintenance-choice').addEventListener('change',()=>{dom.$('#global-history-maintenance-confirm').checked=false;renderGlobalHistoryControls();});
    dom.$('#global-history-maintenance-confirm').addEventListener('change',renderGlobalHistoryControls);
    dom.$('#global-history-maintenance-repreview').addEventListener('click',()=>{if(feature.globalHistoryMaintenance)previewGlobalHistoryMaintenance(feature.globalHistoryMaintenance.kind==='recovery',true);});
    dom.$('#global-history-maintenance-close').addEventListener('click',closeGlobalHistoryMaintenance);
    dom.$('#global-history-maintenance-dialog').addEventListener('cancel',event=>{if(feature.globalHistoryMaintaining)event.preventDefault();else{feature.globalHistoryMaintenanceRequest++;feature.globalHistoryMaintenance=null;}});
    dom.$('#global-history-maintenance-form').addEventListener('submit',async event=>{
      event.preventDefault();renderGlobalHistoryControls();if(dom.$('#global-history-maintenance-submit').disabled)return;
      const preview=feature.globalHistoryMaintenance,choice=dom.$('#global-history-maintenance-choice').value,operation=++feature.globalHistoryOperation;
      const action=preview.kind==='recovery'?choice==='continue'?'maintenance-continue':'maintenance-cancel':'maintenance';
      feature.globalHistoryBusy=feature.globalHistoryMaintaining=true;renderGlobalHistoryControls();
      try{
        const result=await api.post('/api/global-history',{action,...globalHistorySource(preview),expected:preview.expected,confirmed:true});
        if(operation!==feature.globalHistoryOperation||!globalHistoryScopeCurrent(preview))throw new Error('连接或历史库已变化，本次回执属于原目标；请重新读取该目标核对维护结果。');
        dom.$('#global-history-result').textContent=(result.message||'本次维护已完成。')+(result.archive_id?` ${result.direction==='cancel'?'已取消的维护记录':'保留归档'} ${result.archive_id}。`:'')+(result.records!=null?` 已保留 ${result.records} 份、${globalHistoryBytes(result.bytes)}。`:'')+(result.active_after?` 活动库现有 ${result.active_after.count} 份、${globalHistoryBytes(result.active_after.bytes)}。`:'')+' 磁盘释放 0 字节；本地保留内容继续占用磁盘。'+(result.health?` ${preview.current_library===false?'所选旧库状态':'当前保护结果'}：${globalProgressLabel(result.health)}。`:'');
        feature.globalHistoryMaintenance=null;dom.$('#global-history-maintenance-dialog').close();feature.globalHistoryLoadedAt=0;
      }catch(error){
        preview.stale=true;dom.$('#global-history-maintenance-confirm').checked=false;dom.inlineError(dom.$('#global-history-maintenance-error'),error.message+' 请重新核对；所选操作与原件保留。');
      }finally{feature.globalHistoryBusy=feature.globalHistoryMaintaining=false;renderGlobalHistoryControls();}
      if(!feature.globalHistoryMaintenance){await loadGlobalHistory(true);await modules.app.poll();}
    });
    dom.$('#global-history-reload').addEventListener('click',()=>loadGlobalHistory(true));
    dom.$('#global-history-library').addEventListener('change',()=>{dom.$('#global-history-archive').value='';globalHistoryScopeChanged();});
    dom.$('#global-history-archive').addEventListener('change',globalHistoryScopeChanged);
    dom.$('#global-history-more').addEventListener('click',()=>{feature.globalHistoryLimit+=20;renderGlobalHistory();});
    dom.$('#global-history-search').addEventListener('input',globalHistoryFilterChanged);
    for(const id of ['global-history-file-filter','global-history-health-filter'])dom.$('#'+id).addEventListener('change',globalHistoryFilterChanged);
    dom.$('#global-history-filter-reset').addEventListener('click',()=>{dom.$('#global-history-search').value='';dom.$('#global-history-file-filter').value='all';dom.$('#global-history-health-filter').value='all';globalHistoryFilterChanged();});
    dom.$('#global-history-version').addEventListener('change',renderGlobalHistoryControls);
    dom.$('#global-history-confirm').addEventListener('change',renderGlobalHistoryControls);
    dom.$('#global-history-close').addEventListener('click',()=>{if(!feature.globalHistoryRestoring){feature.globalHistoryPreview=null;feature.globalHistoryPreviewRequest++;dom.$('#global-history-dialog').close();}});
    dom.$('#global-history-dialog').addEventListener('cancel',event=>{if(feature.globalHistoryRestoring)event.preventDefault();else{feature.globalHistoryPreview=null;feature.globalHistoryPreviewRequest++;}});
    dom.$('#global-history-repreview').addEventListener('click',()=>{if(feature.globalHistoryPreview)previewGlobalHistory(feature.globalHistoryPreview.id,feature.globalHistoryPreview.library,feature.globalHistoryPreview.archive);});
    dom.$('#global-history-recovery').addEventListener('click',()=>{if(!feature.globalHistoryRestoring){feature.globalHistoryPreview=null;feature.globalHistoryPreviewRequest++;dom.$('#global-history-dialog').close();modules.app.navigate('migration');}});
    dom.$('#global-history-restore-form').addEventListener('submit',async event=>{
      event.preventDefault();renderGlobalHistoryControls();if(dom.$('#global-history-restore').disabled)return;
      const preview=feature.globalHistoryPreview,operation=++feature.globalHistoryOperation,choices=Object.fromEntries(dom.$$('[data-global-restore-name]').filter(input=>preview.selected.includes(input.dataset.globalRestoreName)).map(input=>[input.dataset.globalRestoreName,input.checked&&!input.disabled?'replace':'keep']));
      feature.globalHistoryBusy=feature.globalHistoryRestoring=true;renderGlobalHistoryControls();
      try{
        const result=await api.post('/api/global-history',{action:'restore',...globalHistorySource(preview),id:preview.id,expected:preview.expected,
          choices,selected:preview.selected,version:'4.0.2',version_confirmed:dom.$('#global-history-version').checked,confirmed:dom.$('#global-history-confirm').checked});
        if(operation!==feature.globalHistoryOperation||!globalHistoryScopeCurrent(preview))throw new Error('连接或历史库已变化，本次回执属于原目标；请重新读取该目标核对结果。');
        dom.$('#global-history-result').textContent=result.message+' 原件保留于：'+result.retained_directory;
        feature.globalHistoryPreview=null;dom.$('#global-history-dialog').close();feature.globalHistoryLoadedAt=0;await modules.app.poll();
      }catch(error){dom.inlineError(dom.$('#global-history-restore-error'),error.message);dom.$('#global-history-confirm').checked=false;}
      finally{feature.globalHistoryBusy=feature.globalHistoryRestoring=false;renderGlobalHistoryControls();}
      if(!feature.globalHistoryPreview)await loadGlobalHistory(true);
    });
  }

  return Object.assign(feature, {
    globalProgressLabel, renderGlobalHistoryControls, loadGlobalHistory, exportGlobalHistory,
    openGlobalHistoryPortable, previewGlobalHistoryMaintenance, previewGlobalHistory,
    initGlobalHistory,
  });
}
