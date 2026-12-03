import { escapeHTML } from './core/dom.js';

export function publicReferenceId(item){
  if(item.appearance_id)return item.appearance_id;
  if(item.known||item.revealed===true)return item.key;
  return item.kind==='UnknownPotion'?'unknown.potion':item.kind==='UnknownScroll'?'unknown.scroll':item.kind==='UnknownRing'?'unknown.ring':'unknown.item';
}

export function createReferences(modules) {
  const { env, dom } = modules;
  const feature = {
    referenceImages: null,
    referenceImageLoad: null,
    detailReferenceSerial: 0,
    referenceHoverSerial: 0,
    referenceHoverTarget: null,
    referenceHideTimer: undefined,
    referenceCache: new Map(),
  };

  function referenceIntroText(text){
    const paragraph=String(text||'').trim().split(/\n\s*\n/)[0];
    return paragraph.match(/^[\s\S]*?[。！？](?:[”」』"])?/)?.[0]||paragraph;
  }

  function setReferenceIntro(text){
    const target=env.document.querySelector('#detail-intro');if(target)target.textContent=referenceIntroText(text);
  }

  function referenceImageHTML(identity,name='',portrait=false){
    const row=feature.referenceImages?.entries?.[identity],url=row?.url;
    const alt=portrait?name:'';
    const artwork=url&&/^\/reference-images\/[A-Za-z0-9_.-]+\.png$/.test(url),unknown=String(identity||'').startsWith('unknown.');
    const content=artwork?`<img src="${escapeHTML(url)}" alt="${escapeHTML(alt)}" decoding="async">`:unknown?'<span aria-hidden="true">?</span>':'';
    return `<span class="reference-image${portrait?' reference-portrait':''}" data-reference-image="${escapeHTML(identity||'')}" data-reference-alt="${escapeHTML(alt)}"${!artwork&&!unknown?' hidden':''}>${content}</span>`;
  }

  function referenceNameHTML(identity,name){return referenceImageHTML(identity,name)+`<span class="reference-name">${escapeHTML(name)}</span>`;}

  function bindReferencePreview(element,row,options={}){element._referencePreview={row,...options};}

  async function loadReferenceImages(){
    if(feature.referenceImages)return feature.referenceImages;
    if(!feature.referenceImageLoad)feature.referenceImageLoad=env.fetch('/api/reference-images').then(async response=>{if(!response.ok)throw new Error('图像暂时不可用');return response.json();}).then(result=>{
      feature.referenceImages=result;refreshReferenceImages();return result;
    }).catch(()=>{feature.referenceImageLoad=null;return null;});
    return feature.referenceImageLoad;
  }

  function refreshReferenceImages(){
    for(const target of env.document.querySelectorAll('[data-reference-image]')){
      const row=feature.referenceImages?.entries?.[target.dataset.referenceImage];
      if(!row?.url||!/^\/reference-images\/[A-Za-z0-9_.-]+\.png$/.test(row.url))continue;
      const image=env.document.createElement('img');image.src=row.url;image.alt=target.dataset.referenceAlt||'';image.decoding='async';target.replaceChildren(image);target.hidden=false;
      target.title=row.kind==='identity-icon'?'官方效果图标；瓶色、符文或宝石由每局随机对应':row.kind==='placeholder'?'通用外观占位图':row.kind==='representative-sprite'?'代表外观，实际颜色或形态可变化':'官方游戏图像';
    }
  }

  function setReferencePortrait(identity,name){
    const target=env.document.querySelector('#detail-image');if(!target)return;
    target.hidden=!String(identity||'').startsWith('unknown.')&&!feature.referenceImages?.entries?.[identity]?.url;
    target.innerHTML=referenceImageHTML(identity,name,true);void loadReferenceImages().then(()=>{
      if(target.querySelector('[data-reference-image]')?.dataset.referenceImage!==identity)return;
      target.hidden=!String(identity||'').startsWith('unknown.')&&!feature.referenceImages?.entries?.[identity]?.url;
      target.querySelector('.reference-art-caption')?.remove();
      const kind=feature.referenceImages?.entries?.[identity]?.kind;
      if(['identity-icon','placeholder','representative-sprite'].includes(kind)){const note=env.document.createElement('small');note.className='reference-art-caption';note.textContent=kind==='identity-icon'?'效果图标 · 本局外观随机':kind==='representative-sprite'?'代表外观 · 形态可变化':'通用外观';target.append(note);}
    });
  }

  async function encyclopediaEntry(identity){
    if(feature.referenceCache.has(identity))return feature.referenceCache.get(identity);
    const response=await env.fetch('/api/reference?'+new env.URLSearchParams({id:identity})),row=await response.json();
    if(!response.ok)throw new Error(row.error||'图鉴暂时无法读取');
    feature.referenceCache.set(identity,row);return row;
  }

  function renderReferenceEncounters(row){
    const target=env.document.querySelector('#detail-encounters');if(!target)return;
    target.replaceChildren();target.hidden=!row.encounters?.length;if(target.hidden)return;
    const summary=env.document.createElement('summary');summary.textContent='出现楼层与生成条件';
    const note=env.document.createElement('p');note.className='muted';note.textContent=row.encounter_note;
    const list=env.document.createElement('ul');
    for(const encounter of row.encounters){const item=env.document.createElement('li');item.textContent=`第 ${encounter.depth} 层${encounter.branch?'支线':''} · ${encounter.group}：${encounter.condition}`;list.append(item);}
    target.append(summary,note,list);
  }

  async function hydrateReference(row,serial){
    try{
      const full=await encyclopediaEntry(row.id);
      if(serial!==feature.detailReferenceSerial||!env.document.querySelector('#detail-dialog').open)return;
      const description=[row.context_description,full.description,full.hint].filter(Boolean).join('\n\n');
      if(description&&!row.preserve_description){env.document.querySelector('#detail-text').textContent=description;setReferenceIntro(description);}
      env.document.querySelector('#detail-category').textContent=full.display_hint||full.type_label||full.category||'图鉴';
      renderReferenceEncounters(full);setReferencePortrait(row.appearance_id||row.id,full.name||row.name);
    }catch(error){
      if(serial===feature.detailReferenceSerial&&env.document.querySelector('#detail-dialog').open){const status=env.document.querySelector('#detail-reference-status');if(status){status.hidden=false;status.textContent=error.message;}}
    }
  }

  function hideReferencePreview(){
    env.clearTimeout(feature.referenceHideTimer);feature.referenceHoverSerial++;
    const target=env.document.querySelector('#reference-preview');if(target)target.hidden=true;
    if(feature.referenceHoverTarget){const ids=(feature.referenceHoverTarget.getAttribute('aria-describedby')||'').split(' ').filter(id=>id&&id!=='reference-preview');if(ids.length)feature.referenceHoverTarget.setAttribute('aria-describedby',ids.join(' '));else feature.referenceHoverTarget.removeAttribute('aria-describedby');}
    feature.referenceHoverTarget=null;
  }

  function positionReferencePreview(target){
    const preview=env.document.querySelector('#reference-preview'),rect=target.getBoundingClientRect(),width=preview.offsetWidth,height=preview.offsetHeight;
    preview.style.left=Math.max(8,Math.min(rect.left,env.window.innerWidth-width-8))+'px';
    preview.style.top=Math.max(8,Math.min(rect.bottom+8+height>env.window.innerHeight?rect.top-height-8:rect.bottom+8,env.window.innerHeight-height-8))+'px';
  }

  async function showReferencePreview(target){
    if(feature.referenceHoverTarget===target){env.clearTimeout(feature.referenceHideTimer);return;}
    hideReferencePreview();feature.referenceHoverTarget=target;const serial=feature.referenceHoverSerial,preview=env.document.querySelector('#reference-preview');if(!preview)return;
    const dialog=env.document.querySelector('#detail-dialog');(dialog?.open&&dialog.contains(target)?dialog:env.document.body).append(preview);
    const {row,item,params={}}=target._referencePreview,identity=item?item.key:row.id,imageIdentity=item?publicReferenceId(item):row.id;
    const name=item?.name||row.name||identity;
    const unknown=item&&!item.known&&item.revealed!==true;
    const context=unknown?'效果未知':row.condition||row.lookup_context?.conditions||'基础参考';
    preview.innerHTML=`<div class="reference-preview-heading">${referenceImageHTML(imageIdentity,name,true)}<div><strong>${escapeHTML(name)}</strong><small>${escapeHTML(Array.isArray(context)?context.join('；'):context)}</small></div></div><p>${escapeHTML(unknown?referenceIntroText(item.description)||'尚未鉴定':'正在读取…')}</p><div class="reference-preview-values"></div><small class="muted">${unknown?'点击查看公开资料；隐藏效果需主动揭示':'点击查看完整机制与条件 →'}</small>`;
    preview.hidden=false;target.setAttribute('aria-describedby',[target.getAttribute('aria-describedby'),'reference-preview'].filter(Boolean).join(' '));positionReferencePreview(target);void loadReferenceImages();
    // The public unknown object has no true identity: hovering never requests hidden data.
    if(item&&!item.known&&item.revealed!==true)return;
    try{
      const full=await encyclopediaEntry(identity);
      const valueParams={...params,...(item?.level==null?{}:{level:item.level}),...(item?.tier?{tier:item.tier}:{})};
      const response=await env.fetch('/api/values?'+new env.URLSearchParams({id:identity,...valueParams})),detail=await response.json();
      if(serial!==feature.referenceHoverSerial||feature.referenceHoverTarget!==target||!target.isConnected)return;
      if(!response.ok)throw new Error('数值摘要暂时不可用');
      const blocks=detail.blocks||[],mechanism=blocks.find(block=>block.reading_notes?.length);
      const combat=blocks.find(block=>block.title==='常规战斗数值'),npc=identity.startsWith('actors.mobs.npcs.')&&!combat;
      const selected=blocks.find(block=>block.primary_values?.length)||blocks.find(block=>block.values?.length);
      const notes=mechanism?.reading_notes.slice(0,2)||[];
      const paragraph=preview.querySelector('p'),box=preview.querySelector('.reference-preview-values');box.replaceChildren();
      let values=npc||notes.length?[]:(selected?.primary_values||selected?.values||[]).slice(0,2);
      if(combat&&['actors.mobs.rat','actors.mobs.gnoll','actors.mobs.crab'].includes(identity)){
        values=['基础伤害范围','基础减伤范围','基础速度倍率'].map(label=>combat.values.find(value=>value.label===label)).filter(Boolean);
      }
      paragraph.textContent=notes.length?notes.join('\n'):values.length?'':referenceIntroText(item?.description||full.description||'');
      paragraph.hidden=!paragraph.textContent;
      for(const value of values){const line=env.document.createElement('p');line.textContent=`${value.label}：${modules.rules.displayNumber(value.value)} ${value.unit||''}${value.condition?'；'+value.condition:''}`;box.append(line);}
      const scope=mechanism?.summary_note??selected?.summary_note??referenceIntroText(selected?.note);
      if(scope&&!npc){const line=env.document.createElement('p');line.className='muted';line.textContent=scope;box.append(line);}
      positionReferencePreview(target);
    }catch{if(serial===feature.referenceHoverSerial){preview.querySelector('p').textContent=referenceIntroText(item?.description||row.description)||'摘要暂时不可用，点击查看完整图鉴。';positionReferencePreview(target);}}
  }

  function referencePreviewTrigger(node){for(let current=node;current&&current!==env.document;current=current.parentElement)if(current._referencePreview)return current;return null;}

  function referenceTextHTML(value){
    const text=String(value??''),entries=Object.entries(feature.referenceImages?.entries||{}).filter(([id,row])=>row.name===text&&!id.startsWith('unknown.')&&!id.startsWith('appearance.'));
    const candidates=entries.filter(([id])=>id.startsWith('items.')&&!id.includes('$'));
    const selected=candidates.length===1?candidates[0]:entries.length===1?entries[0]:null;
    return selected?`<button type="button" class="reference-link" data-encyclopedia-id="${escapeHTML(selected[0])}" data-encyclopedia-name="${escapeHTML(text)}">${feature.referenceNameHTML(selected[0],text)}</button>`:escapeHTML(value);
  }

  function syncLibraryCategory(){
    const rail=dom.$('#library-chips'),select=dom.$('#library-category');
    if(!rail||!select)return;
    if(!rail.childElementCount)for(const option of Array.from(select.options||[])){
      const button=env.document.createElement('button');
      button.type='button';button.value=option.value;button.textContent=option.textContent;
      button.addEventListener('click',()=>{
        select.value=button.value;
        select.dispatchEvent(new Event('change',{bubbles:true}));
      });
      rail.append(button);
    }
    for(const button of rail.children)button.setAttribute('aria-pressed',String(button.value===select.value));
  }

  function openReferenceDialog(){
    const dialog=dom.$('#detail-dialog'),inspector=dom.$('#library-inspector');
    if(dialog.open)return;
    if(modules.store.view==='library'&&inspector&&typeof dialog.show==='function'&&env.window.matchMedia('(min-width: 1050px)').matches){
      inspector.append(dialog);
      dialog.classList.add('library-detail');
      dialog.show();
    }else{
      if(dialog.classList.contains('library-detail')){
        dialog.classList.remove('library-detail');
        env.document.body.append(dialog);
      }
      dialog.showModal();
    }
  }

  function markLibrarySelection(id,key){
    for(const button of env.document.querySelectorAll('#view-library button[data-reference-id]')){
      if(id&&button.dataset.referenceId===id&&button.dataset.referenceKey===key)button.setAttribute('aria-current','true');
      else button.removeAttribute('aria-current');
    }
  }

  function initReferences() {
    syncLibraryCategory();
    const dialog=dom.$('#detail-dialog');
    env.document.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!event.defaultPrevented&&dialog?.open&&dialog.classList.contains('library-detail')&&!env.document.querySelector('dialog:modal')){
        event.preventDefault();dialog.close();
      }
    });
    env.document.addEventListener('pointerover',event=>{const target=referencePreviewTrigger(event.target);if(target)void showReferencePreview(target);});
    env.document.addEventListener('focusin',event=>{const target=referencePreviewTrigger(event.target);if(target)void showReferencePreview(target);else hideReferencePreview();});
    env.document.addEventListener('pointerout',event=>{const target=referencePreviewTrigger(event.target);if(target&&!target.contains(event.relatedTarget))feature.referenceHideTimer=env.setTimeout(hideReferencePreview,160);});
    env.document.addEventListener('focusout',event=>{if(referencePreviewTrigger(event.target))hideReferencePreview();});
    env.document.addEventListener('keydown',event=>{if(event.key==='Escape'&&feature.referenceHoverTarget){event.preventDefault();event.stopImmediatePropagation();hideReferencePreview();}},true);
    env.document.addEventListener('click',()=>hideReferencePreview());
    env.document.addEventListener('click',event=>{const target=event.target.closest?.('[data-encyclopedia-id]');if(target){event.preventDefault();modules.app.showReference({id:target.dataset.encyclopediaId,name:target.dataset.encyclopediaName});}});
    env.document.addEventListener('pointerover',event=>{const target=event.target.closest?.('[data-encyclopedia-id]');if(target&&!target._referencePreview){feature.bindReferencePreview(target,{id:target.dataset.encyclopediaId,name:target.dataset.encyclopediaName});void showReferencePreview(target);}});
    env.document.addEventListener('focusin',event=>{const target=event.target.closest?.('[data-encyclopedia-id]');if(target&&!target._referencePreview){feature.bindReferencePreview(target,{id:target.dataset.encyclopediaId,name:target.dataset.encyclopediaName});void showReferencePreview(target);}});
    env.window.addEventListener('resize',hideReferencePreview);
    env.window.addEventListener('scroll',()=>{
      // Focusing an offscreen card scrolls it into view after focusin. Keep that
      // keyboard summary attached, while dismissing previews during pointer scroll.
      if(feature.referenceHoverTarget?.contains(env.document.activeElement)){
        const rect=feature.referenceHoverTarget.getBoundingClientRect();
        if(rect.bottom>0&&rect.top<env.window.innerHeight){positionReferencePreview(feature.referenceHoverTarget);return;}
      }
      hideReferencePreview();
    },true);
    void loadReferenceImages();
    env.document.querySelector('#detail-dialog')?.addEventListener('close',()=>{if(dialog.open)return;feature.detailReferenceSerial++;hideReferencePreview();markLibrarySelection(null);});
  }

  return Object.assign(feature, {
    setReferenceIntro, publicReferenceId, referenceImageHTML, referenceNameHTML,
    bindReferencePreview, setReferencePortrait, hydrateReference, hideReferencePreview,
    showReferencePreview, referenceTextHTML, syncLibraryCategory, openReferenceDialog, markLibrarySelection, initReferences,
  });
}
