export function checkedBackupDestinationDraft(draft){
  if(!draft||typeof draft!=='object'||Array.isArray(draft)||Object.keys(draft).some(key=>!['backup_root','start_new'].includes(key))||typeof draft.backup_root!=='string'||draft.backup_root.length>1000||('start_new' in draft&&typeof draft.start_new!=='boolean'))throw new Error('备份位置草稿格式不正确；原副本仍保留。');
  return {backup_root:draft.backup_root,start_new:draft.start_new===true};
}

export function createBackupDestination(modules) {
  const { dom, api } = modules;
  const feature = {
    backupDestinationState: null,
    backupDestinationBaseline: null,
    backupDestinationGeneration: 0,
    backupDestinationRequest: 0,
    backupDestinationLoading: false,
    backupDestinationBusy: false,
    backupDestinationPreview: null,
    backupDestinationRecovery: null,
  };

  function backupDestinationDirty(){return dom.$('#backup-destination-start-new').checked||(feature.backupDestinationBaseline===null?!!dom.$('#backup-destination-root').value:dom.$('#backup-destination-root').value!==feature.backupDestinationBaseline);}

  function captureBackupDestinationDraft(){return backupDestinationDirty()?{backup_root:dom.$('#backup-destination-root').value,start_new:dom.$('#backup-destination-start-new').checked}:null;}

  function restoreBackupDestinationDraft(draft){
    const raw=checkedBackupDestinationDraft(draft);feature.backupDestinationGeneration++;feature.backupDestinationPreview=null;
    dom.$('#backup-destination-root').value=raw.backup_root;dom.$('#backup-destination-start-new').checked=raw.start_new;dom.$('#backup-destination-preview').hidden=true;
    dom.$('#backup-destination-confirm').checked=false;dom.$('#backup-destination-message').textContent='已找回备份位置草稿，尚未复制历史或切换位置。请核对后预览。';renderBackupDestinationControls();
  }

  function renderBackupDestinationControls(){
    dom.$('#backup-destination-submit').disabled=feature.backupDestinationBusy||!feature.backupDestinationState;
    dom.$('#backup-destination-reload').disabled=feature.backupDestinationBusy;
    dom.$('#backup-destination-apply').disabled=feature.backupDestinationBusy||!feature.backupDestinationPreview||!dom.$('#backup-destination-confirm').checked;
    const recoveryConfirmed=dom.$('#backup-destination-recovery-confirm').checked;
    dom.$('#backup-destination-recovery-refresh').disabled=feature.backupDestinationBusy;
    dom.$('#backup-destination-recovery-continue').disabled=feature.backupDestinationBusy||!feature.backupDestinationRecovery||!feature.backupDestinationRecovery.can_continue||!recoveryConfirmed;
    dom.$('#backup-destination-recovery-cancel').disabled=feature.backupDestinationBusy||!feature.backupDestinationRecovery||!recoveryConfirmed;
  }

  async function loadBackupDestination(force=false){
    if(feature.backupDestinationLoading||feature.backupDestinationBusy)return;feature.backupDestinationLoading=true;
    const request=++feature.backupDestinationRequest,generation=feature.backupDestinationGeneration;
    try{const result=await api.getJSON('/api/backup-destination');if(request!==feature.backupDestinationRequest)return;
      const edited=backupDestinationDirty();
      if(force&&generation!==feature.backupDestinationGeneration)throw new Error('读取期间有新编辑，备份位置草稿仍保留。');
      if(force||!edited){feature.backupDestinationState=result;feature.backupDestinationBaseline=result.backup_root;dom.$('#backup-destination-root').value=result.backup_root;
        if(force){feature.backupDestinationGeneration++;feature.backupDestinationPreview=null;dom.$('#backup-destination-preview').hidden=true;dom.$('#backup-destination-confirm').checked=false;dom.$('#backup-destination-start-new').checked=false;}}
      else if(feature.backupDestinationState&&result.backup_root!==feature.backupDestinationState.backup_root){
        dom.$('#backup-destination-message').textContent='备份位置已被其他窗口修改；本地草稿保留。请重新读取已保存位置，再决定是否切换。';
      }
      if(!feature.backupDestinationState)feature.backupDestinationState=result;
      feature.backupDestinationRecovery=result.recovery||null;dom.$('#backup-destination-recovery').hidden=!feature.backupDestinationRecovery&&!result.recovery_error;
      dom.$('#backup-destination-recovery-confirm').checked=false;
      dom.$('#backup-destination-recovery-summary').textContent=feature.backupDestinationRecovery?`${feature.backupDestinationRecovery.message}\n原位置：${feature.backupDestinationRecovery.source_directory}\n目标位置：${feature.backupDestinationRecovery.target_directory}\n目标原历史保留于：${feature.backupDestinationRecovery.preserved_target_directory}\n原历史 ${feature.backupDestinationRecovery.target_original_bytes} 字节。\n${feature.backupDestinationRecovery.continue_reason||'继续会发布已校验的合并副本；取消会重新显示目标原历史，所有副本均保留。'}`:result.recovery_error||'';
      dom.$('#backup-destination-current').textContent='当前备份目录：'+result.directory;
      dom.$('#backup-destination-health').textContent=result.available?'此位置可用；自动备份仍按当前开关运行。':'此位置不可用：'+(result.error||'请重新连接原磁盘或明确切换位置。');
      if(force)dom.inlineError(dom.$('#backup-destination-error'),'');
    }catch(error){if(request===feature.backupDestinationRequest)dom.inlineError(dom.$('#backup-destination-error'),error.message);}
    finally{if(request===feature.backupDestinationRequest){feature.backupDestinationLoading=false;renderBackupDestinationControls();}}
  }

  function backupDestinationEdited(){
    feature.backupDestinationGeneration++;feature.backupDestinationPreview=null;dom.$('#backup-destination-preview').hidden=true;dom.$('#backup-destination-confirm').checked=false;
    dom.$('#backup-destination-message').textContent=backupDestinationDirty()?'位置草稿尚未应用，原位置仍在使用。':'正在使用已保存的位置。';renderBackupDestinationControls();
  }

  async function recoverBackupDestination(direction){
    if(feature.backupDestinationBusy||!feature.backupDestinationRecovery||!dom.$('#backup-destination-recovery-confirm').checked||direction==='continue'&&!feature.backupDestinationRecovery.can_continue)return;
    const recovery=feature.backupDestinationRecovery,generation=feature.backupDestinationGeneration,edited=backupDestinationDirty();
    feature.backupDestinationBusy=true;modules.app.settingsWriteGeneration++;feature.backupDestinationRequest++;feature.backupDestinationLoading=false;renderBackupDestinationControls();
    try{
      const result=await api.post('/api/backup-destination',{action:'recover',direction,expected:recovery.expected,confirmed:true,
        expected_settings_revision:recovery.settings_revision,context:recovery.context});
      feature.backupDestinationBaseline=result.settings.backup_root;
      feature.backupDestinationState={backup_root:result.settings.backup_root,directory:result.directory,settings_revision:result.settings_revision,context:result.context};
      feature.backupDestinationRecovery=null;dom.$('#backup-destination-recovery').hidden=true;dom.$('#backup-destination-recovery-confirm').checked=false;
      feature.backupDestinationPreview=null;dom.$('#backup-destination-preview').hidden=true;dom.$('#backup-destination-confirm').checked=false;
      if(!edited&&generation===feature.backupDestinationGeneration){dom.$('#backup-destination-root').value=result.settings.backup_root;dom.$('#backup-destination-start-new').checked=false;}
      dom.$('#backup-destination-current').textContent='当前备份目录：'+result.directory;
      dom.$('#backup-destination-health').textContent=result.available?'恢复完成，当前位置可用。':'恢复完成，当前位置暂不可用：'+result.error;
      dom.$('#backup-destination-message').textContent=result.message+(backupDestinationDirty()?' 新的位置编辑仍是未应用草稿。':'');
      dom.inlineError(dom.$('#backup-destination-error'),'');await modules.app.poll();
    }catch(error){dom.inlineError(dom.$('#backup-destination-error'),error.message);}
    finally{feature.backupDestinationBusy=false;renderBackupDestinationControls();}
  }

  function initBackupDestination() {
    dom.$('#backup-destination-root').addEventListener('input',backupDestinationEdited);
    dom.$('#backup-destination-start-new').addEventListener('change',backupDestinationEdited);
    dom.$('#backup-destination-reload').addEventListener('click',()=>loadBackupDestination(true));
    dom.$('#backup-destination-confirm').addEventListener('change',renderBackupDestinationControls);
    dom.$('#backup-destination-form').addEventListener('submit',async event=>{
      event.preventDefault();if(feature.backupDestinationBusy||!feature.backupDestinationState)return;
      const generation=feature.backupDestinationGeneration,submitted=dom.$('#backup-destination-root').value,startNew=dom.$('#backup-destination-start-new').checked;
      feature.backupDestinationBusy=true;feature.backupDestinationPreview=null;dom.$('#backup-destination-preview').hidden=true;renderBackupDestinationControls();
      try{const result=await api.post('/api/backup-destination',{action:'preview',backup_root:submitted,start_new:startNew,
          expected_settings_revision:feature.backupDestinationState.settings_revision,context:feature.backupDestinationState.context});
        if(generation!==feature.backupDestinationGeneration)return;
        feature.backupDestinationPreview={...result,backup_root:result.backup_root??submitted,start_new:result.start_new??startNew};dom.$('#backup-destination-confirm').checked=false;
        dom.$('#backup-destination-confirm-text').textContent=result.retention_recovery?'我已核对原件位置，确认先恢复中断整理，当前位置保持；之后重新预览复制':result.start_new?'我已知晓旧历史本次无法复制，确认保留旧历史并在新位置继续备份':'我已核对位置，确认复制历史并切换后续备份';
        dom.$('#backup-destination-apply').textContent=result.retention_recovery?'先恢复中断整理，保持当前位置':result.start_new?'保留离线旧历史，在新位置继续':'保留原件，复制并切换';
        dom.$('#backup-destination-summary').textContent=result.retention_recovery?`${result.message}\n${result.retention_recovery.map(row=>`${row.directory}\n原 ZIP：${row.from}\n退回：${row.to} · ${row.bytes} 字节`).join('\n')}`:result.start_new?`原备份位置暂不可用：${result.source_directory}\n新位置：${result.target_directory}\n旧历史本次未读取、未复制；旧目的地和原件仍保留。\n${result.message}`:`从 ${result.source_directory}\n复制到 ${result.target_directory}\n${result.file_count} 个文件，共 ${result.bytes} 字节；${result.library_count} 个存档库，${result.verified_archives} 份已校验备份。\n${result.message||'保留原件；确认后才复制历史并切换后续备份。'}`;
        dom.$('#backup-destination-preview').hidden=false;dom.inlineError(dom.$('#backup-destination-error'),'');
      }catch(error){dom.inlineError(dom.$('#backup-destination-error'),error.message);}
      finally{feature.backupDestinationBusy=false;renderBackupDestinationControls();}
    });
    dom.$('#backup-destination-recovery-confirm').addEventListener('change',renderBackupDestinationControls);
    dom.$('#backup-destination-recovery-refresh').addEventListener('click',()=>loadBackupDestination());
    dom.$('#backup-destination-recovery-continue').addEventListener('click',()=>recoverBackupDestination('continue'));
    dom.$('#backup-destination-recovery-cancel').addEventListener('click',()=>recoverBackupDestination('cancel'));
    dom.$('#backup-destination-apply').addEventListener('click',async()=>{
      if(feature.backupDestinationBusy||!feature.backupDestinationPreview||!dom.$('#backup-destination-confirm').checked)return;
      const preview=feature.backupDestinationPreview,generation=feature.backupDestinationGeneration;
      feature.backupDestinationBusy=true;modules.app.settingsWriteGeneration++;feature.backupDestinationRequest++;feature.backupDestinationLoading=false;renderBackupDestinationControls();
      try{const result=await api.post('/api/backup-destination',{action:'apply',backup_root:preview.backup_root,start_new:preview.start_new,
          expected_settings_revision:preview.settings_revision,context:preview.context,expected:preview.expected,confirmed:true});
        feature.backupDestinationBaseline=result.settings.backup_root;
        feature.backupDestinationState={backup_root:result.settings.backup_root,directory:result.directory,
          settings_revision:result.settings_revision,context:result.context};
        if(generation===feature.backupDestinationGeneration){if(!result.retention_recovery){dom.$('#backup-destination-root').value=result.settings.backup_root;dom.$('#backup-destination-start-new').checked=false;}feature.backupDestinationPreview=null;
          dom.$('#backup-destination-preview').hidden=true;dom.$('#backup-destination-confirm').checked=false;}
        dom.$('#backup-destination-current').textContent='当前备份目录：'+result.directory;
        dom.$('#backup-destination-message').textContent=(result.message||'历史已复制，后续备份使用新位置；原件保留。')+(backupDestinationDirty()?' 新的位置修改仍是未应用草稿。':'');
        dom.inlineError(dom.$('#backup-destination-error'),result.failure_count?result.message:'');await modules.app.poll();
      }catch(error){dom.inlineError(dom.$('#backup-destination-error'),error.message);}
      finally{feature.backupDestinationBusy=false;renderBackupDestinationControls();}
    });
  }

  return Object.assign(feature, {
    backupDestinationDirty, captureBackupDestinationDraft, checkedBackupDestinationDraft,
    restoreBackupDestinationDraft, loadBackupDestination, initBackupDestination,
  });
}
