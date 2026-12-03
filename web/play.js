import { escapeHTML } from './core/dom.js';

export function createPlay(modules) {
  const { dom, api, store } = modules;
  const feature = {
    playSaved: null,
    playRevision: null,
    playSeenRevision: null,
    playRequest: 0,
    playDraftGeneration: 0,
    playDirty: false,
    playConflict: false,
    playRuntime: null,
    playRawBaseline: null,
    playFields: ['enabled','alerts','anchor','offset_x','offset_y','font_scale','opacity','notice_seconds'],
    bindingLabels: {capture:'立即备份已保存进度',show:'显示随行助手',library:'图鉴',backups:'存档历史',play_toggle:'开关游戏跟随',quick:'收起或展开随行助手'},
  };

  function playRawValues(){return {...Object.fromEntries(feature.playFields.map(key=>['play-'+key,['enabled','alerts'].includes(key)?dom.$('#play-'+key).checked:dom.$('#play-'+key).value])),...Object.fromEntries(dom.$$('#play-bindings [data-binding]').map(input=>['binding.'+input.dataset.binding,input.value]))};}

  function playSavedRaw(settings){return {...Object.fromEntries(feature.playFields.map(key=>['play-'+key,['enabled','alerts'].includes(key)?settings[key]:String(settings[key])])),...Object.fromEntries(Object.entries(settings.bindings).map(([key,value])=>['binding.'+key,value]))};}

  function capturePlayDraft(){const raw=playRawValues();return {format:2,raw,baseline:feature.playRawBaseline?{...feature.playRawBaseline}:null,changed:Object.keys(raw).filter(key=>!feature.playRawBaseline||raw[key]!==feature.playRawBaseline[key])};}

  function playFormValues(){
    const result={};for(const key of feature.playFields){const input=dom.$('#play-'+key);result[key]=['enabled','alerts'].includes(key)?input.checked:key==='anchor'?input.value:Number(input.value);}
    result.bindings=Object.fromEntries(dom.$$('#play-bindings [data-binding]').map(input=>[input.dataset.binding,input.value]));return result;
  }

  function renderPlayDraftNotice(){
    const notice=dom.$('#play-draft-status');
    notice.dataset.state=feature.playDirty||feature.playConflict?'draft':'saved';
    notice.textContent=feature.playConflict?'已保存配置有变化 · 草稿保留，请重新载入后核对':feature.playDirty?'正在编辑 · 草稿未保存':'与已保存配置一致';
    if(feature.playDirty){
      const chords=new Map();
      for(const input of dom.$$('#play-bindings [data-binding]')){
        const chord=input.value.trim();
        if(!chord)continue;
        const parts=chord.toUpperCase().split('+').map(part=>part.trim()),key=parts.pop();
        const identity=[...parts.sort(),key].join('+'),label=feature.bindingLabels[input.dataset.binding];
        if(chords.has(identity))notice.textContent+=` · ${chord} 同时分配给「${chords.get(identity)}」和「${label}」`;
        else chords.set(identity,label);
      }
    }
  }

  function bindingStatus(key,configured,caps,live,applied){
    const actual=caps.bindings?.[key];
    const chord=actual||configured, saved=actual&&actual!==configured?`（已保存：${configured||'禁用'}）`:'';
    const conflict=(caps.hotkeys_unavailable||[]).some(item=>typeof item==='string'
      ?item===key||item===chord
      :item&&(item.action===key||item.name===key||item.key===key||item.key===chord||item.chord===chord));
    if(live&&conflict&&(actual||applied))return ['conflict',`▲ 冲突或被占用 · ${chord}${saved}`];
    if(live&&caps.hotkeys_ready===true&&actual)return ['registered',`● 已注册 · ${actual}${saved}`];
    if(!configured)return live&&actual?['pending',`◌ 等待释放 · ${actual}`]:['disabled','○ 已禁用'];
    return ['pending',`◌ 注册未确认 · ${configured}`];
  }

  function renderPlayRuntime(result){
    feature.playRuntime=result;
    const caps=result.desktop_status||{},live=result.desktop_available===true;
    const applied=live&&Number.isInteger(caps.applied_revision)&&caps.applied_revision===result.revision;
    const message=(live?(caps.native_helper_ready===true?(applied?'原生随行窗口已应用跟随与快捷键配置。':'原生随行窗口可用，跟随与快捷键应用状态尚未确认。'):(applied?'桌面游玩窗口已应用当前保存配置。':'桌面游玩窗口可用，当前配置应用状态尚未确认。')):'当前没有可用的桌面游玩窗口；设置会保存供下次启用。')+(caps.native_helper_ready===true?' 外观与短提示参数仅供备用提示卡。':'')+(live&&caps.hotkeys_ready===true?' 全局快捷键注册已完成；各项状态见表单。':' 全局快捷键注册尚未确认，配置键不能视为已生效。')+(caps.error?' '+caps.error:'');
    const runtime=dom.$('#play-runtime');
    if(runtime.textContent!==message)runtime.textContent=message;
    for(const input of dom.$$('#play-bindings [data-binding]')){
      const key=input.dataset.binding,status=dom.$(`[data-binding-state="${key}"]`);
      if(!status)continue;
      const [state,label]=bindingStatus(key,result.settings?.bindings?.[key]||'',caps,live,applied);
      status.dataset.state=state;
      if(status.textContent!==label)status.textContent=label;
    }
  }

  async function loadPlaySettings(force=false){
    const seq=++feature.playRequest;
    try{
      const result=await api.getJSON('/api/play-settings');if(seq!==feature.playRequest)return;applyPlayRead(result,force||!feature.playDirty);
    }catch(error){if(seq===feature.playRequest)dom.inlineError(dom.$('#play-error'),error.message);}
  }

  function applyPlayRead(result,replaceDraft){
    feature.playSeenRevision=result.revision;
    if(replaceDraft){
      const incoming=playSavedRaw(result.settings),current=playRawValues();
      if(feature.playRevision!==result.revision||feature.playDirty||Object.keys(current).length!==Object.keys(incoming).length||Object.keys(incoming).some(key=>current[key]!==incoming[key]))feature.playDraftGeneration++;
      feature.playSaved=result.settings;feature.playRevision=result.revision;feature.playDirty=false;feature.playConflict=false;
      for(const key of feature.playFields)dom.$('#play-'+key)[['enabled','alerts'].includes(key)?'checked':'value']=['enabled','alerts'].includes(key)?result.settings[key]:String(result.settings[key]);
      const bindings=Object.entries(result.settings.bindings),inputs=dom.$$('#play-bindings [data-binding]');
      if(inputs.length===bindings.length&&bindings.every(([key],index)=>inputs[index].dataset.binding===key)){
        for(const input of inputs){
          const value=result.settings.bindings[input.dataset.binding];
          if(input.value!==value)input.value=value;
        }
      }else{
        dom.$('#play-bindings').innerHTML=bindings.map(([key,value])=>{
          const id=escapeHTML(key),label=escapeHTML(feature.bindingLabels[key]||key);
          return `<div class="binding-row"><label for="binding-${id}">${label}</label><input id="binding-${id}" type="text" class="keycap-input" data-binding="${id}" maxlength="60" value="${escapeHTML(value)}" aria-label="${label}快捷键" aria-describedby="binding-state-${id}" placeholder="留空禁用" autocomplete="off" spellcheck="false"><small id="binding-state-${id}" data-binding-state="${id}"></small></div>`;
        }).join('');
      }
      feature.playRawBaseline=playSavedRaw(result.settings);
      dom.inlineError(dom.$('#play-error'),result.error||'');
    }else if(result.revision!==feature.playRevision)feature.playConflict=true;
    renderPlayRuntime(result);renderPlayDraftNotice();
  }

  async function reloadPlaySettings(){
    const operation=++feature.playRequest,generation=feature.playDraftGeneration;dom.$('#play-reload').disabled=true;
    try{const latest=await api.getJSON('/api/play-settings');if(operation!==feature.playRequest)return;const result=await api.post('/api/play-settings/reload',{revision:latest.revision});if(operation!==feature.playRequest)return;if(result.error){applyPlayRead(result,false);feature.playRevision=result.revision;feature.playConflict=false;renderPlayDraftNotice();dom.inlineError(dom.$('#play-error'),result.error+' 当前表单草稿保留；核对后可保存修正配置。');return;}const newerEdits=generation!==feature.playDraftGeneration;applyPlayRead(result,!newerEdits);if(newerEdits)dom.inlineError(dom.$('#play-error'),'磁盘配置已重新读取；操作期间的新编辑保留为草稿，请核对后再明确重新读取。');}
    catch(error){if(operation===feature.playRequest)dom.inlineError(dom.$('#play-error'),error.message);}
    finally{dom.$('#play-reload').disabled=false;}
  }

  function refreshPlaySettings(){
    const state=store.state;
    if(!state)return;
    if(state.play_revision!==feature.playSeenRevision){loadPlaySettings();return;}
    const caps=state.ui_capabilities;
    if(caps&&feature.playRuntime)renderPlayRuntime({...feature.playRuntime,desktop_status:caps,desktop_available:!!(state.manager_reuse&&caps.play_available)});
  }

  function initPlay() {
    store.subscribe(snapshot=>{
      const settings=snapshot?.settings,summary=dom.$('#settings-current');
      const text=settings?`${settings.save_root} · ${settings.slot==='auto'?'自动跟随':`槽位 ${settings.slot}`} · ${settings.mode==='manual'?'手动输入':'自动读取'} · 启动时打开${settings.startup_surface==='native'?'原生管理窗口':'完整网页面板'}`:'连接中断，当前配置待核对。';
      if(summary.textContent!==text)summary.textContent=text;
      if(!snapshot&&feature.playRuntime){
        renderPlayRuntime({...feature.playRuntime,desktop_available:false,desktop_status:{}});
        dom.$('#play-runtime').textContent='服务未连接，桌面应用与注册状态待核对。';
      }
    });
    dom.$$('[data-open-destination]').forEach(button=>button.addEventListener('click',()=>{
      const section=dom.$('.backup-location-settings');
      section.open=true;section.querySelector('summary').focus();section.scrollIntoView({block:'start'});
    }));
    dom.$('#play-form').addEventListener('input',()=>{feature.playDirty=capturePlayDraft().changed.length>0;feature.playDraftGeneration++;renderPlayDraftNotice();});
    dom.$('#play-reload').addEventListener('click',reloadPlaySettings);
    dom.$('#play-form').addEventListener('submit',async event=>{
      event.preventDefault();if(!dom.validRawNumericForm(dom.$('#play-form')))return;if(feature.playRevision===null){dom.inlineError(dom.$('#play-error'),'请先读取已保存设置，不能把默认值当作当前配置。');return;}if(feature.playConflict){dom.inlineError(dom.$('#play-error'),'其他窗口已修改配置；草稿保留，请明确重新读取再保存。');return;}
      const operation=++feature.playRequest,generation=feature.playDraftGeneration,settings=playFormValues(),revision=feature.playRevision;dom.$('#play-save').disabled=true;
      try{
        const result=await api.post('/api/play-settings',{settings,revision});if(operation!==feature.playRequest)return;feature.playRevision=result.revision;feature.playSeenRevision=result.revision;feature.playSaved=result.settings||settings;feature.playConflict=false;
        feature.playRawBaseline=playSavedRaw(feature.playSaved);
        if(generation===feature.playDraftGeneration){for(const key of feature.playFields)dom.$('#play-'+key)[['enabled','alerts'].includes(key)?'checked':'value']=['enabled','alerts'].includes(key)?feature.playSaved[key]:String(feature.playSaved[key]);for(const input of dom.$$('#play-bindings [data-binding]'))input.value=feature.playSaved.bindings[input.dataset.binding];feature.playDirty=false;}else feature.playDirty=capturePlayDraft().changed.length>0;
        dom.inlineError(dom.$('#play-error'),'');renderPlayDraftNotice();if(result.desktop_status)renderPlayRuntime({...result,settings:feature.playSaved});else await loadPlaySettings();dom.toast(feature.playDirty?'配置已保存；你之后输入的新修改仍是草稿':'已保存配置；请核对桌面应用与注册状态');
      }catch(error){if(operation===feature.playRequest){dom.inlineError(dom.$('#play-error'),error.message);if(error.code==='settings_conflict'||!error.code&&/其他|变化|冲突|重新读取/.test(error.message))feature.playConflict=true;renderPlayDraftNotice();}}
      finally{dom.$('#play-save').disabled=false;}
    });
  }

  return Object.assign(feature, {
    playSavedRaw, capturePlayDraft, playFormValues, renderPlayDraftNotice, renderPlayRuntime,
    loadPlaySettings, applyPlayRead, refreshPlaySettings, initPlay,
  });
}
