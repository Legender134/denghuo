import { escapeHTML } from './core/dom.js';

export function createBackupWorkflows(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    backupFlow: {context:null,epoch:0,selection:new Map(),exportRevision:0,exportDraft:null,
  policyRevision:0,retentionDraft:null,importRevision:0,importDraft:null,importFile:null,
  importSelection:new Set(),importSelectionRevision:0,importResults:[],storageRequest:0,storageKey:'',storageSeen:false,storageDirty:true,historyKey:'',busy:new Set(),
      reclaimSelection:new Map(),reclaimRevision:0,reclaimDraft:null,stageRevision:0,stageDraft:null,receipts:[],receiptFiles:new Map(),operationSequence:0,lastImportReceipt:null,automaticStatus:null,automaticDraft:null,automaticRequest:0,automaticRepairDraft:null},
    flowSize: bytes=>`${Number(bytes||0).toLocaleString('zh-CN')} 字节（${(Number(bytes||0)/1048576).toFixed(2)} MiB）`,
    flowKey: row=>`${row.slot}:${row.id}`,
    flowRowName: row=>`${row.label||'未命名进度'} · 槽位 ${row.slot??'未知'}`,
  };

  function ensureBackupWorkflows(){
    if(dom.$('#backup-workflows'))return;
    const section=env.document.createElement('section');section.id='backup-workflows';section.className='workspace-section';
    section.setAttribute('aria-label','备份空间与迁移');
    section.innerHTML=`<details id="backup-flow-storage-panel" class="panel retained-panel"><summary>备份空间 · 保留与手动整理</summary>
      <p class="muted">默认保留全部。活动历史、移出副本、损坏隔离与回档前目录均不会自动删除。移出仅调整活动额度；外部归档核验后可自愿回收明确选择的原件。</p>
      <p class="muted">导出保留副本只把原件存档到 ZIP，便于自行保管和排查；这类原件包不能直接导入或恢复为游戏进度。</p>
      <button id="backup-flow-storage-refresh" class="secondary" type="button">重新读取空间清单</button>
      <p id="backup-flow-storage-status" class="muted" role="status"></p><p id="backup-flow-storage-error" class="rule-warning" role="alert" hidden></p>
      <div id="backup-flow-storage"></div>
      <section id="backup-stage-review" hidden aria-label="检查中断回档暂存"><h3>中断暂存检查与重试</h3><p id="backup-stage-status" role="status"></p><div id="backup-stage-content"></div></section>
      <section aria-label="可选自动保留策略"><h3>自动保留 · 一次启用，容量不足时整理</h3>
        <p id="backup-automatic-status" role="status">尚未核对当前库的自动保留策略。</p>
        <p class="muted">默认全部保留。启用后每槽至少保留最近20份，以及固定、最新、撤回和中断关联记录；活动额度不足时，仅把本库更旧记录移入可重新加入的保留目录，向384 MiB活动目标整理。其他库不处理，物理磁盘空间不会因此释放。</p>
        <button id="backup-automatic-preview" class="secondary" type="button" disabled>预览并启用本库策略</button>
        <button id="backup-automatic-disable" class="quiet" type="button" disabled>关闭本库自动整理</button>
        <button id="backup-automatic-repair-preview" class="secondary" type="button" hidden>保留损坏策略并重建…</button>
        <div id="backup-automatic-repair-review" hidden><p id="backup-automatic-repair-summary" class="rule-path" role="status"></p>
          <label class="check"><input id="backup-automatic-repair-confirm" type="checkbox">我确认完整保留这份损坏原件，并重建为关闭状态；之后需要重新授权。</label>
          <button id="backup-automatic-repair" class="secondary" type="button" disabled>保留原件，重建关闭策略</button></div>
        <p id="backup-automatic-error" class="rule-warning" role="alert" hidden></p>
        <div id="backup-automatic-review" hidden><p id="backup-automatic-summary"></p><div id="backup-automatic-rows"></div>
          <label class="check"><input id="backup-automatic-confirm" type="checkbox">我确认持续授权此存档目录和备份位置按上述规则整理，所有原ZIP保留，之后可以关闭。</label>
          <button id="backup-automatic-enable" class="secondary" type="button" disabled>确认启用持续规则</button>
        </div>
      </section>
      <form id="backup-retention-form"><fieldset><legend>手动选择整理条件 · 留空保留全部</legend><div class="form-grid">
        <label>每槽位至少保留最新几份<input id="backup-keep-per-slot" type="number" min="1" max="5000" step="1" placeholder="全部保留"></label>
        <label>仅整理最近观察超过几天的记录<input id="backup-older-than-days" type="number" min="1" max="36500" step="1" placeholder="不限观察年龄"></label>
        <label>当前目录活动 ZIP 目标（MiB）<input id="backup-target-mib" type="number" min="1" max="512" step="1" placeholder="不设目标"></label>
      </div><p class="muted">组合条件同时生效，按最近观察时间从旧到新选择。固定、每槽位最新记录和当前撤回关联记录始终保留；条件留空时不产生候选。</p>
      <button class="secondary" id="backup-retention-preview" type="submit">预览整理清单</button></fieldset></form>
      <p id="backup-retention-error" class="rule-warning" role="alert" hidden></p><div id="backup-retention-review" hidden>
        <p id="backup-retention-summary" role="status"></p><div id="backup-retention-rows"></div>
        <div class="checks"><label><input id="backup-retention-confirm" type="checkbox">我已核对全部候选，仅将这些记录移入可恢复的保留目录，不删除副本。</label></div>
        <button id="backup-retention-archive" class="secondary" type="button" disabled>确认移入保留目录</button>
      </div><p id="backup-retention-result" role="status"></p><div id="backup-retention-results"></div>
    </details>
    <details id="backup-reclaim-panel" class="panel retained-panel"><summary>可选收尾 · 外部归档后回收原件空间</summary>
      <p class="muted">默认保留全部。先在上方空间清单选择可回收的移出、隔离或旧回档前副本，再预览完整原件。固定、每槽位最新、当前撤回关联目标和目录受保护；归属不完整的对象保持原件。外部原件 ZIP 不能直接导入或恢复，损坏原件存档不代表可恢复。</p>
      <p id="backup-reclaim-selection" role="status">尚未选择原件。</p>
      <label>外部 ZIP 完整绝对路径<input id="backup-reclaim-path" type="text" autocomplete="off" placeholder="例如 E:&#92;归档&#92;灯火原件.zip"></label>
      <p class="muted">填写已有外部目录中的新 ZIP 文件名；应用不会覆盖已有文件。路径不能位于助手数据或游戏存档目录。由本机应用写入、重新读取并逐文件核验真实位置；浏览器下载位置不能作为核验证据。</p>
      <button id="backup-reclaim-preview" class="secondary" type="button">预览确切回收目标</button>
      <p id="backup-reclaim-error" class="rule-warning" role="alert" hidden></p>
      <div id="backup-reclaim-review" hidden><p id="backup-reclaim-summary" role="status"></p><div id="backup-reclaim-rows"></div>
        <button id="backup-reclaim-export" class="secondary" type="button">写入外部 ZIP 并核验原件</button>
        <p id="backup-reclaim-verified" class="rule-path" role="status"></p>
        <div id="backup-reclaim-confirmation" hidden><label>按提示输入确认短语<input id="backup-reclaim-phrase" type="text" autocomplete="off"></label>
          <label class="check-inline"><input id="backup-reclaim-confirm" type="checkbox">我已核对这些确切名称、完整路径和数量，确认外部原件已核验，回收所选原件内容空间。</label>
          <button id="backup-reclaim-execute" class="secondary" type="button" disabled>明确确认并回收所选原件</button>
        </div>
      </div><p id="backup-reclaim-result" class="rule-path" role="status"></p><div id="backup-reclaim-results"></div>
    </details>
    <details class="panel retained-panel"><summary>跨槽位迁移 · 选择多份完整历史</summary>
      <p class="muted">这里列出当前目录的全部历史，不受上方槽位、搜索或显示数量影响。一次最多 32 份、迁移包最多 64 MiB；超限会提示，不会省略记录。</p>
      <p id="backup-batch-selection-status" class="muted" role="status"></p>
      <div class="backup-actions"><button id="backup-batch-select-all" class="secondary" type="button">选择全部历史</button><button id="backup-batch-clear" class="quiet" type="button">清空选择</button><button id="backup-batch-export-preview" class="secondary" type="button">预览所选导出</button></div>
      <div id="backup-batch-history"></div><p id="backup-batch-export-error" class="rule-warning" role="alert" hidden></p>
      <div id="backup-batch-export-review" hidden><h3>将导出的确切清单</h3><p id="backup-batch-export-summary" role="status"></p><div id="backup-batch-export-rows"></div><button id="backup-batch-export" class="primary" type="button">导出这份索引 ZIP</button></div>
      <fieldset><legend>导入索引迁移包 · 先预览，再确认所选记录</legend>
        <label>选择批量迁移 ZIP<input id="backup-batch-import-file" type="file" accept=".zip,application/zip"></label>
        <button id="backup-batch-import-preview" class="secondary" type="button">预览迁移包</button>
        <p id="backup-batch-import-error" class="rule-warning" role="alert" hidden></p>
        <div id="backup-batch-import-review" hidden><p id="backup-batch-import-summary" role="status"></p><div id="backup-batch-import-rows"></div>
          <div class="backup-actions"><button id="backup-batch-import-select-valid" class="secondary" type="button">选择全部可用记录</button><button id="backup-batch-import-clear" class="quiet" type="button">清空导入选择</button></div>
          <p id="backup-batch-import-selection" role="status" class="muted"></p><div class="checks"><label><input id="backup-batch-import-confirm" type="checkbox">我确认仅登记所选记录到备份历史，不恢复或覆盖游戏存档。</label></div>
          <button id="backup-batch-import" class="primary" type="button" disabled>确认导入所选记录</button>
        </div><p id="backup-batch-import-result" role="status"></p><div id="backup-batch-import-results"></div><button id="backup-batch-import-retry" class="secondary" type="button" hidden>重新预览失败记录</button>
      </fieldset>
    </details>`;
    dom.$('#view-backups').append(section);
    const receipts=env.document.createElement('section');receipts.id='backup-operation-receipts';receipts.className='panel retained-panel';receipts.setAttribute('aria-label','已提交操作回执');section.prepend(receipts);renderBackupReceipts();
    setupBackupReclaim();
    dom.$('#backup-flow-storage-panel').addEventListener('toggle',()=>{if(dom.$('#backup-flow-storage-panel').open)feature.loadBackupFlowStorage();});
    dom.$('#backup-flow-storage-refresh').addEventListener('click',()=>feature.loadBackupFlowStorage());
    dom.$('#backup-retention-form').addEventListener('submit',event=>{event.preventDefault();previewBackupRetention();});
    for(const id of ['backup-keep-per-slot','backup-older-than-days','backup-target-mib'])dom.$('#'+id).addEventListener('input',()=>{
      feature.backupFlow.policyRevision++;feature.backupFlow.retentionDraft=null;dom.$('#backup-retention-review').hidden=true;dom.$('#backup-retention-confirm').checked=false;
    });
    dom.$('#backup-retention-confirm').addEventListener('change',()=>dom.$('#backup-retention-archive').disabled=!dom.$('#backup-retention-confirm').checked||!feature.backupFlow.retentionDraft);
    dom.$('#backup-retention-archive').addEventListener('click',()=>archiveBackupRetention());
    dom.$('#backup-batch-history').addEventListener('change',event=>{const input=event.target;if(!input.matches('[data-flow-select]'))return;
      const row=modules.backups.backupState?.history.find(row=>feature.flowKey(row)===input.dataset.flowSelect);if(!row)return;
      if(input.checked)feature.backupFlow.selection.set(feature.flowKey(row),{slot:row.slot,id:row.id});else feature.backupFlow.selection.delete(feature.flowKey(row));
      invalidateBackupExport();updateBackupExportSelection();
    });
    dom.$('#backup-batch-select-all').addEventListener('click',()=>{
      const rows=modules.backups.backupState?.history||[];
      if(rows.length>32){dom.inlineError(dom.$('#backup-batch-export-error'),`全部历史有 ${rows.length} 份，超过每批 32 份。请逐份选择；没有省略任何记录。`);return;}
      for(const row of rows)feature.backupFlow.selection.set(feature.flowKey(row),{slot:row.slot,id:row.id});invalidateBackupExport();updateBackupExportSelection();
    });
    dom.$('#backup-batch-clear').addEventListener('click',()=>{feature.backupFlow.selection.clear();invalidateBackupExport();updateBackupExportSelection();});
    dom.$('#backup-batch-export-preview').addEventListener('click',()=>previewBackupBatchExport());
    dom.$('#backup-batch-export').addEventListener('click',()=>exportBackupBatch());
    dom.$('#backup-batch-import-file').addEventListener('change',()=>{
      feature.backupFlow.importFile=dom.$('#backup-batch-import-file').files[0]||null;resetBackupImportDraft();
      feature.backupFlow.importResults=[];dom.$('#backup-batch-import-result').textContent='';dom.$('#backup-batch-import-results').replaceChildren();dom.$('#backup-batch-import-retry').hidden=true;
    });
    dom.$('#backup-batch-import-preview').addEventListener('click',()=>previewBackupBatchImport());
    dom.$('#backup-batch-import-rows').addEventListener('change',event=>{const input=event.target;if(!input.matches('[data-flow-import]'))return;
      if(input.checked)feature.backupFlow.importSelection.add(input.dataset.flowImport);else feature.backupFlow.importSelection.delete(input.dataset.flowImport);updateBackupImportSelection();
    });
    dom.$('#backup-batch-import-select-valid').addEventListener('click',()=>{
      feature.backupFlow.importSelection=new Set((feature.backupFlow.importDraft?.rows||[]).filter(row=>row.valid).map(row=>row.file));updateBackupImportSelection();
    });
    dom.$('#backup-batch-import-clear').addEventListener('click',()=>{feature.backupFlow.importSelection.clear();updateBackupImportSelection();});
    dom.$('#backup-batch-import-confirm').addEventListener('change',()=>dom.$('#backup-batch-import').disabled=!dom.$('#backup-batch-import-confirm').checked||!feature.backupFlow.importSelection.size||!feature.backupFlow.importDraft);
    dom.$('#backup-batch-import').addEventListener('click',()=>importBackupBatch());
    dom.$('#backup-batch-import-retry').addEventListener('click',()=>retryBackupImportReceipt(feature.backupFlow.lastImportReceipt));
    dom.$('#backup-automatic-preview').addEventListener('click',()=>previewAutomaticRetention());
    dom.$('#backup-automatic-enable').addEventListener('click',()=>saveAutomaticRetention(true));
    dom.$('#backup-automatic-disable').addEventListener('click',()=>saveAutomaticRetention(false));
    dom.$('#backup-automatic-repair-preview').addEventListener('click',()=>previewAutomaticRepair());
    dom.$('#backup-automatic-repair').addEventListener('click',()=>repairAutomaticRetention());
    dom.$('#backup-automatic-repair-confirm').addEventListener('change',()=>dom.$('#backup-automatic-repair').disabled=!dom.$('#backup-automatic-repair-confirm').checked||!feature.backupFlow.automaticRepairDraft);
    dom.$('#backup-automatic-confirm').addEventListener('change',()=>dom.$('#backup-automatic-enable').disabled=!dom.$('#backup-automatic-confirm').checked||!feature.backupFlow.automaticDraft);
  }

  function resetBackupWorkflows(context){
    feature.ensureBackupWorkflows();
    feature.backupFlow.automaticRequest++;feature.backupFlow.automaticDraft=null;feature.backupFlow.automaticStatus=null;feature.backupFlow.automaticRepairDraft=null;dom.$('#backup-automatic-repair-review').hidden=true;dom.$('#backup-automatic-repair-confirm').checked=false;dom.$('#backup-automatic-review').hidden=true;dom.$('#backup-automatic-confirm').checked=false;renderAutomaticRetention(null);
    feature.backupFlow.stageRevision++;feature.backupFlow.stageDraft=null;dom.$('#backup-stage-review').hidden=true;
    feature.backupFlow.reclaimSelection.clear();invalidateBackupReclaim();dom.$('#backup-reclaim-path').value='';dom.$('#backup-reclaim-results').replaceChildren();dom.$('#backup-reclaim-result').textContent='';feature.backupFlow.context=context;feature.backupFlow.epoch++;feature.backupFlow.storageRequest++;
    feature.backupFlow.selection.clear();feature.backupFlow.storageKey='';feature.backupFlow.storageSeen=false;feature.backupFlow.storageDirty=true;feature.backupFlow.historyKey='';invalidateBackupExport();
    feature.backupFlow.policyRevision++;feature.backupFlow.retentionDraft=null;feature.backupFlow.importFile=null;resetBackupImportDraft();feature.backupFlow.importResults=[];
    dom.$('#backup-batch-import-file').value='';dom.$('#backup-retention-confirm').checked=false;dom.$('#backup-retention-review').hidden=true;
    for(const id of ['backup-keep-per-slot','backup-older-than-days','backup-target-mib'])dom.$('#'+id).value='';
    for(const id of ['backup-flow-storage','backup-batch-history','backup-retention-rows','backup-retention-results','backup-batch-import-results'])dom.$('#'+id).replaceChildren();
    for(const id of ['backup-retention-result','backup-batch-import-result'])dom.$('#'+id).textContent='';
    for(const id of ['backup-flow-storage-error','backup-retention-error','backup-batch-export-error','backup-batch-import-error'])dom.inlineError(dom.$('#'+id),'');
    dom.$('#backup-flow-storage-status').textContent=context?'正在读取当前连接目录的空间清单…':'连接中断，空间清单尚未确认。';
    dom.$('#backup-batch-import-retry').hidden=true;updateBackupExportSelection();
  }

  function backupFlowTicket(){return {context:feature.backupFlow.context,epoch:feature.backupFlow.epoch,root:modules.backups.backupState?.save_root||store.state?.settings?.save_root||''};}

  function backupFlowCurrent(ticket){return !!ticket.context&&ticket.context===store.state?.backup_context&&ticket.context===feature.backupFlow.context&&ticket.epoch===feature.backupFlow.epoch;}

  function freezeBackupReceipt(value){if(value&&typeof value==='object'){for(const child of Object.values(value))feature.freezeBackupReceipt(child);Object.freeze(value);}return value;}

  function recordBackupReceipt(kind,ticket,result,submitted,changed=false,file=null){
    const receipt=feature.freezeBackupReceipt(JSON.parse(JSON.stringify({id:++feature.backupFlow.operationSequence,kind,context:ticket.context,root:ticket.root,finished:new env.Date().toISOString(),submitted,result,changed})));
    feature.backupFlow.receipts.push(receipt);if(file)feature.backupFlow.receiptFiles.set(receipt.id,file);if(kind==='import')feature.backupFlow.lastImportReceipt=receipt;renderBackupReceipts();return receipt;
  }

  function renderBackupReceipts(){
    const target=dom.$('#backup-operation-receipts');if(!target)return;
    const retryPanels=new Map(feature.backupFlow.receipts.map(receipt=>[receipt.id,dom.$('#backup-receipt-retry-'+receipt.id)]).filter(([,panel])=>panel));
    target.replaceChildren();target.hidden=!feature.backupFlow.receipts.length;if(target.hidden)return;
    const title=env.document.createElement('h3');title.textContent='已提交操作回执';target.append(title);
    const names={automatic:'自动保留策略',import:'批量导入','single-import':'单份备份导入',retention:'移入保留目录',reclaim:'回收原件',stage:'重新尝试回档',restore:'恢复存档',undo:'撤回上次回档',remove:'移出活动备份'};
    for(const receipt of [...feature.backupFlow.receipts].reverse()){
      const details=env.document.createElement('details');details.className='rule-section';details.open=receipt===feature.backupFlow.receipts.at(-1);const summary=env.document.createElement('summary');summary.textContent=`操作 ${receipt.id} · ${names[receipt.kind]||receipt.kind} · ${receipt.finished}`;details.append(summary);
      const result=receipt.result,rows=result.results||[],success=rows.filter(row=>row.ok).length,failed=rows.filter(row=>!row.ok).length;
      const progress=receipt.kind==='automatic'?'':`已完成 ${success} 项，未完成 ${failed} 项。`;
      const info=env.document.createElement('p');info.className='rule-path';info.textContent=`提交目录：${receipt.root}。${progress}${result.message||result.note||''}${receipt.changed?' 提交后选择、草稿或连接已变化；这些结果属于本次提交，新编辑保持，继续操作须重新预览。':''}`;details.append(info);
      const table=env.document.createElement('div');table.innerHTML=feature.flowTable(rows,{result:true,successText:{import:'已导入，未回档',retention:'已移入保留目录',reclaim:'已回收；外部原件保持',stage:'已回档；原暂存保持',restore:'已恢复；回档前进度保持',undo:'已撤回；撤回前进度保持',remove:'已移入保留目录，未改游戏'}[receipt.kind]});details.append(table);
      if(failed&&receipt.kind==='import'){const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='仅重新预览本次失败记录（保留当前选择）';button.addEventListener('click',()=>retryBackupImportReceipt(receipt));details.append(button);}
      const retry=retryPanels.get(receipt.id)||env.document.createElement('div');retry.id='backup-receipt-retry-'+receipt.id;details.append(retry);target.append(details);
    }
  }

  async function refreshBackupReceiptScope(ticket){
    // An old operation must never install its history into a new connection's view.
    if(feature.backupFlowCurrent(ticket)){feature.backupFlow.storageDirty=true;await modules.backups.loadBackups();if(dom.$('#backup-flow-storage-panel').open)await feature.loadBackupFlowStorage();}
  }

  async function retryBackupImportReceipt(receipt){
    if(!receipt||receipt.kind!=='import')return;
    const target=dom.$('#backup-receipt-retry-'+receipt.id),file=feature.backupFlow.receiptFiles.get(receipt.id),failed=receipt.result.results.filter(row=>!row.ok).map(row=>row.file);
    if(!target)return;
    target.textContent='正在重新检查本次失败项；当前文件和选择保持。';
    return backupFlowRun('import-retry','backup-batch-import-error',async ticket=>{
      if(ticket.root!==receipt.root)throw new Error('这份回执属于先前的连接目录；请返回该目录，重新读取后核对。');
      if(!file)throw new Error('本次原迁移包暂不可用，请重新选择原包；当前选择保持。');
      const preview=await feature.backupFlowUpload('batch-preview',file,ticket);if(!feature.backupFlowCurrent(ticket))return;
      const selected=preview.rows.filter(row=>row.valid&&failed.includes(row.file)).map(row=>row.file);
      target.replaceChildren();const info=env.document.createElement('p');info.textContent=`本次失败 ${failed.length} 份，目前可重试 ${selected.length} 份。只处理这些失败项；其他草稿保持。`;target.append(info);
      const table=env.document.createElement('div');table.innerHTML=feature.flowTable(preview.rows.filter(row=>failed.includes(row.file)),{result:true});target.append(table);
      if(!selected.length)return;
      const label=env.document.createElement('label'),confirm=env.document.createElement('input');confirm.type='checkbox';label.append(confirm,env.document.createTextNode('我确认仅导入上列可用的本次失败记录，不恢复游戏存档。'));target.append(label);
      const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='确认重试本次失败记录';button.disabled=true;confirm.addEventListener('change',()=>button.disabled=!confirm.checked);target.append(button);
      button.addEventListener('click',()=>backupFlowRun('import-retry','backup-batch-import-error',async current=>{
        if(!confirm.checked||!feature.backupFlowCurrent(ticket)||current.context!==ticket.context)throw new Error('连接或确认已变化，请重新预览本次失败项。');
        button.disabled=true;const result=await feature.backupFlowUpload('batch-import',file,ticket,{preview_handle:preview.preview_handle,expected:preview.expected,selected,confirmed:true});
        feature.recordBackupReceipt('import',ticket,result,{retry_of:receipt.id,selected,file_name:file.name},true,file);await feature.refreshBackupReceiptScope(ticket);
      }));
    });
  }

  function invalidateBackupExport(){feature.backupFlow.exportRevision++;feature.backupFlow.exportDraft=null;dom.$('#backup-batch-export-review').hidden=true;}

  function resetBackupImportDraft(){feature.backupFlow.importRevision++;feature.backupFlow.importDraft=null;feature.backupFlow.importSelection.clear();dom.$('#backup-batch-import-review').hidden=true;dom.$('#backup-batch-import-confirm').checked=false;}

  async function backupFlowRun(key,errorId,work){
    if(feature.backupFlow.busy.has(key))return;const ticket=feature.backupFlowTicket();if(!feature.backupFlowCurrent(ticket)){dom.inlineError(dom.$('#'+errorId),'请等待当前存档连接后再操作。');return;}
    feature.backupFlow.busy.add(key);dom.inlineError(dom.$('#'+errorId),'');
    try{await work(ticket);}catch(error){if(feature.backupFlowCurrent(ticket))dom.inlineError(dom.$('#'+errorId),error.message);}finally{feature.backupFlow.busy.delete(key);}
  }

  function flowTable(rows,{select='',reason=false,result=false,successText='已导入'}={}){
    if(!rows.length)return '<p class="muted">没有记录。</p>';
    const progress=row=>row.summary?.empty?'空槽位（没有活动进度）':row.summary?`${row.summary.class||'未知角色'} · 等级 ${row.summary.level??'—'} · 第 ${row.summary.depth??'—'} 层 · 生命 ${row.summary.hp??'—'}/${row.summary.ht??'—'}`:row.class?`${row.class} · 等级 ${row.level??'—'} · 第 ${row.depth??'—'} 层`:row.valid===false?'摘要不可验证':'未提供进度摘要';
    const sourceTime=row=>`${row.summary?.empty?'空槽位，无游戏保存时间':(row.saved??row.summary?.saved)!=null?`游戏保存 ${dom.fmtTime(row.saved??row.summary?.saved)}`:'源保存时间未提供'}${row.first_observed!=null?` · 源首次观察 ${dom.fmtTime(row.first_observed)}`:''}${row.last_observed!=null?` · 源最近观察 ${dom.fmtTime(row.last_observed)}`:''}${row.time!=null?` · 副本记录 ${dom.fmtTime(row.time)}`:''}`;
    return `<div class="table-scroll"><table><thead><tr>${select?'<th scope="col">选择</th>':''}<th scope="col">名称 / 文件</th><th scope="col">槽位</th><th scope="col">游戏保存 / 副本时间</th><th scope="col">大小</th>${reason||result?'<th scope="col">原因 / 状态</th>':''}</tr></thead><tbody>${rows.map(row=>{
      const name=row.label||row.file||row.id||'未命名进度',key=select==='export'?feature.flowKey(row):row.file;
      const selectable=select!=='import'||row.valid;
      return `<tr>${select?`<td><label class="check-inline"><input type="checkbox" data-flow-${select==='export'?'select':'import'}="${escapeHTML(key)}" aria-label="选择${escapeHTML(feature.flowRowName(row))}" ${!selectable?'disabled':''}>选择</label></td>`:''}<td>${escapeHTML(name)}${row.id?`<br><small>${escapeHTML(row.id)}</small>`:''}${row.source_id?`<br><small>源编号 ${escapeHTML(row.source_id)}</small>`:''}${row.target_id?`<br><small>成功目标 ${escapeHTML(row.target_id)}</small>`:''}${row.path?`<p class="rule-path">${escapeHTML(row.path)}</p>`:''}<br><small>${escapeHTML(progress(row))}</small>${row.label&&row.file?`<br><small>${escapeHTML(row.file)}</small>`:''}</td><td>${escapeHTML(row.slot??'—')}</td><td>${escapeHTML(sourceTime(row))}</td><td>${row.bytes==null?'—':feature.flowSize(row.bytes)}</td>${reason||result?`<td>${escapeHTML(result?(row.ok===true?successText:row.ok===false?row.error||'失败':row.valid?'可用，等待选择':row.error||'不可用'):row.reason||'完整保留')}${row.protected?'<br>受保护':''}${row.released_bytes!=null?`<br>本项实际释放原件内容 ${feature.flowSize(row.released_bytes)}<br>已删文件：${escapeHTML((row.deleted_files||[]).join('、')||'无')}<br>已重建原件：${escapeHTML((row.restored_files||[]).join('、')||'无')}${row.rollback_errors?.length?`<br>原件重建未完成，请核对外部归档：${escapeHTML(row.rollback_errors.join('；'))}`:''}`:''}${row.undo_id?`<br>当前撤回 ${escapeHTML(row.undo_id)}`:''}</td>`:''}</tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function renderBackupWorkflows(){
    feature.ensureBackupWorkflows();if(!modules.backups.backupState||modules.backups.backupState.context!==store.state?.backup_context)return;
    if(feature.backupFlow.context!==modules.backups.backupState.context)resetBackupWorkflows(modules.backups.backupState.context);
    const rows=modules.backups.backupState.history||[];
    const signature=JSON.stringify(rows.map(row=>[row.slot,row.id,row.label,row.saved,row.integrity?.valid]));
    if(signature!==feature.backupFlow.historyKey){
      feature.backupFlow.storageDirty=true;
      const focused=env.document.activeElement?.dataset.flowSelect;
      const present=new Set(rows.map(feature.flowKey));let removed=false;
      for(const key of feature.backupFlow.selection.keys())if(!present.has(key)){feature.backupFlow.selection.delete(key);removed=true;}
      if(feature.backupFlow.historyKey||removed)invalidateBackupExport();feature.backupFlow.historyKey=signature;
      dom.$('#backup-batch-history').innerHTML=feature.flowTable(rows,{select:'export'});updateBackupExportSelection();
      if(focused)[...dom.$('#backup-batch-history').querySelectorAll('input')].find(input=>input.dataset.flowSelect===focused)?.focus({preventScroll:true});
    }
    if(!feature.backupFlow.storageSeen||(dom.$('#backup-flow-storage-panel').open&&feature.backupFlow.storageDirty))feature.loadBackupFlowStorage();
  }

  function updateBackupExportSelection(){
    for(const input of dom.$('#backup-batch-history').querySelectorAll('[data-flow-select]'))input.checked=feature.backupFlow.selection.has(input.dataset.flowSelect);
    const total=modules.backups.backupState?.history?.length??0,count=feature.backupFlow.selection.size;
    dom.$('#backup-batch-selection-status').textContent=`全部历史 ${total} 份 · 已选 ${count} 份${count>32?'，超过每批 32 份，请减少选择':''}。选择跨槽位保留。`;
  }

  async function loadBackupFlowStorage(){
    return backupFlowRun('storage','backup-flow-storage-error',async ticket=>{
      feature.backupFlow.storageSeen=true;const historyKey=feature.backupFlow.historyKey;
      const request=++feature.backupFlow.storageRequest,response=await env.fetch('/api/backups/storage?'+new env.URLSearchParams({context:ticket.context}));
      const result=await response.json();if(!response.ok)throw new Error(result.error||'空间清单无法读取');
      if(!feature.backupFlowCurrent(ticket)||request!==feature.backupFlow.storageRequest||result.context!==ticket.context)return;
      feature.backupFlow.storageDirty=historyKey!==feature.backupFlow.historyKey;renderAutomaticRetention(result.automatic_retention||null);
      dom.$('#backup-flow-storage-status').textContent=`总占用 ${feature.flowSize(result.totals.total)} · 活动 ${feature.flowSize(result.totals.active)} · 移出 ${feature.flowSize(result.totals.retained)} · 隔离 ${feature.flowSize(result.totals.quarantine)} · 本目录回档前 ${feature.flowSize(result.totals.before_restore)} · 中断暂存 ${feature.flowSize(result.totals.interrupted_stage)}。${result.scope_note||''}`;
      // Observation timestamps can change every poll; do not disturb focus for that alone.
      const signature=JSON.stringify(result.groups.map(group=>[group.kind,group.directory,group.rows.map(row=>[row.file,row.label,row.bytes,row.reason,row.protected,row.undo_id,row.reclaimable,row.reclaim_reason,row.verification,row.retryable,row.error])]));
      if(signature===feature.backupFlow.storageKey)return;feature.backupFlow.storageKey=signature;invalidateBackupReclaim();
      const focused=env.document.activeElement,focusKey=focused?.dataset.flowStorageAction,focusKind=focused?.dataset.kind,focusFile=focused?.dataset.file;
      const expanded=new Set([...dom.$('#backup-flow-storage').querySelectorAll('details[open]')].map(details=>details.dataset.kind));
      dom.$('#backup-flow-storage').innerHTML=result.groups.map(group=>`<details class="rule-section" data-kind="${escapeHTML(group.kind)}" ${expanded.has(group.kind)?'open':''}><summary>${escapeHTML(group.title)} · ${group.rows.length} 项 · ${feature.flowSize(group.rows.reduce((n,row)=>n+row.bytes,0))}</summary><p class="rule-path">${escapeHTML(group.directory)}</p><button class="secondary" type="button" data-flow-storage-action="open" data-kind="${escapeHTML(group.kind)}">${['before','stage'].includes(group.kind)?'打开当前连接目录（所选子目录在其中）':'打开'+escapeHTML(group.title)+'目录'}</button>${feature.flowTable(group.rows,{reason:true})}${group.kind==='stage'?group.rows.map(row=>`<div class="support-step"><p>${escapeHTML(row.file)} · ${escapeHTML(row.verification||'尚未检查')} ${escapeHTML(row.error||'')}</p><button class="secondary" type="button" data-stage-inspect="${escapeHTML(row.file)}">检查此暂存</button><button class="secondary" type="button" data-stage-preview="${escapeHTML(row.file)}" ${row.owned?'':'disabled'}>重新校验并预览重试</button></div>`).join(''):''}${group.kind!=='active'?group.rows.map(row=>`<label class="check-inline"><input type="checkbox" data-flow-reclaim="${escapeHTML(group.kind+':'+row.file)}" data-kind="${escapeHTML(group.kind)}" data-file="${escapeHTML(row.file)}" ${row.reclaimable?'':'disabled'} ${feature.backupFlow.reclaimSelection.has(group.kind+':'+row.file)?'checked':''}>回收候选：${escapeHTML(row.label||row.file)} · ${escapeHTML(row.reclaim_reason||'保持原件')}</label>`).join(''):''}${group.kind!=='active'?group.rows.map(row=>`<div class="retained-row"><span>${escapeHTML(row.label||row.file)} · ${feature.flowSize(row.bytes)}</span><button class="secondary" type="button" data-flow-storage-action="export" data-kind="${escapeHTML(group.kind)}" data-file="${escapeHTML(row.file)}">导出此保留副本</button></div>`).join(''):''}</details>`).join('');
      for(const button of dom.$('#backup-flow-storage').querySelectorAll('[data-stage-inspect]'))button.addEventListener('click',()=>inspectBackupStage(button.dataset.stageInspect));
      for(const button of dom.$('#backup-flow-storage').querySelectorAll('[data-stage-preview]'))button.addEventListener('click',()=>inspectBackupStage(button.dataset.stagePreview,true));
      for(const button of dom.$('#backup-flow-storage').querySelectorAll('[data-flow-storage-action]'))button.addEventListener('click',()=>backupFlowRun('preserved','backup-flow-storage-error',async current=>{
        if(!feature.backupFlowCurrent(ticket))throw new Error('目录已变化，请重新读取清单。');
        const payload={action:button.dataset.flowStorageAction==='open'?'open-storage':'preserved-export',kind:button.dataset.kind,context:current.context};
        if(button.dataset.file)payload.file=button.dataset.file;
        if(payload.action==='open-storage'){const opened=await api.post('/api/backups/workflow',payload);if(feature.backupFlowCurrent(current)&&opened.context===current.context)dom.toast('已打开所选目录');}
        else await backupFlowDownload(payload,current,'灯火-保留副本.zip');
      }));
      if(focusKey)[...dom.$('#backup-flow-storage').querySelectorAll('button')].find(button=>button.dataset.flowStorageAction===focusKey&&button.dataset.kind===focusKind&&button.dataset.file===focusFile)?.focus({preventScroll:true});
    });
  }

  async function backupFlowDownload(payload,ticket,filename,isDraftCurrent=()=>true){
    if(!feature.backupFlowCurrent(ticket)||!isDraftCurrent())throw new Error('连接或选择已变化，请重新预览。');
    const response=await env.fetch('/api/backups/workflow',{method:'POST',headers:{'Content-Type':'application/json','X-Companion-Token':api.token},body:JSON.stringify(payload)});
    if(!response.ok)throw new Error((await response.json()).error||'导出失败');
    const blob=await response.blob();if(!feature.backupFlowCurrent(ticket)||!isDraftCurrent())return;
    const url=env.URL.createObjectURL(blob),link=env.document.createElement('a');link.href=url;link.download=filename;link.click();env.setTimeout(()=>env.URL.revokeObjectURL(url),1000);
  }

  async function inspectBackupStage(file,preview=false){
    return backupFlowRun('stage','backup-flow-storage-error',async ticket=>{
      const revision=++feature.backupFlow.stageRevision;feature.backupFlow.stageDraft=null;
      const result=await api.post('/api/backups/workflow',{action:preview?'stage-preview':'stage-inspect',file,context:ticket.context});
      if(!feature.backupFlowCurrent(ticket)||revision!==feature.backupFlow.stageRevision||result.context!==ticket.context)return;
      const panel=dom.$('#backup-stage-review'),target=dom.$('#backup-stage-content');panel.hidden=false;target.replaceChildren();
      dom.$('#backup-stage-status').textContent=`${result.path} · ${feature.flowSize(result.bytes)} · ${result.verification}。${result.reason||''} ${result.error||result.note||''}`;
      if(preview){
        feature.backupFlow.stageDraft={...result,revision};
        const evidence=env.document.createElement('div');evidence.innerHTML='<h4>当前槽位进度</h4>'+modules.backups.backupSummary(result.current)+'<h4>将恢复的原备份进度</h4>'+modules.backups.backupSummary(result.target);target.append(evidence);
        const phraseLabel=env.document.createElement('label'),phrase=env.document.createElement('input');phrase.type='text';phrase.autocomplete='off';phraseLabel.textContent='核对当前与目标进度后输入：'+result.confirm_phrase;phraseLabel.append(phrase);target.append(phraseLabel);
        const label=env.document.createElement('label'),confirm=env.document.createElement('input');confirm.type='checkbox';label.append(confirm,env.document.createTextNode('我已关闭游戏，明确确认重新尝试这个暂存对应的回档；原暂存、原备份和回档前进度均保留。'));target.append(label);
        const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='确认重新尝试回档';button.disabled=true;target.append(button);
        const update=()=>button.disabled=!confirm.checked||phrase.value!==result.confirm_phrase;confirm.addEventListener('change',update);phrase.addEventListener('input',update);
        const draft=feature.backupFlow.stageDraft;
        button.addEventListener('click',()=>backupFlowRun('stage','backup-flow-storage-error',async current=>{
          if(!feature.backupFlowCurrent(ticket)||feature.backupFlow.stageDraft!==draft||draft.revision!==feature.backupFlow.stageRevision||!confirm.checked||phrase.value!==draft.confirm_phrase)throw new Error('暂存选择、连接或确认已变化，请重新预览。');
          button.disabled=true;const applied=await api.post('/api/backups/workflow',{action:'stage-retry',file:draft.file,expected:draft.expected,confirmed:true,confirm:phrase.value,context:current.context});
          feature.recordBackupReceipt('stage',current,{...applied,results:[{...draft.source,...applied}]},{file:draft.file,expected:draft.expected},!feature.backupFlowCurrent(current)||feature.backupFlow.stageDraft!==draft);
          if(feature.backupFlow.stageDraft===draft){feature.backupFlow.stageDraft=null;panel.hidden=true;}await feature.refreshBackupReceiptScope(current);
        }));
      }
      panel.tabIndex=-1;panel.focus();feature.backupFlow.storageDirty=true;await feature.loadBackupFlowStorage();
    });
  }

  async function previewBackupBatchExport(){
    return backupFlowRun('export','backup-batch-export-error',async ticket=>{
      const revision=++feature.backupFlow.exportRevision;feature.backupFlow.exportDraft=null;dom.$('#backup-batch-export-review').hidden=true;
      const selected=[...feature.backupFlow.selection.values()];if(!selected.length||selected.length>32)throw new Error('请选择 1–32 份历史记录。不会省略超限记录。');
      const result=await api.post('/api/backups/workflow',{action:'export-preview',selected,context:ticket.context});
      if(!feature.backupFlowCurrent(ticket)||revision!==feature.backupFlow.exportRevision||result.context!==ticket.context)return;
      feature.backupFlow.exportDraft={...result,selected,revision};dom.$('#backup-batch-export-summary').textContent=`${result.count} 份 · ${feature.flowSize(result.bytes)}。${result.message||''}`;
      dom.$('#backup-batch-export-rows').innerHTML=feature.flowTable(result.rows);dom.$('#backup-batch-export-review').hidden=false;
    });
  }

  async function exportBackupBatch(){
    return backupFlowRun('export','backup-batch-export-error',async ticket=>{
      const draft=feature.backupFlow.exportDraft;if(!draft)throw new Error('请先预览所选导出清单。');
      await backupFlowDownload({action:'batch-export',selected:draft.selected,expected:draft.expected,context:ticket.context},ticket,'灯火-备份迁移包.zip',()=>feature.backupFlow.exportDraft===draft&&draft.revision===feature.backupFlow.exportRevision);
    });
  }

  function backupRetentionPolicy(){
    return Object.fromEntries([['keep_per_slot','backup-keep-per-slot',5000],['older_than_days','backup-older-than-days',36500],['target_mib','backup-target-mib',512]].map(([key,id,max])=>{
      const value=dom.$('#'+id).value;if(value==='')return [key,null];const number=Number(value);
      if(!Number.isInteger(number)||number<1||number>max)throw new Error('整理条件需要填写范围内的正整数，或留空。');return [key,number];
    }));
  }

  function renderAutomaticRetention(policy){
    feature.backupFlow.automaticStatus=policy;
    if(feature.backupFlow.automaticRepairDraft&&(!policy?.repairable||policy.expected!==feature.backupFlow.automaticRepairDraft.policy_expected)){feature.backupFlow.automaticRepairDraft=null;dom.$('#backup-automatic-repair-review').hidden=true;dom.$('#backup-automatic-repair-confirm').checked=false;}
    dom.$('#backup-automatic-repair-preview').hidden=!policy?.repairable;
    dom.$('#backup-automatic-repair').disabled=!feature.backupFlow.automaticRepairDraft||!dom.$('#backup-automatic-repair-confirm').checked;
    if(feature.backupFlow.automaticDraft&&policy?.expected!==feature.backupFlow.automaticDraft.policy.expected){feature.backupFlow.automaticDraft=null;dom.$('#backup-automatic-review').hidden=true;dom.$('#backup-automatic-confirm').checked=false;}
    dom.$('#backup-automatic-status').textContent=!policy?'当前库策略尚未核对，请读取空间清单。':policy.enabled?'本库自动保留已启用；容量不足时才整理，原 ZIP 完整保留。':policy.error||'本库自动整理未启用，继续全部保留。';
    dom.$('#backup-automatic-preview').disabled=!policy?.writable||!!policy.enabled;
    dom.$('#backup-automatic-disable').disabled=!policy?.enabled;
    dom.$('#backup-automatic-enable').disabled=!feature.backupFlow.automaticDraft||!dom.$('#backup-automatic-confirm').checked;
  }

  async function previewAutomaticRepair(){
    return backupFlowRun('automatic-repair-preview','backup-automatic-error',async ticket=>{
      const request=++feature.backupFlow.automaticRequest;feature.backupFlow.automaticRepairDraft=null;dom.$('#backup-automatic-repair-review').hidden=true;dom.$('#backup-automatic-repair-confirm').checked=false;dom.$('#backup-automatic-repair').disabled=true;
      const policyExpected=feature.backupFlow.automaticStatus?.expected,result=await api.post('/api/backups/workflow',{action:'automatic-repair-preview',context:ticket.context});
      if(!feature.backupFlowCurrent(ticket)||request!==feature.backupFlow.automaticRequest||result.context!==ticket.context||policyExpected!==feature.backupFlow.automaticStatus?.expected)return;
      feature.backupFlow.automaticRepairDraft=feature.freezeBackupReceipt({...result,policy_expected:policyExpected});
      dom.$('#backup-automatic-repair-summary').textContent=`${result.message}\n原件：${result.path}\n${feature.flowSize(result.bytes)}\nSHA-256：${result.sha256}`;dom.$('#backup-automatic-repair-review').hidden=false;
    });
  }

  async function repairAutomaticRetention(){
    const submitted=feature.backupFlow.automaticRepairDraft;if(!submitted||!dom.$('#backup-automatic-repair-confirm').checked)return;
    return backupFlowRun('automatic-repair','backup-automatic-error',async ticket=>{
      const result=await api.post('/api/backups/workflow',{action:'automatic-repair',context:ticket.context,expected:submitted.expected,confirmed:true});
      const current=feature.backupFlowCurrent(ticket)&&result.context===ticket.context;
      feature.recordBackupReceipt('automatic',ticket,result,{repair:true,expected:submitted.expected},!current);
      if(!current)return;
      feature.backupFlow.automaticRepairDraft=null;dom.$('#backup-automatic-repair-review').hidden=true;dom.$('#backup-automatic-repair-confirm').checked=false;
      renderAutomaticRetention(result.policy);dom.toast(result.message);feature.backupFlow.storageDirty=true;
    });
  }

  async function previewAutomaticRetention(){
    return backupFlowRun('automatic-preview','backup-automatic-error',async ticket=>{
      const request=++feature.backupFlow.automaticRequest;feature.backupFlow.automaticDraft=null;dom.$('#backup-automatic-review').hidden=true;dom.$('#backup-automatic-confirm').checked=false;dom.$('#backup-automatic-enable').disabled=true;
      const result=await api.post('/api/backups/workflow',{action:'automatic-preview',context:ticket.context});
      if(!feature.backupFlowCurrent(ticket)||request!==feature.backupFlow.automaticRequest||result.context!==ticket.context)return;
      renderAutomaticRetention(result.policy);feature.backupFlow.automaticDraft=feature.freezeBackupReceipt(result);
      dom.$('#backup-automatic-summary').textContent=`${result.note} 当前本库活动 ZIP ${feature.flowSize(result.current_library_bytes)}，所有库共享活动 ZIP ${feature.flowSize(result.active_zip_bytes)}。物理可用空间${result.disk_free_bytes==null?'尚未确认':feature.flowSize(result.disk_free_bytes)}。目前 ${result.candidates.length} 份可在容量不足时整理，${result.kept.length} 份处于保留范围。启用现在不会移动任何副本。`;
      dom.$('#backup-automatic-rows').innerHTML=feature.flowTable(result.candidates,{reason:true});dom.$('#backup-automatic-review').hidden=false;
    });
  }

  async function saveAutomaticRetention(enabled){
    const submitted=enabled?feature.backupFlow.automaticDraft:feature.backupFlow.automaticStatus;
    if(!submitted||enabled&&!dom.$('#backup-automatic-confirm').checked)return;
    return backupFlowRun('automatic-save','backup-automatic-error',async ticket=>{
      const result=await api.post('/api/backups/workflow',{action:enabled?'automatic-enable':'automatic-disable',context:ticket.context,expected_policy:enabled?submitted.policy.expected:submitted.expected,...enabled?{expected:submitted.expected,confirmed:true}:{}});
      const current=feature.backupFlowCurrent(ticket)&&result.context===ticket.context;
      feature.recordBackupReceipt('automatic',ticket,result,{enabled,expected_policy:enabled?submitted.policy.expected:submitted.expected},!current);
      if(!current)return;
      if(!enabled||feature.backupFlow.automaticDraft===submitted){feature.backupFlow.automaticDraft=null;dom.$('#backup-automatic-review').hidden=true;dom.$('#backup-automatic-confirm').checked=false;}
      renderAutomaticRetention(result.policy);dom.toast(result.message);feature.backupFlow.storageDirty=true;
    });
  }

  async function previewBackupRetention(){
    return backupFlowRun('retention','backup-retention-error',async ticket=>{
      const revision=++feature.backupFlow.policyRevision,policy=backupRetentionPolicy();feature.backupFlow.retentionDraft=null;dom.$('#backup-retention-review').hidden=true;
      const result=await api.post('/api/backups/workflow',{action:'retention-preview',policy,context:ticket.context});
      if(!feature.backupFlowCurrent(ticket)||revision!==feature.backupFlow.policyRevision||result.context!==ticket.context)return;
      feature.backupFlow.retentionDraft={...result,revision};dom.$('#backup-retention-confirm').checked=false;dom.$('#backup-retention-archive').disabled=true;
      dom.$('#backup-retention-summary').textContent=`候选 ${result.candidates.length} 份 · 当前目录活动 ZIP ${feature.flowSize(result.current_bytes)} → ${feature.flowSize(result.remaining_active_bytes)}（不含索引与其他目录） · 当前统计总占用 ${feature.flowSize(result.total_bytes_current)}；整理后重新统计。${result.note}`;
      const protectedRows=result.kept.filter(row=>row.protected),kept=result.kept.filter(row=>!row.protected);
      dom.$('#backup-retention-rows').innerHTML=`<h3>将移入保留目录 · ${result.candidates.length} 份</h3>${feature.flowTable(result.candidates,{reason:true})}<details class="rule-section"><summary>受保护 · ${protectedRows.length} 份</summary>${feature.flowTable(protectedRows,{reason:true})}</details><details class="rule-section"><summary>继续保留在活动库 · ${kept.length} 份</summary>${feature.flowTable(kept,{reason:true})}</details>`;
      dom.$('#backup-retention-review').hidden=false;
    });
  }

  async function archiveBackupRetention(){
    return backupFlowRun('retention','backup-retention-error',async ticket=>{
      const draft=feature.backupFlow.retentionDraft;if(!draft||draft.revision!==feature.backupFlow.policyRevision||!dom.$('#backup-retention-confirm').checked)throw new Error('请重新预览并确认具体候选。');
      dom.$('#backup-retention-archive').disabled=true;
      const result=await api.post('/api/backups/workflow',{action:'archive-retention',policy:draft.policy,expected:draft.expected,confirmed:true,context:ticket.context});
      const rows=result.results.map(resultRow=>({...draft.candidates.find(row=>row.id===resultRow.id&&row.slot===resultRow.slot),...resultRow}));
      const changed=!feature.backupFlowCurrent(ticket)||feature.backupFlow.retentionDraft!==draft||draft.revision!==feature.backupFlow.policyRevision;
      feature.recordBackupReceipt('retention',ticket,{...result,results:rows},{policy:draft.policy,selected:draft.selected},changed);
      if(feature.backupFlowCurrent(ticket)){
        if(!changed){feature.backupFlow.retentionDraft=null;dom.$('#backup-retention-review').hidden=true;dom.$('#backup-retention-confirm').checked=false;}
        dom.$('#backup-retention-result').textContent=`已移入 ${result.archived} 份 · 删除 ${result.deleted} 份。${result.message}${changed?' 新整理条件保持；已提交结果见操作回执。':''}`;
        dom.$('#backup-retention-results').innerHTML=feature.flowTable(rows,{result:true,successText:'已移入保留目录'});
      }await feature.refreshBackupReceiptScope(ticket);
    });
  }

  async function backupFlowUpload(endpoint,file,ticket,extra={}){
    if(!feature.backupFlowCurrent(ticket))throw new Error('连接已变化，请重新选择迁移包。');
    if(endpoint==='batch-import')return api.post('/api/backups/batch-import',{...extra,context:ticket.context});
    const response=await env.fetch('/api/backups/'+endpoint+'?stage=1',{method:'POST',headers:{'Content-Type':'application/zip','X-Companion-Token':api.token,'X-Companion-Backup-Context':ticket.context},body:file});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'迁移包操作失败');return result;
  }

  async function previewBackupBatchImport(retryFiles=null){
    return backupFlowRun('import','backup-batch-import-error',async ticket=>{
      const file=feature.backupFlow.importFile;resetBackupImportDraft();const revision=feature.backupFlow.importRevision;
      if(!file)throw new Error('请先选择灯火导出的批量迁移 ZIP。');if(file.size>64*1048576)throw new Error('迁移包需要小于 64 MiB。');
      const result=await feature.backupFlowUpload('batch-preview',file,ticket);
      if(!feature.backupFlowCurrent(ticket)||revision!==feature.backupFlow.importRevision||file!==feature.backupFlow.importFile||result.context!==ticket.context)return;
      feature.backupFlow.importDraft={...result,file,revision};
      if(retryFiles)feature.backupFlow.importSelection=new Set(result.rows.filter(row=>row.valid&&retryFiles.includes(row.file)).map(row=>row.file));
      dom.$('#backup-batch-import-summary').textContent=`${file.name} · ${feature.flowSize(file.size)} · ${result.count} 份 · ${result.valid_count} 份可用 · ${result.count-result.valid_count} 份校验失败。${result.message||''}`;
      dom.$('#backup-batch-import-rows').innerHTML=feature.flowTable(result.rows,{select:'import',result:true});dom.$('#backup-batch-import-review').hidden=false;updateBackupImportSelection();
    });
  }

  function updateBackupImportSelection(){
    feature.backupFlow.importSelectionRevision++;
    for(const input of dom.$('#backup-batch-import-rows').querySelectorAll('[data-flow-import]'))input.checked=feature.backupFlow.importSelection.has(input.dataset.flowImport);
    dom.$('#backup-batch-import-selection').textContent=`已选 ${feature.backupFlow.importSelection.size} 份。每次更改选择后需要重新确认。`;
    dom.$('#backup-batch-import-confirm').checked=false;dom.$('#backup-batch-import').disabled=true;
  }

  async function importBackupBatch(){
    return backupFlowRun('import','backup-batch-import-error',async ticket=>{
      const draft=feature.backupFlow.importDraft,selected=[...feature.backupFlow.importSelection],selectionRevision=feature.backupFlow.importSelectionRevision;
      if(!draft||draft.revision!==feature.backupFlow.importRevision||draft.file!==feature.backupFlow.importFile||!selected.length||!dom.$('#backup-batch-import-confirm').checked)throw new Error('请预览迁移包、选择具体记录并确认。');
      dom.$('#backup-batch-import').disabled=true;
      const result=await feature.backupFlowUpload('batch-import',draft.file,ticket,{preview_handle:draft.preview_handle,expected:draft.expected,selected,confirmed:true});
      const changed=!feature.backupFlowCurrent(ticket)||feature.backupFlow.importDraft!==draft||selectionRevision!==feature.backupFlow.importSelectionRevision;
      feature.recordBackupReceipt('import',ticket,result,{selected,file_name:draft.file.name},changed,draft.file);
      feature.backupFlow.importResults=result.results;
      if(feature.backupFlowCurrent(ticket)){
        if(!changed)resetBackupImportDraft();else dom.$('#backup-batch-import-confirm').checked=false;
        dom.$('#backup-batch-import-result').textContent=`成功 ${result.success_count} 份 · 失败 ${result.failure_count} 份 · 未恢复游戏。成功记录已登记到历史。${changed?' 新文件与选择保持；已提交结果独立见操作回执。':''}`;
        dom.$('#backup-batch-import-results').innerHTML=feature.flowTable(result.results,{result:true});dom.$('#backup-batch-import-retry').hidden=!result.failure_count;
      }await feature.refreshBackupReceiptScope(ticket);
    });
  }

  function invalidateBackupReclaim(){
    feature.backupFlow.reclaimRevision++;feature.backupFlow.reclaimDraft=null;
    dom.$('#backup-reclaim-review').hidden=true;dom.$('#backup-reclaim-confirmation').hidden=true;
    dom.$('#backup-reclaim-confirm').checked=false;dom.$('#backup-reclaim-phrase').value='';dom.$('#backup-reclaim-execute').disabled=true;
    dom.$('#backup-reclaim-selection').textContent=`已选 ${feature.backupFlow.reclaimSelection.size} 项原件。选择、路径或清单变化后须重新预览。`;
  }

  function setupBackupReclaim(){
    dom.$('#backup-flow-storage').addEventListener('change',event=>{
      const input=event.target;if(!input.matches('[data-flow-reclaim]'))return;
      if(input.checked)feature.backupFlow.reclaimSelection.set(input.dataset.flowReclaim,{kind:input.dataset.kind,file:input.dataset.file});
      else feature.backupFlow.reclaimSelection.delete(input.dataset.flowReclaim);invalidateBackupReclaim();
    });
    dom.$('#backup-reclaim-path').addEventListener('input',invalidateBackupReclaim);
    dom.$('#backup-reclaim-preview').addEventListener('click',()=>backupFlowRun('reclaim','backup-reclaim-error',async ticket=>{
      invalidateBackupReclaim();const revision=feature.backupFlow.reclaimRevision,selected=[...feature.backupFlow.reclaimSelection.values()],external_path=dom.$('#backup-reclaim-path').value.trim();
      if(!selected.length)throw new Error('请在空间清单中选择可回收的具体原件。');
      const result=await api.post('/api/backups/workflow',{action:'reclaim-preview',selected,context:ticket.context});
      if(!feature.backupFlowCurrent(ticket)||revision!==feature.backupFlow.reclaimRevision||result.context!==ticket.context)return;
      feature.backupFlow.reclaimDraft={...result,revision,external_path};
      dom.$('#backup-reclaim-summary').textContent=`确切目标 ${result.count} 项 · 可释放原件内容 ${feature.flowSize(result.bytes)} · 活动额度释放 ${feature.flowSize(result.active_bytes_released)}。${result.note}`;
      dom.$('#backup-reclaim-rows').innerHTML=feature.flowTable(result.rows.map(row=>({...row,reason:row.reclaim_reason})),{reason:true});
      dom.$('#backup-reclaim-verified').textContent='外部位置尚未核验；尚未回收。';dom.$('#backup-reclaim-review').hidden=false;
    }));
    dom.$('#backup-reclaim-export').addEventListener('click',()=>backupFlowRun('reclaim','backup-reclaim-error',async ticket=>{
      const draft=feature.backupFlow.reclaimDraft;if(!draft||draft.revision!==feature.backupFlow.reclaimRevision)throw new Error('请重新预览确切原件。');
      const result=await api.post('/api/backups/workflow',{action:'reclaim-export',selected:draft.selected,expected:draft.expected,external_path:draft.external_path,context:ticket.context});
      if(!feature.backupFlowCurrent(ticket)||feature.backupFlow.reclaimDraft!==draft||result.context!==ticket.context)return;
      Object.assign(draft,{external_path:result.external_path,archive_sha256:result.archive_sha256,verified:result.verified});
      dom.$('#backup-reclaim-verified').textContent=`已核验真实外部位置：${result.external_path} · SHA-256 ${result.archive_sha256}。${result.message}`;
      dom.$('#backup-reclaim-phrase').placeholder=draft.confirm_phrase;dom.$('#backup-reclaim-confirmation').hidden=false;
    }));
    const update=()=>{dom.$('#backup-reclaim-execute').disabled=!feature.backupFlow.reclaimDraft?.verified||!dom.$('#backup-reclaim-confirm').checked||dom.$('#backup-reclaim-phrase').value!==feature.backupFlow.reclaimDraft?.confirm_phrase;};
    dom.$('#backup-reclaim-confirm').addEventListener('change',update);dom.$('#backup-reclaim-phrase').addEventListener('input',update);
    dom.$('#backup-reclaim-execute').addEventListener('click',()=>backupFlowRun('reclaim','backup-reclaim-error',async ticket=>{
      const draft=feature.backupFlow.reclaimDraft;
      if(!draft?.verified||draft.revision!==feature.backupFlow.reclaimRevision||!dom.$('#backup-reclaim-confirm').checked||dom.$('#backup-reclaim-phrase').value!==draft.confirm_phrase)throw new Error('请先核验外部归档，并明确确认数量和短语。');
      dom.$('#backup-reclaim-execute').disabled=true;
      const result=await api.post('/api/backups/workflow',{action:'reclaim-execute',selected:draft.selected,expected:draft.expected,external_path:draft.external_path,archive_sha256:draft.archive_sha256,exact_targets:draft.selected,count:draft.count,confirm:dom.$('#backup-reclaim-phrase').value,confirmed:true,context:ticket.context});
      const rows=result.results.map(row=>({...draft.rows.find(source=>source.kind===row.kind&&source.file===row.file),...row}));
      const changed=!feature.backupFlowCurrent(ticket)||feature.backupFlow.reclaimDraft!==draft||draft.revision!==feature.backupFlow.reclaimRevision;
      feature.recordBackupReceipt('reclaim',ticket,{...result,results:rows},{selected:draft.selected,external_path:draft.external_path},changed);
      if(feature.backupFlowCurrent(ticket)){
        dom.$('#backup-reclaim-result').textContent=`完成 ${result.success_count} 项 · 未完成 ${result.failure_count} 项 · 实际释放原件内容 ${feature.flowSize(result.released_bytes)} · 外部归档 ${result.external_path} 保持。${result.message}${changed?' 新选择与路径保持；已提交结果见操作回执。':''}`;
        dom.$('#backup-reclaim-results').innerHTML=feature.flowTable(rows,{result:true,successText:'所选原件已回收；外部归档保持'});
        if(!changed){feature.backupFlow.reclaimSelection.clear();invalidateBackupReclaim();}else dom.$('#backup-reclaim-confirm').checked=false;
      }await feature.refreshBackupReceiptScope(ticket);
    }));
  }


  return Object.assign(feature, {
    ensureBackupWorkflows, resetBackupWorkflows, backupFlowTicket, backupFlowCurrent,
    freezeBackupReceipt, recordBackupReceipt, renderBackupReceipts, refreshBackupReceiptScope,
    retryBackupImportReceipt, flowTable, renderBackupWorkflows, loadBackupFlowStorage,
    inspectBackupStage, renderAutomaticRetention, previewAutomaticRepair, repairAutomaticRetention,
    previewAutomaticRetention, saveAutomaticRetention, archiveBackupRetention, backupFlowUpload,
    importBackupBatch, setupBackupReclaim,
  });
}
