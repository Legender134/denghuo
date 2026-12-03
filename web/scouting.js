import { publicReferenceId } from './references.js';

export function createScouting(modules) {
  const { env, dom, api, store } = modules;
  const feature = {
    scoutCatalog: null,
    scoutResult: null,
    scoutSerial: 0,
    scoutContext: null,
    scoutBusy: false,
    scoutMapView: {zoom:1,panX:0,panY:0,selected:-1,width:0,height:0,drag:null},
    scoutTextures: new Map(),
    scoutCoordinate: row=>`(${row.x}, ${row.y})`,
  };

  const filters = {all:'全部', door:'隐藏门', trap:'陷阱', heap:'宝箱物品', mob:'生物'};
  let filter = 'all';
  const annotations = [];

  function scoutTexture(encoded){
    if(!encoded||typeof env.Image!=='function')return null;
    if(!feature.scoutTextures.has(encoded)){const image=new env.Image();feature.scoutTextures.set(encoded,image);image.onload=()=>drawScoutMap();image.src=/^\/map-atlas\/[a-z0-9_]+\.png$/.test(encoded)||encoded.startsWith('data:image/png;base64,')?encoded:'data:image/png;base64,'+encoded;}
    const image=feature.scoutTextures.get(encoded);return image.complete&&image.naturalWidth?image:null;
  }

  function scoutingContext(){return JSON.stringify([store.state?.started,store.state?.settings_revision,store.state?.active_slot,store.state?.run_id,store.state?.revision,store.state?.error,store.state?.settings?.mode]);}

  function scoutingLocation(){const [depth,branch]=String(dom.$('#scout-floor').value).split(':').map(Number);return {depth,branch};}

  function scoutingControls(){
    const location=scoutingLocation(),row=feature.scoutCatalog?.floors.find(f=>f.depth===location.depth&&f.branch===location.branch);
    dom.$('#scout-floor').disabled=feature.scoutBusy||!feature.scoutCatalog;
    dom.$('#scout-reveal').disabled=!feature.scoutCatalog?.supported||!row?.available;
    dom.$('#scout-open').disabled=feature.scoutBusy||dom.$('#scout-reveal').disabled||!dom.$('#scout-reveal').checked;
    dom.$('#scout-fog').hidden=!!feature.scoutResult;
    dom.$('#scout-seal').hidden=!feature.scoutResult;
    dom.$('#scout-open').hidden=!!feature.scoutResult;
    const rail=dom.$('#scout-floor-rail');
    if(!feature.scoutCatalog){rail.replaceChildren();dom.$('#scout-floor').replaceChildren();}
    for(const button of rail.children){
      button.disabled=feature.scoutBusy||button.dataset.available!=='true';
      button.setAttribute('aria-pressed',String(button.value===dom.$('#scout-floor').value));
    }
  }

  function clearScoutingResult(){
    if(modules.references.referenceHoverTarget?.closest('#scout-result, #scout-map-dialog'))modules.references.hideReferencePreview();
    feature.scoutResult=null;
    filter='all';
    annotations.length=0;
    resetScoutMap(true);
    dom.$('#scout-map-panel').open=false;
    dom.$('#scout-result').hidden=true;
    for(const id of ['scout-features','scout-heaps','scout-traps','scout-mobs','scout-filters','scout-title','scout-snapshot','scout-map-text'])dom.$('#'+id).replaceChildren();
    dom.$('#scout-note').textContent='仅读取保存内容，不改变游戏中的探索或鉴定状态。';
  }

  function renderScoutingCatalog(result){
    feature.scoutCatalog=result;const source=result.source,select=dom.$('#scout-floor');select.replaceChildren();
    for(const floor of result.floors){const option=env.document.createElement('option');option.value=`${floor.depth}:${floor.branch}`;option.textContent=`第 ${floor.depth} 层 · ${floor.branch?`支线 ${floor.branch}`:'主地牢'}${floor.current?' · 当前':''}${floor.available?'':' · 文件尚不可读'}`;option.disabled=!floor.available;select.append(option);if(floor.current)select.value=option.value;}
    const rail=dom.$('#scout-floor-rail');
    rail.replaceChildren();
    for(const floor of result.floors){
      const button=env.document.createElement('button');
      button.type='button';
      button.value=floor.depth+':'+floor.branch;
      button.dataset.available=String(floor.available);
      button.textContent=floor.depth+'F'+(floor.branch?' · 支线 '+floor.branch:'')+(floor.current?' · 当前':'');
      button.title='第 '+floor.depth+' 层'+(floor.available?'':' · 文件尚不可读');
      button.addEventListener('click',()=>{
        if(button.disabled||select.value===button.value)return;
        select.value=button.value;
        select.dispatchEvent(new Event('change',{bubbles:true}));
      });
      rail.append(button);
    }
    scoutingControls();
    dom.$('#scout-source').textContent=`槽位 ${source.slot} · 角色保存于第 ${source.depth} 层${source.branch?` / 支线 ${source.branch}`:''} · 游戏 ${source.version_name||`版本码 ${source.version}`} · ${dom.fmtTime(source.modified)}`;
  }

  function refreshScoutingContext(){
    modules.floorGuide.refreshFloorGuide();
    modules.forecast.refreshForecastContext();
    const current=feature.scoutingContext();if(current===feature.scoutContext)return;
    feature.scoutSerial++;feature.scoutContext=current;feature.scoutCatalog=null;feature.scoutBusy=false;dom.$('#scout-reveal').checked=false;clearScoutingResult();scoutingControls();
    dom.$('#scout-source').textContent='存档连接或保存快照已变化，请重新读取楼层清单。';dom.$('#scout-status').textContent='旧探查已收起；重新选择并主动揭示后查看。';
    if(store.view==='scouting'&&store.state?.data&&!store.state.error&&store.state.settings.mode==='save')void loadScouting();
  }

  async function loadScouting(){
    const serial=++feature.scoutSerial,context=feature.scoutingContext();feature.scoutContext=context;feature.scoutBusy=true;feature.scoutCatalog=null;
    dom.$('#scout-reveal').checked=false;clearScoutingResult();scoutingControls();dom.inlineError(dom.$('#scout-error'),'');dom.$('#scout-status').textContent='正在读取本局已生成楼层清单，隐藏内容尚未展开…';
    try{
      const result=await api.post('/api/scouting',{action:'catalog'});if(serial!==feature.scoutSerial||context!==feature.scoutingContext())return;
      renderScoutingCatalog(result);
      dom.$('#scout-status').textContent=result.supported?'尚未揭示':'当前版本尚未支持；已核对官方4.0.1与4.0.2，隐藏内容未展开。';
      dom.$('#scout-note').textContent=result.note;
    }catch(error){if(serial===feature.scoutSerial){dom.inlineError(dom.$('#scout-error'),error.message);dom.$('#scout-status').textContent='楼层清单尚未读取；隐藏内容未展开。';}}
    finally{if(serial===feature.scoutSerial){feature.scoutBusy=false;scoutingControls();}}
  }

  async function revealScoutingFloor(){
    if(!feature.scoutCatalog||dom.$('#scout-open').disabled||!dom.$('#scout-reveal').checked)return;
    const serial=++feature.scoutSerial,context=feature.scoutingContext(),location=scoutingLocation(),expected=feature.scoutCatalog.source.expected;
    feature.scoutBusy=true;clearScoutingResult();scoutingControls();dom.inlineError(dom.$('#scout-error'),'');dom.$('#scout-status').textContent='正在只读解析所选楼层…';
    try{
      const result=await api.post('/api/scouting?textures=url',{action:'floor',...location,expected,reveal:true}),current=scoutingLocation();
      if(serial!==feature.scoutSerial||context!==feature.scoutingContext()||!dom.$('#scout-reveal').checked||location.depth!==current.depth||location.branch!==current.branch)return;
      feature.scoutResult=result;renderScouting(result);dom.$('#scout-status').textContent='已揭示 · 仅存档内容';dom.$('#scout-note').textContent=result.note;
    }catch(error){if(serial===feature.scoutSerial){dom.inlineError(dom.$('#scout-error'),error.message);dom.$('#scout-status').textContent='本次未展开探查；需要时重新读取楼层清单。';}}
    finally{if(serial===feature.scoutSerial){feature.scoutBusy=false;scoutingControls();}}
  }

  function annotationKind(row){
    if(row.terrain===16||row.name==='隐藏门')return 'door';
    if([17,18,19].includes(row.terrain))return 'trap';
    return 'feature';
  }

  function bindAnnotation(node,row,kind,result,button){
    const map=result.map,cell=(row.y-1)*map.width+row.x-1;
    if(row.x<1||row.x>map.width||row.y<1||row.y>map.height||!(map.tiles[cell]>=0))return;
    node.dataset.cell=String(cell);
    annotations.push({node,cell,kind});
    const locate=()=>{
      if(feature.scoutResult!==result)return;
      dom.$('#scout-map-panel').open=true;
      selectScoutMapCell(cell,true);
    };
    button.setAttribute('aria-label','在地图定位'+row.name+' '+feature.scoutCoordinate(row));
    button.addEventListener('click',locate);
    if(node!==button)node.addEventListener('click',event=>{
      if(!event.target.closest?.('button, a, input'))locate();
    });
  }

  function coordinateChip(row){
    const chip=env.document.createElement('span');
    chip.className='scout-coord';
    chip.textContent=feature.scoutCoordinate(row);
    return chip;
  }

  function scoutingList(id,rows,result,describe,empty){
    const target=dom.$('#'+id);
    target.replaceChildren();
    for(const row of rows){
      const li=env.document.createElement('li'),button=env.document.createElement('button');
      button.type='button';
      button.className='scout-location';
      button.append(coordinateChip(row),env.document.createTextNode(' '+describe(row)));
      bindAnnotation(li,row,id==='scout-traps'?'trap':annotationKind(row),result,button);
      li.append(button);
      target.append(li);
    }
    if(!rows.length){
      const li=env.document.createElement('li');
      li.textContent=empty;
      target.append(li);
    }
  }

  function applyScoutFilter(next){
    filter=next;
    const visible=kind=>next==='all'||kind===next;
    for(const {node,kind} of annotations)node.hidden=!visible(kind);
    const featureVisible=next==='all'||next==='door'||next==='trap'&&annotations.some(a=>a.kind==='trap'&&a.node.parentNode===dom.$('#scout-features'));
    dom.$('#scout-feature-section').hidden=!featureVisible;
    for(const kind of ['heap','trap','mob'])dom.$('#scout-'+kind+'-section').hidden=!visible(kind);
    const empty=dom.$('#scout-door-empty');
    empty.hidden=next!=='door'||annotations.some(a=>a.kind==='door');
    dom.$('#scout-features').hidden=!empty.hidden;
    for(const button of dom.$('#scout-filters').children)button.setAttribute('aria-pressed',String(next===button.value));
    const selected=feature.scoutMapView.selected;
    if(next!=='all'&&!annotations.some(a=>a.cell===selected&&visible(a.kind))){
      feature.scoutMapView.selected=-1;
      dom.$('#scout-cell-info').textContent='点击格子查看';
      for(const {node} of annotations)node.classList.remove('located');
    }else if(selected>=0)selectScoutMapCell(selected);
    drawScoutMap();
  }

  function renderScoutFilters(){
    const rail=dom.$('#scout-filters');
    rail.replaceChildren();
    for(const [kind,label] of Object.entries(filters)){
      const button=env.document.createElement('button');
      button.type='button';
      button.value=kind;
      const count=new Set(annotations.filter(a=>a.kind===kind).map(a=>a.cell)).size;
      button.textContent=kind==='all'?label:label+' '+count;
      button.addEventListener('click',()=>applyScoutFilter(kind));
      rail.append(button);
    }
    applyScoutFilter('all');
  }

  function showScoutedItem(item,result){
    const source=result.source,label=`槽位 ${source.slot} · 第 ${result.depth} 层${result.branch?` / 支线 ${result.branch}`:''} · ${dom.fmtTime(source.floor_modified)}`;
    modules.app.showDetail(item.name,item.description,item.location,`${label} · 已主动揭示；游戏鉴定状态未改变，未加入背包。${source.version===920?' 数值图鉴按4.0.2参考，请核对版本差异。':''}${item.details?.length?' 原物品记录：'+item.details.join(' · '):''}`);
    modules.app.showItemState({...item,revealed:true},['未加入背包']);
    modules.app.showItemNote(item.user_note);{modules.references.setReferencePortrait(publicReferenceId({...item,revealed:true}),item.name);void modules.references.hydrateReference({id:item.key,name:item.name,appearance_id:publicReferenceId({...item,revealed:true}),preserve_description:true},modules.references.detailReferenceSerial);}modules.workspace.setDetailEntry(item.key);
    const params={...(item.level==null?{}:{level:item.level}),...(item.tier?{tier:item.tier}:{}),...(item.volume==null?{}:{dew_volume:item.volume})};
    modules.rules.loadNumericalDetail(item.key,params,item.level_applicable===false?'not_applicable':item.level==null?'unknown':'revealed',{
      capturedContext:true,ignoreDrafts:true,sourceStamp:null,fieldOrigins:Object.fromEntries(Object.keys(params).map(key=>[key,'已主动揭示的楼层物品 · '+label])),
      skillConditions:`${label}；楼层物品的存档参考，未合并当前角色、装备或临时状态。`,skillState:'unknown'});
  }

  function scoutingCards(id,rows,result,describe,empty){
    const target=dom.$('#'+id),isMob=id.endsWith('mobs'),onMap=id.startsWith('scout-');
    target.replaceChildren();
    if(!rows.length){
      const message=env.document.createElement('p');
      message.textContent=empty;target.append(message);return;
    }
    for(const row of rows){
      const card=env.document.createElement(isMob?'details':'section'),heading=env.document.createElement(isMob?'summary':'h3');
      card.className='scout-card';
      const openReference=conditions=>{
        if(!target.contains(card)||onMap&&feature.scoutResult!==result)return;
        modules.app.showReference({...row.reference,lookup_context:{capture_context:true,ignore_drafts:true,source:{mode:'example'},params:{depth:result.depth},conditions}},'4.0.2');
      };
      heading.append(coordinateChip(row),env.document.createTextNode(' '));
      if(row.reference){
        const name=env.document.createElement('button');
        name.type='button';name.className='reference-link';
        name.innerHTML=modules.references.referenceNameHTML(row.reference.id,row.name);
        name.addEventListener('click',event=>{
          event.preventDefault();event.stopPropagation();
          openReference('正常基础状态的独立参考，未带入当前生物临时状态。');
        });
        modules.references.bindReferencePreview(name,{...row.reference,name:row.name},{params:{depth:result.depth}});
        heading.append(name);
      }else heading.append(env.document.createTextNode(row.name));
      const note=env.document.createElement('p');
      note.className='muted';note.textContent=describe(row);
      card.append(heading,note);
      for(const item of row.items){
        const button=env.document.createElement('button');
        button.type='button';button.className='secondary';
        button.innerHTML=modules.references.referenceNameHTML(publicReferenceId({...item,revealed:true}),item.name)+` ×${item.quantity}${item.cursed===true?' · <span class="scout-curse">诅咒</span>':''}`;
        button.addEventListener('click',()=>{
          if(target.contains(card)&&(!onMap||feature.scoutResult===result))feature.showScoutedItem(item,result);
        });
        modules.references.bindReferencePreview(button,{id:item.key,name:item.name},{item:{...item,revealed:true},params:{...(item.level==null?{}:{level:item.level}),...(item.tier?{tier:item.tier}:{})}});
        card.append(button);
      }
      if(row.reference){
        const more=env.document.createElement('button');
        more.type='button';more.className='secondary';more.textContent='查正常数值与随机掉落';
        more.addEventListener('click',()=>openReference('正常基础状态的独立参考；角色等级默认1、累计成功掉落默认0。未将当前生物的状态或本局掉落计数代入。'));
        card.append(more);
      }
      if(!row.items.length){
        const none=env.document.createElement('p');
        none.textContent=isMob?'未保存随身物品；随机掉落另查怪物图鉴。':'此处未保存物品。';
        card.append(none);
      }
      if(onMap){
        const locate=env.document.createElement('button');
        locate.type='button';locate.className='scout-locate';locate.textContent='定位';
        bindAnnotation(card,row,isMob?'mob':'heap',result,locate);card.append(locate);
      }
      target.append(card);
    }
  }

  function renderScouting(result){
    feature.scoutResult=result;annotations.length=0;filter='all';resetScoutMap();
    dom.$('#scout-title').textContent=`第 ${result.depth} 层 · ${result.branch?`支线 ${result.branch}`:'主地牢'} · 存档探查`;
    dom.$('#scout-snapshot').textContent=`槽位 ${result.source.slot} · 楼层保存于 ${dom.fmtTime(result.source.floor_modified)} · ${result.item_count} 项仍保存的物品 · 非实时视野`;
    const features=result.features.filter(row=>annotationKind(row)!=='trap'||!result.traps.some(trap=>trap.x===row.x&&trap.y===row.y));
    scoutingList('scout-features',features,result,row=>`${row.name}${row.hidden?' · 主动揭示':''}`,'没有保存所列门、楼梯或设施。');
    scoutingList('scout-traps',result.traps,result,row=>`${row.name} · ${row.active?'可触发':'已失效'} · ${row.visible?'游戏内已显示':'尚未显示，主动揭示'}`,'没有保存陷阱对象。');
    feature.scoutingCards('scout-heaps',result.heaps,result,row=>`${row.seen?'游戏内已看见':'游戏内尚未看见'}${row.hidden?' · 隐藏':''}${row.haunted?' · 闹鬼':''} · 取得需符合容器或购买条件`,'没有仍保存的地面或容器物品。');
    feature.scoutingCards('scout-mobs',result.mobs,result,row=>`${row.hp==null?'生命未确认':`保存生命 ${row.hp}${row.ht==null?'':' / '+row.ht}`} · 所列物品仅为生物随身保存记录`,'没有保存的生物。');
    const map=result.map;
    const ground=[1,2,3,9,11,14,20,32],walls=[4,12],obstacles=[13,23,25,26,27,28,33,34,35,36,39];
    const symbols={0:' ',5:'+',6:'/',10:'+',16:'?',17:'^',18:'^',19:'_',7:'<',8:'>',21:'+',22:'>',24:'O',29:'~',37:'<',15:'%',30:'%',31:'+',38:'+'};
    for(const tile of ground)symbols[tile]='.';for(const tile of walls)symbols[tile]='#';for(const tile of obstacles)symbols[tile]='X';
    const lines=[];for(let y=0;y<map.height;y++)lines.push(String(y+1).padStart(3,' ')+' '+map.tiles.slice(y*map.width,(y+1)*map.width).map((tile,x)=>y*map.width+x===map.hero?'@':symbols[tile]??'U').join(''));
    dom.$('#scout-map-text').textContent=lines.join('\n');dom.$('#scout-result').hidden=false;dom.$('#scout-map-panel').open=true;renderScoutFilters();scoutingControls();
  }

  function scoutMapGeometry(){
    if(!feature.scoutResult)return null;
    const map=feature.scoutResult.map,width=dom.$('#scout-map-viewport').clientWidth||600,height=dom.$('#scout-map-viewport').clientHeight||380;
    const base=Math.min(width/map.width,height/map.height),size=base*feature.scoutMapView.zoom;
    return {width,height,base,size,left:(width-map.width*size)/2+feature.scoutMapView.panX,top:(height-map.height*size)/2+feature.scoutMapView.panY};
  }

  function clampScoutMap(){
    const g=scoutMapGeometry();if(!g)return;
    const map=feature.scoutResult.map,x=Math.max(0,(map.width*g.size-g.width)/2),y=Math.max(0,(map.height*g.size-g.height)/2);
    feature.scoutMapView.panX=Math.max(-x,Math.min(x,feature.scoutMapView.panX));feature.scoutMapView.panY=Math.max(-y,Math.min(y,feature.scoutMapView.panY));
  }

  function cancelScoutMapDrag(){
    const drag=feature.scoutMapView.drag;feature.scoutMapView.drag=null;const canvas=dom.$('#scout-map');
    if(drag&&canvas.hasPointerCapture?.(drag.id))canvas.releasePointerCapture(drag.id);
    canvas.classList.remove('dragging');
  }

  function resetScoutMap(clear=false){
    cancelScoutMapDrag();Object.assign(feature.scoutMapView,{zoom:1,panX:0,panY:0,selected:-1,width:0,height:0});
    dom.$('#scout-cell-info').replaceChildren();dom.$('#scout-cell-info').textContent='点击格子查看';
    dom.$('#scout-map').setAttribute('aria-label','楼层地图');dom.$('#scout-map-scale').textContent='100%';
    for(const {node} of annotations)node.classList.remove('located');
    if(clear){if(dom.$('#scout-map-dialog').open)dom.$('#scout-map-dialog').close();dom.$('#scout-map').width=1;dom.$('#scout-map').height=1;}
    else drawScoutMap();
  }

  function drawScoutMap(){
    let g=scoutMapGeometry();if(!g)return;
    const previous=feature.scoutMapView;if(previous.width&&previous.height&&(g.width!==previous.width||g.height!==previous.height)){
      const oldBase=Math.min(previous.width/feature.scoutResult.map.width,previous.height/feature.scoutResult.map.height),ratio=g.base/oldBase;
      previous.panX*=ratio;previous.panY*=ratio;
    }
    previous.width=g.width;previous.height=g.height;clampScoutMap();g=scoutMapGeometry();
    const canvas=dom.$('#scout-map'),dpr=typeof env.devicePixelRatio==='number'?Math.min(2,env.devicePixelRatio):1;
    canvas.width=Math.round(g.width*dpr);canvas.height=Math.round(g.height*dpr);
    const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,g.width,g.height);
    const colors={0:'#080e0b',5:'#a2875d',6:'#8d977c',10:'#a87e50',16:'#f29ab2',17:'#cd6d65',18:'#cd6d65',19:'#786353',7:'#8bb39d',37:'#8bb39d',8:'#d5bd82',21:'#a87e50',22:'#d5bd82',24:'#7595ad',29:'#426874',15:'#527944',30:'#527944',31:'#a87e50',38:'#a87e50'};
    for(const tile of [1,2,3,9,11,14,20,32])colors[tile]='#344133';for(const tile of [4,12])colors[tile]='#687463';for(const tile of [13,23,25,26,27,28,33,34,35,36,39])colors[tile]='#9b806d';
    const map=feature.scoutResult.map,x0=Math.max(0,Math.floor(-g.left/g.size)),y0=Math.max(0,Math.floor(-g.top/g.size)),x1=Math.min(map.width,Math.ceil((g.width-g.left)/g.size)),y1=Math.min(map.height,Math.ceil((g.height-g.top)/g.size));
    const atlas=scoutTexture(map.art?.atlas_url||map.art?.atlas),water=scoutTexture(map.art?.water_url||map.art?.water);ctx.imageSmoothingEnabled=false;
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const index=y*map.width+x,tile=map.tiles[index],frame=map.art?.frames?.[index],px=g.left+x*g.size,py=g.top+y*g.size;
      if(frame===-2&&atlas)continue;
      if(tile>=0&&atlas&&Number.isInteger(frame)&&frame>=0&&frame<256){
        if((tile===29||tile===39)&&water)ctx.drawImage(water,px,py,g.size,g.size);
        ctx.drawImage(atlas,(frame%16)*16,Math.floor(frame/16)*16,16,16,px,py,g.size,g.size);
      }else{ctx.fillStyle=tile<0?'#10180f':colors[tile]||'#a879ae';ctx.fillRect(px,py,Math.max(.1,g.size-(g.size>=4?.6:0)),Math.max(.1,g.size-(g.size>=4?.6:0)));}
      let accent;
      if(tile===16&&(filter==='all'||filter==='door'))accent='#f4d69c';
      else if(filter==='all'&&(tile===7||tile===37))accent='#72c8b6';
      else if(filter==='all'&&[8,21,22].includes(tile))accent='#e7a464';
      if(accent){
        ctx.strokeStyle=accent;ctx.lineWidth=Math.max(1,g.size*.065);
        ctx.strokeRect(px+g.size*.08,py+g.size*.08,g.size*.84,g.size*.84);
      }
    }
    ctx.lineWidth=Math.max(1,g.size*.08);
    if(Array.isArray(map.markers)){
      const items=scoutTexture(map.art?.items_url||map.art?.items);
      for(const marker of map.markers){
        if(filter!=='all'&&filter!==marker.kind)continue;
        const pos=marker.pos;if(!Number.isInteger(pos)||pos<0||pos>=map.tiles.length||map.tiles[pos]<0)continue;
        const px=g.left+(pos%map.width)*g.size,py=g.top+Math.floor(pos/map.width)*g.size,icon=scoutTexture(map.art?.icons?.[marker.icon]);
        if(icon){const ratio=g.size/Math.max(icon.naturalWidth,icon.naturalHeight),w=icon.naturalWidth*ratio,h=icon.naturalHeight*ratio;ctx.drawImage(icon,px+(g.size-w)/2,py+(g.size-h)/2,w,h);}
        else if(items&&Number.isInteger(marker.sprite_frame)){const frame=marker.sprite_frame;ctx.drawImage(items,(frame%16)*16,Math.floor(frame/16)*16,16,16,px,py,g.size,g.size);}
        if(marker.kind==='trap'&&!icon&&!Number.isInteger(marker.sprite_frame)){
          ctx.fillStyle='#f06a62';
          ctx.fillRect(px+g.size*.44,py+g.size*.23,g.size*.12,g.size*.35);
          ctx.fillRect(px+g.size*.44,py+g.size*.65,g.size*.12,g.size*.12);
        }
        ctx.strokeStyle=marker.kind==='mob'?'#96c8ef':marker.kind==='trap'?'#f06a62':'#e8b25c';
        ctx.lineWidth=Math.max(1,g.size*.06);ctx.strokeRect(px+g.size*.06,py+g.size*.06,g.size*.88,g.size*.88);
      }
    }else for(const {cell,kind} of annotations){
      if(kind==='feature'||filter!=='all'&&filter!==kind)continue;
      ctx.strokeStyle=kind==='mob'?'#96c8ef':kind==='trap'?'#f06a62':'#e8b25c';
      ctx.strokeRect(g.left+(cell%map.width+.1)*g.size,g.top+(Math.floor(cell/map.width)+.1)*g.size,g.size*.8,g.size*.8);
    }
    if(map.hero!==null&&map.hero>=0&&map.tiles[map.hero]>=0){ctx.fillStyle='#fff0c9';ctx.fillRect(g.left+(map.hero%map.width+.33)*g.size,g.top+(Math.floor(map.hero/map.width)+.33)*g.size,g.size*.3,g.size*.3);}
    if(previous.selected>=0){ctx.strokeStyle='#ffe2a0';ctx.lineWidth=2;ctx.strokeRect(g.left+previous.selected%map.width*g.size,g.top+Math.floor(previous.selected/map.width)*g.size,g.size,g.size);}
    dom.$('#scout-map-scale').textContent=Math.round(previous.zoom*100)+'%';dom.$('#scout-map-minus').disabled=previous.zoom<=1;dom.$('#scout-map-plus').disabled=previous.zoom>=12;
  }

  function zoomScoutMap(factor,point){
    const g=scoutMapGeometry();if(!g)return;point=point||{x:g.width/2,y:g.height/2};
    const next=Math.max(1,Math.min(12,feature.scoutMapView.zoom*factor)),ratio=next/feature.scoutMapView.zoom;
    const x=(point.x-g.left)*ratio,y=(point.y-g.top)*ratio;feature.scoutMapView.zoom=next;
    feature.scoutMapView.panX=point.x-x-(g.width-feature.scoutResult.map.width*g.size*ratio)/2;feature.scoutMapView.panY=point.y-y-(g.height-feature.scoutResult.map.height*g.size*ratio)/2;drawScoutMap();
  }

  function scoutMapPoint(event){const rect=dom.$('#scout-map').getBoundingClientRect();return {x:event.clientX-rect.left,y:event.clientY-rect.top};}

  function scoutMapCell(point){
    const g=scoutMapGeometry();if(!g)return -1;const x=Math.floor((point.x-g.left)/g.size),y=Math.floor((point.y-g.top)/g.size),map=feature.scoutResult.map;
    return x>=0&&y>=0&&x<map.width&&y<map.height?y*map.width+x:-1;
  }

  function selectScoutMapCell(index,fromList=false){
    if(!feature.scoutResult||index<0||index>=feature.scoutResult.map.tiles.length)return;
    const result=feature.scoutResult,map=result.map,x=index%map.width+1,y=Math.floor(index/map.width)+1,tile=map.tiles[index];feature.scoutMapView.selected=index;
    let firstMatch=null;
    for(const {node,cell} of annotations){
      const selected=cell===index&&!node.hidden;
      node.classList.toggle('located',selected);
      if(selected&&!firstMatch)firstMatch=node;
    }
    if(fromList){
      const g=scoutMapGeometry();
      feature.scoutMapView.panX=(map.width/2-x+.5)*g.size;
      feature.scoutMapView.panY=(map.height/2-y+.5)*g.size;
    }else if(firstMatch){
      const pane=dom.$('#scout-intel');
      if(pane.scrollHeight>pane.clientHeight){
        const rect=firstMatch.getBoundingClientRect(),bounds=pane.getBoundingClientRect();
        if(rect.top<bounds.top||rect.bottom>bounds.bottom)pane.scrollTop+=rect.top-bounds.top;
      }
    }
    const target=dom.$('#scout-cell-info');target.replaceChildren();const heading=env.document.createElement('strong');heading.textContent=`(${x}, ${y}) · ${tile<0?'未探索':map.terrain_names?.[tile]||'未识别地形 '+tile}`;target.append(heading);dom.$('#scout-map').setAttribute('aria-label','楼层地图 · '+heading.textContent);
    if(tile>=0){
      if(map.hero===index){const p=env.document.createElement('p');p.textContent='角色保存位置';target.append(p);}
      for(const [kind,rows] of [['feature',result.features],['heap',result.heaps],['trap',result.traps],['mob',result.mobs]])for(const row of rows){
        if(row.x!==x||row.y!==y||filter!=='all'&&filter!==(kind==='feature'?annotationKind(row):kind))continue;const p=env.document.createElement('p');p.textContent=row.name+(row.haunted?' · 闹鬼':'')+(kind==='trap'?' · '+(row.active?'可触发':'已失效'):kind==='mob'&&row.hp!=null?' · 保存生命 '+row.hp+(row.ht==null?'':'/'+row.ht):'');target.append(p);
        for(const item of row.items||[]){const button=env.document.createElement('button');button.type='button';button.className='text-button';button.textContent=`${item.name} ×${item.quantity}`;button.addEventListener('click',()=>{if(feature.scoutResult===result)feature.showScoutedItem(item,result);});target.append(button);}
      }
    }
    drawScoutMap();
  }

  function initScouting() {
    dom.$('#scout-map-plus').addEventListener('click',()=>zoomScoutMap(1.25));
    dom.$('#scout-map-minus').addEventListener('click',()=>zoomScoutMap(1/1.25));
    dom.$('#scout-map-reset').addEventListener('click',()=>resetScoutMap());
    dom.$('#scout-map-expand').addEventListener('click',()=>{if(!feature.scoutResult)return;cancelScoutMapDrag();dom.$('#scout-map-dialog-body').append(dom.$('#scout-map-viewer'));dom.$('#scout-map-expand').hidden=true;dom.$('#scout-map-dialog').showModal();drawScoutMap();dom.$('#scout-map').focus({preventScroll:true});});
    dom.$('#scout-map-close').addEventListener('click',()=>dom.$('#scout-map-dialog').close());
    dom.$('#scout-map-dialog').addEventListener('close',()=>{dom.$('#scout-map-home').append(dom.$('#scout-map-viewer'));dom.$('#scout-map-expand').hidden=false;cancelScoutMapDrag();drawScoutMap();if(feature.scoutResult)dom.$('#scout-map-expand').focus();else dom.$('#scout-floor').focus();});
    dom.$('#scout-map-panel').addEventListener('toggle',()=>{cancelScoutMapDrag();drawScoutMap();});
    dom.$('#scout-map').addEventListener('wheel',event=>{if(!feature.scoutResult)return;event.preventDefault();zoomScoutMap(event.deltaY<0?1.25:1/1.25,scoutMapPoint(event));},{passive:false});
    dom.$('#scout-map').addEventListener('pointerdown',event=>{if(!feature.scoutResult||event.button!==0)return;event.preventDefault();const p=scoutMapPoint(event);dom.$('#scout-map').focus({preventScroll:true});feature.scoutMapView.drag={id:event.pointerId,x:p.x,y:p.y,panX:feature.scoutMapView.panX,panY:feature.scoutMapView.panY,moved:false};dom.$('#scout-map').setPointerCapture(event.pointerId);});
    dom.$('#scout-map').addEventListener('pointermove',event=>{const drag=feature.scoutMapView.drag;if(!drag||drag.id!==event.pointerId||!feature.scoutResult)return;const p=scoutMapPoint(event),dx=p.x-drag.x,dy=p.y-drag.y;if(Math.hypot(dx,dy)>4)drag.moved=true;if(drag.moved){feature.scoutMapView.panX=drag.panX+dx;feature.scoutMapView.panY=drag.panY+dy;dom.$('#scout-map').classList.add('dragging');drawScoutMap();}});
    dom.$('#scout-map').addEventListener('pointerup',event=>{const drag=feature.scoutMapView.drag;if(!drag||drag.id!==event.pointerId)return;const cell=scoutMapCell(scoutMapPoint(event));cancelScoutMapDrag();if(!drag.moved)selectScoutMapCell(cell);});
    for(const type of ['pointercancel','lostpointercapture'])dom.$('#scout-map').addEventListener(type,cancelScoutMapDrag);
    dom.$('#scout-map').addEventListener('keydown',event=>{
      const g=scoutMapGeometry();if(!g)return;const key=event.key,map=feature.scoutResult.map;
      if(key==='Escape'&&feature.scoutMapView.drag)cancelScoutMapDrag();else if(key==='+'||key==='=')zoomScoutMap(1.25);else if(key==='-')zoomScoutMap(1/1.25);else if(key==='Home')resetScoutMap();
      else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Enter'].includes(key)){
        let pos=feature.scoutMapView.selected>=0?feature.scoutMapView.selected:scoutMapCell({x:g.width/2,y:g.height/2});if(pos<0)pos=0;let x=pos%map.width,y=Math.floor(pos/map.width);
        if(key==='ArrowLeft')x=Math.max(0,x-1);if(key==='ArrowRight')x=Math.min(map.width-1,x+1);if(key==='ArrowUp')y=Math.max(0,y-1);if(key==='ArrowDown')y=Math.min(map.height-1,y+1);selectScoutMapCell(y*map.width+x);
        const cx=g.left+(x+.5)*g.size,cy=g.top+(y+.5)*g.size;if(cx<0||cx>g.width)feature.scoutMapView.panX+=g.width/2-cx;if(cy<0||cy>g.height)feature.scoutMapView.panY+=g.height/2-cy;drawScoutMap();
      }else return;event.preventDefault();
    });
    if(typeof env.ResizeObserver==='function')new env.ResizeObserver(drawScoutMap).observe(dom.$('#scout-map-viewport'));
    if(typeof env.window!=='undefined'){env.window.addEventListener('blur',cancelScoutMapDrag);env.window.addEventListener('resize',drawScoutMap);}
    dom.$('#scout-seal').addEventListener('click',()=>{
      const consent=dom.$('#scout-reveal');
      consent.checked=false;consent.dispatchEvent(new Event('change',{bubbles:true}));consent.focus();
    });
    dom.$('#scout-refresh').addEventListener('click',loadScouting);
    dom.$('#scout-floor').addEventListener('change',()=>{feature.scoutSerial++;feature.scoutBusy=false;dom.$('#scout-reveal').checked=false;clearScoutingResult();scoutingControls();dom.$('#scout-status').textContent='已更换楼层；勾选并主动揭示后查看。';});
    dom.$('#scout-reveal').addEventListener('change',()=>{if(!dom.$('#scout-reveal').checked){feature.scoutSerial++;feature.scoutBusy=false;clearScoutingResult();dom.$('#scout-status').textContent='隐藏内容已收起；游戏文件未改变。';}scoutingControls();});
    dom.$('#scout-open').addEventListener('click',revealScoutingFloor);
  }

  return Object.assign(feature, {
    scoutTexture, scoutingContext, scoutingControls, clearScoutingResult, renderScoutingCatalog,
    refreshScoutingContext, loadScouting, revealScoutingFloor, showScoutedItem, scoutingCards,
    renderScouting, zoomScoutMap, scoutMapCell, selectScoutMapCell, initScouting,
  });
}
