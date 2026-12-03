import { escapeHTML } from './core/dom.js';

export function checkAlchemyPlanMetadata(rows){if(!Array.isArray(rows)||rows.length>200)throw new Error('炼金命名草稿格式不正确');for(const row of rows){if(!row||typeof row.key!=='string'||row.key.length>400||row.payload?.kind!=='alchemy'||!row.payload.params||typeof row.payload.params!=='object'||Array.isArray(row.payload.params)||typeof row.name!=='string'||row.name.length>80||typeof row.note!=='string'||row.note.length>1200)throw new Error('炼金命名草稿格式不正确');}}

export function createAlchemy(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    alchemyRecipes: [],
    alchemyFamilies: [],
    alchemyCatalog: {items:[]},
    alchemyInitialized: false,
    alchemyDirty: false,
    alchemyUnsaved: false,
    alchemyPending: false,
    alchemyRequest: 0,
    alchemyGeneration: 0,
    alchemyPendingRequest: 0,
    alchemyOpenRequest: 0,
    alchemyResult: null,
    alchemySavedPlan: null,
    alchemySource: {mode:'example',snapshot_at:null,slot:null},
    alchemyUndo: [],
    alchemyRedo: [],
    alchemyRuleChanged: false,
    alchemyRuleRevision: 0,
    alchemyHistoryLimit: 50,
    alchemyDiscovery: null,
    alchemyDiscoveryGeneration: -1,
    alchemyDiscoveryRequest: 0,
    alchemyDiscoveryPendingRequest: 0,
    alchemySerial: 0,
    alchemyControls: [],
    alchemyProducerButtons: [],
    alchemyRaw: {format:2,recipe_version:'4.0.2',targets:[],resources:[],energy:'0',energy_reserve:'0',energy_origin:'manual',reference_version:null,chains:{}},
    alchemyPlanMetadata: new Map(),
    alchemyClone: value=>JSON.parse(JSON.stringify(value)),
    alchemyStateLabels: {cooked:'生熟状态',potion_id:'熟果效果',cursed:'诅咒状态',is_upgradable:'可升级资格',base_level:'法杖基础等级',public_level:'公开显示等级',resin_bonus:'树脂附加等级',hero_class:'角色职业',wand_preservation:'法杖保存天赋点数',level:'物品等级',tier:'投武阶数',default_quantity:'此种类默认堆数',durability:'精确耐久假设（0–100）',catalyst_stage:'触媒付费与选择阶段',rolled_choices:'已经显示的四个选项'},
    alchemyChoiceLabels: {source_key:'指定原物品 / 原始堆',source_keys:'明确消耗的完整实例',selection:'已显示四选项中的选择',target_level:'目标饰物等级',seed_id:'所用种子',seed_ids:'三个种子槽',ingredient_id:'炸弹增强材料',potion_id:'所用药剂',scroll_id:'所用卷轴',stone_id:'所用符石',pasty_id:'肉馅饼 / 幻影鱼肉',meat_id:'所用肉类'},
    alchemyEnums: {cooked:[['raw','未熟原果'],['cooked','已经烹煮'],['unknown','尚未确认']],cursed:[['false','已确认无诅咒'],['true','已确认有诅咒']],is_upgradable:[['true','已确认可以升级'],['false','不可升级']],hero_class:[['WARRIOR','战士'],['MAGE','法师'],['ROGUE','盗贼'],['HUNTRESS','女猎手'],['DUELIST','决斗家'],['CLERIC','牧师']],catalyst_stage:[['unrolled','尚未付费 / 未生成选项'],['awaiting_choice','已经付费，等待四选']]},
    alchemyText: value=>value==null?'':String(value),
    alchemyHTML: value=>escapeHTML(feature.alchemyText(value)),
  };

  function alchemyName(id){return feature.alchemyCatalog.items.find(row=>row.id===id)?.name||feature.alchemyCatalog.known_names?.[id]||feature.alchemyRecipes.find(row=>row.output===id)?.name||id||'身份未确定';}

  function alchemyFamily(id){return feature.alchemyFamilies.find(row=>row.id===id);}

  function alchemyRecipeDescription(row){return row?.inputs?row.inputs.map(input=>alchemyName(input.id)+' ×'+input.quantity).join(' + ')+' + '+row.cost+' 能量 → '+row.quantity+' 件 / 批':row?.requirements?.join('；')||'此配方当前未收录，原条件保留。';}

  function alchemyRecipe(){return feature.alchemyRecipes.find(row=>row.id===dom.$('#alchemy-recipe')?.value);}

  function alchemyNumber(value,label,signed=false){if(typeof value!=='string'||!(signed?/^-?\d+$/:/^\d+$/).test(value.trim()))throw new Error(label+'请填写整数；空白或无效输入尚未计算');const n=Number(value);if(!Number.isSafeInteger(n)||n<(signed?-2147483648:0)||n>2147483647)throw new Error(label+'超出游戏整数范围');return n;}

  function alchemyNode(tag,text='',className=''){const node=env.document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node;}

  function alchemyButton(text,action){const button=alchemyNode('button',text,'secondary');button.type='button';button.addEventListener('click',()=>{try{const pending=action();if(pending?.catch)return pending.catch(error=>dom.inlineError(dom.$('#alchemy-error'),error.message));}catch(error){dom.inlineError(dom.$('#alchemy-error'),error.message);}});return button;}

  function alchemyOptions(select,items,value,empty='尚未明确选择'){
    select.replaceChildren();const option=alchemyNode('option',empty);option.value='';select.append(option);const rows=items.map(row=>Array.isArray(row)?row:[row.id,row.name]);
    if(value!==''&&value!=null&&!rows.some(row=>row[0]===String(value)))rows.unshift([String(value),feature.alchemyCatalog.known_names?.[value]?alchemyName(value)+'（已知物品，仅作库存参考）':'原选择：'+String(value)+'（当前列表未匹配）']);
    for(const [id,name] of rows){const item=alchemyNode('option',name);item.value=id;select.append(item);}select.value=feature.alchemyText(value);
  }

  function alchemyField(parent,label,value,setter,options=null,refresh=null){
    const wrap=alchemyNode('label',label),input=alchemyNode(options?'select':'input');
    if(options)alchemyOptions(input,options,value);else{input.type='text';input.inputMode='decimal';input.maxLength=200;input.value=feature.alchemyText(value);}
    input.alchemyRead=()=>setter(input.value);feature.alchemyControls.push(input);input.addEventListener(options?'change':'input',()=>{alchemyEdit(()=>input.alchemyRead(),input);if(refresh)refresh();});wrap.append(input);parent.append(wrap);return input;
  }

  function ensureAlchemyEditor(){
    const form=dom.$('#alchemy-form');if(!form||dom.$('#alchemy-targets'))return;
    const mode=alchemyNode('p');mode.id='alchemy-mode';mode.className='muted';mode.setAttribute('role','status');form.prepend(mode);
    const actions=alchemyNode('div','','form-actions');actions.id='alchemy-target-actions';actions.append(alchemyButton('添加这个产出目标',()=>addAlchemyTarget(dom.$('#alchemy-recipe').value,dom.$('#alchemy-batches').value)),alchemyButton('以产出目标编辑副本',convertAlchemyLegacy));const pickerGroup=dom.$('#alchemy-add-target');if(pickerGroup)pickerGroup.append(actions);else form.insertBefore(actions,dom.$('#alchemy-materials'));
    for(const id of ['alchemy-targets','alchemy-chains']){const node=alchemyNode('section');node.id=id;node.tabIndex=-1;node.setAttribute('aria-label',id==='alchemy-targets'?'产出目标与材料选择':'前置生产路径');if(id==='alchemy-chains'){const fold=alchemyNode('details');fold.id='alchemy-chain-details';fold.append(alchemyNode('summary','前置生产路径（按需指定）'),node);form.insertBefore(fold,dom.$('#alchemy-materials'));}else form.insertBefore(node,pickerGroup||dom.$('#alchemy-materials'));}
    const discovery=alchemyNode('section','','panel workspace-section');discovery.id='alchemy-discovery';discovery.append(alchemyNode('h2','可做什么'),alchemyNode('p','各项独立预览 · 同一材料不可重复使用','muted'));const scope=alchemyNode('details');scope.append(alchemyNode('summary','预览范围'),alchemyNode('p','每项使用同一库存副本独立预览，并不穷尽所有材料组合。加入目标后重新计算共同账本。','muted'));discovery.append(scope);
    const button=alchemyButton('预览当前资源的配方候选',discoverAlchemy);button.id='alchemy-discover';discovery.append(button);const status=alchemyNode('p');status.id='alchemy-discovery-status';status.setAttribute('role','status');discovery.append(status);const list=alchemyNode('div');list.id='alchemy-discovery-list';discovery.append(list);form.parentNode.insertBefore(discovery,form.nextSibling);
  }

  function initializeAlchemy(data){
    if(!dom.$('#alchemy-form'))return;ensureAlchemyEditor();if(data?.available===false){dom.inlineError(dom.$('#alchemy-error'),data.error);return;}if(!data?.recipes?.length)return;
    const signature=JSON.stringify([data.recipes,data.families,data.resource_catalog]),changed=feature.alchemyInitialized&&signature!==initializeAlchemy.signature;
    feature.alchemyRecipes=feature.alchemyClone(data.recipes);feature.alchemyFamilies=feature.alchemyClone(data.families||data.recipes.map(row=>({...row,choices:[],mode:'stack',possible_outputs:[row.output]})));feature.alchemyCatalog=feature.alchemyClone(data.resource_catalog||{items:[]});
    if(!feature.alchemyInitialized){feature.alchemyInitialized=true;feature.alchemyRaw.targets=[{key:'goal-1',recipe:'potion-healing',quantity:'1',choices:{}}];feature.alchemySerial=1;renderAlchemyEditor();renderAlchemyResult();}
    else if(changed){feature.alchemyRuleRevision++;feature.alchemyRuleChanged=true;alchemyChanged();renderAlchemyEditor();}initializeAlchemy.signature=signature;renderAlchemyOrigin();
  }

  async function loadAlchemy(){try{if(!feature.alchemyInitialized)await modules.workspace.loadWorkspace();initializeAlchemy(modules.workspace.workspaceState?.alchemy);}catch(error){dom.inlineError(dom.$('#alchemy-error'),error.message);}}

  function captureAlchemyFields(exclude=null){for(const input of feature.alchemyControls)if(input!==exclude&&input.isConnected!==false)input.alchemyRead();for(const [id,key] of [['alchemy-energy','energy'],['alchemy-energy-reserve','energy_reserve']])if(dom.$('#'+id)!==exclude)feature.alchemyRaw[key]=dom.$('#'+id).value;for(const [id,key] of [['alchemy-recipe','recipe'],['alchemy-batches','batches']]){const input=dom.$('#'+id);if(input!==exclude){input.alchemyValue=input.value;if(feature.alchemyRaw.format!==2)feature.alchemyRaw[key]=input.value;}}}

  function alchemyRawWithPicker(exclude=null){const recipe=dom.$('#alchemy-recipe'),quantity=dom.$('#alchemy-batches');return {...feature.alchemyClone(feature.alchemyRaw),picker_recipe:recipe===exclude?recipe.alchemyValue:recipe.value,picker_quantity:quantity===exclude?quantity.alchemyValue:quantity.value};}

  function captureAlchemyRaw(exclude=null){captureAlchemyFields(exclude);return alchemyRawWithPicker(exclude);}

  function captureAlchemyHistory(exclude=null){return {raw:captureAlchemyRaw(exclude),source:feature.alchemyClone(feature.alchemySource),saved:feature.alchemyClone(feature.alchemySavedPlan),result:feature.alchemyClone(feature.alchemyResult),dirty:feature.alchemyDirty,unsaved:feature.alchemyUnsaved,rule_changed:feature.alchemyRuleChanged,rule_revision:feature.alchemyRuleRevision,discovery:feature.alchemyClone(feature.alchemyDiscovery),discovery_current:feature.alchemyDiscoveryGeneration===feature.alchemyGeneration};}

  function alchemyEdit(change,exclude=null){
    // The changed widget already contains its new value. Read all other widgets first,
    // retaining this widget's old raw value before a recipe can discard its choices.
    const before=captureAlchemyHistory(exclude);change();
    if(JSON.stringify(before.raw)===JSON.stringify(alchemyRawWithPicker())&&JSON.stringify(before.source)===JSON.stringify(feature.alchemySource))return;
    feature.alchemyUndo.push(before);if(feature.alchemyUndo.length>feature.alchemyHistoryLimit)feature.alchemyUndo.shift();feature.alchemyRedo=[];alchemyChanged();
  }

  function restoreAlchemyHistory(before){
    const rulesChanged=before.rule_revision!==feature.alchemyRuleRevision;installAlchemyRaw(before.raw);feature.alchemySource=feature.alchemyClone(before.source);feature.alchemySavedPlan=feature.alchemyClone(before.saved);feature.alchemyResult=feature.alchemyClone(before.result);feature.alchemyDirty=before.dirty||rulesChanged;feature.alchemyUnsaved=before.unsaved||rulesChanged;feature.alchemyRuleChanged=before.rule_changed||rulesChanged;feature.alchemyDiscovery=feature.alchemyClone(before.discovery);
    feature.alchemyGeneration++;feature.alchemyRequest++;feature.alchemyDiscoveryRequest++;feature.alchemyDiscoveryGeneration=before.discovery_current&&!rulesChanged?feature.alchemyGeneration:-1;feature.alchemyPending=false;feature.alchemyPendingRequest=0;feature.alchemyDiscoveryPendingRequest=0;dom.$('#alchemy-calculate').disabled=false;dom.$('#alchemy-discover').disabled=false;
    renderAlchemyResult();renderAlchemyDiscovery();renderAlchemyOrigin();dom.inlineError(dom.$('#alchemy-error'),'');dom.$('#alchemy-targets').focus();
  }

  function moveAlchemyHistory(from,to,message){if(!from.length)return;const current=captureAlchemyHistory(),before=from.pop();to.push(current);restoreAlchemyHistory(before);dom.toast(message);}

  function undoAlchemyResources(){moveAlchemyHistory(feature.alchemyUndo,feature.alchemyRedo,'已撤销最近一次编辑或带入，恢复当时的原始输入、选择、路径、来源和结果；没有自动重算。');}

  function redoAlchemyEdit(){moveAlchemyHistory(feature.alchemyRedo,feature.alchemyUndo,'已重做最近一次撤销的编辑或带入；没有自动重算。');}

  function resetAlchemyHistory(){feature.alchemyUndo=[];feature.alchemyRedo=[];}

  function alchemyStateValue(name,value){
    if(value==null||value==='')return null;
    if(name==='rolled_choices'){if(value.every(item=>item===''))return null;if(value.length!==4||value.some(item=>!item))throw new Error('已经显示的触媒选项需完整登记四项；未显示时请全部留空');return [...value];}
    if(name==='cursed'||name==='is_upgradable'){if(value==='true'||value===true)return true;if(value==='false'||value===false)return false;throw new Error(feature.alchemyStateLabels[name]+'未明确');}
    if(feature.alchemyEnums[name]||name==='potion_id')return value;
    if(name==='durability'){if(typeof value!=='string'||!/^\d+(?:\.\d+)?$/.test(value.trim())||!Number.isFinite(Number(value))||Number(value)>100)throw new Error('精确耐久需为0–100的明确手填有限数值');return Number(value);}
    const number=alchemyNumber(value,feature.alchemyStateLabels[name]||name,['level','base_level','public_level'].includes(name));
    if(name==='wand_preservation'&&number>2)throw new Error('法杖保存天赋点数必须为0–2的整数；未确认请留空');return number;
  }

  function alchemyTypedChoices(raw){const output={};for(const [name,value] of Object.entries(raw)){if(value==null||value===''||Array.isArray(value)&&!value.length)continue;if(name==='selection'||name==='target_level')output[name]=alchemyNumber(value,feature.alchemyChoiceLabels[name]);else if(Array.isArray(value)){if(value.every(item=>item===''))continue;if(value.some(item=>!item))throw new Error(feature.alchemyChoiceLabels[name]+'请选齐，或全部留空保留为待选择');output[name]=[...value];}else output[name]=value;}return output;}

  function alchemyParams(includeTargets=true){
    captureAlchemyFields();const raw=feature.alchemyRaw,shared={recipe_version:raw.recipe_version||'4.0.2',energy:alchemyNumber(raw.energy,'本次可支配总能量'),energy_reserve:alchemyNumber(raw.energy_reserve,'最低保留能量'),energy_origin:raw.energy_origin,reference_version:raw.reference_version};
    if(raw.format!==2)return {...shared,recipe:raw.recipe,batches:alchemyNumber(raw.batches,'旧方案批次'),resources:raw.resources.map(row=>({id:row.id,quantity:alchemyNumber(row.quantity,alchemyName(row.id)+'总量'),reserve:alchemyNumber(row.reserve,'最低保留'),origin:row.origin}))};
    return {...shared,format:2,targets:includeTargets?raw.targets.map(row=>({key:row.key,recipe:row.recipe,quantity:alchemyNumber(row.quantity,'目标产出数量'),choices:alchemyTypedChoices(row.choices)})):[],resources:raw.resources.map(row=>({key:row.key,id:row.id,quantity:alchemyNumber(row.quantity,alchemyName(row.id)+'实例数量'),reserve:alchemyNumber(row.reserve,'实例最低保留'),origin:row.origin,state:Object.fromEntries(Object.entries(row.state).map(([name,value])=>[name,alchemyStateValue(name,value)]))})),chains:Object.fromEntries(Object.entries(raw.chains).map(([id,row])=>[id,{recipe:row.recipe,choices:alchemyTypedChoices(row.choices)}]))};
  }

  function alchemyChanged(){feature.alchemyGeneration++;feature.alchemyRequest++;feature.alchemyDiscoveryRequest++;feature.alchemyDirty=true;feature.alchemyUnsaved=true;for(const button of feature.alchemyProducerButtons)button.disabled=true;renderAlchemyOrigin();if(dom.$('#alchemy-stale'))dom.$('#alchemy-stale').hidden=false;renderAlchemyDiscovery();}

  function instanceLabel(key,resources=feature.alchemyRaw.resources){
    const index=resources.findIndex(row=>row.key===key);
    return index<0?'原库存实例（当前未登记）':'库存 #'+(index+1);
  }

  function goalLabel(key,targets=feature.alchemyResult?.targets||[]){
    const index=targets.findIndex(row=>row.key===key);
    return index>=0?'目标 #'+(index+1):'前置制作';
  }

  function ingredient(id,label){
    const node=alchemyNode('span','','ingredient');
    node.innerHTML=modules.references.referenceImageHTML(id,label);
    node.append(alchemyNode('strong',label));
    return node;
  }

  function stockOrigin(origin){
    const names={known:'已知快照',planned:'前置产出',manual:'手填假设'};
    return names[origin]||'来源待确认';
  }

  function alchemySelectedInstances(field,family){let allowed=feature.alchemyCatalog[field.group]||[];if(family.id==='trinket-upgrade')allowed=[...allowed,...(feature.alchemyCatalog.catalyst||[])];return feature.alchemyRaw.resources.filter(row=>allowed.includes(row.id)).map(row=>[row.key,alchemyName(row.id)+' · '+instanceLabel(row.key)]);}

  function renderAlchemyChoices(parent,family,selection){
    if(!family?.choices?.length)return;const grid=alchemyNode('div','','form-grid');parent.append(grid);
    for(const field of family.choices){const name=field.key,label=feature.alchemyChoiceLabels[name]||name;
      if(field.type==='instance-list'){
        const box=alchemyNode('fieldset');box.append(alchemyNode('legend',label+'（整根 / 整堆全部消耗）'));const available=alchemySelectedInstances(field,family),selected=selection[name]||(selection.source_key?[selection.source_key]:[]);
        for(const old of selected)if(!available.some(row=>row[0]===old))available.push([old,instanceLabel(old)]);if(!available.length)box.append(alchemyNode('p','请先添加或明确带入对应库存实例。','muted'));
        for(const [id,text] of available){const labelNode=alchemyNode('label',text,'check-inline'),input=alchemyNode('input');input.type='checkbox';input.checked=selected.includes(id);input.alchemyRead=()=>{const values=new Set(selection[name]||(selection.source_key?[selection.source_key]:[]));if(values.has(id)!==input.checked){input.checked?values.add(id):values.delete(id);selection[name]=Array.from(values);delete selection.source_key;}};feature.alchemyControls.push(input);input.addEventListener('change',()=>alchemyEdit(()=>input.alchemyRead(),input));labelNode.prepend(input);box.append(labelNode);}grid.append(box);
      }else if(field.type==='three-items'){for(let index=0;index<3;index++)alchemyField(grid,label+' '+(index+1),selection[name]?.[index]||'',value=>{if((selection[name]?.[index]??'')!==value){selection[name]??=['','',''];selection[name][index]=value;}},(field.allowed||[]).map(id=>[id,alchemyName(id)]));}
      else{const options=field.type==='instance'?alchemySelectedInstances(field,family):field.type==='selection'?[['0','第1项'],['1','第2项'],['2','第3项'],['3','第4项']]:field.type==='level'?[['1','+1'],['2','+2'],['3','+3']]:(field.allowed||[]).map(id=>[id,alchemyName(id)]);alchemyField(grid,label,selection[name]??'',value=>{if((selection[name]??'')!==value)selection[name]=value;},options);}
    }
    if(family.id==='trinket-catalyst')parent.append(alchemyNode('p','下标只对应原触媒已经显示的四项；未生成选项不能预定饰物。已付费四选不重复支付6能量。','muted'));
    if(family.id==='trinket-upgrade')parent.append(alchemyNode('p','升级数量为1件特定饰物。若来源是已付费触媒，请在“前置生产路径”中先指定其已经显示的饰物选项；逐级独立收费。','muted'));
  }

  function addAlchemyTarget(id,quantity='1',selection={}){captureAlchemyFields();if(feature.alchemyRaw.format!==2)throw new Error('旧方案使用批次语义；请先明确以产出目标编辑副本');if(!alchemyFamily(id))throw new Error('请选择已核对配方');if(feature.alchemyRaw.targets.length>=64)throw new Error('最多64个目标');let key;do{key='goal-'+(++feature.alchemySerial);}while(feature.alchemyRaw.targets.some(row=>row.key===key));alchemyEdit(()=>feature.alchemyRaw.targets.push({key,recipe:id,quantity:feature.alchemyText(quantity),choices:alchemyRawChoices(selection)}));renderAlchemyEditor();dom.$('#alchemy-targets').focus();}

  function renderAlchemyTargets(){
    const root=dom.$('#alchemy-targets');
    root.replaceChildren();root.hidden=feature.alchemyRaw.format!==2;
    if(root.hidden)return;
    const targets=feature.alchemyRaw.targets;
    for(const [index,row] of targets.entries()){
      const card=alchemyNode('fieldset'),family=alchemyFamily(row.recipe);
      card.dataset.goalKey=row.key;
      const legend=alchemyNode('legend','目标 #'+(index+1)+' · ');
      legend.append(ingredient(family?.output||(family?.possible_outputs?.length===1?family.possible_outputs[0]:null),family?.name||'待选配方'));
      const grid=alchemyNode('div','','form-grid');
      card.append(legend,alchemyNode('p',alchemyRecipeDescription(family),'muted'),grid);
      alchemyField(grid,'目标配方',row.recipe,value=>{if(row.recipe!==value){row.recipe=value;row.choices={};}},feature.alchemyFamilies.map(f=>[f.id,f.name+(f.group?' · '+f.group:'')]),renderAlchemyEditor);
      const amount=alchemyField(grid,'本次希望制作的产出（件）',row.quantity,value=>row.quantity=value);
      const stepper=alchemyNode('div','','quantity-stepper');
      grid.append(stepper);stepper.append(amount.parentNode);
      for(const [sign,offset] of [['−',-1],['+',1]]){
        const button=alchemyButton(sign,()=>{
          const current=alchemyNumber(amount.value,'目标数量');
          const next=Math.max(1,Math.min(2147483647,current+offset));
          alchemyEdit(()=>{row.quantity=amount.value=String(next);},amount);
        });
        button.setAttribute('aria-label',(offset<0?'减少':'增加')+'目标 #'+(index+1)+' 数量');stepper.append(button);
      }
      renderAlchemyChoices(card,family,row.choices);
      const actions=alchemyNode('div','','form-actions');
      for(const [text,offset] of [['上移',-1],['下移',1]]){
        const other=index+offset;
        const button=alchemyButton(text,()=>{
          alchemyEdit(()=>{[targets[index],targets[other]]=[targets[other],targets[index]];});
          renderAlchemyEditor();root.children[other]?.querySelector('select')?.focus();
        });
        button.disabled=other<0||other>=targets.length;actions.append(button);
      }
      actions.append(alchemyButton('移除此目标',()=>{
        alchemyEdit(()=>targets.splice(index,1));renderAlchemyEditor();
        (root.children[Math.min(index,targets.length-1)]?.querySelector('select')||root).focus();
      }));
      card.append(actions);root.append(card);
    }
    if(!targets.length)root.append(alchemyNode('p','尚无目标。选择配方后即可添加。','muted'));
  }

  function alchemyResourceState(parent,row){
    const meta=feature.alchemyCatalog.items.find(item=>item.id===row.id),fields=Array.from(new Set([...(meta?.state_fields||[]),...Object.keys(row.state)]));if(!fields.length)return;const details=alchemyNode('details');details.append(alchemyNode('summary','物品状态与未确认条件'));const grid=alchemyNode('div','','form-grid');details.append(grid);const set=(name,value)=>{if(JSON.stringify(row.state[name]??'')!==JSON.stringify(value)){row.state[name]=value;row.origin='manual';}};
    for(const name of fields){if(name==='rolled_choices'){for(let index=0;index<4;index++)alchemyField(grid,'已经显示的触媒选项 '+(index+1),row.state[name]?.[index]||'',value=>{if((row.state[name]?.[index]??'')!==value)set(name,(row.state[name]||['','','','']).map((v,i)=>i===index?value:v));},[...(feature.alchemyCatalog.trinkets||[]),'items.trinkets.trinketcatalyst$randomtrinket'].map(id=>[id,id.endsWith('$randomtrinket')?'随机饰物（身份不确定）':alchemyName(id)]));}else alchemyField(grid,feature.alchemyStateLabels[name]||name,row.state[name]??'',value=>set(name,value),feature.alchemyEnums[name]||(name==='potion_id'?(feature.alchemyCatalog.potions||[]).filter(id=>!id.includes('.exotic.')).map(id=>[id,alchemyName(id)]):null));}
    details.append(alchemyNode('p','留空表示未知，不能当成0或无诅咒。修改状态后这个实例成为明确手填假设；精确投武耐久必须手填。法杖基础等级与公开等级/树脂须一致，法杖保存天赋为0–2点。','muted'));parent.append(details);
  }

  function addAlchemyResource(id){captureAlchemyFields();if(feature.alchemyRaw.format!==2)throw new Error('逐实例资源请在目标模式中编辑');if(!id)throw new Error('请选择材料身份');if(feature.alchemyRaw.resources.length>=256)throw new Error('库存实例最多256项');let key;do{key='manual-'+(++feature.alchemySerial);}while(feature.alchemyRaw.resources.some(row=>row.key===key));alchemyEdit(()=>feature.alchemyRaw.resources.push({key,id,quantity:'1',reserve:'0',origin:'manual',state:{}}));renderAlchemyEditor();}

  function renderAlchemyMaterials(){
    const root=dom.$('#alchemy-materials');if(!root||!feature.alchemyInitialized)return;root.replaceChildren();const legacy=feature.alchemyRaw.format!==2;root.append(alchemyNode('h2',legacy?'旧方案材料总量':'已登记库存实例'));if(legacy)root.append(alchemyNode('p','旧方案按同身份总量与批次计算；状态或多目标需转换副本。','muted'));else{const scope=alchemyNode('details');scope.append(alchemyNode('summary','库存规则'),alchemyNode('p','每行是一件原物品或一个原始堆。相同身份但等级、耐久、生熟或来源不同，不能合并；同一实际堆不能重复登记。','muted'));root.append(scope);}
    if(!legacy){const add=alchemyNode('div','','form-grid'),label=alchemyNode('label','添加库存实例'),select=alchemyNode('select');select.id='alchemy-resource-type';alchemyOptions(select,feature.alchemyCatalog.items,'','请选择标准身份');label.append(select);add.append(label,alchemyButton('添加一个独立实例',()=>addAlchemyResource(select.value)));root.append(add);}
    for(const row of feature.alchemyRaw.resources){
      const card=alchemyNode('details','','alchemy-stock'),summary=alchemyNode('summary'),count=alchemyNode('small');
      const key=row.key||row.id;card.dataset.stockKey=key;count.setAttribute('data-stock-count',key);
      summary.append(ingredient(row.id,alchemyName(row.id)),count);card.append(summary);
      const grid=alchemyNode('div','','form-grid');card.append(grid);if(!legacy&&!feature.alchemyCatalog.items.some(item=>item.id===row.id)&&feature.alchemyCatalog.known_names?.[row.id])card.append(alchemyNode('p','此已知物品仅作库存参考，不参与本版炼金配方；计算不会消耗它。','muted'));if(!legacy)alchemyField(grid,'标准身份',row.id,value=>{if(row.id!==value){row.id=value;row.state={};row.origin='manual';}},feature.alchemyCatalog.items,renderAlchemyEditor);alchemyField(grid,legacy?'现有总量（件）':'原始实例数量（件）',row.quantity,value=>{if(row.quantity!==value){row.quantity=value;row.origin='manual';}});alchemyField(grid,'最低保留（件）',row.reserve,value=>row.reserve=value);const origin=alchemyNode('p','','muted');origin.setAttribute('data-alchemy-origin',row.key||row.id);card.append(origin);if(!legacy){alchemyResourceState(card,row);card.append(alchemyButton('移除此库存实例',()=>{alchemyEdit(()=>feature.alchemyRaw.resources=feature.alchemyRaw.resources.filter(item=>item!==row));renderAlchemyEditor();}));}root.append(card);}if(!feature.alchemyRaw.resources.length)root.append(alchemyNode('p','尚未登记库存；可以明确带入已知实例，或逐项手填。','muted'));
  }

  function renderAlchemyChains(){
    const root=dom.$('#alchemy-chains');root.replaceChildren();root.hidden=feature.alchemyRaw.format!==2;if(root.hidden)return;root.append(alchemyNode('h2','前置生产路径'),alchemyNode('p','先用库存，再补前置材料。唯一确定路径可自动展开；多个配方或材料选择需明确指定。随机结果不能假装是下一步材料。','muted'));
    const add=alchemyNode('div','','form-grid'),label=alchemyNode('label','需要前置生产的标准产物'),select=alchemyNode('select');select.id='alchemy-chain-output';alchemyOptions(select,feature.alchemyCatalog.items.filter(row=>feature.alchemyFamilies.some(f=>f.possible_outputs?.includes(row.id))),'');label.append(select);add.append(label,alchemyButton('添加前置路径选择',()=>{captureAlchemyFields();const id=select.value;if(!id)throw new Error('请选择前置产物');if(Object.keys(feature.alchemyRaw.chains).length>=256)throw new Error('前置选择最多256项');if(feature.alchemyRaw.chains[id])throw new Error('这个产物已有前置选择，请在下方编辑');const first=feature.alchemyFamilies.find(f=>f.possible_outputs?.includes(id));alchemyEdit(()=>feature.alchemyRaw.chains[id]={recipe:first?.id||'',choices:{}});renderAlchemyEditor();}));root.append(add);
    for(const [id,row] of Object.entries(feature.alchemyRaw.chains)){const card=alchemyNode('fieldset');card.append(alchemyNode('legend','前置产物：'+alchemyName(id)));const grid=alchemyNode('div','','form-grid');card.append(grid);alchemyField(grid,'明确使用的生产配方',row.recipe,value=>{if(row.recipe!==value){row.recipe=value;row.choices={};}},feature.alchemyFamilies.filter(f=>f.possible_outputs?.includes(id)).map(f=>[f.id,f.name]),renderAlchemyEditor);card.append(alchemyNode('p',alchemyRecipeDescription(alchemyFamily(row.recipe)),'muted'));renderAlchemyChoices(card,alchemyFamily(row.recipe),row.choices);card.append(alchemyButton('恢复自动路径 / 删除此选择',()=>{alchemyEdit(()=>{delete feature.alchemyRaw.chains[id];});renderAlchemyEditor();}));root.append(card);}
  }

  function renderAlchemyEditor(){
    if(!feature.alchemyInitialized)return;feature.alchemyControls=[];const legacy=feature.alchemyRaw.format!==2,selected=legacy?feature.alchemyRaw.recipe:dom.$('#alchemy-recipe').value||'potion-healing';alchemyOptions(dom.$('#alchemy-recipe'),(legacy?feature.alchemyRecipes:feature.alchemyFamilies).map(row=>[row.id,row.name+(row.group?' · '+row.group:'')]),selected,'请选择配方');dom.$('#alchemy-recipe').required=legacy;dom.$('#alchemy-batches').required=legacy;const batchLabel=dom.$('#alchemy-batches').closest('label')?.firstChild;if(batchLabel?.nodeType===3)batchLabel.nodeValue=legacy?'旧方案制作批次（次）':'新增目标产出数量（件）';dom.$('#alchemy-energy').value=feature.alchemyRaw.energy;dom.$('#alchemy-energy-reserve').value=feature.alchemyRaw.energy_reserve;if(legacy)dom.$('#alchemy-batches').value=feature.alchemyRaw.batches;
    dom.$('#alchemy-recipe').alchemyValue=dom.$('#alchemy-recipe').value;dom.$('#alchemy-batches').alchemyValue=dom.$('#alchemy-batches').value;
    dom.$('#alchemy-mode').textContent=legacy?'旧版单配方 · 数量仍是制作批次，打开和保存不会悄悄改变语义。可明确转换成独立的产出目标副本。':'按顺序共用库存 · 数量为件数';dom.$('#alchemy-mode').className=legacy?'rule-warning':'muted';const actions=dom.$('#alchemy-target-actions');if(actions?.children[0])actions.children[0].hidden=legacy;if(actions?.children[1])actions.children[1].hidden=!legacy;const pickerGroup=dom.$('#alchemy-add-target');if(pickerGroup){if(legacy||!feature.alchemyRaw.targets.length)pickerGroup.open=true;const summary=pickerGroup.querySelector('summary');if(summary)summary.textContent=legacy?'旧方案配方与批次':'添加其他产出目标';}
    const recipe=alchemyRecipe(),family=alchemyFamily(dom.$('#alchemy-recipe').value);dom.$('#alchemy-formula').textContent=alchemyRecipeDescription(legacy?recipe:family);const source=legacy?recipe?.source:family?.source;if(source?.url)dom.$('#alchemy-source-link').href=source.url;renderAlchemyTargets();renderAlchemyChains();renderAlchemyMaterials();renderAlchemyOrigin();
  }

  function alchemyRawChoices(raw){return Object.fromEntries(Object.entries(raw||{}).map(([key,value])=>[key,Array.isArray(value)?[...value]:value==null?'':String(value)]));}

  function alchemyRawState(raw){return Object.fromEntries(Object.entries(raw||{}).map(([key,value])=>[key,Array.isArray(value)?[...value]:value==null?(key==='rolled_choices'?['','','','']:''):String(value)]));}

  function rawAlchemyParams(params){const raw={...feature.alchemyClone(params),energy:String(params.energy),energy_reserve:String(params.energy_reserve)};raw.resources=params.resources.map(row=>({...feature.alchemyClone(row),quantity:String(row.quantity),reserve:String(row.reserve),...(params.format===2?{state:alchemyRawState(row.state)}:{})}));if(params.format===2){raw.targets=params.targets.map(row=>({...row,quantity:String(row.quantity),choices:alchemyRawChoices(row.choices)}));raw.chains=Object.fromEntries(Object.entries(params.chains).map(([id,row])=>[id,{recipe:row.recipe,choices:alchemyRawChoices(row.choices)}]));}else raw.batches=String(params.batches);return raw;}

  function validateAlchemyRaw(raw){
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||JSON.stringify(raw).length>1048576)throw new Error('炼金原始草稿格式或大小不正确；原副本保留');
    const text=value=>typeof value==='string'&&value.length<=200,id=value=>typeof value==='string'&&/^(?:items|plants)\.[a-z0-9_.$-]{1,290}$/.test(value),key=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(value),recipe=value=>typeof value==='string'&&/^[a-z0-9-]{1,100}$/.test(value);
    if(raw.picker_recipe!==undefined&&!text(raw.picker_recipe)||raw.picker_quantity!==undefined&&!text(raw.picker_quantity))throw new Error('炼金新增目标的原始选择格式不正确');
    if(!text(raw.energy)||!text(raw.energy_reserve)||!['manual','known'].includes(raw.energy_origin)||raw.reference_version!==null&&(!Number.isInteger(raw.reference_version)||raw.reference_version<0||raw.reference_version>2147483647))throw new Error('炼金原始能量或来源格式不正确');if(raw.recipe_version!==undefined&&(typeof raw.recipe_version!=='string'||!/^\d[\d.]{0,39}$/.test(raw.recipe_version)))throw new Error('炼金原始版本不正确');
    const checkChoices=values=>{if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(name=>!Object.hasOwn(feature.alchemyChoiceLabels,name)))throw new Error('原始配方选择字段不正确');for(const [name,value] of Object.entries(values)){if(['source_keys','seed_ids'].includes(name)){if(!Array.isArray(value)||value.length>64||value.some(v=>!text(v)||v!==''&&!(name==='source_keys'?key(v):id(v))))throw new Error('原始材料选择列表不正确');}else if(!text(value))throw new Error('原始配方选择需保留为文本');}};
    if(!Array.isArray(raw.resources)||raw.resources.length>(raw.format===2?256:64))throw new Error('炼金原始库存列表不正确');const seen=new Set();
    for(const row of raw.resources){if(!row||!id(row.id)||!text(row.quantity)||!text(row.reserve)||!['manual','known'].includes(row.origin))throw new Error('炼金原始材料字段不正确');const token=raw.format===2?row.key:row.id;if(raw.format===2&&!key(token)||seen.has(token))throw new Error('原始库存实例标识重复或不正确');seen.add(token);if(raw.format===2){if(!row.state||typeof row.state!=='object'||Array.isArray(row.state))throw new Error('物品原始状态格式不正确');for(const [name,value] of Object.entries(row.state)){if(!Object.hasOwn(feature.alchemyStateLabels,name))throw new Error('物品原始状态字段不正确');if(name==='rolled_choices'){if(!Array.isArray(value)||value.length!==4||value.some(v=>!text(v)||v!==''&&!id(v)))throw new Error('触媒四个原始选项不正确');}else if(!text(value))throw new Error('物品原始状态需保留为文本');}}}
    if(raw.format===2){if(!Array.isArray(raw.targets)||raw.targets.length>64||!raw.chains||typeof raw.chains!=='object'||Array.isArray(raw.chains)||Object.keys(raw.chains).length>256)throw new Error('炼金原始目标或前置路径不正确');const seenTargets=new Set();for(const row of raw.targets){if(!key(row.key)||seenTargets.has(row.key)||!recipe(row.recipe)||!text(row.quantity))throw new Error('炼金原始目标字段不正确');seenTargets.add(row.key);checkChoices(row.choices);}for(const [output,row] of Object.entries(raw.chains)){if(!id(output)||!recipe(row.recipe))throw new Error('炼金原始前置配方不正确');checkChoices(row.choices);}}
    else if(raw.format!==undefined||!recipe(raw.recipe)||!text(raw.batches))throw new Error('旧炼金原始配方或批次不正确');return feature.alchemyClone(raw);
  }

  function installAlchemyRaw(raw){const copy=feature.alchemyClone(raw);delete copy.picker_recipe;delete copy.picker_quantity;feature.alchemyRaw=copy;feature.alchemyRaw.recipe_version??='4.0.2';renderAlchemyEditor();if(raw.picker_recipe!==undefined){alchemyOptions(dom.$('#alchemy-recipe'),(feature.alchemyRaw.format===2?feature.alchemyFamilies:feature.alchemyRecipes).map(row=>[row.id,row.name]),raw.picker_recipe);dom.$('#alchemy-batches').value=raw.picker_quantity??'1';dom.$('#alchemy-recipe').alchemyValue=dom.$('#alchemy-recipe').value;dom.$('#alchemy-batches').alchemyValue=dom.$('#alchemy-batches').value;}}

  function applyAlchemyRaw(raw){installAlchemyRaw(validateAlchemyRaw(raw));}

  function convertAlchemyLegacy(){captureAlchemyFields();if(feature.alchemyRaw.format===2)return;const recipe=feature.alchemyRecipes.find(row=>row.id===feature.alchemyRaw.recipe);if(!recipe||feature.alchemyRaw.recipe_version!=='4.0.2')throw new Error('旧配方或版本未核对，不能推测转换数量；原方案保留');const quantity=alchemyNumber(feature.alchemyRaw.batches,'旧批次')*recipe.quantity;if(!Number.isSafeInteger(quantity)||quantity>2147483647)throw new Error('换算产出超出游戏上限，请先调整批次');alchemyEdit(()=>{feature.alchemyRaw={format:2,recipe_version:'4.0.2',targets:[{key:'goal-'+(++feature.alchemySerial),recipe:recipe.id,quantity:String(quantity),choices:{}}],resources:feature.alchemyRaw.resources.map(row=>({...row,key:'manual-'+(++feature.alchemySerial),state:{}})),energy:feature.alchemyRaw.energy,energy_reserve:feature.alchemyRaw.energy_reserve,energy_origin:feature.alchemyRaw.energy_origin,reference_version:feature.alchemyRaw.reference_version,chains:{}};feature.alchemySavedPlan=null;feature.alchemyResult=null;});renderAlchemyEditor();renderAlchemyResult();dom.toast('已创建独立的产出目标副本，原命名方案保留。');}

  function renderEnergyBudget(){
    const meter=dom.$('#alchemy-energy-meter');
    if(!meter)return;
    const {energy,energy_reserve:reserve}=feature.alchemyRaw;
    const valid=[energy,reserve].every(v=>/^\d+$/.test(String(v).trim())&&Number.isSafeInteger(Number(v)))&&Number(energy)>=Number(reserve);
    meter.hidden=!valid;
    if(!valid)return;
    const available=Number(energy)-Number(reserve);
    const ledger=!feature.alchemyDirty&&feature.alchemyResult?.energy;
    const bar=dom.$('#alchemy-energy-bar'),legend=dom.$('#alchemy-energy-legend');
    bar.max=Math.max(1,available);bar.value=ledger?ledger.spent:0;
    bar.hidden=!ledger||available===0;
    legend.replaceChildren();
    if(ledger)legend.append(alchemyNode('span','计划消耗 '+ledger.spent+' 点','energy-spent'),alchemyNode('span','可再用 '+ledger.spendable_remaining+' 点','energy-free'));
    else legend.append(alchemyNode('span','待计算 · 可分配 '+available+' 点'));
    if(Number(reserve)>0)legend.append(alchemyNode('span','最低保留 '+reserve+' 点'));
  }

  function renderAlchemyOrigin(){
    if(!dom.$('#alchemy-status'))return;const current=store.state,changed=feature.alchemySource.mode==='save'&&current&&(feature.alchemySource.snapshot_at!==current.modified||feature.alchemySource.slot!==(current.active_slot??null)||current.error||current.settings?.mode&&current.settings.mode!=='save');
    dom.$('#alchemy-status').textContent=(feature.alchemySavedPlan?'固定方案「'+feature.alchemySavedPlan.name+'」':feature.alchemySource.mode==='save'?'明确带入的固定存档参考':'明确手填假设')+(feature.alchemySource.snapshot_at?' · '+dom.fmtTime(feature.alchemySource.snapshot_at):'')+'。材料不会自动跟随当前角色。'+(changed?'当前快照已变化，请核对后明确重新带入；旧条件保留。':'')+(feature.alchemyDirty?'原始输入已变化，以下旧结果尚未重算。':feature.alchemyUnsaved?'当前结果尚未命名保存。':'')+(feature.alchemyRuleChanged?'保存或读取时的规则不同，请核对当前4.0.2；原条件不会自动改版。':'')+(feature.alchemySavedPlan?.note?' 用途 / 假设：'+feature.alchemySavedPlan.note:'');dom.$('#alchemy-energy-origin').textContent=feature.alchemyRaw.energy_origin==='known'?'固定存档的Dungeon能量；没有自动计入未确认可用的工具包。':'明确手填本次可支配总量，可包含已经确认可用的工具包；未确认时请勿计入。';
    dom.$('#alchemy-save').disabled=feature.alchemyPending||feature.alchemyDirty||!feature.alchemyResult;dom.$('#alchemy-copy').disabled=feature.alchemyPending||feature.alchemyDirty||!feature.alchemyResult;dom.$('#alchemy-undo').disabled=!feature.alchemyUndo.length;dom.$('#alchemy-redo').disabled=!feature.alchemyRedo.length;dom.$('#alchemy-reload-saved').hidden=!feature.alchemySavedPlan;for(const row of feature.alchemyRaw.resources){const node=dom.$('[data-alchemy-origin="'+(row.key||row.id)+'"]');if(node)node.textContent=row.origin==='known'?'固定存档参考的已知实例':'明确手填身份、数量或状态，尚未经游戏确认';
      const count=dom.$('[data-stock-count="'+(row.key||row.id)+'"]');
      if(count)count.textContent=stockOrigin(row.origin)+' · '+(row.quantity||'待填')+' 件 · 保留 '+(row.reserve||'待填');
    }
    renderEnergyBudget();renderAlchemyPlanMetadata();
  }

  function alchemyStateText(values){return Object.entries(values||{}).map(([key,value])=>{const label=feature.alchemyStateLabels[key]||key;if(value==null||value===''||Array.isArray(value)&&value.every(v=>!v))return label+'未知';if(Array.isArray(value))return label+'：'+value.map(alchemyName).join(' / ');const known=feature.alchemyEnums[key]?.find(row=>row[0]===String(value));return label+'：'+(known?.[1]||(key==='potion_id'?alchemyName(value):String(value)));}).join('；');}

  function alchemyChoiceText(values,resources=feature.alchemyRaw.resources){
    return Object.entries(values||{}).map(([key,value])=>{
      const choices=Array.isArray(value)?value:[value];
      const labels=choices.map(item=>key==='source_key'||key==='source_keys'?instanceLabel(item,resources):key==='selection'?'第'+(Number(item)+1)+'项':key==='target_level'?'+'+item:alchemyName(item));
      return (feature.alchemyChoiceLabels[key]||key)+'：'+labels.join(' / ');
    }).join('；')||'无额外材料选择';
  }

  function alchemyYieldText(row){if(!row)return '未确定';return (row.id?alchemyName(row.id):'随机 / 未确定身份')+' ×'+(row.quantity==null?'未知':row.quantity)+' 件'+(row.yield_bounds?'（条件产量 '+row.yield_bounds.minimum+'–'+row.yield_bounds.maximum+'；'+row.yield_bounds.condition+'）':'')+(alchemyStateText(row.state)?'；'+alchemyStateText(row.state):'');}

  function alchemyTable(parent,labels,rows,caption=''){
    const wrap=alchemyNode('div','','table-scroll'),table=alchemyNode('table');
    wrap.tabIndex=0;
    if(caption){table.append(alchemyNode('caption',caption));wrap.setAttribute('aria-label',caption);}
    const head=alchemyNode('thead'),header=alchemyNode('tr');
    for(const label of labels){const cell=alchemyNode('th',label);cell.scope='col';header.append(cell);}
    head.append(header);table.append(head);
    const body=alchemyNode('tbody');
    for(const values of rows){
      const row=alchemyNode('tr');
      for(const value of values){
        const cell=alchemyNode('td');
        if(value?.nodeType)cell.append(value);else cell.textContent=feature.alchemyText(value);
        row.append(cell);
      }
      body.append(row);
    }
    table.append(body);wrap.append(table);parent.append(wrap);
  }

  function alchemyStepText(step,resources=feature.alchemyRaw.resources){
    return (alchemyFamily(step.recipe)?.name||step.recipe)+(step.level_after!==undefined?' +'+step.level_before+' → +'+step.level_after:' · '+step.batches+'批')+'；'+(step.inputs||[]).map(row=>alchemyName(row.id)+' ×'+row.quantity+'（'+[stockOrigin(row.origin),row.key&&row.origin!=='planned'&&instanceLabel(row.key,resources)].filter(Boolean).join(' · ')+'）'+(alchemyStateText(row.state)?' '+alchemyStateText(row.state):'')).join(' + ')+' → '+alchemyYieldText(step.output)+'；能量 '+step.energy.before+' − '+step.energy.spent+' = '+step.energy.after+' 点';
  }

  function alchemyProbabilityText(probability){return '三个种子含 '+probability.distinct_seeds+' 种身份，先抽默认药池的概率 '+(100*probability.default_pool_chance)+'%；其余分支按三个种子槽抽取。治疗重抽前的初始概率：'+Object.entries(probability.initial_probabilities_before_healing_reroll||{}).filter(([,value])=>value.numerator).map(([id,value])=>alchemyName(id)+' '+value.numerator+'/'+value.denominator).join('；')+'。'+probability.healing_reroll;}

  function renderAlchemySteps(root,steps){
    for(const [index,step] of (steps||[]).entries()){
      const card=alchemyNode('article','','alchemy-step'),family=alchemyFamily(step.recipe);
      card.dataset.stepKey=step.key;card.dataset.goalKey=step.target;
      const work=step.level_after!==undefined?'+'+step.level_before+' → +'+step.level_after:step.batches+' 批';
      card.append(alchemyNode('h3','步骤 '+(index+1)+' · '+goalLabel(step.target)+' · '+(family?.name||step.recipe)+'（'+work+'）'));
      const flow=alchemyNode('div','','recipe-flow'),inputs=alchemyNode('div','','recipe-inputs');
      for(const input of step.inputs||[]){
        const tile=alchemyNode('div','','recipe-tile');tile.dataset.stockKey=input.key;
        tile.append(ingredient(input.id,alchemyName(input.id)+' ×'+input.quantity),alchemyNode('small',stockOrigin(input.origin)+(input.origin==='planned'?'':' · '+instanceLabel(input.key,feature.alchemyResult.materials))));
        const state=alchemyStateText(input.state);if(state)tile.append(alchemyNode('small',state));
        inputs.append(tile);
      }
      const energy=alchemyNode('div','','recipe-energy');
      energy.append(alchemyNode('strong','+ '+step.energy.spent+' 点能量'),alchemyNode('small',step.energy.before+' → '+step.energy.after+' 点'));
      const output=alchemyNode('div','','recipe-tile recipe-output');output.append(ingredient(step.output?.id,alchemyYieldText(step.output)));
      flow.append(inputs,energy,alchemyNode('b','→','recipe-arrow'),output);card.append(flow);
      if(step.cooking_counts)card.append(alchemyNode('p','实际炖肉批次组合：'+Object.entries(step.cooking_counts).map(([size,count])=>size+'件一批 ×'+count).join('；'),'muted'));if(step.probability){card.append(alchemyNode('p',alchemyProbabilityText(step.probability),'muted'));alchemyTable(card,['药剂身份','治疗重抽前的初始概率'],Object.entries(step.probability.initial_probabilities_before_healing_reroll).map(([id,value])=>[alchemyName(id),value.numerator+'/'+value.denominator]));}if(step.source?.url&&/^https:\/\/github\.com\//.test(step.source.url)){const link=alchemyNode('a','官方4.0.2配方源码（GPL-3.0-or-later）');link.href=step.source.url;link.target='_blank';link.rel='noopener noreferrer';card.append(link);}root.append(card);}
  }

  function alchemyShortageText(row){return (row.target?goalLabel(row.target)+' · ':'')+(row.id==='energy'?'能量':feature.alchemyChoiceLabels[row.id]||alchemyName(row.id))+'：需要 '+row.required+'，可用 '+row.available+'，缺少 '+row.missing+'；'+row.reason;}

  function renderAlchemyShortages(root,rows,editable=true,depth=0){
    if(depth>16)return;for(const row of rows||[]){const card=alchemyNode('div','','rule-warning');card.append(alchemyNode('p',alchemyShortageText(row)));if(row.options?.length){const label=alchemyNode('label','可选择的生产路径（每项含具体材料选择）'),select=alchemyNode('select');alchemyOptions(select,row.options.map((option,index)=>[String(index),(alchemyFamily(option.recipe)?.name||option.recipe)+' · '+alchemyChoiceText(option.choices)]),'');label.append(select);card.append(label);const button=alchemyButton('明确采用此路径并重算',()=>{if(feature.alchemyDirty)throw new Error('此生产路径来自旧条件，请先重算当前条件');captureAlchemyFields();if(feature.alchemyRaw.format!==2)throw new Error('生产路径需在目标模式中选择');const option=row.options[Number(select.value)];if(select.value===''||!option)throw new Error('请明确选择生产路径');alchemyEdit(()=>feature.alchemyRaw.chains[row.id]={recipe:option.recipe,choices:alchemyRawChoices(option.choices)});renderAlchemyEditor();return calculateAlchemy();});button.disabled=!editable;feature.alchemyProducerButtons.push(button);card.append(button);}if(row.dependency)renderAlchemyShortages(card,[row.dependency],editable,depth+1);root.append(card);}
  }

  function alchemyCopyText(result=feature.alchemyResult){
    if(!result)return '';const lines=['炼金规划 · 官方 '+result.version+' · '+result.commit,'固定来源：'+JSON.stringify(modules.workspace.cleanStoredOrigin(feature.alchemySource))];
    if(result.format===2){lines.push('按产出件数；目标顺序共享库存、保留与能量。',...result.targets.map(row=>goalLabel(row.key,result.targets)+'：'+(alchemyFamily(row.recipe)?.name||row.recipe)+'；请求 '+row.requested_quantity+' 件；预算内 '+row.planned_quantity+' 件；缺 '+row.shortfall+' 件；'+alchemyChoiceText(row.choices)),...Object.entries(result.params.chains).map(([id,row])=>'明确前置路径：'+alchemyName(id)+' ← '+(alchemyFamily(row.recipe)?.name||row.recipe)+'；'+alchemyChoiceText(row.choices)),...result.steps.flatMap(step=>[alchemyStepText(step,result.materials),step.probability?alchemyProbabilityText(step.probability):'',step.source?.url||'']),...result.outputs.map(row=>'认领成品 · '+goalLabel(row.target,result.targets)+'：'+alchemyYieldText(row)+'；使用前序富余 '+row.from_surplus+' 件'),...result.surplus.map(row=>'可复用富余：'+alchemyYieldText(row)),...result.shortages.map(alchemyShortageText),...result.pending_conditions.map(row=>'待确认：'+row.condition),...result.outcome_boundaries.map(row=>'结果边界：'+row.message));}
    else lines.push('旧方案：'+result.recipe.name+'；每批产出 '+result.recipe.quantity+' 件；请求 '+result.requested_batches+' 批；预算内 '+result.batches+' 批；最大 '+result.max_batches+' 批','产出：'+alchemyYieldText(result.output),'预算限制：'+result.limiting.map(row=>row.label+'（'+row.reason+'）').join('；'),...result.limits.map(row=>row.label+'：'+row.formula+' = '+row.max_batches+' 批'),result.recipe.source.url);
    lines.push(...result.materials.map(row=>(row.key?instanceLabel(row.key,result.materials)+' · ':'')+(row.name||alchemyName(row.id))+'：原量 '+row.quantity+' 件；保留 '+row.reserve+' 件；消耗 '+row.spent+' 件；剩余 '+row.remaining+' 件；可再用 '+row.spendable_remaining+' 件；来源 '+row.origin+(alchemyStateText(row.state)?'；'+alchemyStateText(row.state):'')),'能量：原量 '+result.energy.quantity+' 点；保留 '+result.energy.reserve+' 点；消耗 '+result.energy.spent+' 点；剩余 '+result.energy.remaining+' 点；可再用 '+result.energy.spendable_remaining+' 点；来源 '+result.energy.origin,...result.warnings,feature.alchemySavedPlan?.note?'用途 / 假设：'+feature.alchemySavedPlan.note:'');return lines.filter(Boolean).join('\n');
  }

  function renderAlchemyResult(){
    const root=dom.$('#alchemy-result');
    if(!root)return;
    root.replaceChildren();feature.alchemyProducerButtons=[];
    const result=feature.alchemyResult;
    if(!result){
      root.append(alchemyNode('h2','制作预览'),alchemyNode('p','填写制作目标、库存与能量后，点击「计算」查看步骤和共享账本。','muted'));
      dom.$('#alchemy-copy-text').textContent='';return;
    }
    const stale=alchemyNode('p','条件已修改，下方为上次试算。','rule-warning');
    stale.id='alchemy-stale';stale.hidden=!feature.alchemyDirty;
    const modern=result.format===2,complete=modern?result.complete:result.within_budget;
    const banner=alchemyNode('header','','alchemy-outcome '+(complete?'achieved':'pending'));
    const status=modern?(complete?'确定完成':result.within_budget?'待确认或随机产出':'部分目标不足'):(complete?'预算内':'超出预算');
    banner.append(alchemyNode('h2',(modern?'共享账本':'旧批次方案')+' · '+status),
      alchemyNode('p',(modern?result.targets.length+' 项目标 · ':'')+'消耗 '+result.energy.spent+' 点能量，余下 '+result.energy.spendable_remaining+' 点可再用。'));
    root.append(stale,banner);
    if(modern){
      renderAlchemySteps(root,result.steps);
      if(!result.steps.length)root.append(alchemyNode('p','当前没有已满足条件的制作步骤。','muted'));
      alchemyTable(root,['目标与配方','要求（件）','预算内（件）','不足（件）','材料选择'],result.targets.map(row=>[
        goalLabel(row.key)+' · '+(alchemyFamily(row.recipe)?.name||row.recipe),row.requested_quantity,row.planned_quantity,row.shortfall,alchemyChoiceText(row.choices,result.materials)
      ]),'目标产出清单');
      const pending=result.requested_steps.filter(row=>row.status==='pending');
      if(pending.length){
        const details=alchemyNode('details');details.append(alchemyNode('summary','尚不能落实的步骤'));
        for(const row of pending)details.append(alchemyNode('p',(alchemyFamily(row.recipe)?.name||row.recipe)+' · 要求 '+row.requested_quantity+' 件；'+row.reason));
        root.append(details);
      }
      if(result.outputs.length||result.surplus.length){
        const claim=alchemyNode('details');claim.append(alchemyNode('summary','已认领成品与可复用富余'));
        for(const row of result.outputs)claim.append(alchemyNode('p',goalLabel(row.target)+' · '+alchemyYieldText(row)+'；已用前序富余 '+row.from_surplus+' 件'));
        for(const row of result.surplus)claim.append(alchemyNode('p','可复用富余 · '+alchemyYieldText(row)));
        root.append(claim);
      }
      renderAlchemyShortages(root,result.shortages,!feature.alchemyDirty);
      for(const row of result.pending_conditions)root.append(alchemyNode('p',goalLabel(row.target)+' · 待确认 · '+row.condition,'rule-warning'));
      for(const row of result.outcome_boundaries)root.append(alchemyNode('p',goalLabel(row.target)+' · 结果边界 · '+row.message,'rule-warning'));
    }else{
      root.append(alchemyNode('p',result.recipe.name+' · 请求 '+result.requested_batches+' 批，预算内 '+result.batches+' 批，最多 '+result.max_batches+' 批。产出 '+result.output.quantity+' 件。'));
      alchemyTable(root,['限制','最大批次','公式'],result.limits.map(row=>[row.label,row.max_batches,row.formula]));
    }
    const balances=row=>[row.quantity,row.reserve,row.spent,row.remaining,row.spendable_remaining];
    const materials=result.materials.map(row=>{
      const name=ingredient(row.id,row.name||alchemyName(row.id));
      const source=alchemyNode('small',[row.key&&instanceLabel(row.key,result.materials),stockOrigin(row.origin),alchemyStateText(row.state)].filter(Boolean).join(' · '));
      const label=alchemyNode('div','','ledger-resource');label.append(name,source);
      if(row.key)label.dataset.stockKey=row.key;
      return [label,...balances(row)];
    });
    materials.push(['炼金能量（点）',...balances(result.energy)]);
    alchemyTable(root,['材料（件） / 能量（点）','原量','最低保留','实际消耗','剩余','可再用'],materials,'共享材料与能量账本');
    root.append(alchemyNode('p',result.warnings.join(' '),'muted'));
    dom.$('#alchemy-copy-text').textContent=alchemyCopyText();
  }

  async function calculateAlchemy(){
    if(!feature.alchemyInitialized||!dom.$('#alchemy-form').reportValidity())return;const seq=++feature.alchemyRequest,generation=feature.alchemyGeneration;feature.alchemyPending=true;feature.alchemyPendingRequest=seq;dom.$('#alchemy-calculate').disabled=true;renderAlchemyOrigin();try{const params=alchemyParams(),response=await api.post('/api/workspace',{action:'alchemy-calculate',params});if(seq!==feature.alchemyRequest||generation!==feature.alchemyGeneration)return;feature.alchemyResult=response.result;feature.alchemyDirty=false;feature.alchemyUnsaved=true;renderAlchemyResult();dom.inlineError(dom.$('#alchemy-error'),'');}catch(error){if(seq===feature.alchemyRequest&&generation===feature.alchemyGeneration)dom.inlineError(dom.$('#alchemy-error'),error.message);}finally{if(feature.alchemyPendingRequest===seq){feature.alchemyPending=false;dom.$('#alchemy-calculate').disabled=false;renderAlchemyOrigin();}}
  }

  async function useAlchemyResources(){
    captureAlchemyFields();const generation=feature.alchemyGeneration;dom.$('#alchemy-use-resources').disabled=true;try{const reference=await api.post('/api/workspace',{action:'alchemy-resources'});if(generation!==feature.alchemyGeneration)throw new Error('带入期间原始表单已修改，当前编辑保留；请核对后再带入');if(!reference.compatible)throw new Error(reference.message);
      let resources;if(feature.alchemyRaw.format===2){if(!Array.isArray(reference.instances))throw new Error('参考没有原始库存实例，不能从同身份总量推测物品状态');const prior=new Map(feature.alchemyRaw.resources.map(row=>[row.key,row]));resources=reference.instances.map(row=>{const old=prior.get(row.key),unchanged=old&&old.id===row.id&&JSON.stringify(alchemyRawState(row.state))===JSON.stringify(old.state);return {...feature.alchemyClone(row),quantity:String(row.quantity),reserve:unchanged?old.reserve:old?'':'0',origin:'known',state:alchemyRawState(row.state)};});}else{const recipe=alchemyRecipe();if(!recipe)throw new Error('请先选择已核对的旧配方');resources=recipe.inputs.map(ingredient=>{const old=feature.alchemyRaw.resources.find(row=>row.id===ingredient.id),known=reference.resources.find(row=>row.id===ingredient.id);return {id:ingredient.id,quantity:String(known?.quantity??0),reserve:old?.reserve??'0',origin:'known'};});}
      const next={...feature.alchemyClone(feature.alchemyRaw),resources,energy:reference.energy==null?'':String(reference.energy),energy_origin:reference.energy==null?'manual':'known',reference_version:reference.reference_version};validateAlchemyRaw(next);alchemyEdit(()=>{feature.alchemyRaw=next;feature.alchemySource=modules.workspace.cleanStoredOrigin(reference.source);});renderAlchemyEditor();renderAlchemyResult();renderAlchemyDiscovery();dom.inlineError(dom.$('#alchemy-error'),'');dom.toast('已替换为固定快照的已知库存实例，尚未重算；状态变化的原实例保留量需重新确认，其他保留量未截断。');
    }catch(error){dom.inlineError(dom.$('#alchemy-error'),error.message);}finally{dom.$('#alchemy-use-resources').disabled=false;}
  }

  async function discoverAlchemy(){
    if(feature.alchemyRaw.format!==2){dom.inlineError(dom.$('#alchemy-error'),'旧方案仍按批次计算；请明确转换副本后再发现多目标候选');return;}const seq=++feature.alchemyDiscoveryRequest,generation=feature.alchemyGeneration;feature.alchemyDiscoveryPendingRequest=seq;dom.$('#alchemy-discover').disabled=true;try{const params=alchemyParams(false);delete params.targets;const response=await api.post('/api/workspace',{action:'alchemy-discover',params});if(seq!==feature.alchemyDiscoveryRequest||generation!==feature.alchemyGeneration)return;feature.alchemyDiscovery=response.result||response;feature.alchemyDiscoveryGeneration=generation;renderAlchemyDiscovery();dom.inlineError(dom.$('#alchemy-error'),'');}catch(error){if(seq===feature.alchemyDiscoveryRequest)dom.inlineError(dom.$('#alchemy-error'),error.message);}finally{if(feature.alchemyDiscoveryPendingRequest===seq)dom.$('#alchemy-discover').disabled=false;}
  }

  function renderAlchemyDiscovery(){
    const root=dom.$('#alchemy-discovery-list'),status=dom.$('#alchemy-discovery-status');if(!root)return;root.replaceChildren();if(!feature.alchemyDiscovery){status.textContent='明确预览后显示候选。这里不穷尽所有材料组合；可在目标中手动选择其他合格材料。';return;}const stale=feature.alchemyDiscoveryGeneration!==feature.alchemyGeneration,labels={immediate:'当前预算可制作', 'with-prerequisites':'需要先制作前置材料','needs-condition':'状态 / 选择待确认','needs-energy':'能量不足','needs-material':'材料不足','random-outcome':'预算内有随机结果'};status.textContent=(stale?'条件已变化，以下是旧库存的候选，重新预览后才能加入。':'')+(feature.alchemyDiscovery.message||'每项独立预览；加入多个目标后必须重算共享账本。');
    for(const row of feature.alchemyDiscovery.recipes||[]){const card=alchemyNode('details');card.append(alchemyNode('summary',row.name+' · '+(labels[row.availability]||row.availability)),alchemyNode('p','请求产出 '+row.target.quantity+' 件；'+alchemyChoiceText(row.target.choices)));for(const step of row.steps||[])card.append(alchemyNode('p',alchemyStepText(step),'muted'));for(const shortage of row.shortages||[])card.append(alchemyNode('p',alchemyShortageText(shortage),'rule-warning'));for(const pending of row.pending_conditions||[])card.append(alchemyNode('p','待确认：'+pending.condition,'rule-warning'));for(const boundary of row.outcome_boundaries||[])card.append(alchemyNode('p','结果边界：'+boundary.message,'rule-warning'));const button=alchemyButton('以这些明确选择加入目标',()=>{if(feature.alchemyDiscoveryGeneration!==feature.alchemyGeneration)throw new Error('候选条件已过时，请重新预览');addAlchemyTarget(row.target.recipe,String(row.target.quantity),row.target.choices);dom.toast('已加入目标；请重算共同库存与能量。');});button.disabled=stale;card.append(button);root.append(card);}
  }

  async function openAlchemyPlan(plan,result,rulesChanged,calculationError=''){
    const request=++feature.alchemyOpenRequest,generation=feature.alchemyGeneration,nav=store.navigationSerial;
    await loadAlchemy();
    if(request!==feature.alchemyOpenRequest||generation!==feature.alchemyGeneration||nav!==store.navigationSerial||modules.workspace.webEditingFrozen){
      if(nav===store.navigationSerial&&!modules.workspace.webEditingFrozen&&request===feature.alchemyOpenRequest)dom.inlineError(dom.$('#alchemy-error'),'读取期间炼金表单已有新编辑；当前原始输入仍保留，请核对后重新打开方案。');
      return false;
    }
    if(!feature.alchemyInitialized){dom.inlineError(dom.$('#alchemy-error'),'炼金资料暂未就绪；当前输入仍保留，请重试读取后再打开方案。');return false;}
    const raw=rawAlchemyParams(plan.params);validateAlchemyRaw(raw);applyAlchemyRaw(raw);
    feature.alchemySavedPlan=feature.alchemyClone(plan);feature.alchemySource=modules.workspace.cleanStoredOrigin(plan.origin);feature.alchemyResult=calculationError?null:feature.alchemyClone(result);
    feature.alchemyDirty=false;feature.alchemyUnsaved=false;resetAlchemyHistory();feature.alchemyRuleChanged=!!rulesChanged||plan.params.recipe_version!=='4.0.2';feature.alchemyDiscovery=null;
    feature.alchemyGeneration++;feature.alchemyRequest++;feature.alchemyDiscoveryRequest++;feature.alchemyPending=false;feature.alchemyPendingRequest=0;feature.alchemyDiscoveryPendingRequest=0;
    dom.$('#alchemy-calculate').disabled=false;dom.$('#alchemy-discover').disabled=false;
    renderAlchemyResult();renderAlchemyDiscovery();renderAlchemyOrigin();dom.inlineError(dom.$('#alchemy-error'),calculationError?'固定条件暂不能计算：'+calculationError+'。原始输入已保留，请修正后重新计算。':'');dom.$('#alchemy-targets').focus();return true;
  }

  function alchemyPlanSaved(plan,payload){const matches=feature.alchemyResult&&JSON.stringify(feature.alchemyResult.params)===JSON.stringify(payload.params)&&JSON.stringify(modules.workspace.cleanStoredOrigin(feature.alchemySource))===JSON.stringify(modules.workspace.cleanStoredOrigin(payload.source));if(matches){feature.alchemySavedPlan=feature.alchemyClone(plan);feature.alchemyUnsaved=feature.alchemyDirty;renderAlchemyOrigin();}}

  function saveAlchemyPlan(){if(!feature.alchemyResult||feature.alchemyDirty||feature.alchemyPending){dom.inlineError(dom.$('#alchemy-error'),'请先重新计算当前原始输入，再命名保存');return;}const name=feature.alchemyResult.format===2?(alchemyFamily(feature.alchemyResult.targets[0]?.recipe)?.name||'多目标炼金')+'规划':feature.alchemyResult.recipe.name+'规划';modules.workspace.openPlanSave({kind:'alchemy',entry:null,params:feature.alchemyClone(feature.alchemyResult.params),source:feature.alchemyClone(feature.alchemySource),note:feature.alchemySavedPlan?.note||''},feature.alchemySavedPlan?feature.alchemyClone(feature.alchemySavedPlan):null,name);}

  function alchemyDraftLabel(){return feature.alchemyDirty||feature.alchemyUnsaved?'炼金规划':null;}

  function captureAlchemyDraft(){return alchemyDraftLabel()?{raw:captureAlchemyRaw(),source:feature.alchemyClone(feature.alchemySource),saved_id:feature.alchemySavedPlan?.id||null,saved_revision:feature.alchemySavedPlan?.record_revision||null,saved_name:feature.alchemySavedPlan?.name??null,saved_origin:feature.alchemySavedPlan?.origin||null,note:feature.alchemySavedPlan?.note||''}:null;}

  async function prepareAlchemyDraft(draft,checkRecovery=()=>{}){
    if(!draft||typeof draft.note!=='string'||draft.note.length>1200||draft.saved_revision!=null&&(typeof draft.saved_revision!=='string'||draft.saved_revision!==''&&!/^[a-f0-9]{64}$/.test(draft.saved_revision))||draft.saved_name!=null&&(typeof draft.saved_name!=='string'||draft.saved_name.length>80)||draft.saved_id!=null&&(typeof draft.saved_id!=='string'||draft.saved_id.length>200))throw new Error('炼金备注、名称或原始关联版本不正确；当前编辑保留');const raw=validateAlchemyRaw(draft.raw),source=modules.workspace.cleanStoredOrigin(draft.source);const generation=feature.alchemyGeneration;
    const catalog=modules.workspace.workspaceState?.alchemy??(feature.alchemyInitialized?null:(await api.getJSON('/api/workspace')).alchemy);
    if(!feature.alchemyInitialized&&!catalog?.recipes?.length)throw new Error('炼金配方目录暂不可读；原副本保留。');
    checkRecovery();let saved=null;if(draft.saved_id){try{const latest=(await api.getJSON('/api/workspace/plan?'+new env.URLSearchParams({id:draft.saved_id}))).plan;if(latest.kind==='alchemy')saved={...latest,record_revision:draft.saved_revision||'',name:draft.saved_name??latest.name,origin:modules.workspace.cleanStoredOrigin(draft.saved_origin||latest.origin),note:draft.note};}catch(error){if(![400,404].includes(error.status))throw error;}}
    checkRecovery();if(generation!==feature.alchemyGeneration)throw new Error('恢复期间当前表单已修改，本次恢复未覆盖当前编辑；原副本保留');if(!saved&&draft.saved_id)saved={id:draft.saved_id,kind:'alchemy',name:draft.saved_name??'原关联炼金方案',record_revision:draft.saved_revision||'',origin:modules.workspace.cleanStoredOrigin(draft.saved_origin||source),note:draft.note};
    return ()=>{if(catalog)initializeAlchemy(catalog);installAlchemyRaw(raw);feature.alchemySavedPlan=saved;feature.alchemySource=source;feature.alchemyResult=null;resetAlchemyHistory();feature.alchemyDiscovery=null;feature.alchemyDirty=true;feature.alchemyUnsaved=true;feature.alchemyRuleChanged=!!raw.recipe_version&&raw.recipe_version!=='4.0.2';feature.alchemyGeneration++;feature.alchemyRequest++;feature.alchemyDiscoveryRequest++;renderAlchemyResult();renderAlchemyDiscovery();renderAlchemyOrigin();};
  }

  async function restoreAlchemyDraft(draft,checkRecovery=()=>{}){
    const apply=await prepareAlchemyDraft(draft,checkRecovery);checkRecovery();apply();
  }

  function rememberAlchemyPlanMetadata(draft,name,note){
    if(draft?.payload.kind!=='alchemy')return;
    const key=modules.workspace.planDraftKey(draft),original=modules.workspace.planMetaOriginals.get(key);
    if(original&&original.name===name&&original.note===note)feature.alchemyPlanMetadata.delete(key);
    else feature.alchemyPlanMetadata.set(key,{key,payload:feature.alchemyClone(draft.payload),existing:feature.alchemyClone(draft.existing),name,note});
    renderAlchemyPlanMetadata();
  }

  function clearAlchemyPlanMetadata(key){feature.alchemyPlanMetadata.delete(key);renderAlchemyPlanMetadata();}

  function captureAlchemyPlanMetadata(){return Array.from(feature.alchemyPlanMetadata.values()).map(feature.alchemyClone);}

  function restoreAlchemyPlanMetadata(rows){checkAlchemyPlanMetadata(rows);for(const row of rows)feature.alchemyPlanMetadata.set(row.key,feature.alchemyClone(row));renderAlchemyPlanMetadata();}

  function renderAlchemyPlanMetadata(){const root=dom.$('#alchemy-pending-meta');if(!root)return;root.replaceChildren();for(const row of feature.alchemyPlanMetadata.values())root.append(alchemyButton('继续名称 / 备注草稿：'+(row.name||'未命名方案'),()=>{modules.workspace.openPlanSave(feature.alchemyClone(row.payload),row.existing?feature.alchemyClone(row.existing):null,row.name,null,row.key);dom.$('#plan-name').value=row.name;dom.$('#plan-note').value=row.note;}));}

  function initAlchemy() {
    if(dom.$('#alchemy-form')){
      dom.$('#alchemy-form').addEventListener('submit',event=>{event.preventDefault();calculateAlchemy();});
      dom.$('#alchemy-recipe').addEventListener('change',()=>{alchemyEdit(()=>{if(feature.alchemyRaw.format!==2){const old=feature.alchemyRaw.resources;feature.alchemyRaw.recipe=dom.$('#alchemy-recipe').value;feature.alchemyRaw.resources=(alchemyRecipe()?.inputs||[]).map(row=>old.find(item=>item.id===row.id)||{id:row.id,quantity:'0',reserve:'0',origin:'manual'});}captureAlchemyFields();},dom.$('#alchemy-recipe'));renderAlchemyEditor();});
      for(const id of ['alchemy-energy','alchemy-energy-reserve','alchemy-batches'])dom.$('#'+id).addEventListener('input',()=>alchemyEdit(()=>{if(id==='alchemy-energy'&&feature.alchemyRaw.energy!==dom.$('#'+id).value)feature.alchemyRaw.energy_origin='manual';captureAlchemyFields();},dom.$('#'+id)));
      dom.$('#alchemy-use-resources').addEventListener('click',useAlchemyResources);dom.$('#alchemy-undo').addEventListener('click',undoAlchemyResources);dom.$('#alchemy-redo').addEventListener('click',redoAlchemyEdit);dom.$('#alchemy-save').addEventListener('click',saveAlchemyPlan);dom.$('#alchemy-reload-saved').addEventListener('click',()=>{if(feature.alchemySavedPlan)modules.workspace.confirmReloadSavedPlan(feature.alchemySavedPlan.id);});
      dom.$('#alchemy-copy').addEventListener('click',async()=>{try{if(feature.alchemyDirty||feature.alchemyPending||!feature.alchemyResult)throw new Error('请先计算当前条件');await env.navigator.clipboard.writeText(alchemyCopyText());dom.$('#alchemy-copy-status').textContent='已复制完整目标、明确选择、实例账本、单位、来源与保留预算';}catch(error){dom.$('#alchemy-copy-status').textContent='可在下方选择完整方案文本复制。'+error.message;}});
    }
  }

  return Object.assign(feature, {
    alchemyName, initializeAlchemy, loadAlchemy, captureAlchemyFields, captureAlchemyRaw,
    undoAlchemyResources, alchemyStateValue, alchemyParams, addAlchemyTarget, renderAlchemyEditor,
    rawAlchemyParams, validateAlchemyRaw, applyAlchemyRaw, convertAlchemyLegacy,
    renderAlchemyOrigin, calculateAlchemy, useAlchemyResources, discoverAlchemy, openAlchemyPlan,
    alchemyPlanSaved, saveAlchemyPlan, alchemyDraftLabel, captureAlchemyDraft, prepareAlchemyDraft,
    restoreAlchemyDraft, rememberAlchemyPlanMetadata, clearAlchemyPlanMetadata,
    captureAlchemyPlanMetadata, restoreAlchemyPlanMetadata, initAlchemy,
  });
}
