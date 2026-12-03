export function createMigration(modules) {
  const { env, dom, api } = modules;
  const feature = {
    migrationState: null,
    migrationExportPreview: null,
    migrationImportPreview: null,
    migrationFile: null,
    migrationExportSelection: new Set(),
    migrationImportSelection: new Set(),
    migrationDirty: false,
    migrationGeneration: 0,
    migrationBusy: false,
    migrationLoaded: false,
    migrationRestoredFile: '',
    migrationImportTouched: false,
    migrationLastResult: null,
    migrationExportDirty: false,
    migrationImportDirty: false,
    migrationReceipts: [],
    migrationReceiptFiles: new Map(),
    migrationReceiptSequence: 0,
    migrationRuntimeStatus: null,
    migrationGlobalVersion: 'unknown',
    migrationGlobalVersionConfirmed: false,
    migrationGlobalConfirmed: false,
    migrationGlobalChoices: new Map(),
    migrationGroups: {backup:'游戏进度备份',global:'独立全局游戏进度（默认不选）',plan:'命名方案',favorite:'收藏资料',draft:'已保存未完成草稿',preference:'可携偏好'},
  };

  function migrationDraftLabel(){return feature.migrationDirty;}

  function migrationDraftNotice(){dom.$('#migration-draft-status').textContent=feature.migrationDirty?'选择已保留 · 本次会话':'本次操作已完成';}

  function captureMigrationDraft(){
    if(!feature.migrationDirty)return null;
    return {format:1,export_selected:[...feature.migrationExportSelection],import_selected:[...feature.migrationImportSelection],file_name:feature.migrationFile?.name||feature.migrationRestoredFile,needs_reselect:true,export_dirty:feature.migrationExportDirty,import_dirty:feature.migrationImportDirty};
  }

  async function prepareMigrationDraft(raw,checkRecovery=()=>{}){
    if(raw?.format!==1||!Array.isArray(raw.export_selected)||!Array.isArray(raw.import_selected)||typeof raw.file_name!=='string'||raw.file_name.length>300||[...raw.export_selected,...raw.import_selected].some(v=>typeof v!=='string'||v.length>400)||raw.export_selected.length+raw.import_selected.length>600)throw new Error('搬机迁移草稿格式不正确');
    const status=await readMigrationStatus();checkRecovery();
    return ()=>{feature.migrationExportSelection=new Set(raw.export_selected);feature.migrationImportSelection=new Set(raw.import_selected);feature.migrationImportTouched=true;feature.migrationRestoredFile=raw.file_name;feature.migrationFile=null;feature.migrationExportPreview=feature.migrationImportPreview=null;feature.migrationExportDirty=raw.export_dirty!==false;feature.migrationImportDirty=raw.import_dirty!==false;feature.migrationDirty=feature.migrationExportDirty||feature.migrationImportDirty;feature.migrationGeneration++;
    feature.migrationGlobalVersion='unknown';feature.migrationGlobalVersionConfirmed=false;feature.migrationGlobalConfirmed=false;feature.migrationGlobalChoices.clear();dom.$('#migration-confirm').checked=false;dom.$('#migration-import-panel').hidden=true;
    renderMigrationStatus(status,feature.migrationGeneration);dom.$('#migration-import-info').textContent=`已找回选择草稿。${raw.file_name?'请重新选择原迁移包「'+raw.file_name+'」':'请重新选择迁移包'}，再预览本机目标。全局来源版本与逐文件保留/替换方式须重新选择，全部确认已清除。草稿不包含大文件字节，也不能沿用旧确认。`;};
  }

  async function restoreMigrationDraft(raw,checkRecovery=()=>{}){
    const apply=await prepareMigrationDraft(raw,checkRecovery);checkRecovery();apply();modules.app.navigate('migration');
  }

  function migrationEdited(type){
    if(type==='export')dom.$('#migration-export-records').replaceChildren();if(type==='export')feature.migrationExportDirty=true;else feature.migrationImportDirty=true;feature.migrationDirty=feature.migrationExportDirty||feature.migrationImportDirty;feature.migrationGeneration++;if(type==='export'){feature.migrationExportPreview=null;dom.$('#migration-export-download').disabled=true;}feature.migrationGlobalConfirmed=false;const globalConfirm=dom.$('#migration-global-confirm');if(globalConfirm)globalConfirm.checked=false;dom.$('#migration-confirm').checked=false;migrationDraftNotice();}

  function migrationGlobalExportPayload(){return {global_version:feature.migrationGlobalVersion,global_version_confirmed:feature.migrationGlobalVersionConfirmed};}

  function migrationGlobalImportPayload(selected){const keys=selected.filter(key=>key.startsWith('global:'));return {global_confirmed:feature.migrationGlobalConfirmed,global_choices:Object.fromEntries(keys.map(key=>[key,feature.migrationGlobalChoices.get(key)||'']))};}

  function migrationError(error){dom.inlineError(dom.$('#migration-error'),error?.message||String(error));dom.$('#migration-error').tabIndex=-1;dom.$('#migration-error').focus();}

  function migrationPreferenceView(row){
    if(row.group!=='preference')return null;
    let value;try{value=JSON.parse(row.detail);}catch{return null;}
    const key=row.key.slice('preference:'.length),importing=value&&typeof value==='object'&&Object.hasOwn(value,'当前')&&Object.hasOwn(value,'导入');
    const format=value=>{
      if(typeof value==='boolean')return value?'已开启':'已关闭';
      if(['font_scale','opacity'].includes(key)&&typeof value==='number')return `${Math.round(value*100)}%`;
      if(key==='notice_seconds')return `${value} 秒`;
      if(key==='bindings'&&value&&typeof value==='object')return `${Object.keys(value).length} 项快捷键`;
      return String(value??'未设置');
    };
    const current=importing?value['当前']:value,incoming=importing?value['导入']:null;
    const text=importing?`当前 ${format(current)} → 导入 ${format(incoming)}`:format(current);
    const bindings=key==='bindings'&&current&&typeof current==='object'?Object.keys({...current,...incoming}).map(action=>({
      label:modules.play.bindingLabels[action]||action,
      value:importing?`${current[action]||'未设置'} → ${incoming?.[action]||'未设置'}`:current[action]||'未设置'
    })):[];
    return {text,bindings};
  }

  function migrationDetailText(row,preference=migrationPreferenceView(row)){
    return preference?preference.text:String(row.detail||'').replace(/^(numeric|equipment|manual|alchemy|character)(?= ·|$)/,kind=>modules.workspace.planLabels[kind]||kind);
  }

  function appendMigrationBindings(target,preference){
    if(!preference?.bindings.length)return;
    const more=env.document.createElement('details'),summary=env.document.createElement('summary'),list=env.document.createElement('dl');summary.textContent='快捷键';list.className='migration-bindings';
    for(const binding of preference.bindings){const label=env.document.createElement('dt'),value=env.document.createElement('dd');label.textContent=binding.label;value.textContent=binding.value;list.append(label,value);}
    more.append(summary,list);target.append(more);
  }

  function migrationRows(target,rows,selection,interactive){
    target.replaceChildren();
    for(const [group,label] of Object.entries(feature.migrationGroups)){
      const own=rows.filter(row=>row.group===group);if(!own.length)continue;
      const section=env.document.createElement('fieldset'),legend=env.document.createElement('legend');legend.textContent=label;section.append(legend);
      const sharedTarget=group==='preference'&&own[0].target&&own.every(row=>row.target===own[0].target)?own[0].target:null;
      if(sharedTarget){const more=env.document.createElement('details'),summary=env.document.createElement('summary'),path=env.document.createElement('p');summary.textContent='本机保存位置';path.className='muted';path.textContent=sharedTarget;more.append(summary,path);section.append(more);}
      if(group==='global'){
        const note=env.document.createElement('p');note.textContent='只处理 badges.dat / rankings.dat。整份字节迁移，不合并成就或胜负统计，不随普通槽位回档。全选常规项目不会选择这些文件。';section.append(note);
        if(interactive==='export'){
          const label=env.document.createElement('label'),select=env.document.createElement('select');label.textContent='原机器实际游戏版本（须自行核对）：';
          for(const [value,text] of [['unknown','未知（可导出保留，但本版禁止导入）'],['4.0.2','4.0.2（由我核对声明）']]){const option=env.document.createElement('option');option.value=value;option.textContent=text;select.append(option);}select.value=feature.migrationGlobalVersion;label.append(select);section.append(label);
          const checkedLabel=env.document.createElement('label'),checked=env.document.createElement('input');checkedLabel.className='check-inline';checked.type='checkbox';checked.checked=feature.migrationGlobalVersionConfirmed;checkedLabel.append(checked,env.document.createTextNode('我已核对原机器游戏版本；文件与助手资料版本均不能证明它。'));section.append(checkedLabel);
          select.addEventListener('change',()=>{feature.migrationGlobalVersion=select.value;feature.migrationGlobalVersionConfirmed=false;checked.checked=false;migrationEdited('export');});checked.addEventListener('change',()=>{feature.migrationGlobalVersionConfirmed=checked.checked;migrationEdited('export');});
        }else{
          const checkedLabel=env.document.createElement('label'),checked=env.document.createElement('input');checkedLabel.className='check-inline';checked.id='migration-global-confirm';checked.type='checkbox';checked.checked=feature.migrationGlobalConfirmed;checkedLabel.append(checked,env.document.createTextNode('我已关闭游戏，核对来源声明版本与本机兼容性，确认按下方逐份选择写入全局进度；替换会覆盖整份文件，原件先保留。'));section.append(checkedLabel);
          checked.addEventListener('change',()=>{feature.migrationGlobalConfirmed=checked.checked;dom.$('#migration-confirm').checked=false;});
        }
      }
      for(const row of own){
        const preference=migrationPreferenceView(row),article=env.document.createElement('article');article.className='support-step'+(preference?' migration-preference':'');
        const line=env.document.createElement('label');line.className='check migration-choice';const input=env.document.createElement('input');input.type='checkbox';input.dataset.migrationChoice=interactive;input.dataset.key=row.key;input.dataset.migrationValid=String(row.valid);input.checked=selection.has(row.key);input.disabled=!row.valid&&!input.checked;const name=env.document.createElement('span');name.textContent=row.label;line.append(input,name);article.append(line);
        if(preference){const value=env.document.createElement('span');value.className='migration-value';value.textContent=preference.text;line.append(value);}
        if(!preference||row.error){const detail=env.document.createElement('p');detail.textContent=preference?row.error:migrationDetailText(row,preference)+(row.error?' · '+row.error:'');if(row.error)detail.className='rule-warning';article.append(detail);}
        appendMigrationBindings(article,preference);
        if(group==='backup'&&row.summary){const saved=env.document.createElement('p');saved.className='muted';saved.textContent=`游戏保存：${row.summary.saved?dom.fmtTime(row.summary.saved):'时间未知'} · 首次保留：${row.summary.time?dom.fmtTime(row.summary.time):'时间未知'}`;article.append(saved);}
        if(row.target&&!sharedTarget){const path=env.document.createElement('p');path.className='muted';path.textContent='本机目标：'+row.target;article.append(path);}
        if(group==='global'&&interactive==='import'){
          const label=env.document.createElement('label'),choice=env.document.createElement('select');label.textContent=row.target_exists?'目标已存在，冲突处理：':'目标不存在，处理方式：';
          for(const [value,text] of [['','请选择（尚未允许写入）'],['keep','保留本机目标，不写入'],['replace',row.target_exists?'替换整份目标（先保留原件）':'创建所选原文件']]){const option=env.document.createElement('option');option.value=value;option.textContent=text;choice.append(option);}choice.value=feature.migrationGlobalChoices.get(row.key)||'';choice.disabled=!row.valid;label.append(choice);article.append(label);choice.addEventListener('change',()=>{feature.migrationGlobalChoices.set(row.key,choice.value);migrationEdited('import');});
        }
        if(row.content||row.summary){const more=env.document.createElement('details'),summary=env.document.createElement('summary'),pre=env.document.createElement('pre');summary.textContent='预览具体内容与来源';pre.textContent=JSON.stringify(row.content||row.summary,null,2);more.append(summary,pre);article.append(more);}
        section.append(article);
      }target.append(section);
    }
    if(!rows.length)target.textContent='当前没有可迁移项目。';
  }

  async function readMigrationStatus(){
    const response=await env.fetch('/api/migration');const result=await response.json();
    if(!response.ok||!Array.isArray(result.rows))throw new Error(result.error||'迁移清单暂不可读');
    return result;
  }

  function renderMigrationStatus(result,generation){
      feature.migrationState=result;
      // A response may update evidence, but cannot replace edits made while it was pending.
      if(!feature.migrationLoaded&&!feature.migrationDirty&&generation===feature.migrationGeneration)feature.migrationExportSelection=new Set(result.rows.filter(row=>row.valid&&!['backup','global'].includes(row.group)).map(row=>row.key));
      feature.migrationLoaded=true;migrationRows(dom.$('#migration-export-list'),result.rows,feature.migrationExportSelection,'export');
      dom.$('#migration-local-target').textContent=`本机游戏存档连接：${result.save_root}。助手档案：${result.backup_target}。${result.note}`;
      dom.$('#migration-source-version').textContent=`灯火 ${result.application_version} · 资料 ${result.rules_version}`;
      dom.inlineError(dom.$('#migration-error'),[result.knowledge_error,result.preferences_error,result.global_error].filter(Boolean).join(' '));
      if(result.global_recovery?.pending)renderMigrationGlobalRecovery(dom.$('#migration-export-list'),result.global_recovery);
  }

  async function loadMigration(){
    const generation=feature.migrationGeneration;
    try{renderMigrationStatus(await readMigrationStatus(),generation);}catch(error){migrationError(error);}
  }

  function migrationSetBusy(busy){feature.migrationBusy=busy;for(const id of ['migration-reload','migration-export-preview','migration-export-download','migration-preview','migration-import'])dom.$('#'+id).disabled=busy||(id==='migration-export-download'&&!feature.migrationExportPreview);dom.$('#migration-pending').textContent=busy?'正在处理…':'';}

  async function migrationUpload(action,file,payload={}){
    if(!file)throw new Error('请重新选择原迁移 ZIP，再预览；选择草稿仍保留');
    if(!api.token)throw new Error('助手还未连接，原选择仍保留');
    if(file.size>64*1024*1024)throw new Error('迁移包需要小于64 MiB');
    if(action==='import')return api.post('/api/migration/import',payload);
    const response=await env.fetch('/api/migration/preview?stage=1',{method:'POST',headers:{'Content-Type':'application/zip','X-Companion-Token':api.token},body:file});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'迁移操作未完成');return result;
  }

  function renderMigrationGlobalRecovery(target,pending){
    const panel=env.document.createElement('fieldset'),legend=env.document.createElement('legend'),info=env.document.createElement('p'),button=env.document.createElement('button');legend.textContent='全局进度导入中断：原件仍保留';info.textContent=`备份原件目录：${pending.directory}。游戏根本事务暂存：${pending.temporary_directory||'尚未登记'}。${pending.effect}`;button.type='button';button.textContent='预览恢复导入前全局进度';panel.append(legend,info,button);target.append(panel);
    button.addEventListener('click',async()=>{if(feature.migrationBusy)return;migrationSetBusy(true);try{const preview=await api.post('/api/migration/global-recovery-preview',{});if(!preview.pending){await feature.loadMigration();return;}info.textContent=`${preview.files.join('、')} · ${preview.effect} 备份原件目录：${preview.directory}。游戏根本事务暂存：${preview.temporary_directory||'尚未登记'}。已知暂存：${JSON.stringify(preview.temporaries||[])}`;button.disabled=true;
      const label=env.document.createElement('label'),confirm=env.document.createElement('input'),apply=env.document.createElement('button');label.className='check-inline';confirm.type='checkbox';label.append(confirm,env.document.createTextNode('我已关闭游戏，确认恢复这些全局文件的导入前原件；全部副本继续保留。'));apply.type='button';apply.textContent='确认恢复全局原件';apply.disabled=true;panel.append(label,apply);confirm.addEventListener('change',()=>apply.disabled=!confirm.checked);
      apply.addEventListener('click',async()=>{if(feature.migrationBusy||!confirm.checked)return;migrationSetBusy(true);try{const result=await api.post('/api/migration/global-recovery',{expected:preview.expected,confirmed:true});info.textContent=result.message+' · 备份原件：'+result.directory+' · 游戏根本事务暂存：'+(result.temporary_directory||'尚未登记');confirm.checked=false;apply.disabled=true;await feature.loadMigration();}catch(error){confirm.checked=false;apply.disabled=true;migrationError(error);}finally{migrationSetBusy(false);}});
    }catch(error){migrationError(error);}finally{migrationSetBusy(false);}});
  }

  function renderMigrationImport(result){
    migrationRows(dom.$('#migration-import-list'),result.rows,feature.migrationImportSelection,'import');
    dom.$('#migration-import-info').textContent=`来源 ${result.source.application_version} / ${result.source.rules_version} → 本机 ${result.current_application_version} / ${result.current_rules_version}。${result.version_difference?'版本不同：旧方案按来源保存，重开前核对本版可用条件。':'版本一致。'} 槽位备份仅入助手档案，游戏回档另行确认。${result.config_error?' '+result.config_error:''}`;
    dom.$('#migration-import-target').textContent=`本机游戏存档：${result.save_root}。${result.note}`;
    dom.$('#migration-import-panel').hidden=false;
  }

  function freezeMigrationReceipt(value){if(value&&typeof value==='object'){for(const child of Object.values(value))freezeMigrationReceipt(child);Object.freeze(value);}return value;}

  function recordMigrationReceipt(result,submission,file){
    const labelled={...result,results:result.results.map(row=>({...row,label:row.label||submission.rows.find(item=>item.key===row.key)?.label||feature.migrationGroups[row.key.split(':',1)[0]]||'所选项目'}))};
    const receipt=freezeMigrationReceipt(JSON.parse(JSON.stringify({id:++feature.migrationReceiptSequence,finished:new env.Date().toISOString(),submission,result:labelled})));
    feature.migrationReceipts.push(receipt);feature.migrationReceiptFiles.set(receipt.id,file);feature.migrationLastResult=receipt.result;feature.migrationRuntimeStatus=null;renderMigrationResults();return receipt;
  }

  function renderMigrationResults(){
    const target=dom.$('#migration-results'),retryPanels=new Map(feature.migrationReceipts.map(receipt=>[receipt.id,dom.$('#migration-retry-'+receipt.id)]).filter(([,panel])=>panel));target.replaceChildren();
    for(const receipt of [...feature.migrationReceipts].reverse()){
      const result=receipt.result,details=env.document.createElement('details'),title=env.document.createElement('summary');details.open=receipt===feature.migrationReceipts.at(-1);title.textContent=`已提交迁移 ${receipt.id} · ${receipt.finished}`;details.append(title);
      const summary=env.document.createElement('p');summary.textContent=`提交文件：${receipt.submission.file_name} · 本机目标：${receipt.submission.root}。处理成功 ${result.success_count} 项，失败 ${result.failure_count} 项。槽位存档未回档；全局进度实际写入见逐项结果。${result.note}`;details.append(summary);
      for(const row of result.results){const p=env.document.createElement('p');p.textContent=`${row.ok?(row.saved===false?'已保留':'已保存'):'未完成'} · ${row.label}：${row.error||row.message}`;details.append(p);}
      if(result.failure_count){const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='仅重新预览这次失败项目（保留当前选择）';button.addEventListener('click',()=>retryMigrationReceipt(receipt));details.append(button);}
      const retry=retryPanels.get(receipt.id)||env.document.createElement('div');retry.id='migration-retry-'+receipt.id;details.append(retry);target.append(details);
    }
    const result=feature.migrationLastResult,runtime=feature.migrationRuntimeStatus||result?.preferences_runtime,caps=runtime?.desktop_status||{};
    if(runtime&&result?.results.some(row=>row.key.startsWith('preference:')&&row.ok)){
      const p=env.document.createElement('p');const applied=runtime.desktop_available&&caps.applied_revision===runtime.revision;p.textContent='本会话应用状态：'+(applied?'桌面窗口已确认应用当前偏好。':runtime.desktop_available?'等待桌面窗口确认应用。':'没有可用的原生游玩窗口，已保存供后续使用。');target.append(p);
      for(const [key,chord] of Object.entries(runtime.settings.bindings||{})){const unavailable=(caps.hotkeys_unavailable||[]).some(item=>typeof item==='string'?[key,chord].includes(item):[item.action,item.name,item.key].includes(key));const p=env.document.createElement('p');p.textContent=`${modules.play.bindingLabels[key]||key}：${!chord?'已禁用':unavailable?'注册失败或被占用':applied&&caps.hotkeys_ready===true&&caps.bindings?.[key]===chord?'已确认注册 '+chord:'已配置 '+chord+'；本会话注册未确认'}`;target.append(p);}
    }
    target.tabIndex=-1;target.focus();
  }

  async function retryMigrationReceipt(receipt){
    if(feature.migrationBusy)return;const file=feature.migrationReceiptFiles.get(receipt.id),failed=receipt.result.results.filter(row=>!row.ok).map(row=>row.key),target=dom.$('#migration-retry-'+receipt.id);migrationSetBusy(true);
    try{
      const preview=await feature.migrationUpload('preview',file);if(preview.save_root!==receipt.submission.root)throw new Error('这次回执属于其他存档目录，请返回原目录重新核对；当前选择保持。');
      const rows=preview.rows.filter(row=>failed.includes(row.key)),selected=rows.filter(row=>row.valid&&row.group!=='global').map(row=>row.key);target.replaceChildren();
      const info=env.document.createElement('p');info.textContent=`这次失败 ${failed.length} 项，目前可重试 ${selected.length} 项。只处理下面这些项目；当前文件与选择保持。`;target.append(info);
      for(const row of rows){const preference=migrationPreferenceView(row),p=env.document.createElement('p');p.textContent=row.label+'：'+(row.error||migrationDetailText(row,preference));target.append(p);appendMigrationBindings(target,preference);}
      if(rows.some(row=>row.group==='global')){const p=env.document.createElement('p');p.textContent='全局进度须返回文件预览，逐份选择处理方式并再次单独确认；不会沿用旧确认自动重试。';target.append(p);}
      if(!selected.length)return;
      const label=env.document.createElement('label'),confirm=env.document.createElement('input');label.className='check-inline';confirm.type='checkbox';label.append(confirm,env.document.createTextNode('我已核对这些失败项目和本机目标，确认仅重试此清单。'));target.append(label);
      const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent='确认重试这次失败项目';button.disabled=true;confirm.addEventListener('change',()=>button.disabled=!confirm.checked);target.append(button);
      button.addEventListener('click',async()=>{if(feature.migrationBusy||!confirm.checked)return;migrationSetBusy(true);button.disabled=true;try{const result=await feature.migrationUpload('import',file,{selected,preview_handle:preview.preview_handle,expected:preview.expected,confirmed:true});recordMigrationReceipt(result,{file_name:file.name,root:preview.save_root,selected,rows,retry_of:receipt.id},file);await feature.loadMigration();}catch(error){confirm.checked=false;migrationError(error);}finally{migrationSetBusy(false);}});
    }catch(error){migrationError(error);}finally{migrationSetBusy(false);}
  }

  function initMigration() {
    dom.$('#migration-reload').addEventListener('click',feature.loadMigration);
    dom.$('#migration-rebind').addEventListener('click',()=>modules.app.navigate('settings'));
    dom.$('#view-migration').addEventListener('change',event=>{const input=event.target;if(input.dataset.migrationChoice){const type=input.dataset.migrationChoice,selection=type==='export'?feature.migrationExportSelection:feature.migrationImportSelection;if(input.checked&&input.dataset.migrationValid==='false'){input.checked=false;migrationError(new Error('此项暂不可用，请核对错误原因；其余选择保留'));return;}if(type==='export'&&input.checked&&input.dataset.key.startsWith('backup:')&&[...selection].filter(key=>key.startsWith('backup:')).length>=30){input.checked=false;migrationError(new Error('每包最多30份进度，请分批选择；现有选择保留'));return;}input.checked?selection.add(input.dataset.key):selection.delete(input.dataset.key);input.disabled=input.dataset.migrationValid==='false'&&!input.checked;if(type==='import')feature.migrationImportTouched=true;migrationEdited(type);}});
    for(const [id,type,all] of [['migration-export-all','export',true],['migration-export-none','export',false],['migration-import-all','import',true],['migration-import-none','import',false]])dom.$('#'+id).addEventListener('click',()=>{
      const rows=type==='export'?feature.migrationState?.rows:feature.migrationImportPreview?.rows;if(!rows)return;if(type==='export'&&all&&rows.filter(row=>row.valid&&row.group==='backup').length>30){migrationError(new Error('可用进度超过每包30份上限，请分批选择；原选择保留'));return;}const selection=new Set(all?rows.filter(row=>row.valid&&row.group!=='global').map(row=>row.key):[]);if(type==='export')feature.migrationExportSelection=selection;else{feature.migrationImportSelection=selection;feature.migrationImportTouched=true;}migrationEdited(type);migrationRows(dom.$('#migration-'+type+'-list'),rows,selection,type);
    });
    dom.$('#migration-export-preview').addEventListener('click',async()=>{if(feature.migrationBusy)return;const selected=[...feature.migrationExportSelection],generation=feature.migrationGeneration;migrationSetBusy(true);try{const result=await api.post('/api/migration/export-preview',{selected,...migrationGlobalExportPayload()});if(generation!==feature.migrationGeneration){dom.$('#migration-export-info').textContent='预览期间选择已修改，新草稿仍保留，请重新预览。';return;}feature.migrationExportPreview={...result,selected,...migrationGlobalExportPayload()};dom.$('#migration-export-records').replaceChildren(...result.rows.map(row=>{const preference=migrationPreferenceView(row),li=env.document.createElement('li');li.textContent=row.label+' · '+migrationDetailText(row,preference)+(row.summary?.saved?' · 游戏保存：'+dom.fmtTime(row.summary.saved):'');appendMigrationBindings(li,preference);return li;}));dom.$('#migration-export-info').textContent=`将完整导出 ${result.count} 项 · ${result.bytes} 字节。${result.note}`;dom.inlineError(dom.$('#migration-error'),'');}catch(error){migrationError(error);}finally{migrationSetBusy(false);}});
    dom.$('#migration-export-download').addEventListener('click',async()=>{if(feature.migrationBusy||!feature.migrationExportPreview)return;const submitted=feature.migrationExportPreview,generation=feature.migrationGeneration;migrationSetBusy(true);try{const response=await env.fetch('/api/migration/export',{method:'POST',headers:{'Content-Type':'application/json','X-Companion-Token':api.token},body:JSON.stringify({selected:submitted.selected,expected:submitted.expected,global_version:submitted.global_version,global_version_confirmed:submitted.global_version_confirmed})});if(!response.ok){const r=await response.json();throw new Error(r.error||'导出失败');}const raw=await response.blob(),url=env.URL.createObjectURL(raw),link=env.document.createElement('a');link.href=url;link.download='denghuo-portable-bundle.zip';link.click();env.setTimeout(()=>env.URL.revokeObjectURL(url),1000);dom.$('#migration-export-info').textContent='已生成并交给浏览器下载；请核对下载文件。原备份和资料保持。'+(generation!==feature.migrationGeneration?'操作期间的新选择仍保留。':'');if(generation===feature.migrationGeneration){feature.migrationExportDirty=false;feature.migrationDirty=feature.migrationImportDirty;}migrationDraftNotice();dom.inlineError(dom.$('#migration-error'),'');}catch(error){migrationError(error);}finally{migrationSetBusy(false);}});
    dom.$('#migration-file').addEventListener('change',()=>{feature.migrationFile=dom.$('#migration-file').files[0]||null;feature.migrationRestoredFile=feature.migrationFile?.name||'';feature.migrationImportPreview=null;feature.migrationImportSelection=new Set([...feature.migrationImportSelection].filter(key=>!key.startsWith('global:')));feature.migrationGlobalChoices.clear();migrationEdited('import');dom.$('#migration-import-panel').hidden=true;dom.$('#migration-import-info').textContent=feature.migrationFile?'已选择「'+feature.migrationFile.name+'」。点击预览，不会立即导入。':'未选择文件；之前的选择草稿仍保留。';});
    dom.$('#migration-preview').addEventListener('click',async()=>{if(feature.migrationBusy)return;const file=feature.migrationFile,generation=feature.migrationGeneration;migrationSetBusy(true);try{const result=await feature.migrationUpload('preview',file);if(generation!==feature.migrationGeneration||file!==feature.migrationFile){dom.$('#migration-import-info').textContent='读取期间选择已修改；草稿保留，请重新预览原包。';return;}feature.migrationImportPreview=result;if(!feature.migrationImportTouched)feature.migrationImportSelection=new Set(result.rows.filter(row=>row.valid&&row.group!=='global').map(row=>row.key));feature.migrationGlobalConfirmed=false;feature.migrationGlobalChoices.clear();renderMigrationImport(result);dom.inlineError(dom.$('#migration-error'),'');}catch(error){migrationError(error);}finally{migrationSetBusy(false);}});
    dom.$('#migration-import').addEventListener('click',async()=>{if(feature.migrationBusy)return;if(!feature.migrationImportPreview||!dom.$('#migration-confirm').checked){migrationError(new Error('请先真实预览内容与本机目标，并勾选确认；尚未导入'));return;}const file=feature.migrationFile,selected=[...feature.migrationImportSelection],generation=feature.migrationGeneration,submitted=feature.migrationImportPreview,expected=submitted.expected;migrationSetBusy(true);try{const result=await feature.migrationUpload('import',file,{selected,preview_handle:submitted.preview_handle,expected,confirmed:true,...migrationGlobalImportPayload(selected)});recordMigrationReceipt(result,{file_name:file.name,root:submitted.save_root,selected,rows:submitted.rows},file);if(generation===feature.migrationGeneration){if(result.failure_count===0){feature.migrationImportDirty=false;feature.migrationDirty=feature.migrationExportDirty;}dom.$('#migration-confirm').checked=false;feature.migrationImportPreview=null;dom.$('#migration-import-panel').hidden=true;dom.$('#migration-import-info').textContent='本次提交已处理，逐项结果见下方。选择草稿仍保留；继续导入或重试前请重新预览当前本机资料。';}migrationDraftNotice();dom.inlineError(dom.$('#migration-error'),'');await feature.loadMigration();}catch(error){dom.$('#migration-confirm').checked=false;migrationError(error);}finally{migrationSetBusy(false);}});
    dom.$('#migration-cancel').addEventListener('click',()=>{feature.migrationGeneration++;feature.migrationExportPreview=feature.migrationImportPreview=null;dom.$('#migration-confirm').checked=false;dom.$('#migration-import-panel').hidden=true;dom.$('#migration-import-info').textContent=feature.migrationBusy?'已取消后续确认。已提交的写入不能撤销，请等候逐项结果；原选择草稿保留。':'已取消预览和确认；没有导入，选择草稿与原包保留。';dom.$('#migration-preview').focus();});
    dom.$('#migration-runtime-refresh').addEventListener('click',async()=>{if(!feature.migrationLastResult)return;try{const response=await env.fetch('/api/play-settings'),result=await response.json();if(!response.ok)throw new Error(result.error||'实际应用状态暂不可读');feature.migrationRuntimeStatus=result;renderMigrationResults();}catch(error){migrationError(error);}});
    dom.$('#migration-export-all').textContent='全选常规项目';
    dom.$('#migration-import-all').textContent='全选常规项目';
  }

  return Object.assign(feature, {
    migrationDraftLabel, captureMigrationDraft, prepareMigrationDraft, restoreMigrationDraft,
    migrationEdited, migrationRows, loadMigration, migrationUpload, renderMigrationGlobalRecovery,
    recordMigrationReceipt, renderMigrationResults, retryMigrationReceipt, initMigration,
  });
}
