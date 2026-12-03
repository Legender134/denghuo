import { escapeHTML } from './core/dom.js';

export function parseForecastSeed(input){
  const text=String(input).trim().toUpperCase();
  if(/^(?:[A-Z]{9}|[A-Z]{3}-[A-Z]{3}-[A-Z]{3})$/.test(text))return [...text.replaceAll('-','')].reduce((value,letter)=>value*26n+BigInt(letter.charCodeAt(0)-65),0n).toString();
  if(/^\d{4}-\d{2}-\d{2}$/.test(text)&&Number(text.slice(0,4))>=1970){const date=new Date(text+'T00:00:00Z');if(Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===text)return (5429503678976n+BigInt(date.getTime())).toString();}
  throw Error('请输入九个英文字母的种子（可按三组分隔），或 1970–9999 年的有效 UTC 每日日期。');
}

export function createForecast(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    forecastInfo: null,
    forecastValue: null,
    forecastSource: null,
    forecastWorker: null,
    forecastTimer: null,
    forecastJob: null,
    forecastSerial: 0,
    forecastBusy: false,
    forecastContext: null,
    forecastSources: {heap:'地面物品',chest:'宝箱',locked_chest:'上锁宝箱',crystal_chest:'水晶宝箱',tomb:'墓碑',skeleton:'骸骨',sacrificial_fire:'献祭之火',mimic:'宝箱怪',golden_mimic:'金色宝箱怪',crystal_mimic:'水晶宝箱怪',statue:'石像',armored_statue:'装甲石像',shop:'商店（需要购买）',ghost_reward:'悲伤幽灵任务奖励',wandmaker_reward:'老杖匠任务奖励',blacksmith_reward:'巨魔铁匠任务奖励',imp_reward:'小恶魔金库最终奖励',vault_treasure:'小恶魔金库宝物'},
    forecastRooms: {weak_floor:'坍塌地板房',crypt:'墓室',pool:'水池房',armory:'军械库',sentry:'哨卫房',statue:'石像房',crystal_vault:'水晶宝库',crystal_choice:'水晶选择房',sacrifice:'献祭房',runestone:'符石房',garden:'花园',library:'图书室',storage:'储藏室',treasury:'金库',magic_well:'魔法水井',toxic_gas:'毒气房',magical_fire:'魔法火焰房',traps:'陷阱房',crystal_path:'水晶通道',laboratory:'实验室',pit:'坠落坑房',shop:'商店',demon_spawner:'恶魔血巢房',secret_garden:'隐藏花园',secret_laboratory:'隐藏实验室',secret_library:'隐藏图书室',secret_larder:'隐藏食品库',secret_well:'隐藏水井',secret_runestone:'隐藏符石房',secret_artillery:'隐藏投掷武器库',secret_chest_chasm:'隐藏深渊宝箱房',secret_honeypot:'隐藏蜂蜜罐房',secret_hoard:'隐藏宝藏房',secret_maze:'隐藏迷宫',secret_summoning:'隐藏召唤房',secret_mine:'隐藏矿井',secret_rat_king:'鼠王隐藏房',quest_mass_grave:'老杖匠乱葬岗',quest_ritual_site:'老杖匠仪式场',quest_rot_garden:'老杖匠腐莓园',quest_blacksmith:'巨魔铁匠任务房',quest_ambitious_imp:'小恶魔任务房'},
    forecastFeelings: {None:'普通',Chasm:'深渊',Water:'水域',Grass:'植被',Dark:'黑暗',Large:'宽阔',Traps:'陷阱密集',Secrets:'秘密密集'},
  };

  function forecastControls(){
    let valid=false;try{parseForecastSeed(dom.$('#forecast-seed').value);valid=true;}catch{}
    dom.$('#forecast-run').disabled=feature.forecastBusy||!valid||!dom.$('#forecast-confirm').checked;
    dom.$('#forecast-read-seed').disabled=feature.forecastBusy||!store.state?.data||!!store.state.error||store.state?.settings?.mode!=='save';
    dom.$('#forecast-cancel').hidden=!feature.forecastBusy;
    dom.$('#forecast-clear').hidden=!feature.forecastValue;
  }

  function clearForecast(){feature.forecastValue=null;dom.$('#forecast-result').hidden=true;dom.$('#forecast-floors').replaceChildren();dom.$('#forecast-count').textContent='';dom.$('#forecast-setup').open=true;dom.$('#forecast-setup-heading').textContent='种子与生成条件';}

  function finishForecastJob(terminate=false){
    if(terminate&&feature.forecastWorker){feature.forecastWorker.terminate();feature.forecastWorker=null;}
    env.clearTimeout(feature.forecastTimer);feature.forecastTimer=null;feature.forecastJob=null;
  }

  function stopForecast(message,hide=true){
    feature.forecastSerial++;feature.forecastBusy=false;if(hide)clearForecast();
    if(message)dom.$('#forecast-status').textContent=message;
    forecastControls();
  }

  function cancelForecast(message){finishForecastJob(feature.forecastJob!==null);stopForecast(message);}

  function refreshForecastContext(){
    const current=modules.scouting.scoutingContext();if(current===feature.forecastContext)return;feature.forecastContext=current;
    if(feature.forecastSource){feature.forecastSource=null;dom.$('#forecast-confirm').checked=false;dom.$('#forecast-origin').textContent='原存档快照已变化；输入仍保留为手填参考种子，请重新确认情景或读取本局。';stopForecast('已收起旧存档关联的预测。');}
    forecastControls();
  }

  async function readForecastSeed(){
    stopForecast('',true);const serial=feature.forecastSerial,context=modules.scouting.scoutingContext();feature.forecastBusy=true;forecastControls();dom.inlineError(dom.$('#forecast-error'),'');dom.$('#forecast-status').textContent='仅读取种子，不计算或揭示楼层…';
    try{
      const result=await api.post('/api/forecast',{action:'seed',reveal:true});if(serial!==feature.forecastSerial||context!==modules.scouting.scoutingContext())return;
      if(parseForecastSeed(result.seed_code)!==result.seed)throw Error('存档种子校验不一致，未代入预测。');
      feature.forecastSource=result.source;feature.forecastContext=context;dom.$('#forecast-seed').value=result.seed_code;dom.$('#forecast-confirm').checked=false;
      dom.$('#forecast-from').value=String(Math.min(24,result.source.depth+1));
      dom.$('#forecast-origin').textContent=`种子来自槽位 ${result.source.slot} · 游戏 ${result.source.version_name} · 第 ${result.source.depth} 层 · ${dom.fmtTime(result.source.modified)}。${result.note}`;
      dom.$('#forecast-status').textContent=result.source.depth>=24?'种子已读取；此引擎只到第24层，没有更深楼层预测。可查看独立情景中的早期楼层。':'种子已读取；确认参考条件后可生成。';
    }catch(error){if(serial===feature.forecastSerial){feature.forecastSource=null;dom.inlineError(dom.$('#forecast-error'),error.message);dom.$('#forecast-status').textContent='未读取种子；可重试或手填独立种子。';}}
    finally{if(serial===feature.forecastSerial){feature.forecastBusy=false;forecastControls();}}
  }

  function validateForecastResult(value,seed,depth){
    if(value?.schema!==1||value.seed!==seed||value.maximum_depth!==depth||value.game_version!=='4.0.2'||value.engine_commit!==feature.forecastInfo.engine_commit||value.profile!==feature.forecastInfo.profile||!Array.isArray(value.items)||value.items.length>5000||!Array.isArray(value.floors)||value.floors.length>24)throw Error('预测结果版本或范围校验失败。');
    const identities=new Set(feature.forecastInfo.items.map(item=>item.id));
    for(const item of value.items){
      const access=item.access;
      if(!identities.has(item.id)||!Number.isInteger(item.depth)||item.depth<1||item.depth>depth||!Number.isInteger(item.level)||item.level<0||item.level>10||typeof item.cursed!=='boolean'||typeof item.secret!=='boolean'||!(item.source in feature.forecastSources)||!access||!['independent','choice','scenarios'].includes(access.type))throw Error('预测物品数据不完整。');
      if(access.type!=='independent'&&(!Number.isInteger(access.group)||access.group<0||access.group>65535))throw Error('互斥奖励组无效。');
      if(access.type==='choice'&&(!Number.isInteger(access.option)||access.option<0||access.option>63))throw Error('互斥奖励选项无效。');
      if(access.type==='scenarios'&&(typeof access.mask!=='string'||!/^\d{1,20}$/.test(access.mask)||BigInt(access.mask)<1n||BigInt(access.mask)>0xffffffffffffffffn))throw Error('奖励取得路径无效。');
    }
    for(const floor of value.floors)if(!Number.isInteger(floor.depth)||floor.depth<1||floor.depth>depth||!Array.isArray(floor.rooms)||floor.rooms.length>128||floor.rooms.some(room=>typeof room!=='string')||!(floor.feeling in feature.forecastFeelings))throw Error('预测楼层数据不完整。');
  }

  async function runForecast(){
    if(dom.$('#forecast-run').disabled||!dom.$('#forecast-confirm').checked)return;
    stopForecast('',true);const serial=feature.forecastSerial,seed=parseForecastSeed(dom.$('#forecast-seed').value),depth=Number(dom.$('#forecast-depth').value);
    feature.forecastBusy=true;forecastControls();dom.inlineError(dom.$('#forecast-error'),'');dom.$('#forecast-status').textContent='正在离线生成参考情景；可以随时取消…';
    try{
      if(!feature.forecastInfo)feature.forecastInfo=await api.getJSON('/api/forecast');if(serial!==feature.forecastSerial)return;
      if(feature.forecastInfo.game_version!=='4.0.2'||feature.forecastInfo.maximum_depth!==24||!Array.isArray(feature.forecastInfo.items))throw Error('本地预测资料版本不匹配。');
      dom.$('#forecast-profile').textContent=feature.forecastInfo.note;
      if(typeof env.Worker!=='function'||typeof env.WebAssembly!=='object')throw Error('此浏览器组件暂不支持离线计算，请使用软件内支持 WebAssembly 的面板。');
      const worker=feature.forecastWorker??=new env.Worker('/forecast-worker.js');
      finishForecastJob();feature.forecastJob=serial;
      feature.forecastTimer=env.setTimeout(()=>{
        if(feature.forecastJob!==serial)return;
        finishForecastJob(true);
        if(serial===feature.forecastSerial){stopForecast('计算已超时并取消；可重新尝试。');dom.inlineError(dom.$('#forecast-error'),'离线计算未在15秒内返回，旧结果不会显示。');}
      },15000);
      worker.onmessage=event=>{
        if(event.data?.requestId!==serial||feature.forecastJob!==serial)return;
        finishForecastJob();
        if(serial!==feature.forecastSerial||!feature.forecastBusy||!dom.$('#forecast-confirm').checked)return;
        try{
          if(!event.data?.ok)throw Error(event.data?.error||'离线计算失败。');validateForecastResult(event.data.result,seed,depth);
          feature.forecastValue=event.data.result;feature.forecastBusy=false;
          dom.$('#forecast-title').textContent=`${feature.forecastValue.seed_code} · 4.0.2 · 第1–${depth}层`;
          renderForecast();dom.$('#forecast-result').hidden=false;dom.$('#forecast-status').textContent='';dom.$('#forecast-setup').open=false;dom.$('#forecast-setup-heading').textContent='调整生成条件';forecastControls();
        }catch(error){stopForecast('本次未展示预测结果。');dom.inlineError(dom.$('#forecast-error'),error.message);}
      };
      worker.onerror=()=>{
        if(worker!==feature.forecastWorker || (feature.forecastJob!==null && feature.forecastJob!==serial))return;
        const active=feature.forecastJob===serial && serial===feature.forecastSerial;
        finishForecastJob(true);
        if(active){
          stopForecast('本次未展示预测结果。');
          dom.inlineError(dom.$('#forecast-error'),'离线模块加载或运行失败，请完整解压软件后重试。');
        }
      };
      worker.postMessage({requestId:serial,seed,depth});
    }catch(error){if(feature.forecastJob===serial)finishForecastJob(true);if(serial===feature.forecastSerial){stopForecast('本次未展示预测结果。');dom.inlineError(dom.$('#forecast-error'),error.message);}}
  }

  function forecastEffect(item){return item.effect?(feature.forecastInfo.effects?.[item.kind]?.[item.effect.replaceAll('-','').replaceAll('_','').toLowerCase()]||item.effect):'';}

  function forecastAccess(access,brief=false){
    if(access.type==='choice')return `互斥组 ${access.group} · 选项 ${access.option+1}${brief?'':'（同组不同选项不能同时取得）'}`;
    if(access.type==='scenarios'){const paths=[],mask=BigInt(access.mask);for(let bit=0;bit<64;bit++)if(mask&(1n<<BigInt(bit)))paths.push(bit+1);return `取得路径组 ${access.group} · 可走路径 ${paths.join('、')}${brief?'':'（同组物品共有至少一条路径才可兼得）'}`;}
    return brief?'未记录互斥':'无该引擎记录的互斥组；仍需符合来源条件';
  }

  function showForecastItem(item,definition){
    const label=`${feature.forecastValue.seed_code} · 4.0.2新局参考 · 第 ${item.depth} 层 · ${feature.forecastSources[item.source]}`;
    const access=`${feature.forecastSources[item.source]} · ${forecastAccess(item.access,true)}${item.cursed?' · 诅咒':''}${item.effect?' · '+forecastEffect(item):''}${item.secret?' · 隐藏房间':''}`;
    modules.app.showDetail(definition.name,definition.description,'独立种子参考','');
    {modules.references.setReferencePortrait(definition.key,definition.name);void modules.references.hydrateReference({id:definition.key,name:definition.name,preserve_description:true},modules.references.detailReferenceSerial);}modules.workspace.setDetailEntry(definition.key);
    const level=definition.kind==='Artifact'?null:definition.kind==='Trinket'?0:item.level;
    const params={...(level===null?{}:{level}),...(definition.tier?{tier:definition.tier}:{})};
    modules.rules.loadNumericalDetail(definition.key,params,level===null?'unknown':'assumed',{capturedContext:true,ignoreDrafts:true,sourceStamp:null,seedReference:label,seedAccess:access,
      seedConditions:`${forecastAccess(item.access)}。预测显示等级 +${item.level}${item.cursed?'，诅咒':''}；未持有、未在游戏中鉴定。`,
      fieldOrigins:Object.fromEntries(Object.keys(params).map(key=>[key,'独立新局参考 · '+label])),
      skillConditions:`基础数值，未计入诅咒、附魔/刻印或当前角色增益。${level===null?'神器显示等级未转换为内部等级，等级相关公式需另行确认。':''}`,skillState:'unknown'});
  }

  function renderForecast(){
    if(!feature.forecastValue)return;const from=Number(dom.$('#forecast-from').value),kind=dom.$('#forecast-kind').value,query=dom.$('#forecast-query').value.trim().toLowerCase(),target=dom.$('#forecast-floors');target.replaceChildren();
    const definitions=new Map(feature.forecastInfo.items.map(item=>[item.id,item]));
    const items=feature.forecastValue.items.filter(item=>item.depth>=from&&(!kind||item.kind===kind)&&(!query||[definitions.get(item.id).name,definitions.get(item.id).english_name,feature.forecastSources[item.source],forecastEffect(item),item.effect].join(' ').toLowerCase().includes(query)));
    dom.$('#forecast-count').textContent=`第 ${from}–${feature.forecastValue.maximum_depth} 层 · ${items.length} 项候选`;
    for(let depth=from;depth<=feature.forecastValue.maximum_depth;depth++){
      const rows=items.filter(item=>item.depth===depth),floor=feature.forecastValue.floors.find(row=>row.depth===depth);
      const section=env.document.createElement('section');section.className='scout-card';const heading=env.document.createElement('h3');heading.textContent=`第 ${depth} 层${floor?' · '+feature.forecastFeelings[floor.feeling]:''}`;section.append(heading);
      if(floor){const rooms=floor.rooms.filter(room=>room in feature.forecastRooms).map(room=>feature.forecastRooms[room]);const note=env.document.createElement('p');note.className='muted';note.textContent=rooms.length?'房间：'+rooms.join('、'):'无特殊房间记录';section.append(note);}
      for(const item of rows){const definition=definitions.get(item.id),card=env.document.createElement('div');card.className='forecast-item';const button=env.document.createElement('button');button.type='button';button.className='secondary';button.textContent=`${definition.name}${item.kind==='Trinket'?' · 初始候选':` +${item.level}`}${item.cursed?' · 诅咒':''}${item.effect?' · '+forecastEffect(item):''}${item.secret?' · 隐藏房间':''}`;{const label=button.textContent;button.innerHTML=modules.references.referenceNameHTML(definition.key,definition.name)+escapeHTML(label.slice(definition.name.length));modules.references.bindReferencePreview(button,{id:definition.key,name:definition.name,condition:'4.0.2独立新局参考 · 未持有，非本局实物'},{params:{...(definition.kind==='Artifact'?{}:{level:definition.kind==='Trinket'?0:item.level}),...(definition.tier?{tier:definition.tier}:{}),depth:item.depth}});}button.addEventListener('click',()=>showForecastItem(item,definition));const note=env.document.createElement('p');note.className='muted';note.textContent=`${feature.forecastSources[item.source]} · ${forecastAccess(item.access,true)}`;card.append(button,note);section.append(card);}
      if(!rows.length){const note=env.document.createElement('p');note.className='muted';note.textContent=kind||query?'没有符合筛选的装备':'无支持的装备候选';section.append(note);}target.append(section);
    }
    if(from>feature.forecastValue.maximum_depth){const note=env.document.createElement('p');note.textContent='查看起始楼层超过计算范围，请调整起始楼层或重新计算到更深处。';target.append(note);}
  }

  function showForecastWorkspace(forecast){
    dom.$('#forecast-panel').hidden=!forecast;
    dom.$('#forecast-panel').open=forecast;
    dom.$('#scout-generated').hidden=forecast;
    dom.$('#scout-refresh').hidden=forecast;
    dom.$('#forecast-tab').setAttribute('aria-pressed',String(forecast));
    dom.$('#scout-generated-tab').setAttribute('aria-pressed',String(!forecast));
  }

  function initForecast() {
    dom.$('#forecast-tab').addEventListener('click',()=>showForecastWorkspace(true));
    dom.$('#scout-generated-tab').addEventListener('click',()=>showForecastWorkspace(false));
    dom.$('#forecast-panel').addEventListener('toggle',()=>{
      const panel=dom.$('#forecast-panel');
      if(!panel.open&&!panel.hidden){showForecastWorkspace(false);dom.$('#forecast-tab').focus();}
    });
    for(const id of ['forecast-depth','forecast-from']){const select=dom.$('#'+id);for(let depth=1;depth<=24;depth++){const option=env.document.createElement('option');option.value=String(depth);option.textContent=`第 ${depth} 层`;select.append(option);}select.value=id==='forecast-depth'?'24':'1';}
    dom.$('#forecast-read-seed').addEventListener('click',readForecastSeed);
    dom.$('#forecast-run').addEventListener('click',runForecast);
    dom.$('#forecast-cancel').addEventListener('click',()=>cancelForecast('已取消计算，旧结果已收起。'));
    dom.$('#forecast-hide').addEventListener('click',()=>{showForecastWorkspace(false);dom.$('#forecast-tab').focus();});
    dom.$('#forecast-clear').addEventListener('click',()=>{dom.$('#forecast-confirm').checked=false;cancelForecast('结果已清除');});
    for(const id of ['forecast-seed','forecast-depth'])dom.$('#'+id).addEventListener('input',()=>{feature.forecastSource=null;dom.$('#forecast-confirm').checked=false;dom.$('#forecast-origin').textContent='手填种子 · 未关联存档';cancelForecast('请确认情景后计算');});
    dom.$('#forecast-confirm').addEventListener('change',()=>{if(!dom.$('#forecast-confirm').checked)cancelForecast('已取消确认，旧结果已收起。');forecastControls();});
    for(const id of ['forecast-from','forecast-kind','forecast-query'])dom.$('#'+id).addEventListener(id==='forecast-query'?'input':'change',renderForecast);
    refreshForecastContext();
  }

  return Object.assign(feature, {
    parseForecastSeed, refreshForecastContext, readForecastSeed, runForecast, forecastEffect,
    forecastAccess, showForecastWorkspace, initForecast,
  });
}
