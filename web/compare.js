import { characterOptionalInteger } from './character.js';
import { escapeHTML } from './core/dom.js';

export function createCompare(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    compareCatalog: [],
    compareItems: [],
    compareSignature: '',
    compareRequest: 0,
    compareStamp: null,
    compareDirty: false,
    compareError: '',
    compareResultArgs: null,
    compareSavedPlan: null,
    compareFixed: false,
    compareResultFields: null,
    compareResultReferences: null,
    comparePending: false,
    compareSessionUnsaved: false,
    compareImportUndo: null,
    compareContextSerial: {a:0,b:0},
    compareContextState: {a:{},b:{}},
    compareCatalogState: 'idle',
    compareCatalogPending: null,
    compareCatalogError: '',
    compareOpenRequest: 0,
    compareEditGeneration: 0,
    compareRepairOriginal: null,
    comparisonPrefixes: {weapon:'items.weapon.melee.',missile:'items.weapon.missiles.',armor:'items.armor.',wand:'items.wands.',ring:'items.rings.'},
    comparisonPhysical: kind=>['weapon','missile','armor'].includes(kind),
    compareBudgetOrigin: '手填预算 · 未实际消耗资源',
    compareBudgetStamp: null,
    comparisonReady: null,
  };

  function comparisonFamily(identity){
    if(typeof identity!=='string'||identity.includes('$')||identity.endsWith('.ability'))return null;
    const kind=Object.keys(feature.comparisonPrefixes).find(kind=>identity.startsWith(feature.comparisonPrefixes[kind]));
    if(kind==='missile'&&(!/^items\.weapon\.missiles\.[a-z]+$/.test(identity)||identity.endsWith('.boomerang')))return null;
    return kind||null;
  }

  function refreshBudgetOrigin(){
    const enabled=dom.$('#compare-planning-enabled').checked;
    for(const key of ['upgrade','strength'])dom.$('#compare-'+key+'-budget').disabled=feature.comparePending||!enabled;
    dom.$('#compare-use-resources').disabled=feature.comparePending||!store.state?.data||!!store.state?.error;
    const changed=feature.compareBudgetStamp&&JSON.stringify(feature.compareBudgetStamp)!==JSON.stringify(modules.rules.calculationStamp());
    const strengthNote=modules.character.compareCharacterReference?'拟投入力量药剂先增加基础力量，再按每侧戒指和力大无穷天赋重新计算总力量。':'有效力量为所填力量加拟投入力量药剂数。';
    dom.$('#compare-budget-source').textContent=feature.compareBudgetOrigin+(feature.compareBudgetStamp?` · ${dom.fmtTime(feature.compareBudgetStamp.modified)}${changed||store.state?.stale?' · 旧快照，请重新核对':''}`:'')+'。A、B 独立使用同一可用预算，不表示同时花费；未实际消耗资源。'+strengthNote+'已计入当前条件的药剂不得重复投入。';
  }

  async function readComparisonCatalog(){
    const lists=await Promise.all(Object.values(feature.comparisonPrefixes).map(async q=>{
      const r=await env.fetch('/api/library?'+new env.URLSearchParams({q,category:'物品'}));
      if(!r.ok)throw new Error('装备资料暂时不可用');return (await r.json()).entries;
    }));
    return lists.flat().filter(r=>feature.comparisonFamily(r.id));
  }

  function initializeEquipmentComparison(retry=false){
    if(feature.compareCatalogState==='ready')return Promise.resolve(true);
    if(feature.compareCatalogPending)return feature.compareCatalogPending;
    if(feature.compareCatalogState==='failed'&&!retry)return Promise.reject(new Error(feature.compareCatalogError));
    const previous=feature.compareCatalogError,recovering=feature.compareCatalogState==='failed';feature.compareCatalogState='loading';
    feature.compareCatalogPending=(async()=>{try{
    feature.compareCatalog=await readComparisonCatalog();
    feature.compareCatalogState='ready';feature.compareCatalogError='';if(feature.compareError===previous)feature.compareError='';
    feature.compareSignature='';
    renderEquipmentComparison(recovering);
    return true;
    }catch(error){feature.compareCatalogState='failed';feature.compareCatalogError='装备资料读取失败；请点击「重试资料」，已有输入保留。';throw new Error(feature.compareCatalogError);
    }finally{feature.compareCatalogPending=null;feature.refreshComparisonOrigin();}})();
    return feature.compareCatalogPending;
  }

  function comparisonContextFailed(side){
    const item=feature.compareItems[Number(dom.$('#compare-'+side).value)],status=feature.compareContextState[side];
    return ['wand','ring'].includes(dom.$('#compare-kind').value)&&status.identity===item?.key&&status.serial===feature.compareContextSerial[side]&&status.status==='failed'&&dom.$('#compare-context-'+side).dataset.identity!==item?.key;
  }

  function comparisonLoadError(){
    if(feature.compareCatalogState==='failed')return feature.compareCatalogError;
    const failed=['a','b'].find(comparisonContextFailed);
    return failed?feature.compareContextState[failed].error:'';
  }

  function renderEquipmentComparison(preserveInputs=false,loadContext=true){
    const form=dom.$('#equipment-comparison');if(!form)return;
    const kind=dom.$('#compare-kind').value, prefix=feature.comparisonPrefixes[kind];
    const owned=(store.state?.data?.items||[]).filter(i=>(i.known||i.revealed===true)&&i.available===true&&feature.comparisonFamily(i.key)===kind);
    const sig=JSON.stringify([kind,store.state?.started,store.state?.active_slot,owned]);
    if(sig!==feature.compareSignature){
      feature.compareSignature=sig;
      const old=feature.compareItems,oldAugment={a:dom.$('#compare-augment-a').value,b:dom.$('#compare-augment-b').value};
      const previous={a:old[Number(dom.$('#compare-a').value)],b:old[Number(dom.$('#compare-b').value)]};
      const deliberate=side=>!!(dom.$('#compare-'+side).dataset.edited||['level','mastery','augment','tier','level-known','curse','pair','pair-level','pair-curse','resin','infusion','hardened'].some(field=>dom.$('#compare-'+field+'-'+side).dataset.manual)||dom.$$('#compare-context-'+side+' input').some(input=>input.dataset.manual));
      feature.compareItems=[...owned.map((i,n)=>({...i,token:`own:${i.key}:${i.location}:${n}`,owned:true})),
        ...feature.compareCatalog.filter(e=>feature.comparisonFamily(e.id)===kind).map(e=>({key:e.id,name:e.name,level:0,owned:false,token:'book:'+e.id}))];
      // A save has no durable item identity. An explicit comparison therefore
      // keeps its previous item and conditions as a reference, never rematches an
      // inventory index or an ambiguous same-type instance in a newer snapshot.
      const held={};
      for(const side of ['a','b']){const item=previous[side];if(item?.key.startsWith(prefix)&&(item.owned||item.reference)&&deliberate(side)){held[side]={...item,owned:false,reference:true,token:item.reference?item.token:'reference:'+side+':'+item.token};feature.compareItems.push(held[side]);}}
      for(const suffix of ['a','b']){
        const select=dom.$('#compare-'+suffix),prior=(held[suffix]||previous[suffix])?.token;
        select.innerHTML=feature.compareItems.map((i,n)=>`<option value="${n}">${escapeHTML((i.reference?`固定装备参考 · ${i.location} · ${i.name}`:i.owned?`${i.location} · ${i.name}${i.level===null?' · 等级未知':''}${i.revealed?' · 已主动揭示':''}`:`图鉴 · ${i.name}`)+(i.user_note?.title?' · 用户记录：'+i.user_note.title:''))}</option>`).join('');
        const index=held[suffix]?feature.compareItems.indexOf(held[suffix]):feature.compareItems.findIndex(i=>i.token===prior);
        const edited=index>=0&&deliberate(suffix);
        const equipped=feature.compareItems.findIndex(i=>i.owned&&i.location===(kind==='armor'?'护甲':'主武器'));
        const chosen=suffix==='a'&&!edited&&equipped>=0?equipped:index;
        const retained=chosen>=0&&chosen===index;
        select.value=String(chosen>=0?chosen:suffix==='b'&&owned.length>1?1:0);
        const augment=dom.$('#compare-augment-'+suffix);
        augment.innerHTML=(kind==='armor'?[['NONE','无强化'],['EVASION','闪避'],['DEFENSE','防御']]:['weapon','missile'].includes(kind)?[['NONE','无强化'],['SPEED','速度'],['DAMAGE','伤害']]:[['NONE','不适用']]).map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
        const preserve=retained||(preserveInputs&&!previous[suffix]);
        if(preserve&&(augment.dataset.manual||augment.dataset.edited))augment.value=oldAugment[suffix];
        fillCompareChoice(suffix,preserve,loadContext);
      }
      feature.compareDirty=true;
    }
    const strength=dom.$('#compare-strength'),latestStrength=String(modules.character.currentCharacterStrength());
    if(!strength.dataset.edited&&!feature.compareFixed)modules.character.followComparisonCharacter();
    if(!strength.dataset.edited && String(strength.value)!==latestStrength){strength.value=latestStrength;feature.compareDirty=true;}
    dom.$('#compare-follow-strength').disabled=!store.state?.data;
    const physical=feature.comparisonPhysical(kind);dom.$('#compare-investment-mode').querySelector('option[value="min_strength"]').disabled=!physical;if(!physical)dom.$('#compare-investment-mode').value='all';
    feature.refreshComparisonOrigin();
  }

  function fillCompareChoice(suffix,preserveManual=false,loadContext=true){
    const item=feature.compareItems[Number(dom.$('#compare-'+suffix).value)];
    const level=dom.$('#compare-level-'+suffix),mastery=dom.$('#compare-mastery-'+suffix),augment=dom.$('#compare-augment-'+suffix),tier=dom.$('#compare-tier-'+suffix);
    if(!preserveManual)for(const input of [level,mastery,augment,tier])delete input.dataset.manual;
    // A restored field is deliberately held even when its original source was automatic.
    const held=input=>!!(input.dataset.manual||(preserveManual&&input.dataset.edited));
    if(!held(level))level.value=item?.level??0;
    if(!held(mastery))mastery.checked=!!item?.mastery;
    dom.$('#compare-tier-label-'+suffix).hidden=!/^items\.armor\.(warrior|mage|rogue|huntress|duelist|cleric)armor$/.test(item?.key||'');
    if(!held(tier))tier.value=item?.tier||3;
    const kind=dom.$('#compare-kind').value,physical=feature.comparisonPhysical(kind);level.min=physical?'-100':'0';
    const owned=!!(item?.owned||item?.reference),effect=item?.equipment_state?.effect_id;
    for(const key of ['resin','infusion','hardened']){
      const input=dom.$('#compare-'+key+'-'+suffix);if(!preserveManual)delete input.dataset.manual;if(held(input))continue;
      if(key==='resin')input.value=kind==='wand'&&owned?String(item.alchemy_state?.resin_bonus??''):'0';
      if(key==='hardened')input.value=physical&&owned?(item.equipment_state?.hardened===true?'1':item.equipment_state?.hardened===false?'0':'unknown'):'0';
      if(key==='infusion')input.value=!owned?'0':kind==='wand'?(item.cursed===false?'0':'unknown'):physical?(effect&&!effect.includes('.curses.')||!effect&&item.cursed===false?'0':'unknown'):'0';
    }
    dom.$('#compare-upgrade-context-'+suffix).hidden=!(physical||kind==='wand');
    dom.$('#compare-resin-label-'+suffix).hidden=kind!=='wand';dom.$('#compare-hardened-label-'+suffix).hidden=!physical;
    if(kind==='missile'&&!preserveManual)dom.$('#compare-level-known-'+suffix).checked=!!(item?.owned||item?.reference)&&item.level!==null;
    mastery.closest('label').hidden=!physical;augment.closest('label').hidden=!physical;
    dom.$('#compare-conditional-'+suffix).hidden=physical;dom.$('#compare-ring-pair-'+suffix).hidden=kind!=='ring';
    if(!physical){mastery.checked=false;augment.value='NONE';if(!preserveManual){dom.$('#compare-pair-'+suffix).checked=false;dom.$('#compare-pair-level-'+suffix).value='0';dom.$('#compare-pair-curse-'+suffix).value='0';dom.$('#compare-level-known-'+suffix).checked=owned&&item.level!==null;dom.$('#compare-curse-'+suffix).value=owned?(item.cursed===true?'1':item.cursed===false?'0':'unknown'):'0';}if(loadContext)loadComparisonContext(suffix,item);}
    const allowed=kind==='armor'?['NONE','EVASION','DEFENSE']:['weapon','missile'].includes(kind)?['NONE','SPEED','DAMAGE']:['NONE'];
    if(!held(augment))augment.value=allowed.includes(item?.augmentation)?item.augmentation:'NONE';
    refreshCompareChoiceOrigin(suffix);
  }

  function refreshCompareChoiceOrigin(suffix){
    const item=feature.compareItems[Number(dom.$('#compare-'+suffix).value)];
    const level=dom.$('#compare-level-'+suffix),mastery=dom.$('#compare-mastery-'+suffix),augment=dom.$('#compare-augment-'+suffix),tier=dom.$('#compare-tier-'+suffix);
    const manual=[level,mastery,augment,tier].some(i=>i.dataset.manual);
    dom.$('#compare-origin-'+suffix).textContent=manual?'手填条件保留，请按游戏画面核对':item?.reference?(item.revealed?'来自先前主动揭示的存档装备条件，请核对':'保存的装备参考，请核对所填条件'):item?.owned?(item.revealed?'已主动揭示存档装备条件；游戏鉴定状态未改变':item.level===null?'等级未知，先按+0试算':'已带入已知等级、精通/强化及原护甲阶数'):'图鉴示例，请填写要比较的等级与条件';
    if(item?.reference)dom.$('#compare-origin-'+suffix).textContent+='。固定装备参考；新快照不会替换这件装备或条件，需更新时请明确重新选择。';
    if(feature.compareFixed&&!manual&&Number(level.value)===feature.compareSavedPlan?.params?.['level_'+suffix])dom.$('#compare-origin-'+suffix).textContent=feature.compareSavedPlan.origin?.fields?.['level_'+suffix]||'保存等级 · 固定参考';
  }

  function refreshComparisonApplicability(){
    const kind=dom.$('#compare-kind').value,physical=feature.comparisonPhysical(kind),conditional=['wand','ring'].includes(kind);
    dom.$('#compare-combat-conditions').hidden=kind!=='weapon';
    for(const input of dom.$$('#compare-target-fields input'))input.disabled=feature.comparePending||kind!=='weapon'||!dom.$('#compare-combat-enabled').checked||!dom.$('#compare-target-enabled').checked;
    dom.$('#compare-target-enabled').disabled=feature.comparePending||kind!=='weapon'||!dom.$('#compare-combat-enabled').checked;
    for(const side of ['a','b']){
      const item=feature.compareItems[Number(dom.$('#compare-'+side).value)];
      for(const key of ['mastery','augment'])dom.$('#compare-'+key+'-'+side).disabled=feature.comparePending||!physical;
      dom.$('#compare-tier-'+side).disabled=feature.comparePending||!/^items\.armor\.(warrior|mage|rogue|huntress|duelist|cleric)armor$/.test(item?.key||'');
      for(const key of ['level-known','curse'])dom.$('#compare-'+key+'-'+side).disabled=feature.comparePending||!conditional;
      dom.$('#compare-resin-'+side).disabled=feature.comparePending||kind!=='wand';
      dom.$('#compare-infusion-'+side).disabled=feature.comparePending||!(physical||kind==='wand');
      dom.$('#compare-hardened-'+side).disabled=feature.comparePending||!physical;
      const paired=kind==='ring'&&dom.$('#compare-pair-'+side).checked,shared=!!modules.character.compareCharacterReference;
      dom.$('#compare-pair-'+side).disabled=feature.comparePending||kind!=='ring'||shared;
      for(const key of ['pair-level','pair-curse'])dom.$('#compare-'+key+'-'+side).disabled=feature.comparePending||!paired||shared;
      const applicable=conditional&&dom.$('#compare-context-'+side).dataset.identity===item?.key;
      for(const input of dom.$$('#compare-context-'+side+' input'))input.disabled=feature.comparePending||!applicable;
    }
    dom.$('#compare-scene-slot').disabled=feature.comparePending||kind!=='ring'||!(modules.character.compareCharacterReference);
    dom.$('#compare-investment-mode').disabled=feature.comparePending||!dom.$('#compare-planning-enabled').checked;
  }

  function refreshComparisonOrigin(){
    refreshBudgetOrigin();
    const loadingError=comparisonLoadError(),retry=dom.$('#compare-retry');retry.hidden=!loadingError;
    retry.disabled=feature.comparePending||!!feature.compareCatalogPending||['a','b'].some(side=>feature.compareContextState[side].serial===feature.compareContextSerial[side]&&feature.compareContextState[side].status==='loading');
    const target=dom.$('#compare-status');if(!target)return;
    const changed=feature.compareStamp&&(!store.state?.data||['modified','slot','mode','revision','started'].some(k=>feature.compareStamp[k]!==modules.rules.calculationStamp()?.[k]));
    const old=feature.compareStamp&&(changed||store.state?.stale);
    target.className=feature.compareError||loadingError||old||feature.compareDirty?'rule-warning':'muted';
    target.textContent=feature.compareError||loadingError|| (feature.compareDirty?(dom.$('#compare-result').childElementCount?'条件已变化，请点击比较；已有表格仍使用上次条件。':'请选择装备和条件，再点击比较。'):old?'角色快照已变化或过期，请核对力量与装备，再比较。':'按所填条件比较；请核对游戏面板。');
    target.textContent+=(modules.character.compareCharacterReference)?' 力量按所带入的共享角色条件逐侧计算。':dom.$('#compare-strength').dataset.edited?' 力量保持所填值，需更新时请带入最新角色。':store.state?.data?' 力量使用当前公开角色条件；未确认的总力量需补全条件或明确手填。':' 没有角色快照，力量10为示例，请填写游戏中的数值。';
    modules.character.renderComparisonCharacterReference();
    refreshComparisonApplicability();
    if(feature.compareFixed)target.textContent+=` 固定参考。${modules.workspace.originLabel(modules.character.compareCharacterReference?.source||feature.compareSavedPlan?.origin)}`;
  }

  function canonicalComparisonParams(args){return Object.fromEntries(Object.entries(args).map(([key,value])=>[key,['character_scene','target_context'].includes(key)?(typeof value==='string'?JSON.parse(value):modules.character.characterClone(value)):key==='scene_ring_slot'?Number(value):/^level_known_[ab]$/.test(key)?String(value):key==='strength'||key.endsWith('_budget')||key.startsWith('level_')||key.startsWith('tier_')||/^(hp|max_hp|hero_level|depth|target_hp|target_max_hp|enemy_exp|minor|major|charges|ring_pair_level|resin)_[ab]$/.test(key)?Number(value):String(value)]));}

  function cellsText(cells){return (cells||[]).map(cell=>`${cell.label}：${modules.rules.displayNumber(cell.value)} ${cell.unit||''}${cell.condition?'；条件：'+cell.condition:''}`).join('\n');}

  function comparisonBranchesHTML(branches,title){
    if(!branches?.length||branches.length<2)return '';
    return `<details><summary>${escapeHTML(title)}</summary>${branches.map(branch=>modules.rules.exampleHTML({title:`等级 ${branch.level>=0?'+':''}${branch.level} · ${branch.condition}`,values:branch.metric_rows,note:branch.condition})).join('')}</details>`;
  }

  function comparisonBranchesText(branches){return branches?.length>1?branches.flatMap(branch=>[`条件分支 · 等级 ${branch.level}：${branch.condition}`,feature.cellsText(branch.metric_rows)]):[];}

  function comparisonReferences(){
    if(['a','b'].some(side=>!feature.compareItems[Number(dom.$('#compare-'+side).value)]))return null;
    return Object.fromEntries(['a','b'].map(side=>{const item=feature.compareItems[Number(dom.$('#compare-'+side).value)];
      return [side,{id:item.key,name:item.name,effect_id:item.equipment_state?.effect_id||null,user_note:item.user_note?JSON.parse(JSON.stringify(item.user_note)):null}];}));
  }

  function comparisonReferenceItem(reference,identity,side,catalog=feature.compareCatalog){
    if(!reference||reference.id!==identity||typeof reference.name!=='string'||!reference.name.trim()||reference.name.length>200||Object.keys(reference).some(key=>!['id','name','effect_id','user_note'].includes(key)))throw new Error('装备公开参考与原对象不匹配；草稿保留。');
    if(reference.effect_id!==null&&(typeof reference.effect_id!=='string'||!/^[a-z0-9_.\-$]{1,300}$/.test(reference.effect_id)))throw new Error('装备效果参考格式不正确；草稿保留。');
    const note=reference.user_note;
    if(note!==null&&(!note||Object.keys(note).sort().join(',')!=='body,scope,title'||typeof note.title!=='string'||note.title.length>50||typeof note.body!=='string'||note.body.length>500||!['specific_item','item_type'].includes(note.scope)))throw new Error('装备用户记录格式不正确；草稿保留。');
    return {key:identity,name:reference.name,owned:false,reference:true,unavailable:!catalog.some(item=>item.id===identity),location:'保存的公开对象',token:'saved-reference:'+side+':'+identity,equipment_state:{effect_id:reference.effect_id},user_note:note?JSON.parse(JSON.stringify(note)):null};
  }

  function comparisonReferencesText(references){
    if(!references)return '';
    return ['公开装备固定参考（名称对应捕获时快照；效果身份仅用于辨认，未计其额外附魔 / 诅咒收益；数值以所填支持条件为准）',...['a','b'].map(side=>{const item=references[side];return side.toUpperCase()+' · '+item.name+(item.effect_id?'；公开效果：'+item.effect_id:'')+(item.user_note?'；用户记录（非游戏事实）：'+item.user_note.title+'\n'+item.user_note.body:'');})].join('\n');
  }

  function comparisonNumber(value,unit='',signed=false){
    if(typeof value!=='number'&&(typeof value!=='string'||!/^[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?$/i.test(value)))return String(value??'待确认');
    const num=Number(value),multiplier=unit==='倍'||unit==='×';
    const display=multiplier&&(num===0||Math.abs(num)>=.005)?num.toFixed(2):modules.rules.displayNumber(num);
    return (signed&&num>0?'+':'')+display+(multiplier?'×':unit?' '+unit:'');
  }

  function comparisonMatrix(rows){
    const minimum=rows.find(row=>row.id==='damage_min'),maximum=rows.find(row=>row.id==='damage_max');
    let displayRows=rows;
    if(minimum?.raw&&maximum?.raw&&minimum.unit===maximum.unit&&minimum.condition===maximum.condition){
      const range=minimum.raw.map((low,i)=>Number.isFinite(low)&&Number.isFinite(maximum.raw[i])?[low,maximum.raw[i]]:null);
      displayRows=[{...minimum,id:'base_damage_range',label:'基础伤害范围',raw:range,values:range.map((v,i)=>v?v.join('–'):minimum.values[i]),difference:'见范围 / 条件'},...rows.filter(row=>row!==minimum&&row!==maximum)];
    }
    const body=displayRows.map(row=>{
      const ranges=(row.raw||[]).filter(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(Number.isFinite));
      const limit=Math.max(1,...ranges.flat());
      const cell=i=>{
        const pair=row.raw?.[i];
        if(!ranges.includes(pair))return escapeHTML(comparisonNumber(row.values[i],row.unit));
        const start=Math.max(1,Math.min(12,Math.floor(pair[0]/limit*12)+1));
        const end=Math.max(start+1,Math.min(13,Math.ceil(pair[1]/limit*12)+1));
        const fill=pair[1]>0?`<i class="range-start-${start} range-end-${end}"></i>`:'';
        const bar=row.unit==='HP'?`<span class="damage-range" aria-hidden="true">${fill}</span>`:'';
        return `${escapeHTML(pair.map(n=>modules.rules.displayNumber(n)).join('–')+' '+row.unit)}${bar}`;
      };
      const pair=i=>`<td><div class="metric-pair"><span>${cell(i)}</span><span class="metric-arrow">→</span><strong>${cell(i+1)}</strong></div></td>`;
      let delta=comparisonNumber(row.difference,row.unit,true),benefit=0;
      const a=row.raw?.[0],b=row.raw?.[2];
      if(Number.isFinite(a)&&Number.isFinite(b)){
        if(['strength_requirement','strength_deficit','attack_delay'].includes(row.id))benefit=a-b;
        if(['accuracy_multiplier','attack_reach','damage_min','damage_max'].includes(row.id))benefit=b-a;
      }
      if(row.id==='sneak_allowed'&&['是','否'].includes(a)&&['是','否'].includes(b)&&a!==b){
        benefit=b==='是'?1:-1;delta=benefit>0?'可偷袭':'失去偷袭';
      }
      if(ranges.includes(row.raw?.[0])&&ranges.includes(row.raw?.[2])&&row.difference!=='不适用'){
        const change=b.map((value,i)=>value-a[i]);
        delta=change.map(n=>comparisonNumber(n,'',true)).join(' / ')+' '+(row.unit||'');
        if(row.unit==='HP'&&(change.every(n=>n>=0)||change.every(n=>n<=0)))benefit=change[0]+change[1];
      }
      return `<tr><th scope="row">${escapeHTML(row.label)}</th>${pair(0)}${pair(2)}<td><span class="metric-delta${benefit>0?' gain':benefit<0?' loss':''}">${escapeHTML(delta)}</span></td></tr>`;
    }).join('');
    return `<div class="table-scroll comparison-matrix" tabindex="0" aria-label="装备数值对比"><table><thead><tr><th>对比指标</th><th>A · 当前 → 升级一次</th><th>B · 当前 → 升级一次</th><th>当前 B − A</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function comparisonOverview(result,references){
    const metric=(rows,id)=>rows?.find(cell=>cell.id===id)?.raw;
    const crossed=[];
    const cards=result.choices.map((choice,index)=>{
      const side=index?'b':'a',letter=side.toUpperCase(),deficit=metric(choice.current_metrics,'strength_deficit');
      const requirement=metric(choice.current_metrics,'strength_requirement');
      const branches=choice.upgrade_branches?.length?choice.upgrade_branches:[{metric_rows:choice.upgraded_metrics}];
      if(deficit>0&&!choice.upgrade_pending&&branches.every(branch=>metric(branch.metric_rows,'strength_deficit')===0))crossed.push(letter);
      const origin=feature.compareResultFields?.['level_'+side]||'来源待确认';
      const [tone,label]=modules.rules.parameterSource(origin);
      const strength=Number.isFinite(deficit)?`<span class="threshold ${deficit?'short':'met'}">${deficit?'力量缺口 '+deficit:'力量已达标'}${Number.isFinite(requirement)?' · 需求 '+requirement:''}</span>`:'';
      const name=references?.[side]?.name||choice.name;
      const level=Number.isFinite(choice.level)?(choice.level>=0?'+':'')+choice.level:'待确认';
      return `<article class="duel-card">${modules.references.referenceImageHTML(choice.id||references?.[side]?.id,name,true)}<div><span class="duel-side">${letter}</span> <strong>${escapeHTML(choice.name)} ${escapeHTML(level)}</strong> <span class="source-badge" data-source="${tone}" title="${escapeHTML(origin)}">${label}</span><div>${strength}</div><small>${escapeHTML(result.explanation?.choices?.[index]?.summary||origin)}</small></div></article>`;
    });
    const branchNotes=result.choices.flatMap((choice,i)=>choice.upgrade_branches?.length>1?[(i?'B':'A')+' 的升级列按「'+choice.upgrade_branches[0].condition+'」显示，其余分支见完整依据。']:[]);
    const title=crossed.length?crossed.join('、')+' 升级一次可跨越力量门槛':'当前取舍';
    return `<div class="duel">${cards[0]}<b class="duel-vs" aria-hidden="true">VS</b>${cards[1]}</div><section class="duel-conclusion${crossed.length?' achieved':''}"><h3>${escapeHTML(title)}</h3><p>${escapeHTML(result.explanation?.tradeoff||'按所填条件比较两件装备。')}</p>${branchNotes.map(note=>`<p class="muted">${escapeHTML(note)}</p>`).join('')}</section>`;
  }

  function renderComparisonResult(result,references=feature.compareResultReferences){
    const signed=n=>n===null?'待确认':n>=0?'+'+n:String(n),upgraded=choice=>choice.upgraded_level===undefined?choice.level+1:choice.upgraded_level,[a,b]=result.choices;
    const columns=['数值与单位',`${a.name} ${signed(a.level)}`,`${a.name} 升级后 ${signed(upgraded(a))}`,`${b.name} ${signed(b.level)}`,`${b.name} 升级后 ${signed(upgraded(b))}`,'B 相对 A（当前）'];
    const explanation=result.explanation;
    const boundary=[...new Set([result.notice,explanation?.boundary].filter(Boolean))].join(' ');
    const characters=result.choices.map((choice,index)=>choice.character_scene?`<p>${index?'B':'A'} · ${escapeHTML(modules.character.characterSummary(choice.character_scene))} · 升级后 ${escapeHTML(choice.upgrade_pending?'待确认':modules.character.characterSummary(choice.upgraded_character_scene))} · ${escapeHTML(choice.character_scene.replacement)} · ${escapeHTML(choice.character_scene.assumption)}</p>`:'').join('');
    const rawRows=result.rows.map(row=>{
      const phases=row.values.map((value,i)=>{
        const raw=row.raw?.[i];
        return Array.isArray(raw)?raw.join('–'):String(raw??value);
      });
      return `<tr><th scope="row">${escapeHTML(row.label)} ${escapeHTML(row.unit||'')}</th>${[...phases,row.difference].map(v=>`<td>${escapeHTML(v)}</td>`).join('')}</tr>`;
    }).join('');
    const details=`<details class="comparison-current"><summary>完整数值与适用条件</summary><p>${escapeHTML(boundary)}</p>${characters}${references?`<pre class="user-note">${escapeHTML(comparisonReferencesText(references))}</pre>`:''}
      <div class="table-scroll" tabindex="0" aria-label="原始精度"><table><thead><tr>${columns.map(c=>`<th>${escapeHTML(c)}</th>`).join('')}</tr></thead><tbody>${rawRows}</tbody></table></div>
      ${comparisonConditionsHTML(result.rows)}
      ${(explanation?.choices||[]).map((choice,i)=>choice.timing_and_accuracy?`<p><strong>${i?'B':'A'}</strong> · ${escapeHTML(choice.timing_and_accuracy)}</p>`:'').join('')}
      ${result.choices.map((choice,i)=>choice.after_curse_removed&&!choice.upgrade_branches?.length?modules.rules.exampleHTML({title:`${i?'B':'A'} · 升级后已解咒的条件分支（不保证成功）`,values:choice.after_curse_removed,note:'法杖和戒指每次升级有 1/3 概率解咒。'}):'').join('')}
      ${result.choices.map((choice,i)=>comparisonBranchesHTML(choice.upgrade_branches,`${i?'B':'A'} · 升级一次的条件分支`)).join('')}</details>`;
    const risk=['weapon','armor'].includes(result.family)?`<p class="muted">命中倍率不是最终命中概率。普通未硬化附魔的损失风险参考 · A ${escapeHTML(a.upgrade_risk??'—')}% / B ${escapeHTML(b.upgrade_risk??'—')}%。</p>`:'';
    dom.$('#compare-result').innerHTML=comparisonOverview(result,references)+comparisonMatrix(result.rows)+risk+renderPlanningResult(result.planning)+details;
    const text=[`游戏资料 ${result.version}`,result.notice,...result.choices.flatMap((choice,index)=>[`${index?'B':'A'} ${choice.name} ${signed(choice.level)} 当前`,feature.cellsText(choice.current_metrics),`升级一次 ${signed(upgraded(choice))}`,feature.cellsText(choice.upgraded_metrics),...(choice.after_curse_removed&&!choice.upgrade_branches?.length?['已解咒条件分支（不保证）',feature.cellsText(choice.after_curse_removed)]:[]),...comparisonBranchesText(choice.upgrade_branches)]),...result.rows.map(row=>`${row.label}：B-A ${row.difference} ${row.unit||''}；${row.condition||''}`)];
    for(const [index,choice] of result.choices.entries())if(choice.character_scene)text.push(`${index?'B':'A'} 角色条件：${modules.character.characterSummary(choice.character_scene)}；${choice.character_scene.replacement}；升级后：${choice.upgrade_pending?'待确认注魔条件':modules.character.characterSummary(choice.upgraded_character_scene)}`);
    if(result.planning){text.push(`投入模式 ${result.planning.mode==='min_strength'?'最小力量门槛':'完整投入'}，卷轴预算 ${result.planning.upgrade_budget}，拟投入力量药剂 ${result.planning.strength_budget}，有效力量 ${result.planning.effective_strength}`,result.planning.notice);for(const choice of result.planning.choices)for(const row of choice.alternatives||[]){text.push(`${choice.name} 投入${row.upgrades}张卷轴，最终等级${row.level}，剩余${row.remaining_upgrades}张，拟投入力量药剂${row.spent_strength}瓶，剩余${row.remaining_strength}瓶`,feature.cellsText(row.metric_rows),...(row.changes||[]).map(c=>`${c.label}变化：${c.before} → ${c.after}；Δ ${c.difference} ${c.unit||''}；${c.condition||''}`),...(row.after_curse_removed&&!row.upgrade_branches?.length?['已解咒条件分支（不保证）',feature.cellsText(row.after_curse_removed)]:[]),...comparisonBranchesText(row.upgrade_branches));}}
    if(feature.compareSavedPlan?.note)text.push('用户用途 / 假设（非游戏事实）：'+feature.compareSavedPlan.note);
    if(references)text.unshift(comparisonReferencesText(references));
    dom.$('#compare-copy-text').textContent=text.join('\n');dom.$('#compare-copy-status').textContent='';
  }

  function comparisonConditionsHTML(cells){
    const groups=new Map();
    for(const cell of cells){const condition=cell.condition||'见所填条件';if(!groups.has(condition))groups.set(condition,[]);groups.get(condition).push(cell.label+(cell.unit?'（'+cell.unit+'）':''));}
    return groups.size?`<details class="comparison-conditions"><summary>查看逐项单位与生效条件（相同条件合并）</summary>${[...groups].map(([condition,labels])=>`<p><strong>${escapeHTML(labels.join('、'))}</strong>：${escapeHTML(condition)}</p>`).join('')}</details>`:'';
  }

  function renderPlanningResult(planning){
    if(!planning)return '';
    const choices=planning.choices||[];
    const summary=(choice,index)=>`<article class="resource-card"><h3>${index?'B':'A'} · ${escapeHTML(choice.name)}</h3>${choice.upgrade_pending?'<p>先确认诅咒注魔条件，最小力量门槛尚未计算。</p>':choice.needed_upgrades!==undefined?`<p>最小力量门槛需 ${choice.needed_upgrades===null?'超出等级范围':escapeHTML(choice.needed_upgrades)+' 张卷轴'}；${choice.within_budget?'预算足够达标':'预算内仍有力量缺口'}。</p>`:''}<p>最终等级 ${choice.planned_level===null?'待确认':escapeHTML(choice.planned_level)} · 投入 ${escapeHTML(choice.spent_upgrades)} 张卷轴 · 剩余 ${escapeHTML(choice.remaining_upgrades)} 张。</p><p class="muted">${escapeHTML(choice.explanation)}</p></article>`;
    const tables=choices.map((choice,index)=>{
      const alternatives=choice.alternatives||[],cells=choice.metric_rows||[],labels=cells.map(c=>c.label);
      return `<article class="resource-card budget-table"><h3>${index?'B':'A'} · ${escapeHTML(choice.name)} · 预算内各投入</h3>${alternatives.length?modules.rules.exampleHTML({title:'完整数值与相对当前变化',columns:['投入卷轴','最终等级','剩余卷轴','投入力量药剂','剩余拟投入药剂',...cells.map(c=>c.label+(c.unit?'（'+c.unit+'）':''))],rows:alternatives.map(row=>[row.upgrades,row.level,row.remaining_upgrades,row.spent_strength,row.remaining_strength,...labels.map(label=>{const c=row.metric_rows.find(c=>c.label===label),change=row.changes.find(c=>c.label===label);return c?`${comparisonNumber(c.value)}${change?'；Δ '+comparisonNumber(change.difference,'',true):''}`:'不适用';})])}):'<p>此条件下暂无可确认的投入结果，请先核对上方提示。</p>'}${comparisonConditionsHTML(cells)}<details><summary>选定模式的规划后数值</summary>${modules.rules.exampleHTML({title:'规划后数值',values:cells,compact_conditions:true})}</details>${alternatives.some(row=>row.after_curse_removed&&!row.upgrade_branches?.length)?`<details><summary>各投入下已解咒的条件分支（非保证）</summary>${alternatives.filter(row=>row.after_curse_removed).map(row=>modules.rules.exampleHTML({title:`投入 ${row.upgrades} 张 · 等级 ${row.level} · 已解咒`,values:row.after_curse_removed,compact_conditions:true})).join('')}</details>`:''}${alternatives.some(row=>row.upgrade_branches?.length>1)?`<details><summary>各投入下的等级与条件分支</summary>${alternatives.map(row=>comparisonBranchesHTML(row.upgrade_branches,`投入 ${row.upgrades} 张卷轴`)).join('')}</details>`:''}${alternatives.some(row=>row.character_scene)?`<details><summary>每个投入的角色力量来源</summary>${alternatives.filter(row=>row.character_scene).map(row=>`<p>投入 ${escapeHTML(row.upgrades)} 张：${escapeHTML(modules.character.characterSummary(row.character_scene))}；${escapeHTML(row.character_scene.replacement)}</p>`).join('')}</details>`:''}</article>`;
    }).join('');
    return `<section class="comparison-explanation"><h3>预算规划 · ${planning.mode==='min_strength'?'最小力量门槛':'完整投入 0 到预算'}</h3><p>升级卷轴预算 ${escapeHTML(planning.upgrade_budget)} · 拟投入力量药剂 ${escapeHTML(planning.strength_budget)} · 规划有效力量 ${escapeHTML(planning.effective_strength)}。未实际消耗资源。</p><div class="restore-comparison">${choices.map(summary).join('')}</div><div class="restore-comparison">${tables}</div><p class="muted">${escapeHTML(planning.notice)}</p></section>`;
  }

  async function fillComparisonParams(params,isCurrent=()=>true,references=null,allowUnavailable=false){
    const nav=store.navigationSerial;await initializeEquipmentComparison(true);if(!isCurrent()||nav!==store.navigationSerial)return false;
    const kind=feature.comparisonFamily(params.id_a)||(allowUnavailable?(feature.comparisonFamily(params.id_b)||'weapon'):null);
    if(!kind)throw new Error('此装备没有普通比较入口；请查资料确认支持范围。');
    const entries=['a','b'].map(side=>feature.compareCatalog.find(item=>item.id===params['id_'+side]&&item.id.startsWith(feature.comparisonPrefixes[kind])));
    if(entries.some(item=>!item)&&!allowUnavailable)throw new Error('此装备没有普通比较入口；请查资料确认支持范围。');
    // Fetch and validate every schema before applying any saved field.
    const contexts=await Promise.all(entries.map(async (item,index)=>item&&['wand','ring'].includes(kind)?comparisonContextMarkup(await api.getJSON('/api/values?'+new env.URLSearchParams({id:item.id})),item.id,index?'b':'a'):null));
    if(!isCurrent()||nav!==store.navigationSerial)return false;
    dom.$('#compare-kind').value=kind;feature.compareSignature='';renderEquipmentComparison();
    for(const [position,suffix] of ['a','b'].entries()){
      let index=feature.compareItems.findIndex(i=>i.key===params['id_'+suffix]&&!i.owned);
      if(!entries[position]){const item={...(references?comparisonReferenceItem(references[suffix],params['id_'+suffix],suffix):{}),key:params['id_'+suffix],name:'不可用原装备 · '+(references?.[suffix]?.name||params['id_'+suffix]),level:params['level_'+suffix],owned:false,reference:true,unavailable:true,token:'unavailable:'+suffix};feature.compareItems.push(item);index=feature.compareItems.length-1;dom.$('#compare-'+suffix).innerHTML+=`<option value="${index}">${escapeHTML(item.name)}（请选择支持的替换装备）</option>`;}
      else if(references){const item=comparisonReferenceItem(references[suffix],params['id_'+suffix],suffix);feature.compareItems.push(item);index=feature.compareItems.length-1;dom.$('#compare-'+suffix).innerHTML+=`<option value="${index}">${escapeHTML(item.name+(item.user_note?.title?' · 用户记录：'+item.user_note.title:''))}</option>`;}
      const target=dom.$('#compare-context-'+suffix);feature.compareContextSerial[suffix]++;
      target.dataset.identity=contexts[position]===null?'':entries[position].id;target.innerHTML=contexts[position]||'';
      dom.$('#compare-'+suffix).value=String(index);dom.$('#compare-'+suffix).dataset.edited='true';fillCompareChoice(suffix);
      for(const field of ['level','tier','augment','mastery']){const input=dom.$('#compare-'+field+'-'+suffix);input.dataset.manual='true';if(field==='mastery')input.checked=params['mastery_'+suffix]==='1';else input.value=String(params[field+'_'+suffix]);}fillCompareChoice(suffix,true);
      for(const key of ['resin','infusion','hardened']){const input=dom.$('#compare-'+key+'-'+suffix);input.value=String(params[key+'_'+suffix]??'0');input.dataset.manual='true';}
      if(kind==='missile')dom.$('#compare-level-known-'+suffix).checked=params['level_known_'+suffix]==='1';
      if(['wand','ring'].includes(kind)){dom.$('#compare-level-known-'+suffix).checked=params['level_known_'+suffix]==='1';dom.$('#compare-curse-'+suffix).value=params['curse_'+suffix]||'0';dom.$('#compare-pair-'+suffix).checked=params['ring_pair_'+suffix]==='1';dom.$('#compare-pair-level-'+suffix).value=String(params['ring_pair_level_'+suffix]??0);dom.$('#compare-pair-curse-'+suffix).value=params['ring_pair_curse_'+suffix]||'0';for(const input of dom.$$('#compare-context-'+suffix+' input'))if(input.dataset.compareKey in params)input.value=String(params[input.dataset.compareKey]);}
    }
    dom.$('#compare-investment-mode').value=params.investment_mode||(feature.comparisonPhysical(kind)?'min_strength':'all');
    dom.$('#compare-planning-enabled').checked=params.planning==='1';dom.$('#compare-planning').open=params.planning==='1';
    dom.$('#compare-upgrade-budget').value=String(params.upgrade_budget??0);dom.$('#compare-strength-budget').value=String(params.strength_budget??0);feature.compareBudgetOrigin='保存预算 · 固定参考';feature.compareBudgetStamp=null;
    modules.character.compareCharacterReference=params.character_scene?{params:modules.character.characterClone(params.character_scene),source:{mode:'manual',snapshot_at:null,slot:null},stamp:null,label:'保存的共享角色条件',signature:JSON.stringify(params.character_scene)}:null;
    dom.$('#compare-scene-slot').value=String(params.scene_ring_slot??0);
    dom.$('#compare-strength').value=String(params.strength);dom.$('#compare-strength').dataset.edited='true';
    dom.$('#compare-combat-enabled').checked=params.combat_model==='ordinary-v1';
    dom.$('#compare-target-enabled').checked=!!params.target_context;dom.$('#compare-target-details').open=!!params.target_context;
    dom.$('#compare-target-name').value=params.target_context?.name||'';
    for(const key of ['base_accuracy','evasion','dr_min','dr_max'])dom.$('#compare-target-'+key).value=params.target_context?.[key]??'';
    feature.compareRequest++;feature.comparePending=false;dom.$('#compare-submit').disabled=false;
    dom.$('#equipment-comparison').querySelectorAll('input,select').forEach(input=>input.disabled=false);
    feature.compareDirty=true;feature.compareError='';dom.$('.comparison-panel').open=true;dom.$('#compare-editor').open=true;feature.refreshComparisonOrigin();return true;
  }

  function showComparisonOriginal(plan){
    const target=dom.$('#compare-original-plan');target.hidden=!plan;
    target.textContent=plan?'原方案「'+plan.name+'」 · 规则 '+plan.rules_version+'\n'+(plan.note?'备注：'+plan.note+'\n':'')+'来源与原参数：\n'+JSON.stringify({origin:plan.origin,params:plan.params},null,2)+'\n请在上方普通表单替换不可用装备并核对原条件；重新比较后仅另存副本，原件保留。':'';
  }

  async function openEquipmentPlan(plan,result,rulesChanged,calculationError=null){
    const request=++feature.compareOpenRequest,generation=feature.compareEditGeneration,nav=store.navigationSerial;
    const isCurrent=()=>request===feature.compareOpenRequest&&generation===feature.compareEditGeneration&&nav===store.navigationSerial&&(!modules.workspace.webEditingFrozen);
    try{if(!await fillComparisonParams(plan.params,isCurrent,plan.origin?.references||null,!result)||!isCurrent())return false;feature.compareSavedPlan=plan;feature.compareRepairOriginal=result?null:modules.character.characterClone(plan);feature.compareFixed=true;feature.compareStamp=null;if(modules.character.compareCharacterReference){modules.character.compareCharacterReference.source=modules.workspace.cleanStoredOrigin(plan.origin);modules.character.compareCharacterReference.label='方案「'+plan.name+'」的角色条件';}feature.compareResultArgs=canonicalComparisonParams(plan.params);feature.compareResultFields=plan.origin?.fields||{};feature.compareResultReferences=plan.origin?.references?JSON.parse(JSON.stringify(plan.origin.references)):null;for(const suffix of ['a','b'])dom.$('#compare-origin-'+suffix).textContent=plan.origin?.fields?.['level_'+suffix]||'保存参数 · 固定参考';dom.$('#compare-user-note').textContent=plan.note?'用户用途 / 假设（非游戏事实）：'+plan.note:'';dom.$('#compare-user-note').hidden=!plan.note;
      showComparisonOriginal(feature.compareRepairOriginal);
      if(result)feature.renderComparisonResult(result);else{dom.$('#compare-result').replaceChildren();dom.$('#compare-copy-text').textContent=dom.$('#compare-original-plan').textContent;}
      feature.compareDirty=!result;feature.compareSessionUnsaved=false;feature.compareError=!result?'原方案暂不能计算：'+(calculationError||'请替换不可用装备并核对条件')+'。修正后另存副本，原件保留。':rulesChanged?'规则版本已有变化；按保存参数和当前资料重新计算，请核对。':'';feature.refreshComparisonOrigin();dom.$('#compare-strength').focus();dom.$('.comparison-panel').scrollIntoView({block:'start'});return true;}catch(error){if(isCurrent()){feature.compareError=error.message;feature.refreshComparisonOrigin();}return false;}
  }

  function comparisonFields(args=readComparisonArgs()){
    const fields={strength:dom.$('#compare-strength').dataset.edited?'固定有效力量 · 请核对':store.state?.data?(modules.character.currentCharacterStrengthLabel()):'力量10为示例'};
    if(modules.character.compareCharacterReference)fields.strength='共享角色条件按A/B各自重新计算；见各列角色力量';
    if(feature.compareFixed&&feature.compareSavedPlan&&feature.compareResultArgs?.strength===feature.compareSavedPlan.params?.strength&&feature.compareSavedPlan.origin?.fields?.strength)fields.strength=feature.compareSavedPlan.origin.fields.strength;
    for(const suffix of ['a','b']){const item=feature.compareItems[Number(dom.$('#compare-'+suffix).value)];for(const key of ['id','level','tier','mastery','augment','resin','infusion','hardened']){const input=key==='id'?dom.$('#compare-'+suffix):dom.$('#compare-'+key+'-'+suffix),field=key+'_'+suffix;fields[field]=(feature.compareFixed&&feature.compareSavedPlan&&feature.compareResultArgs?.[field]===feature.compareSavedPlan.params?.[field]&&feature.compareSavedPlan.origin?.fields?.[field])|| (input.dataset.manual?'手填条件':key==='infusion'?'手填注魔假设 · 请按游戏画面核对':item?.reference?'固定装备参考 · 保存条件，请核对':item?.owned?(item.revealed?'已主动揭示的可用装备记录':key==='level'&&item.level===null?'等级未知 · +0示例':'已知可用装备记录'):'图鉴示例 · 请核对');}}
    if(dom.$('#compare-planning-enabled').checked){fields.planning='明确启用预算规划';for(const key of ['upgrade_budget','strength_budget'])fields[key]=(feature.compareFixed&&feature.compareSavedPlan&&feature.compareResultArgs?.[key]===feature.compareSavedPlan.params?.[key]&&feature.compareSavedPlan.origin?.fields?.[key])||(feature.compareBudgetOrigin+(feature.compareBudgetStamp?' · '+dom.fmtTime(feature.compareBudgetStamp.modified)+(JSON.stringify(feature.compareBudgetStamp)!==JSON.stringify(modules.rules.calculationStamp())||store.state?.stale?' · 旧快照，请核对':''):''));}
    if(modules.character.compareCharacterReference)fields.character_scene=modules.character.compareCharacterReference.label+'；固定角色条件';
    for(const key of Object.keys(args))if(!(key in fields))fields[key]=(feature.compareFixed&&feature.compareSavedPlan&&feature.compareSavedPlan.origin?.fields?.[key])||'手填场景假设 · 请按游戏核对';
    return Object.fromEntries(Object.keys(args).map(key=>[key,fields[key]]));
  }

  async function compareRiskReference(reference){
    const request=++feature.compareOpenRequest,nav=store.navigationSerial,generation=feature.compareEditGeneration;
    try{await initializeEquipmentComparison(true);}catch(error){feature.compareError=error.message;feature.refreshComparisonOrigin();return false;}
    if(request!==feature.compareOpenRequest||nav!==store.navigationSerial||generation!==feature.compareEditGeneration)return false;
    const kind=feature.comparisonFamily(reference.entry);if(!kind)return false;modules.app.navigate('inventory');
    dom.$('#compare-kind').value=kind;feature.compareSignature='';renderEquipmentComparison();
    const index=feature.compareItems.findIndex(i=>i.owned&&i.key===reference.entry&&(!reference.location||i.location===reference.location));
    if(index<0){feature.compareError='已知可用装备记录已变化，请核对新快照后重新选择。';feature.refreshComparisonOrigin();return;}
    dom.$('#compare-a').value=String(index);dom.$('#compare-a').dataset.edited='true';fillCompareChoice('a');feature.compareSavedPlan=null;feature.compareFixed=false;feature.compareDirty=true;feature.compareError='';dom.$('.comparison-panel').open=true;dom.$('#compare-editor').open=true;feature.refreshComparisonOrigin();dom.$('#compare-level-a').focus();dom.$('.comparison-panel').scrollIntoView({block:'start'});
  }

  async function compareInventoryItem(item,reference={items:store.state?.data?.items,stamp:modules.rules.calculationStamp()}){
    const sourceItems=reference.items,kind=feature.comparisonFamily(item?.key);
    const disclosed=item?.revealed===true&&reference.disclosedItem===item&&sourceItems?.includes(reference.disclosedFrom)&&reference.disclosedFrom.instance_key===item.instance_key&&!!reference.inventorySnapshot;
    if(!kind||!(item.known||item.revealed===true)||item.available!==true||!(sourceItems?.includes(item)||disclosed))return false;
    const ownedIndex=sourceItems.filter(row=>(row.known||row.revealed===true)&&row.available===true&&feature.comparisonFamily(row.key)===kind).indexOf(item);
    const request=++feature.compareOpenRequest,nav=store.navigationSerial,generation=feature.compareEditGeneration;
    try{await initializeEquipmentComparison(true);}catch(error){feature.compareError=error.message;dom.inlineError(dom.$('#detail-workspace-error'),feature.compareError);feature.refreshComparisonOrigin();return false;}
    if(request!==feature.compareOpenRequest||nav!==store.navigationSerial||generation!==feature.compareEditGeneration||(modules.workspace.webEditingFrozen))return false;
    if(JSON.stringify(reference.stamp)!==JSON.stringify(modules.rules.calculationStamp())||JSON.stringify(sourceItems)!==JSON.stringify(store.state?.data?.items)||(disclosed&&(reference.inventorySnapshot!==store.state?.inventory_snapshot||store.state?.error))){feature.compareError='背包快照已变化，请重新点开要比较的那件装备。';dom.inlineError(dom.$('#detail-workspace-error'),feature.compareError);feature.refreshComparisonOrigin();return false;}
    rememberComparisonImport();feature.compareEditGeneration++;feature.compareRequest++;feature.comparePending=false;dom.$('#compare-submit').disabled=false;
    dom.$('#equipment-comparison').querySelectorAll('input,select').forEach(input=>input.disabled=false);
    dom.$('#detail-dialog').close();modules.app.navigate('inventory');dom.$('#compare-kind').value=kind;feature.compareSignature='';renderEquipmentComparison();
    if(disclosed){const index=feature.compareItems.length;feature.compareItems.push({...item,owned:false,reference:true,token:'disclosed:'+item.instance_key});const option=env.document.createElement('option');option.value=String(index);option.textContent=`固定装备参考 · 本次主动揭示 · ${item.location} · ${item.name}`;dom.$('#compare-a').append(option);dom.$('#compare-a').value=String(index);}else dom.$('#compare-a').value=String(ownedIndex);
    dom.$('#compare-a').dataset.edited='true';fillCompareChoice('a');
    feature.compareSavedPlan=null;feature.compareFixed=false;feature.compareSessionUnsaved=true;feature.compareDirty=true;feature.compareError='';updateComparisonSavedNote();
    dom.$('.comparison-panel').open=true;dom.$('#compare-editor').open=true;feature.refreshComparisonOrigin();dom.$('#compare-level-a').focus();dom.$('.comparison-panel').scrollIntoView({block:'start'});return true;
  }

  function readComparisonArgs(){
    const args={strength:dom.$('#compare-strength').value};
    const kind=dom.$('#compare-kind').value;
    if(kind==='weapon'&&dom.$('#compare-combat-enabled').checked){args.combat_model='ordinary-v1';if(dom.$('#compare-target-enabled').checked){const target={format:1,name:dom.$('#compare-target-name').value.trim()};if(!target.name||target.name.length>80)throw new Error('请填写1–80字目标场景名称');for(const key of ['base_accuracy','evasion','dr_min','dr_max'])target[key]=characterOptionalInteger(dom.$('#compare-target-'+key).value,'目标条件',0,1000000);args.target_context=JSON.stringify(target);}}
    if(modules.character.compareCharacterReference){args.character_scene=JSON.stringify(modules.character.compareCharacterReference.params);if(kind==='ring')args.scene_ring_slot=dom.$('#compare-scene-slot').value;}
    for(const side of ['a','b']){const item=feature.compareItems[Number(dom.$('#compare-'+side).value)];if(!item)throw new Error('请选择两件同类别装备');if(item.unavailable)throw new Error(side.toUpperCase()+'侧原装备不可用，请从同一选择框选择当前支持的替换装备');
      args['id_'+side]=item.key;for(const key of ['level','tier','augment'])args[key+'_'+side]=dom.$('#compare-'+key+'-'+side).value;args['mastery_'+side]=dom.$('#compare-mastery-'+side).checked?'1':'0';
      if(kind==='wand')args['resin_'+side]=dom.$('#compare-resin-'+side).value;
      if(feature.comparisonPhysical(kind)||kind==='wand')args['infusion_'+side]=dom.$('#compare-infusion-'+side).value;
      if(feature.comparisonPhysical(kind))args['hardened_'+side]=dom.$('#compare-hardened-'+side).value;
      if(kind==='missile')args['level_known_'+side]=dom.$('#compare-level-known-'+side).checked?'1':'0';
      if(['wand','ring'].includes(kind)){if(dom.$('#compare-context-'+side).dataset.identity!==item.key)throw new Error(comparisonContextFailed(side)?feature.compareContextState[side].error:'上下文条件正在读取；请稍后再比较，确认所有所需字段。');args['level_known_'+side]=dom.$('#compare-level-known-'+side).checked?'1':'0';args['curse_'+side]=dom.$('#compare-curse-'+side).value;for(const input of dom.$$('#compare-context-'+side+' [data-compare-key]'))args[input.dataset.compareKey]=input.value;
        if(kind==='ring'){args['ring_pair_'+side]=dom.$('#compare-pair-'+side).checked?'1':'0';if(args['ring_pair_'+side]==='1'){args['ring_pair_level_'+side]=dom.$('#compare-pair-level-'+side).value;args['ring_pair_curse_'+side]=dom.$('#compare-pair-curse-'+side).value;}}}
    }
    if(dom.$('#compare-planning-enabled').checked)Object.assign(args,{planning:'1',upgrade_budget:dom.$('#compare-upgrade-budget').value,strength_budget:dom.$('#compare-strength-budget').value,investment_mode:dom.$('#compare-investment-mode').value});return args;
  }

  function comparisonContextMarkup(result,identity,side){
    const fields=result.inputs.filter(f=>!['level','strength'].includes(f.key));if(identity.endsWith('wandoffireblast'))fields.push({key:'charges',label:'本次消耗充能',value:1,min:1,max:3,step:1});
    return fields.map(f=>`<label>${escapeHTML(f.label)} · 示例，需手填核对<input type="text" data-raw-number inputmode="${f.step==='any'?'decimal':'numeric'}" data-compare-key="${f.key}_${side}" value="${f.value}" min="${f.min}" max="${f.max}" step="${f.step||1}" required></label>`).join('');
  }

  function loadComparisonContext(side,item,checkRecovery=()=>{},retry=false){
    const target=dom.$('#compare-context-'+side),identity=item?.key||'';
    if(item?.unavailable){target.replaceChildren();target.dataset.identity='';feature.compareContextState[side]={};return Promise.resolve(false);}
    if(!/^(items\.wands\.|items\.rings\.)/.test(identity)){target.replaceChildren();target.dataset.identity='';feature.compareContextState[side]={};return Promise.resolve(true);}
    if(target.dataset.identity===identity){feature.compareContextState[side]={identity,status:'ready',serial:feature.compareContextSerial[side]};return Promise.resolve(true);}
    const prior=feature.compareContextState[side];
    if(prior.identity===identity&&prior.serial===feature.compareContextSerial[side]){
      if(prior.status==='loading')return prior.promise;
      if(prior.status==='failed'&&!retry)return Promise.resolve(false);
    }
    const serial=++feature.compareContextSerial[side],status={identity,serial,status:'loading'};target.dataset.identity='';feature.compareContextState[side]=status;
    status.promise=(async()=>{try{const result=await api.getJSON('/api/values?'+new env.URLSearchParams({id:identity}));if(serial!==feature.compareContextSerial[side])return false;checkRecovery();
      target.dataset.identity=identity;target.innerHTML=comparisonContextMarkup(result,identity,side);
      status.status='ready';if(feature.compareError===prior.error)feature.compareError='';return true;
    }catch(error){if(serial===feature.compareContextSerial[side]){target.dataset.identity='';status.status='failed';status.error=side.toUpperCase()+' 的条件资料读取失败；请点击「重试资料」，已有输入保留。';}return false;
    }finally{if(serial===feature.compareContextSerial[side])feature.refreshComparisonOrigin();}})();
    feature.refreshComparisonOrigin();return status.promise;
  }

  async function prepareComparisonDraft(c){
    const kind=c.form?.['compare-kind']?.value;
    if(!Object.hasOwn(feature.comparisonPrefixes,kind))throw new Error('比较草稿类型不正确');
    if(c.note!=null&&(typeof c.note!=='string'||c.note.length>1200)||c.saved_revision&&!/^[a-f0-9]{64}$/.test(c.saved_revision))throw new Error('比较草稿备注或关联版本不正确');
    if(c.character_reference&&(!c.character_reference.source||!c.character_reference.params||
        kind==='ring'&&(!Array.isArray(c.character_reference.params.rings)||c.character_reference.params.rings.some(ring=>!ring||typeof ring!=='object'))))
      throw new Error('装备比较的角色参考格式不正确，原副本保留。');
    for(const cell of Object.values(c.form)){
      if(!cell||typeof cell.value!=='string'||cell.value.length>200||cell.checked!==undefined&&typeof cell.checked!=='boolean')throw new Error('比较草稿字段格式不正确');
    }
    const catalog=feature.compareCatalogState==='ready'?feature.compareCatalog:await readComparisonCatalog();
    const sides={};
    for(const side of ['a','b']){
      const key=c.choices?.[side];
      if(typeof key!=='string'||feature.comparisonFamily(key)!==kind)throw new Error('草稿装备与比较类型不符');
      const reference=c.references?.[side]?comparisonReferenceItem(c.references[side],key,side,catalog):null;
      if(!reference&&!catalog.some(row=>row.id===key))throw new Error('草稿装备在当前资料中不存在且没有保留原始引用');
      const hasContext=!reference?.unavailable&&['ring','wand'].includes(kind);
      const markup=hasContext?comparisonContextMarkup(await api.getJSON('/api/values?'+new env.URLSearchParams({id:key})),key,side):'';
      sides[side]={key,reference,hasContext,markup};
    }
    const fields=new Set(dom.$$('#equipment-comparison input,#equipment-comparison select').map(input=>input.id||input.dataset.compareKey));
    for(const side of Object.values(sides))for(const match of side.markup.matchAll(/data-compare-key="([^"]+)"/g))fields.add(match[1]);
    if(Object.keys(c.form).some(key=>!fields.has(key)))throw new Error('比较草稿含不支持的字段；原副本保留。');
    let saved=null;
    if(c.saved_id){
      try{const latest=(await api.getJSON('/api/workspace/plan?'+new env.URLSearchParams({id:c.saved_id}))).plan;
        if(latest.kind==='equipment')saved={...latest,record_revision:c.saved_revision||'',name:c.saved_name??latest.name,note:c.note??'',origin:c.saved_origin||latest.origin};
      }catch(error){if(![400,404].includes(error.status))throw error;}
    }
    return ()=>{
      feature.compareOpenRequest++;feature.compareEditGeneration++;feature.compareRequest++;feature.compareCatalog=catalog;feature.compareCatalogState='ready';feature.compareCatalogError='';
      dom.$('#compare-kind').value=kind;feature.compareSignature='';renderEquipmentComparison(false,false);
      for(const [side,{key,reference,markup,hasContext}] of Object.entries(sides)){
        let index=feature.compareItems.findIndex(item=>item.key===key&&!item.owned);
        if(reference){
          index=feature.compareItems.push(reference)-1;
          const option=env.document.createElement('option');option.value=String(index);option.textContent=reference.name;dom.$('#compare-'+side).append(option);
        }
        dom.$('#compare-'+side).value=String(index);fillCompareChoice(side,false,false);
        const target=dom.$('#compare-context-'+side);
        target.innerHTML=markup;target.dataset.identity=hasContext?key:'';
        feature.compareContextState[side]={identity:target.dataset.identity,status:'ready',serial:++feature.compareContextSerial[side]};
      }
      for(const input of dom.$$('#equipment-comparison input,#equipment-comparison select')){
        if(['compare-a','compare-b'].includes(input.id))continue;
        const cell=c.form[input.id||input.dataset.compareKey];if(!cell)continue;
        if(input.tagName==='SELECT')modules.rules.setNumericalRaw(input,cell.value);else input.value=cell.value;
        input.checked=!!cell.checked;input.dataset.manual=cell.manual===undefined||cell.manual==='true'?'true':'';input.dataset.edited='true';
      }
      modules.character.compareCharacterReference=c.character_reference||null;
      feature.compareRepairOriginal=c.repair_original||(Object.values(sides).some(side=>side.reference?.unavailable)?saved:null);
      showComparisonOriginal(feature.compareRepairOriginal);feature.compareError=feature.compareRepairOriginal?'原方案与输入草稿已找回；请替换不可用装备并重新比较，修正后仅另存副本。':'';
      feature.compareSessionUnsaved=true;feature.compareDirty=true;feature.compareFixed=!!saved&&!!c.fixed;feature.compareStamp=c.stamp||null;
      feature.compareBudgetOrigin=c.budget_origin||'找回的手填预算';feature.compareBudgetStamp=c.budget_stamp||null;feature.compareResultArgs=null;feature.compareSavedPlan=saved;
      updateComparisonSavedNote();dom.$('#compare-result').replaceChildren();dom.$('#compare-copy-text').textContent='';dom.$('.comparison-panel').open=true;dom.$('#compare-editor').open=true;
      for(const side of ['a','b']){dom.$('#compare-'+side).dataset.edited='true';refreshCompareChoiceOrigin(side);}
      feature.refreshComparisonOrigin();
    };
  }

  function captureComparisonRaw(){return Object.fromEntries(dom.$$('#equipment-comparison input, #equipment-comparison select').map(input=>[input.id||input.dataset.compareKey,{value:input.value,checked:input.checked,manual:input.dataset.manual||'',edited:input.dataset.edited||''}]));}

  function rememberComparisonImport(){
    const contexts=Object.fromEntries(['a','b'].map(side=>[side,{
      identity:dom.$('#compare-context-'+side).dataset.identity||'',html:dom.$('#compare-context-'+side).innerHTML,
      augments:dom.$('#compare-augment-'+side).innerHTML}]));
    feature.compareImportUndo={contexts,signature:feature.compareSignature,characterReference:modules.character.characterClone(modules.character.compareCharacterReference),repairOriginal:modules.character.characterClone(feature.compareRepairOriginal),originalText:dom.$('#compare-original-plan').textContent,raw:captureComparisonRaw(),items:JSON.parse(JSON.stringify(feature.compareItems)),stamp:feature.compareStamp,budgetStamp:feature.compareBudgetStamp,budgetOrigin:feature.compareBudgetOrigin,dirty:feature.compareDirty,fixed:feature.compareFixed,saved:feature.compareSavedPlan,args:feature.compareResultArgs,fields:feature.compareResultFields,references:feature.compareResultReferences?JSON.parse(JSON.stringify(feature.compareResultReferences)):null,error:feature.compareError,result:dom.$('#compare-result').innerHTML,text:dom.$('#compare-copy-text').textContent,unsaved:feature.compareSessionUnsaved};dom.$('#compare-undo-import').hidden=false;
  }

  function updateComparisonSavedNote(){const note=feature.compareSavedPlan?.note||'';dom.$('#compare-user-note').textContent=note?'用户用途 / 假设（非游戏事实）：'+note:'';dom.$('#compare-user-note').hidden=!note;const text=dom.$('#compare-copy-text').textContent.split('\n用户用途 / 假设（非游戏事实）：')[0];dom.$('#compare-copy-text').textContent=text+(note?'\n用户用途 / 假设（非游戏事实）：'+note:'');}

  function initCompare() {
    dom.$('#compare-use-resources').addEventListener('click',()=>{feature.compareEditGeneration++;rememberComparisonImport();feature.compareSessionUnsaved=true;const items=(store.state?.data?.items||[]).filter(i=>i.known&&i.available===true);const quantity=key=>items.filter(i=>i.key===key).reduce((n,i)=>n+(Number.isInteger(i.quantity)&&i.quantity>0?i.quantity:0),0);dom.$('#compare-upgrade-budget').value=String(Math.min(100,quantity('items.scrolls.scrollofupgrade')));dom.$('#compare-strength-budget').value=String(Math.min(99,quantity('items.potions.potionofstrength')));dom.$('#compare-planning-enabled').checked=true;feature.compareBudgetStamp=modules.rules.calculationStamp();feature.compareBudgetOrigin=feature.compareBudgetStamp?.mode==='manual'?'手动局势已知可用资源':'快照中已知且可用资源';feature.compareDirty=true;feature.compareError='';feature.refreshComparisonOrigin();});
    dom.$('#compare-retry').addEventListener('click',async()=>{
      try{if(feature.compareCatalogState==='failed')await initializeEquipmentComparison(true);
        await Promise.all(['a','b'].filter(comparisonContextFailed).map(side=>loadComparisonContext(side,feature.compareItems[Number(dom.$('#compare-'+side).value)],()=>{},true)));
      }catch(error){feature.compareError=error.message;}feature.refreshComparisonOrigin();
    });
    dom.$('#compare-kind').addEventListener('change',()=>{feature.compareSessionUnsaved=true;for(const side of ['a','b']){delete dom.$('#compare-'+side).dataset.edited;for(const field of ['level','mastery','augment','tier','level-known','curse','pair','pair-level','pair-curse'])delete dom.$('#compare-'+field+'-'+side).dataset.manual;for(const input of dom.$$('#compare-context-'+side+' input'))delete input.dataset.manual;}feature.compareSignature='';feature.compareError='';renderEquipmentComparison();});
    dom.$('#compare-follow-strength').addEventListener('click',()=>{
      if(!store.state?.data)return;feature.compareEditGeneration++;rememberComparisonImport();feature.compareSessionUnsaved=true;
      delete dom.$('#compare-strength').dataset.edited;delete dom.$('#compare-strength').dataset.manual;
      feature.compareFixed=false;
      feature.compareDirty=true;feature.compareError='';renderEquipmentComparison();
    });
    for(const suffix of ['a','b'])dom.$('#compare-'+suffix).addEventListener('change',()=>{feature.compareSessionUnsaved=true;dom.$('#compare-'+suffix).dataset.edited='true';fillCompareChoice(suffix);feature.compareError='';feature.compareDirty=true;feature.refreshComparisonOrigin();});
    dom.$('#equipment-comparison').addEventListener('change',()=>{feature.compareEditGeneration++;});
    dom.$('#equipment-comparison').addEventListener('input',e=>{feature.compareEditGeneration++;feature.compareSessionUnsaved=true;feature.compareDirty=true;feature.compareError='';e.target.dataset.manual='true';if(['compare-upgrade-budget','compare-strength-budget'].includes(e.target.id)){feature.compareBudgetOrigin='手填预算';feature.compareBudgetStamp=null;}if(dom.$('#compare-kind').value==='missile'&&/^compare-level-[ab]$/.test(e.target.id))dom.$('#compare-level-known-'+e.target.id.slice(-1)).checked=false;if(/^compare-(level|augment|mastery|tier)-[ab]$/.test(e.target.id))fillCompareChoice(e.target.id.slice(-1),true);if(e.target.id==='compare-strength')e.target.dataset.edited='true';feature.refreshComparisonOrigin();});
    dom.$('#equipment-comparison').addEventListener('submit',async event=>{
      event.preventDefault();
      const form=dom.$('#equipment-comparison'),button=dom.$('#compare-submit');
      if(feature.comparePending||!dom.validRawNumericForm(form))return;
      const seq=++feature.compareRequest,signature=feature.compareSignature;
      let controls=[];
      feature.compareError='';button.disabled=true;feature.comparePending=true;
      try{
        const args=readComparisonArgs(),source=modules.rules.calculationStamp(),fields=comparisonFields(args);
        const references=comparisonReferences(),generation=feature.compareEditGeneration;
        controls=Array.from(form.querySelectorAll('input,select')).filter(el=>!el.disabled);
        for(const el of controls)el.disabled=true;
        const response=await env.fetch('/api/compare?'+new env.URLSearchParams(args)),result=await response.json();
        if(!response.ok)throw new Error(result.error);if(seq!==feature.compareRequest)return;
        feature.compareResultReferences=references;feature.compareResultFields=fields;feature.renderComparisonResult(result,references);feature.compareResultArgs=result.params||canonicalComparisonParams(args);
        const editor=dom.$('#compare-editor');
        if(editor?.contains(env.document.activeElement)){editor.open=false;dom.$('#compare-result').focus();}dom.inlineError(dom.$('#compare-save-error'),'');
        feature.compareDirty=generation!==feature.compareEditGeneration||signature!==feature.compareSignature || args.strength!==String(dom.$('#compare-strength').value);feature.compareStamp=source;
      }catch(error){if(seq===feature.compareRequest)feature.compareError=error.message;}
      finally{
        if(seq===feature.compareRequest){
          feature.comparePending=false;button.disabled=false;
          for(const el of controls)el.disabled=false;
          feature.refreshComparisonOrigin();
        }
      }
    });
    feature.comparisonReady = initializeEquipmentComparison().catch(()=>false);
    dom.$('#compare-save').addEventListener('click',()=>{
      if(!feature.compareResultArgs||feature.compareDirty||feature.compareError){dom.inlineError(dom.$('#compare-save-error'),'请先按当前条件比较成功，再命名保存。');return;}dom.inlineError(dom.$('#compare-save-error'),'');modules.workspace.openPlanSave({kind:'equipment',entry:null,params:feature.compareResultArgs,...(feature.compareRepairOriginal?{note:feature.compareRepairOriginal.note||''}:{}),source:{...(modules.character.compareCharacterReference?modules.workspace.cleanStoredOrigin(modules.character.compareCharacterReference.source):feature.compareFixed?modules.workspace.cleanStoredOrigin(feature.compareSavedPlan?.origin):modules.workspace.planSource(feature.compareStamp)),fields:feature.compareResultFields||{},...(feature.compareResultReferences?{references:JSON.parse(JSON.stringify(feature.compareResultReferences))}:{})}},feature.compareRepairOriginal?null:feature.compareSavedPlan,feature.compareRepairOriginal?feature.compareRepairOriginal.name+' · 修正版':'装备取舍');
    });
    dom.$('#compare-undo-import').addEventListener('click',()=>{
      const old=feature.compareImportUndo;if(!old)return;feature.compareEditGeneration++;
      feature.compareRequest++;feature.comparePending=false;dom.$('#compare-submit').disabled=false;
      dom.$('#equipment-comparison').querySelectorAll('input,select').forEach(el=>el.disabled=false);
      for(const side of ['a','b'])feature.compareContextSerial[side]++;
      modules.character.compareCharacterReference=old.characterReference||null;
      feature.compareRepairOriginal=old.repairOriginal||null;dom.$('#compare-original-plan').textContent=old.originalText||'';dom.$('#compare-original-plan').hidden=!feature.compareRepairOriginal;
      feature.compareItems=old.items;feature.compareSignature=old.signature;
      feature.compareStamp=old.stamp;feature.compareBudgetStamp=old.budgetStamp;feature.compareBudgetOrigin=old.budgetOrigin;feature.compareDirty=old.dirty;feature.compareFixed=old.fixed;feature.compareSavedPlan=old.saved;feature.compareResultArgs=old.args;feature.compareResultFields=old.fields;feature.compareResultReferences=old.references||null;feature.compareError=old.error;feature.compareSessionUnsaved=old.unsaved;
      const restoreRaw=()=>{for(const input of dom.$$('#equipment-comparison input, #equipment-comparison select')){
        const raw=old.raw[input.id||input.dataset.compareKey];if(raw){input.value=raw.value;input.checked=raw.checked;input.dataset.manual=raw.manual;input.dataset.edited=raw.edited;}
      }};
      for(const side of ['a','b']){
        dom.$('#compare-'+side).innerHTML=feature.compareItems.map((i,n)=>`<option value="${n}">${escapeHTML(i.name)}</option>`).join('');
        dom.$('#compare-augment-'+side).innerHTML=old.contexts[side].augments;
      }
      restoreRaw();
      for(const side of ['a','b']){
        const saved=old.contexts[side],target=dom.$('#compare-context-'+side),item=feature.compareItems[Number(dom.$('#compare-'+side).value)];
        const ready=saved.identity&&saved.identity===item?.key;
        target.innerHTML=ready?saved.html:'';target.dataset.identity=ready?saved.identity:'';
        // Rebuild visibility and, if the old schema was still pending, reload it.
        fillCompareChoice(side,true);
      }
      restoreRaw();
      const physical=feature.comparisonPhysical(dom.$('#compare-kind').value);
      dom.$('#compare-investment-mode').querySelector('option[value="min_strength"]').disabled=!physical;
      dom.$('#compare-result').innerHTML=old.result;dom.$('#compare-copy-text').textContent=old.text;
      feature.compareImportUndo=null;dom.$('#compare-undo-import').hidden=true;feature.refreshComparisonOrigin();dom.$('#compare-use-resources').focus();
    });
    dom.$('#compare-copy-result').addEventListener('click',async()=>{try{if(!dom.$('#compare-copy-text').textContent)throw new Error('先完成比较再复制');await env.navigator.clipboard.writeText(dom.$('#compare-copy-text').textContent);dom.$('#compare-copy-status').textContent='已复制结果、单位与生效条件';}catch(error){dom.$('#compare-copy-status').textContent='复制未完成；请在可选取文本中复制结果与条件。';dom.$('#compare-copy-text').closest('details').open=true;}});
  }

  return Object.assign(feature, {
    comparisonFamily, initializeEquipmentComparison, renderEquipmentComparison,
    refreshCompareChoiceOrigin, refreshComparisonOrigin, canonicalComparisonParams, cellsText,
    comparisonReferences, comparisonReferencesText, renderComparisonResult,
    comparisonConditionsHTML, fillComparisonParams, openEquipmentPlan, comparisonFields,
    compareRiskReference, compareInventoryItem, readComparisonArgs, prepareComparisonDraft,
    captureComparisonRaw, rememberComparisonImport, updateComparisonSavedNote, initCompare,
  });
}
