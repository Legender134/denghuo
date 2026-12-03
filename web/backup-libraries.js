import { escapeHTML } from './core/dom.js';

export function createBackupLibraries(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    backupLibraries: {context:null,selected:'',epoch:0,catalogRequest:0,detailRequest:0,catalog:null,data:null,
  selection:new Map(),limit:20,retainedLimit:20,preview:null,busy:false,receipts:[]},
    librarySize: value=>value==null?'尚未完整核对':modules.backupWorkflows.flowSize(value),
  };

  function libraryTicket(){return {context:store.state?.backup_context,library_id:feature.backupLibraries.selected,epoch:feature.backupLibraries.epoch};}

  function libraryCurrent(ticket){return !!ticket.context&&ticket.context===store.state?.backup_context&&ticket.context===feature.backupLibraries.context&&ticket.library_id===feature.backupLibraries.selected&&ticket.epoch===feature.backupLibraries.epoch;}

  function invalidateLibraryPreview(){
    feature.backupLibraries.epoch++;feature.backupLibraries.preview=null;
    dom.$('#library-backup-review').hidden=true;dom.$('#library-backup-confirm').checked=false;dom.$('#library-backup-execute').disabled=true;
  }

  function resetBackupLibraries(context,load=true){
    ensureBackupLibraries();feature.backupLibraries.context=context;feature.backupLibraries.selected='';feature.backupLibraries.catalog=null;feature.backupLibraries.data=null;
    feature.backupLibraries.catalogRequest++;feature.backupLibraries.detailRequest++;feature.backupLibraries.selection.clear();invalidateLibraryPreview();
    dom.$('#library-backup-picker').replaceChildren();dom.$('#library-backup-content').replaceChildren();dom.$('#library-backup-summary').textContent='请读取现有备份库。';
    dom.$('#library-backup-actions').hidden=true;dom.$('#library-backup-folders').replaceChildren();dom.inlineError(dom.$('#library-backup-error'),'');
    if(load&&context&&dom.$('#backup-libraries').open)loadBackupLibraries();
  }

  function ensureBackupLibraries(){
    if(dom.$('#backup-libraries'))return;
    const panel=env.document.createElement('details');panel.id='backup-libraries';panel.className='panel retained-panel';
    panel.innerHTML=`<summary>全部备份库 · 包含以前连接的目录</summary>
      <p class="muted">换了游戏目录，旧备份仍在这里。选择库不会切换当前游戏连接；活动 ZIP 共用512 MiB额度，移入保留目录只调整额度，不释放磁盘空间。</p>
      <button id="library-backup-refresh" type="button" class="secondary">读取全部备份库</button>
      <p id="library-backup-quota" role="status"></p><label>要管理的备份库<select id="library-backup-picker" aria-label="要管理的备份库"></select></label>
      <p id="library-backup-summary" class="rule-path" role="status">请读取现有备份库。</p><div id="library-backup-folders" class="backup-actions"></div>
      <p id="library-backup-error" role="alert" class="rule-warning" hidden></p>
      <div id="library-backup-actions" hidden>
        <label>筛选记录名称、编号或槽位<input id="library-backup-query" type="search" autocomplete="off"></label>
        <p id="library-backup-selection" role="status"></p><div class="backup-actions">
          <button id="library-backup-clear" type="button" class="quiet">清空导出选择</button><button id="library-backup-export-preview" type="button" class="secondary">预览所选记录导出</button>
        </div><div id="library-backup-content"></div><button id="library-backup-more" type="button" class="quiet" hidden>显示更多活动记录</button>
        <form id="library-backup-policy"><fieldset><legend>手动整理所选库 · 默认全部保留</legend><div class="form-grid">
          <label>每槽至少保留最新几份<input id="library-backup-keep" type="number" min="1" max="5000" step="1" placeholder="全部保留"></label>
          <label>只整理超过多少天的记录<input id="library-backup-days" type="number" min="1" max="36500" step="1" placeholder="不限制"></label>
          <label>活动 ZIP 目标（MiB）<input id="library-backup-target" type="number" min="1" max="512" step="1" placeholder="不限制"></label>
        </div><p class="muted">固定记录、每槽最新记录和当前撤回关联目标始终保留。三个条件同时满足才移出；实际候选在下一步核对。</p><button type="submit" class="secondary">预览所选库整理候选</button></fieldset></form>
        <h3>移出后完整保留</h3><div id="library-backup-retained"></div><button id="library-backup-retained-more" type="button" class="quiet" hidden>显示更多保留副本</button>
      </div>
      <section id="library-backup-review" hidden aria-label="核对所选库操作"><h3 id="library-backup-review-title"></h3><p id="library-backup-review-summary" role="status"></p><div id="library-backup-review-rows"></div>
        <label id="library-backup-confirm-label" class="check"><input id="library-backup-confirm" type="checkbox">我已核对库编号和具体记录，确认执行上方操作。</label>
        <button id="library-backup-execute" type="button" class="primary" disabled>确认</button><button id="library-backup-cancel" type="button" class="quiet">取消这次核对</button>
      </section><section id="library-backup-receipts" aria-label="备份库操作回执"></section>`;
    dom.$('#view-backups').append(panel);
    panel.addEventListener('toggle',()=>{if(panel.open&&!feature.backupLibraries.catalog)loadBackupLibraries();});
    dom.$('#library-backup-refresh').addEventListener('click',loadBackupLibraries);
    dom.$('#library-backup-picker').addEventListener('change',()=>loadBackupLibrary(dom.$('#library-backup-picker').value));
    dom.$('#library-backup-query').addEventListener('input',()=>{feature.backupLibraries.limit=20;renderBackupLibrary();});
    dom.$('#library-backup-more').addEventListener('click',()=>{feature.backupLibraries.limit+=20;renderBackupLibrary();});
    dom.$('#library-backup-retained-more').addEventListener('click',()=>{feature.backupLibraries.retainedLimit+=20;renderBackupLibrary();});
    dom.$('#library-backup-clear').addEventListener('click',()=>{feature.backupLibraries.selection.clear();invalidateLibraryPreview();renderBackupLibrary();});
    dom.$('#library-backup-content').addEventListener('change',event=>{
      const input=event.target;if(!input.matches('[data-flow-select]'))return;
      const row=feature.backupLibraries.data?.groups[0].rows.find(row=>modules.backupWorkflows.flowKey(row)===input.dataset.flowSelect);if(!row)return;
      if(input.checked&&feature.backupLibraries.selection.size>=32){input.checked=false;dom.inlineError(dom.$('#library-backup-error'),'一次最多选择32份，请分批导出；现有选择仍保留。');return;}
      if(input.checked)feature.backupLibraries.selection.set(modules.backupWorkflows.flowKey(row),{slot:row.slot,id:row.id});else feature.backupLibraries.selection.delete(modules.backupWorkflows.flowKey(row));
      invalidateLibraryPreview();updateLibrarySelection();
    });
    dom.$('#library-backup-export-preview').addEventListener('click',()=>previewLibraryOperation('export-preview',{selected:[...feature.backupLibraries.selection.values()]}));
    dom.$('#library-backup-policy').addEventListener('input',invalidateLibraryPreview);
    dom.$('#library-backup-policy').addEventListener('submit',event=>{
      event.preventDefault();if(!dom.$('#library-backup-policy').reportValidity())return;
      const policy={};for(const [field,key] of [['keep','keep_per_slot'],['days','older_than_days'],['target','target_mib']]){
        const raw=dom.$('#library-backup-'+field).value;if(raw!=='')policy[key]=Number(raw);
      }previewLibraryOperation('retention-preview',{policy});
    });
    dom.$('#library-backup-confirm').addEventListener('change',()=>dom.$('#library-backup-execute').disabled=!feature.backupLibraries.preview||feature.backupLibraries.busy||!dom.$('#library-backup-confirm').checked);
    dom.$('#library-backup-execute').addEventListener('click',executeLibraryOperation);
    dom.$('#library-backup-cancel').addEventListener('click',invalidateLibraryPreview);
    renderLibraryReceipts();
  }

  async function loadBackupLibraries(){
    ensureBackupLibraries();const context=store.state?.backup_context;if(!context)return;
    if(context!==feature.backupLibraries.context)resetBackupLibraries(context,false);
    const request=++feature.backupLibraries.catalogRequest;
    dom.inlineError(dom.$('#library-backup-error'),'');
    try{
      const response=await env.fetch('/api/backup-libraries?'+new env.URLSearchParams({context})),result=await response.json();
      if(request!==feature.backupLibraries.catalogRequest||context!==store.state?.backup_context)return;
      if(!response.ok)throw new Error(result.error||'备份库暂不可读');if(result.context!==context)return;
      feature.backupLibraries.catalog=result;
      const quota=result.quota;dom.$('#library-backup-quota').textContent=`全部库活动 ZIP：${feature.librarySize(quota.bytes)} / ${feature.librarySize(quota.limit)}。${quota.unclassified_bytes?`另有未归类活动 ZIP ${feature.librarySize(quota.unclassified_bytes)}。`:''}${quota.error||''}${result.discovery_errors.map(row=>row.error).join('；')}`;
      dom.$('#library-backup-picker').innerHTML=result.libraries.map(row=>`<option value="${row.id}">${escapeHTML(libraryLabel(row))}</option>`).join('');
      const selected=result.libraries.some(row=>row.id===feature.backupLibraries.selected)?feature.backupLibraries.selected:result.current_library_id||result.libraries[0]?.id||'';
      dom.$('#library-backup-picker').value=selected;await loadBackupLibrary(selected);
    }catch(error){if(context===store.state?.backup_context&&request===feature.backupLibraries.catalogRequest)dom.inlineError(dom.$('#library-backup-error'),error.message);}
  }

  function libraryLabel(row){
    const last=row.latest;return `${row.current?'当前连接库':'旧备份库'} · ${last?`${modules.backups.classNames[last.class]||last.class} / 槽位${last.slot} / 第${last.depth}层`:'暂无可读摘要'} · ${row.record_count??'未知'}份 · ${row.id}`;
  }

  async function loadBackupLibrary(identity){
    feature.backupLibraries.selected=identity;feature.backupLibraries.data=null;feature.backupLibraries.selection.clear();feature.backupLibraries.limit=feature.backupLibraries.retainedLimit=20;
    dom.$('#library-backup-query').value='';invalidateLibraryPreview();dom.$('#library-backup-content').replaceChildren();dom.$('#library-backup-actions').hidden=true;
    const row=feature.backupLibraries.catalog?.libraries.find(row=>row.id===identity);dom.$('#library-backup-folders').replaceChildren();
    if(!row){dom.$('#library-backup-summary').textContent='暂无备份库。';return;}
    dom.$('#library-backup-summary').textContent=`库编号：${identity}。${row.current?`当前连接目录：${row.source}`:'旧版未登记来源目录；请按库编号、角色、槽位及保存时间核对。'} 活动内容 ${feature.librarySize(row.groups.active.bytes)}，移出保留 ${feature.librarySize(row.groups.retained.bytes)}，损坏隔离 ${feature.librarySize(row.groups.quarantine.bytes)}。${row.errors.map(error=>error.error).join('；')}`;
    for(const [kind,name] of [['active','活动库'],['retained','移出保留'],['quarantine','隔离原件']]){
      const button=env.document.createElement('button');button.type='button';button.className='quiet';button.textContent='打开'+name+'目录';button.title=row.groups[kind].directory;
      button.addEventListener('click',()=>runLibraryOperation(ticket=>libraryJSON('open-folder',{kind},ticket)));dom.$('#library-backup-folders').append(button);
    }
    const ticket=libraryTicket(),request=++feature.backupLibraries.detailRequest;dom.inlineError(dom.$('#library-backup-error'),'');
    try{
      const response=await env.fetch('/api/backup-libraries?'+new env.URLSearchParams({context:ticket.context,id:identity})),result=await response.json();
      if(!libraryCurrent(ticket)||request!==feature.backupLibraries.detailRequest)return;
      if(!response.ok)throw new Error(result.error||'所选库记录暂不可读');if(result.context!==ticket.context||result.library_id!==identity)return;
      feature.backupLibraries.data=result;dom.$('#library-backup-actions').hidden=false;renderBackupLibrary();
    }catch(error){if(libraryCurrent(ticket)&&request===feature.backupLibraries.detailRequest)dom.inlineError(dom.$('#library-backup-error'),error.message+'。原件仍保留，可打开所选库目录核对。');}
  }

  function updateLibrarySelection(){
    dom.$('#library-backup-selection').textContent=`已选${feature.backupLibraries.selection.size}份导出；筛选不会更改选择。每批最多32份、64 MiB。`;
  }

  function renderBackupLibrary(){
    const data=feature.backupLibraries.data;if(!data)return;
    const query=dom.$('#library-backup-query').value.trim().toLocaleLowerCase(),rows=data.groups[0].rows;
    const filtered=rows.filter(row=>[row.label,row.id,'槽位'+row.slot].join(' ').toLocaleLowerCase().includes(query)),shown=filtered.slice(0,feature.backupLibraries.limit);
    dom.$('#library-backup-content').innerHTML=`<p>显示 ${shown.length} / ${filtered.length} 项匹配记录（库内共${rows.length}项）；导出前会完整校验。</p>`+modules.backupWorkflows.flowTable(shown,{select:'export',reason:true});
    for(const input of dom.$$('#library-backup-content [data-flow-select]'))input.checked=feature.backupLibraries.selection.has(input.dataset.flowSelect);
    dom.$('#library-backup-more').hidden=shown.length>=filtered.length;updateLibrarySelection();
    const retained=data.groups.find(group=>group.kind==='retained').rows;
    dom.$('#library-backup-retained').innerHTML=`<p>显示 ${Math.min(retained.length,feature.backupLibraries.retainedLimit)} / ${retained.length} 份完整保留副本。</p>`;
    for(const row of retained.slice(0,feature.backupLibraries.retainedLimit)){
      const article=env.document.createElement('div');article.className='retained-row';const text=env.document.createElement('span');
      text.textContent=`${row.label||'未命名副本'} · 槽位${row.slot??'未确认'} · ${dom.fmtTime(row.time)} · ${feature.librarySize(row.bytes)} · ${row.file}${row.metadata_error?' · '+row.metadata_error:''}`;
      const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='核对并重新加入此库';
      button.addEventListener('click',()=>previewLibraryOperation('rejoin-preview',{file:row.file}));article.append(text,button);dom.$('#library-backup-retained').append(article);
    }dom.$('#library-backup-retained-more').hidden=retained.length<=feature.backupLibraries.retainedLimit;
  }

  async function libraryJSON(action,payload,ticket){
    const response=await env.fetch('/api/backup-libraries',{method:'POST',headers:{'Content-Type':'application/json','X-Companion-Token':api.token},body:JSON.stringify({...payload,action,context:ticket.context,library_id:ticket.library_id})});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'操作未完成，请重新读取所选库核对');return result;
  }

  async function runLibraryOperation(work){
    if(feature.backupLibraries.busy)return;const ticket=libraryTicket();if(!libraryCurrent(ticket))return;
    feature.backupLibraries.busy=true;dom.$('#library-backup-execute').disabled=true;dom.inlineError(dom.$('#library-backup-error'),'');
    try{await work(ticket);}catch(error){if(libraryCurrent(ticket))dom.inlineError(dom.$('#library-backup-error'),error.message);else dom.toast(error.message,true);}
    finally{feature.backupLibraries.busy=false;dom.$('#library-backup-execute').disabled=!feature.backupLibraries.preview||!dom.$('#library-backup-confirm').checked;}
  }

  async function previewLibraryOperation(action,payload){
    if(feature.backupLibraries.busy)return;invalidateLibraryPreview();
    await runLibraryOperation(async ticket=>{
      const result=await libraryJSON(action,payload,ticket);if(!libraryCurrent(ticket)||result.context!==ticket.context||result.library_id!==ticket.library_id)return;
      feature.backupLibraries.preview={action,payload,result,ticket};dom.$('#library-backup-review').hidden=false;
      const titles={'export-preview':'核对要导出的记录','retention-preview':'核对要移入保留目录的记录','rejoin-preview':'核对要重新加入的副本'};
      dom.$('#library-backup-review-title').textContent=titles[action];
      dom.$('#library-backup-review-summary').textContent=`所选库：${ticket.library_id}。${action==='retention-preview'?`候选${result.candidates.length}份，保持${result.kept.length}份；所选库活动内容由${feature.librarySize(result.current_bytes)}变为${feature.librarySize(result.remaining_active_bytes)}。`:action==='export-preview'?`${result.count}份，${feature.librarySize(result.bytes)}。`:''}${result.note||result.message||''}`;
      dom.$('#library-backup-review-rows').innerHTML=action==='retention-preview'?'<h4>将移入保留目录</h4>'+modules.backupWorkflows.flowTable(result.candidates,{reason:true})+'<h4>继续保持</h4>'+modules.backupWorkflows.flowTable(result.kept,{reason:true}):action==='export-preview'?modules.backupWorkflows.flowTable(result.rows):modules.backups.backupSummary(result.summary);
      dom.$('#library-backup-execute').textContent=action==='retention-preview'?'确认移入保留目录':action==='export-preview'?'确认生成导出 ZIP':'确认重新加入此库';
    });
  }

  function recordLibraryReceipt(preview,result){
    const submitted=preview.result.candidates||preview.result.rows||[preview.result],names=new Map(submitted.map(row=>[modules.backupWorkflows.flowKey(row),row]));
    const checked={...result,results:(result.results||[]).map(row=>({...names.get(modules.backupWorkflows.flowKey(row)),...row}))};
    feature.backupLibraries.receipts.push(modules.backupWorkflows.freezeBackupReceipt(JSON.parse(JSON.stringify({finished:new env.Date().toISOString(),library_id:preview.ticket.library_id,context:preview.ticket.context,
      action:preview.action,submitted:preview.payload,changed:!libraryCurrent(preview.ticket),result:checked}))));renderLibraryReceipts();
  }

  function renderLibraryReceipts(){
    const holder=dom.$('#library-backup-receipts');if(!holder)return;holder.innerHTML='<h3>备份库操作回执</h3>';
    if(!feature.backupLibraries.receipts.length){holder.insertAdjacentHTML('beforeend','<p class="muted">已提交的实际结果会保留在这里，切换所选库或连接不会隐藏回执。</p>');return;}
    for(const receipt of [...feature.backupLibraries.receipts].reverse()){
      const section=env.document.createElement('details');section.open=true;const title=env.document.createElement('summary');title.textContent=`${receipt.finished} · 库 ${receipt.library_id}`;
      const info=env.document.createElement('p');info.textContent=(receipt.result.message||'操作完成')+(receipt.changed?' 提交后选择或连接已变化；此回执仍属于上述库。':'');
      const rows=env.document.createElement('div');rows.innerHTML=modules.backupWorkflows.flowTable(receipt.result.results||[],{result:true,successText:'已移入保留目录'});section.append(title,info,rows);holder.append(section);
    }
  }

  async function executeLibraryOperation(){
    const preview=feature.backupLibraries.preview;if(!preview||!libraryCurrent(preview.ticket)||!dom.$('#library-backup-confirm').checked)return;
    await runLibraryOperation(async ticket=>{
      const action={'export-preview':'batch-export','retention-preview':'archive-retention','rejoin-preview':'rejoin'}[preview.action];
      const payload={...preview.payload,expected:preview.result.expected,confirmed:true};let result;
      if(action==='batch-export'){
        const response=await env.fetch('/api/backup-libraries',{method:'POST',headers:{'Content-Type':'application/json','X-Companion-Token':api.token},body:JSON.stringify({...payload,action,context:ticket.context,library_id:ticket.library_id})});
        if(!response.ok)throw new Error((await response.json()).error||'导出未完成');
        const url=env.URL.createObjectURL(await response.blob()),link=env.document.createElement('a');link.href=url;link.download=`灯火-备份库${ticket.library_id.slice(0,12)}.zip`;link.click();env.setTimeout(()=>env.URL.revokeObjectURL(url),1000);
        result={count:preview.result.count,message:`已生成${preview.result.count}份记录的索引 ZIP；请核对浏览器下载结果，原件仍保留。`};
      }else result=await libraryJSON(action,payload,ticket);
      recordLibraryReceipt(preview,result);
      if(libraryCurrent(ticket)){
        invalidateLibraryPreview();feature.backupLibraries.selection.clear();await loadBackupLibraries();
        if(store.view==='backups')await modules.backups.loadBackups();
      }
    });
  }

  function initBackupLibraries() {
    ensureBackupLibraries();
  }

  return Object.assign(feature, {
    libraryTicket, invalidateLibraryPreview, resetBackupLibraries, loadBackupLibrary,
    previewLibraryOperation, executeLibraryOperation, initBackupLibraries,
  });
}
