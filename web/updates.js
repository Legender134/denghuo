export function createUpdates(modules) {
  const { dom, api, store } = modules;
  const feature = {
    updateRequest: false,
  };

  function renderUpdate(){
    const update=store.state?.update||{},status=update.state||'idle';
    const busy=feature.updateRequest||['checking','downloading','verifying','installing'].includes(status);
    const available=['available','ready'].includes(status);
    const downloaded=['ready','verifying','installing'].includes(status);
    const downloading=status==='downloading',progress=Number.isFinite(update.progress)?Math.min(100,Math.max(0,update.progress)):null;
    dom.$('#update-entry').textContent=available?`更新 ${update.latest_version}`:'检查更新';
    dom.$('#update-entry').classList.toggle('update-available',available);
    dom.$('#update-entry').disabled=!store.state||busy;
    const source= status==='ready'&&!update.can_install?' · 源码运行，请使用正式安装版更新':'';
    const message=store.state?`灯火 ${update.current_version||''} · ${update.message||'启动时检查更新'}${downloading&&progress!==null?` ${progress}%`:''}${source}`:'服务未连接，更新状态待核对';
    if(dom.$('#update-status').textContent!==message)dom.$('#update-status').textContent=message;
    const knownRelease=available||downloading||downloaded;
    dom.$('#update-version').textContent=knownRelease?`新版 ${update.latest_version||''}`:status==='current'?'已是最新版本':status==='checking'?'正在检查…':status==='error'?'检查更新状态':'等待检查';
    dom.$('#update-transfer-state').textContent=downloaded?'已下载':downloading?(progress===null?'下载中…':`${progress}%`):'等待下载';
    const meter=dom.$('#update-progress');
    meter.hidden=!downloading;
    if(progress===null)meter.removeAttribute('value');else meter.value=progress;
    dom.$('#update-hash-state').textContent=status==='verifying'?'正在复核安装包…':downloaded?'✓ 完整性已校验':'等待安装包';
    dom.$('#update-exit-state').textContent=status==='installing'?'正在处理退出与草稿':status==='ready'&&!update.can_install?'仅正式安装版可用':'安装前核对草稿';
    const stage={checking:0,current:0,available:1,downloading:1,verifying:2,ready:3,installing:3}[status];
    ['discovery','transfer','verification','exit'].forEach((step,index)=>{
      const item=dom.$('#update-'+step);
      item.dataset.state=index<stage?'done':index===stage?'current':'waiting';
      if(index===stage)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');
    });
    dom.$('#update-notes').textContent=update.notes||'';
    dom.$('#update-notes-details').hidden=!update.notes;
    dom.$('#update-check').disabled=!store.state||busy;
    dom.$('#update-download').hidden=status!=='available';
    dom.$('#update-install').hidden=status!=='ready'||!update.can_install;
    dom.$('#update-cancel').hidden=status!=='downloading';
    dom.$('#update-cancel').disabled=!store.state||feature.updateRequest;
    dom.$('#update-download').disabled=dom.$('#update-install').disabled=!store.state||busy;
  }

  async function updateAction(action){
    if(feature.updateRequest)return;
    const owner=store.state?.started;
    feature.updateRequest=true;renderUpdate();
    try{
      if(action==='install'){
        const captured=modules.workspace.currentWebDraft();
        const reported=await api.post('/api/session-exit',{action:'report',surface_id:modules.workspace.webSurfaceId,kind:'web',label:'完整网页面板',revision:captured.revision,dirty:captured.dirty,draft:captured.draft});
        const own=reported.exit?.participants?.find(row=>row.surface_id===modules.workspace.webSurfaceId);
        if(!own||own.revision!==captured.revision||own.dirty!==captured.dirty||!own.has_reported_draft||modules.workspace.currentWebDraft().revision!==captured.revision)throw new Error('输入发生变化，请核对后再安装');
      }
      if(!store.state||store.state.started!==owner)return;
      const result=await api.post('/api/update',{action,surface_id:modules.workspace.webSurfaceId});
      if(!store.state||store.state.started!==owner)return;
      store.state.update=result.update;
      dom.inlineError(dom.$('#update-error'),'');
    }catch(error){dom.inlineError(dom.$('#update-error'),error.message);}
    finally{feature.updateRequest=false;renderUpdate();}
  }

  function initUpdates() {
    dom.$('#update-entry').addEventListener('click',()=>{modules.app.navigate('help');if(!['available','ready'].includes(store.state?.update?.state))void updateAction('check');dom.$('#update-section').scrollIntoView({block:'nearest'});});
    for(const action of ['check','download','install','cancel'])dom.$('#update-'+action).addEventListener('click',()=>void updateAction(action));
  }

  return Object.assign(feature, {
    renderUpdate, updateAction, initUpdates,
  });
}
