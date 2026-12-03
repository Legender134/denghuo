export function createUpdates(modules) {
  const { dom, api, store } = modules;
  const feature = {
    updateRequest: false,
  };

  function renderUpdate(){
    const update=store.state?.update||{},status=update.state||'idle';
    const busy=feature.updateRequest||['checking','downloading','verifying','installing'].includes(status);
    const available=['available','ready'].includes(status);
    dom.$('#update-entry').textContent=available?`更新 ${update.latest_version}`:'检查更新';
    dom.$('#update-entry').classList.toggle('update-available',available);
    dom.$('#update-entry').disabled=!store.state||busy;
    dom.$('#update-status').textContent=`灯火 ${update.current_version||''} · ${update.message||'启动时检查更新'}${status==='downloading'?` ${update.progress}%`:''}`;
    dom.$('#update-notes').textContent=update.notes||'';
    dom.$('#update-notes-details').hidden=!update.notes;
    dom.$('#update-check').disabled=!store.state||busy;
    dom.$('#update-download').hidden=status!=='available';
    dom.$('#update-install').hidden=status!=='ready'||!update.can_install;
    dom.$('#update-cancel').hidden=status!=='downloading';
    dom.$('#update-cancel').disabled=!store.state||feature.updateRequest;
    dom.$('#update-download').disabled=dom.$('#update-install').disabled=!store.state||busy;
    if(status==='ready'&&!update.can_install)dom.$('#update-status').textContent+=' · 源码运行，请使用正式安装版更新';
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
