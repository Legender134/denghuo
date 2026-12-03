import path from 'node:path';
import assert from 'node:assert/strict';
import { createPanel } from '../web/app.js';
import { createFixture, element as fakeElement } from './test_harness/fake_dom.mjs';

// Exercise the exit and poll controllers with isolated timers and transport.


const plain=value=>JSON.parse(JSON.stringify(value));
const backing={id:'own-request',phase:'backing-up',participants:[],error:''};
const success={...backing,phase:'finished',backup_result:{ok:true,state:'captured',captured:[{slot:1,id:'a'.repeat(64),saved:123}],error:''}};
const confirming={...backing,phase:'confirming',participants:[{surface_id:'synthetic',ack:null,dirty:false,revision:7}]};
function deferred(){let resolve,reject;return {promise:new Promise((yes,no)=>{resolve=yes;reject=no;}),resolve,reject};}
function setup(exit=null,latest=success,options={}){
  const controls=new Map(),messages=[],requests=[],timers=[];let clock=0;
  const get=id=>{if(!controls.has(id))controls.set(id,fakeElement(id));return controls.get(id);};
  const captured={revision:7,dirty:!!options.dirty,labels:options.dirty?['局势表单']:[],draft:{manual:{hp:{value:'',checked:false}},numeric:[{raw:{level:'invalid'}}]}};
  const context=createFixture(createPanel, {renderUpdate(){},refreshNumericalOrigin(){},refreshItemDisclosure(){},renderEquipmentComparison(){},refreshWorkspaceViews(){},refreshScoutingContext(){},console,webEditorVersion:()=>options.generation||0,webDraftRevision:7,Date:{now:()=>clock},Promise,setTimeout:(callback,delay)=>timers.push({callback,delay}),token:'synthetic',state:{exit:latest},webSurfaceId:'synthetic',
    $:get,freezeWebEditing:frozen=>requests.push({freeze:frozen}),toast:(message,error)=>messages.push({message,error}),inlineError:(node,text)=>node.textContent=text,currentWebDraft:()=>({...captured,revision:options.changed?8:7}),
    getJSON:async url=>{requests.push({read:url});if(options.read)return options.read();if(options.readError)throw new Error('offline');return {exit:latest};},
    post:async(url,payload)=>{requests.push({url,payload:plain(payload)});if(options.postError&&payload.action==='save-draft')throw new Error('controlled save failure');if(payload.action==='report')return {exit:options.reported||confirming};if(payload.action==='save-draft'){if(options.changeOnSave)options.changed=true;return {saved:{id:'preserved-copy'}};}if(payload.action==='ack')return {exit:options.acknowledged||backing};throw new Error('forbidden terminal mutation');},
    fetch:async()=>{throw new Error('service stopped');},syncBackupContext(){},renderBackupHealth:()=>{get('#backup-health').textContent='自动备份状态尚未确认。';},render:()=>{get('#connection-banner').textContent='普通运行状态';},renderInventory(){},
    polling:false,settingsWriteGeneration:0,view:'overview',lastRender:'',slotsSignature:'',initialPanelPlanHandled:true,initialPanelPlan:null,restoreTarget:null,backupState:null,backupViewKeys:new Map()});
  const { followPanelRequest, renderExitParticipants } = context;
  context.followPanelRequest=async()=>{};context.renderExitParticipants=()=>{};
  { context.webDraftReceipt=null,context.webReportQueued=false,context.webExitState=exit,context.webExitCompletionWatch=null,context.webExitHandling=false,context.webExitBusy=false,context.webExitRequesting=false,context.webEditingFrozen=false,context.webExitGeneration=0,context.webExitDecision=null; };

  async function advance(){assert(timers.length,'termination observer must be scheduled');const timer=timers.shift();clock+=timer.delay;timer.callback();await new Promise(setImmediate);}
  async function settle(){for(let n=0;timers.length&&n<60;n++)await advance();await context.webExitCompletionWatch;}
  return {context,get,messages,requests,timers,captured,advance,settle,followPanelRequest,renderExitParticipants};
}
const cases=[],test=(name,work)=>cases.push({name,work});
test('exit freeze intercepts a newly rendered form button before its target handler',async()=>{
  const controls=new Map(),get=id=>{
    if(!controls.has(id))controls.set(id,fakeElement(id));
    return controls.get(id);
  };
  const context=createFixture(createPanel,{$:get,panelClient:'test-client'});
  context.panel.workspace.initWorkspace();
  context.freezeWebEditing(true);
  const form=context.document.createElement('form'),button=context.document.createElement('button');
  context.document.body.append(form);form.append(button);
  let calls=0,afterCapture=0,submits=0;
  button.addEventListener('click',()=>calls++);
  form.addEventListener('submit',event=>{event.preventDefault();submits++;});
  context.document.addEventListener('click',()=>afterCapture++,true);
  await button.click();
  await form.requestSubmit();
  assert.equal(button.disabled,false);assert.equal(calls,0);assert.equal(afterCapture,0);assert.equal(submits,0);
  const event=new Event('click',{bubbles:true,cancelable:true});
  assert.equal(button.dispatchEvent(event),false);assert.equal(event.defaultPrevented,true);
  context.freezeWebEditing(false);await button.click();await form.requestSubmit();
  assert.equal(calls,1);assert.equal(afterCapture,1);assert.equal(submits,1);
});
test('matching receipt skips DOM capture, edits, missing server state and restart resend full drafts',async()=>{
  const options={dirty:true},f=setup(null,success,options),actions=[];
  let captures=0,need=false;
  f.context.currentWebDraft=()=>{captures++;return f.captured;};
  f.context.post=async(url,payload)=>{
    actions.push(plain(payload));
    const exit={phase:'idle',participants:[{surface_id:'synthetic',revision:7,dirty:true,has_reported_draft:true}]};
    return {exit,need_full_draft:need&&payload.action==='heartbeat'};
  };
  await f.context.reportWebExitSurface();await f.context.reportWebExitSurface();await f.context.reportWebExitSurface();
  assert.equal(captures,1);assert.deepEqual(actions.map(p=>p.action),['report','heartbeat','heartbeat']);
  assert.deepEqual(Object.keys(actions[1]).sort(),['action','revision','surface_id']);
  need=true;await f.context.reportWebExitSurface();assert.deepEqual(actions.slice(-2).map(p=>p.action),['heartbeat','report']);need=false;
  options.generation=1;await f.context.reportWebExitSurface();assert.equal(actions.at(-1).action,'report');
  f.context.state.started=2;await f.context.reportWebExitSurface();assert.equal(actions.at(-1).action,'report');
  f.context.token='new-service';await f.context.reportWebExitSurface();assert.equal(captures,5);
});
test('beforeunload and pagehide send fresh complete drafts even with an acknowledged revision',()=>{
  const f=setup(null,success,{dirty:true}),events={},sent=[];
  Object.assign(f.context,{Blob,window:{addEventListener:(name,handler)=>{events[name]=handler;}},
    fetch:async(url,request)=>{sent.push({url,request});}});
  f.context.webDraftReceipt={revision:7,edit:0,dirty:true};

  f.context.panel.workspace.initExitLifecycle();
  let warned=false;events.beforeunload({preventDefault(){warned=true;}});assert(warned);
  f.captured.draft.numeric[0].raw.level='  🕯  ';
  events.pagehide();
  const payloads=sent.map(({request})=>JSON.parse(request.body));
  assert.deepEqual(payloads.map(p=>p.action),['report','unregister']);
  assert.equal(payloads[0].draft.numeric[0].raw.level,'invalid');assert.equal(payloads[1].draft.numeric[0].raw.level,'  🕯  ');
  assert(sent.every(({request})=>request.keepalive));assert.equal(f.context.webDraftReceipt,null);
});
test('local render failure and a stalled panel heartbeat do not interrupt status or exit',async()=>{
  const f=setup(),pending=deferred();let health=0,reports=0,receivedSignal;
  f.context.console={error(){},warn(){}};
  Object.assign(f.context,{AbortController,clearTimeout(){},panelHeartbeatPending:false,panelClient:'fixture',panelAcknowledged:null,
    panelHandling:null,render(){throw new Error('fixture view');},renderBackupHealth(){health++;},reportWebExitSurface:async()=>{reports++;},
    fetch:async()=>({ok:true,json:async()=>({token:'valid',exit:{phase:'idle'}})}),
    post:async(url,payload,signal)=>{receivedSignal=signal;return pending.promise;}});
  f.context.followPanelRequest = f.followPanelRequest;
  await f.context.poll();await f.context.poll();
  assert.equal(f.context.token,'valid');assert.equal(f.context.polling,false);assert.equal(health,2);assert.equal(reports,2);
  const timeout=f.timers.find(timer=>timer.delay===1500);assert(timeout);timeout.callback();assert(receivedSignal.aborted);
  pending.reject(new Error('aborted'));await new Promise(setImmediate);assert.equal(f.context.panelHeartbeatPending,false);
});
test('first report failure keeps input and never requests exit',async()=>{
  const f=setup(null,success,{dirty:true});f.context.post=async(url,payload)=>{f.requests.push({payload:plain(payload)});throw new Error('first report lost');};
  await f.context.requestWebSessionExit();assert.deepEqual(f.requests.map(row=>row.payload?.action),['report']);assert.equal(f.context.webExitRequesting,false);assert.match(f.get('#draft-recovery-status').textContent,/退出尚未确认/);assert.equal(f.captured.draft.numeric[0].raw.level,'invalid');
});
test('exit waits for a required report while background reporting is busy and ignores duplicate clicks',async()=>{
  const pending=deferred(),f=setup(null,success,{dirty:true});
  f.context.post=async(url,payload)=>{f.requests.push({payload:plain(payload)});return payload.action==='report'?pending.promise:{exit:{id:'request',phase:'cancelled',participants:[]}};};
  f.context.webExitBusy=true;const first=f.context.requestWebSessionExit();await new Promise(setImmediate);await f.context.requestWebSessionExit();
  assert.deepEqual(f.requests.map(row=>row.payload?.action),['report']);
  pending.resolve({exit:{phase:'idle',participants:[{surface_id:'synthetic',revision:7,dirty:true,has_reported_draft:true}]}});await first;
  assert.deepEqual(f.requests.filter(row=>row.payload).map(row=>row.payload.action),['report','request']);assert.equal(f.requests.find(row=>row.payload?.action==='request').payload.revision,7);
});
test('editing during required report leaves session running',async()=>{
  const pending=deferred(),options={dirty:true},f=setup(null,success,options);
  f.context.post=async(url,payload)=>{f.requests.push({payload:plain(payload)});return pending.promise;};
  const request=f.context.requestWebSessionExit();await new Promise(setImmediate);options.changed=true;
  pending.resolve({exit:{phase:'idle',participants:[{surface_id:'synthetic',revision:7,dirty:true,has_reported_draft:true}]}});await request;
  assert.equal(f.requests.length,1);assert.match(f.messages[0].message,/有新编辑/);
});
test('unconfirmed own participant cannot authorize exit',async()=>{
  const f=setup(null,success,{dirty:true,reported:{phase:'idle',participants:[]}});await f.context.requestWebSessionExit();assert.equal(f.requests.filter(row=>row.payload).length,1);assert.match(f.messages[0].message,/尚未确认上报/);
});
test('dirty report exposes durable checkpoint failure in a persistent status',async()=>{
  const options={dirty:true,reported:{id:null,phase:'idle',participants:[{surface_id:'synthetic',dirty:true,recovery_error:'自动保留草稿尚未完成：disk full'}]}};
  const f=setup(null,success,options);await f.context.reportWebExitSurface();
  assert.match(f.get('#draft-recovery-status').textContent,/自动保留草稿尚未完成/);assert.equal(f.get('#draft-recovery-status').hidden,false);
  options.reported={id:null,phase:'idle',participants:[{surface_id:'synthetic',dirty:true,recovery_saved:true,recovery_error:''}]};
  await f.context.reportWebExitSurface();assert.equal(f.get('#draft-recovery-status').hidden,true);
});
test('lost dirty report does not claim raw input was persisted',async()=>{
  const f=setup(null,success,{dirty:true});f.context.post=async()=>{throw new Error('report response lost');};
  await f.context.reportWebExitSurface();assert.match(f.get('#draft-recovery-status').textContent,/尚未确认自动保留/);
  assert.equal(f.get('#draft-recovery-status').hidden,false);assert.equal(f.captured.draft.numeric[0].raw.level,'invalid');
});
test('terminal report reads without posting',async()=>{const failed={...success,error:'最后备份未完成，原件保留'};const f=setup(backing,failed);await f.context.reportWebExitSurface();assert.equal(f.context.webExitState.phase,'finished');assert.match(f.messages[0].message,/最后备份未完成/);assert(!f.requests.some(r=>r.payload));});
test('direct backing-up starts read observer',async()=>{const f=setup();await f.context.handleWebExitState(backing);await f.settle();assert.equal(f.context.webExitState.phase,'finished');assert.equal(f.requests.filter(r=>r.read).length,1);});
test('finished ignores stale backing-up state',async()=>{const f=setup(success,backing);await f.context.handleWebExitState(backing);assert.equal(f.context.webExitState.phase,'finished');assert.equal(f.messages.length,0);});
test('response loss remains unknown and frozen',async()=>{const f=setup(null,success,{readError:true});await f.context.handleWebExitState(backing);await f.settle();assert.equal(f.context.webExitState.phase,'backing-up');assert.match(f.messages[0].message,/结果暂未确认/);assert(!f.requests.some(r=>r.freeze===false));});
test('clean ack observes completion and retains receipt after disconnect',async()=>{
  const f=setup();await f.context.handleWebExitState(confirming);
  assert.deepEqual(f.requests.filter(r=>r.payload).map(r=>r.payload.action),['report','ack']);assert.equal(f.requests.find(r=>r.payload?.action==='ack').payload.decision,'clean');
  assert.equal(f.context.webExitHandling,false);assert.equal(f.timers.length,1);await f.settle();assert.match(f.get('#backup-status').textContent,/最后备份已完成/);
  await f.context.poll();await f.context.poll();assert.match(f.get('#connection-banner').textContent,/本次辅助已结束/);assert.match(f.get('#backup-health').textContent,/最后备份已完成/);assert(!f.get('#backup-status').textContent.includes('尚未确认'));assert.equal(f.context.state,null);
});
for(const transition of ['ack','report'])test('clean '+transition+' already finished',async()=>{
  const reported=transition==='report'?{...success,participants:[{surface_id:'synthetic',ack:'clean'}]}:confirming,f=setup(null,success,{reported,acknowledged:success});
  await f.context.handleWebExitState(confirming);assert.equal(f.context.webExitState.phase,'finished');assert.match(f.get('#backup-status').textContent,/最后备份已完成/);assert.equal(f.timers.length,0);
});
test('clean report enters backing-up before ack',async()=>{const f=setup(null,success,{reported:{...backing,participants:[{surface_id:'synthetic',ack:'clean'}]}});await f.context.handleWebExitState(confirming);assert.equal(f.timers.length,1);await f.settle();assert.match(f.get('#backup-status').textContent,/最后备份已完成/);assert.equal(f.requests.filter(r=>r.payload?.action==='ack').length,0);});
test('actual poll finishes then disconnects',async()=>{const f=setup();f.context.fetch=async()=>({ok:true,json:async()=>({token:'synthetic',exit:success})});await f.context.poll();f.context.fetch=async()=>{throw new Error('offline');};await f.context.poll();assert.match(f.get('#connection-banner').textContent,/本次辅助已结束/);assert.match(f.get('#backup-status').textContent,/最后备份已完成/);});
test('slow backup history cannot block status polling or the exit receipt',async()=>{
  const pending=deferred(),f=setup();let reads=0,reports=0;
  Object.assign(f.context,{view:'backups',backupLoading:false,healthName:()=> '最近保存已备份',renderBackups(){},reportWebExitSurface:async()=>{reports++;},
    fetch:async url=>{if(url.startsWith('/api/backups?'))return pending.promise;reads++;return {ok:true,json:async()=>({token:'synthetic',backup_context:'bound',exit:reads===1?{phase:'idle'}:success})};}});

  const first=f.context.poll();await new Promise(setImmediate);
  assert.equal(f.context.polling,false,'disk-bound backup history must not own the status poll');
  assert.equal(reports,1);await f.context.poll();
  assert.equal(reads,2);assert.match(f.get('#backup-status').textContent,/最后备份已完成/);
  pending.resolve({ok:true,json:async()=>({context:'bound',save_root:'/save',enabled:true,health:'protected',error:'',notice:'',storage_bytes:0,storage_limit:1,history:[],slots:[]})});
  await new Promise(setImmediate);await first;
  assert.equal(f.context.backupLoading,false);assert.match(f.get('#backup-status').textContent,/最后备份已完成/,'a late history read must not replace the final receipt');
});
test('late observer error cannot replace finished poll result',async()=>{
  const pending=deferred(),f=setup(null,success,{read:()=>pending.promise});await f.context.handleWebExitState(backing);await f.advance();
  f.context.fetch=async()=>({ok:true,json:async()=>({token:'synthetic',exit:success})});await f.context.poll();pending.reject(new Error('late offline'));await new Promise(setImmediate);await f.context.webExitCompletionWatch;
  assert(!f.messages.some(row=>/结果暂未确认/.test(row.message)));assert.match(f.get('#backup-status').textContent,/最后备份已完成/);
});
for(const [name,result,error,expected] of [
  ['captured',success.backup_result,'',/最后备份已完成/],['no-save',{ok:true,state:'no-save',captured:[],error:''},'',/没有游戏存档需要备份/],
  ['paused',{ok:true,state:'paused',captured:[],error:''},'',/已暂停.*未执行/],['failed',{ok:false,state:'failed',captured:[],error:'磁盘写入失败'},'磁盘写入失败',/磁盘写入失败/],
  ['partial',{ok:false,state:'partial',captured:[{slot:1}],error:'槽位 2 未完成'},'',/槽位 2 未完成/],['timeout',{ok:false,state:'timeout',error:'检查超时'},'',/检查超时/],
  ['configuration-error',{ok:false,state:'configuration-error',error:'连接设置尚未修复'},'',/连接设置尚未修复/],['unavailable',{ok:false,state:'unavailable',error:'存档目录暂时不可用'},'',/存档目录暂时不可用/],
  ['missing-result',null,'',/结果尚未确认/],['future-state',{ok:true,state:'unchanged',captured:[],error:''},'',/结果尚未确认/],
  ['empty-capture',{ok:true,state:'captured',captured:[],error:''},'',/结果尚未确认/],['receipt-warning',{...success.backup_result,receipt_error:'退出检查记录无法写入'},'',/退出检查记录无法写入/]
])test('terminal '+name+' survives disconnect',async()=>{const f=setup(),finished={...success,backup_result:result,error};await f.context.handleWebExitState(finished);await f.context.poll();assert.match(f.get('#backup-status').textContent,expected);assert.match(f.get('#connection-banner').textContent,/本次辅助已结束/);if(name!=='captured'&&name!=='receipt-warning')assert(!f.get('#backup-status').textContent.includes('最后备份已完成'));});
test('partial receipt retains completed slots without hiding failed slots after disconnect',async()=>{
  const completed=[{slot:1,id:'a'.repeat(64)},{slot:3,id:'b'.repeat(64)}],result={ok:false,state:'partial',captured:completed,error:'槽位 2 未完成；本次最后备份重试已结束'},f=setup();
  const finished={...success,backup_result:result,error:result.error};await f.context.handleWebExitState(finished);await f.context.poll();
  for(const key of ['#connection-banner','#backup-health','#backup-status']){const text=f.get(key).textContent;assert.match(text,/槽位 2 未完成/);assert.match(text,/已完成.*槽位 1（aaaaaaaaaaaa）.*槽位 3（bbbbbbbbbbbb）/);assert.match(f.get(key).className||f.get('#connection-banner').className,/error/);}
});
test('unknown exit disconnect never claims completion',async()=>{const f=setup(null,success,{readError:true});await f.context.handleWebExitState(backing);await f.settle();await f.context.poll();assert.match(f.get('#backup-status').textContent,/结果尚未确认/);assert(!f.get('#connection-banner').textContent.includes('本次辅助已结束'));});
test('ordinary disconnect keeps generic error',async()=>{const f=setup();await f.context.poll();assert.match(f.get('#connection-banner').textContent,/服务已停止或连接中断/);assert.match(f.get('#backup-status').textContent,/自动备份状态尚未确认/);});
test('dirty raw draft waits for other windows',async()=>{const dirty={...confirming,participants:[{surface_id:'synthetic',ack:null,dirty:true},{surface_id:'other',ack:null,dirty:true}]},f=setup(null,success,{dirty:true,reported:dirty});await f.context.handleWebExitState(dirty);assert(!f.requests.some(r=>r.payload?.action==='ack'));assert(f.get('#session-exit-dialog').open);assert.equal(f.timers.length,0);assert.deepEqual(f.requests.find(r=>r.payload?.action==='report').payload.draft,f.captured.draft);});
test('explicit saved draft keeps invalid and empty inputs',async()=>{const f=setup(confirming,success,{dirty:true});await f.context.decideWebExit('saved');assert.deepEqual(f.requests.find(r=>r.payload?.action==='save-draft').payload.draft,f.captured.draft);assert.equal(f.requests.find(r=>r.payload?.action==='ack').payload.decision,'saved');await f.settle();});
test('failed draft save never acknowledges',async()=>{const f=setup(confirming,success,{dirty:true,postError:true});await f.context.decideWebExit('saved');assert(!f.requests.some(r=>r.payload?.action==='ack'));assert.equal(f.timers.length,0);assert.match(f.get('#session-exit-error').textContent,/controlled save failure/);assert(!f.get('#session-exit-cancel').disabled);});
test('draft edit during save cannot acknowledge older revision',async()=>{const f=setup(confirming,success,{dirty:true,changeOnSave:true});await f.context.decideWebExit('saved');assert(!f.requests.some(r=>r.payload?.action==='ack'));assert.equal(f.timers.length,0);assert.match(f.get('#session-exit-error').textContent,/草稿已变化/);});
test('cancel keeps editing and does not finalize',async()=>{const f=setup(confirming,success,{acknowledged:{...confirming,phase:'cancelled'}});await f.context.decideWebExit('cancel');assert.equal(f.context.webExitState.phase,'cancelled');assert(f.requests.some(r=>r.freeze===false));assert.equal(f.timers.length,0);});
test('pending automatic checkpoint report cannot own status polling',async()=>{
  const pending=deferred(),f=setup();let reads=0;
  f.context.fetch=async()=>({ok:true,json:async()=>({token:'synthetic',exit:++reads===1?{id:null,phase:'idle',participants:[]}:success})});
  f.context.post=async(url,payload)=>{f.requests.push({payload:plain(payload)});assert.equal(payload.action,'report');return pending.promise;};
  await f.context.poll();assert.equal(f.context.polling,false);assert.equal(f.context.webExitBusy,true);
  await f.context.poll();assert.equal(reads,2);assert.equal(f.context.webExitState.phase,'finished');
  pending.resolve({exit:{id:null,phase:'idle',participants:[]}});await new Promise(setImmediate);
  assert.equal(f.context.webExitState.phase,'finished');assert.equal(f.context.webExitBusy,false);
});
test('global-only final capture names the verified files after disconnect',async()=>{
  const global={state:'protected',protected:true,raw_retained:true,snapshot_id:'c'.repeat(64),files:['rankings.dat'],error:''};
  const result={ok:true,state:'captured',captured:[],global_progress:global,error:''},f=setup();
  await f.context.handleWebExitState({...success,backup_result:result});await f.context.poll();
  assert.match(f.get('#backup-status').textContent,/最后备份已完成.*全局进度：排行（cccccccccccc）/);
  assert(!f.get('#backup-status').textContent.includes('成就'));assert(!f.get('#backup-status').textContent.includes('没有游戏存档'));
  assert(!f.get('#backup-health').className.includes('error'));
});
test('partial final capture retains global success alongside slot failure',async()=>{
  const global={state:'protected',protected:true,raw_retained:true,snapshot_id:'c'.repeat(64),files:['badges.dat','rankings.dat'],error:''};
  const result={ok:false,state:'partial',captured:[],global_progress:global,error:'槽位 2 检查超时'},f=setup();
  await f.context.handleWebExitState({...success,backup_result:result});await f.context.poll();
  assert.match(f.get('#backup-status').textContent,/槽位 2 检查超时.*已完成的备份.*全局进度：成就、排行/);
  assert(f.get('#backup-health').className.includes('error'));
});
test('unsupported retained global bytes are never presented as verified recovery',async()=>{
  const global={state:'warning',protected:false,raw_retained:true,snapshot_id:'d'.repeat(64),files:['badges.dat'],error:'不支持的内容'};
  const result={ok:false,state:'partial',captured:[],global_progress:global,error:'全局进度格式未确认'},f=setup();
  await f.context.handleWebExitState({...success,backup_result:result});
  assert.match(f.get('#backup-status').textContent,/已保留原始副本.*全局进度：成就.*内容可恢复性尚未确认/);
  assert(!f.get('#backup-status').textContent.includes('最后备份已完成'));
});
test('malformed slot or global capture cannot claim success or crash receipt',async()=>{
  const result={ok:true,state:'captured',captured:[{slot:1,id:null}],global_progress:{state:'protected',protected:true,raw_retained:true,snapshot_id:'bad',files:['rankings.dat']},error:''},f=setup();
  await f.context.handleWebExitState({...success,backup_result:result});
  assert.match(f.get('#backup-status').textContent,/结果尚未确认/);assert(f.get('#backup-health').className.includes('error'));
});
test('cancel bypasses initial confirming report and ignores its late reply',async()=>{
  const pending=deferred(),f=setup();
  f.context.post=async(url,payload)=>{f.requests.push({payload:plain(payload)});if(payload.action==='report')return pending.promise;assert.equal(payload.decision,'cancel');return {exit:{...confirming,phase:'cancelled'}};};
  const reporting=f.context.handleWebExitState(confirming);await new Promise(setImmediate);
  assert(f.get('#session-exit-dialog').open);assert(!f.get('#session-exit-cancel').disabled);
  await f.context.decideWebExit('cancel');assert.equal(f.context.webExitState.phase,'cancelled');assert(!f.get('#session-exit-dialog').open);
  pending.resolve({exit:confirming});await reporting;
  assert.equal(f.context.webExitState.phase,'cancelled');assert(!f.get('#session-exit-dialog').open);
  assert(!f.requests.some(r=>r.payload?.decision==='clean'));assert(f.requests.some(r=>r.freeze===false));
});
for(const fail of [false,true])test('cancel during saved copy rejects late '+(fail?'error':'success')+' after new request',async()=>{
  const pending=deferred(),dirty={...confirming,participants:[{surface_id:'synthetic',ack:null,dirty:true,revision:7}]},f=setup(dirty,success,{dirty:true});let active=dirty;
  f.context.post=async(url,payload)=>{f.requests.push({payload:plain(payload)});if(payload.action==='report')return {exit:active};if(payload.action==='save-draft')return pending.promise;if(payload.action==='ack'&&payload.decision==='cancel')return {exit:{...active,phase:'cancelled'}};throw new Error('late saved copy must not acknowledge');};
  const saving=f.context.decideWebExit('saved');await new Promise(setImmediate);
  assert(f.get('#session-exit-save').disabled);assert(!f.get('#session-exit-cancel').disabled);
  await f.context.decideWebExit('cancel');active={...dirty,id:'new-request'};await f.context.handleWebExitState(active);
  assert(f.get('#session-exit-dialog').open);const before=f.get('#session-exit-error').textContent;
  if(fail)pending.reject(new Error('late old copy failure'));else pending.resolve({saved:{id:'retained-old-copy'}});
  await saving;assert.equal(f.context.webExitState.id,'new-request');assert.equal(f.context.webExitState.phase,'confirming');
  assert.equal(f.get('#session-exit-error').textContent,before);assert(!f.get('#session-exit-save').disabled);
  assert(!f.requests.some(r=>r.payload?.decision==='saved'));
});
test('cancel during discard clear cannot revive the old request',async()=>{
  const pending=deferred(),dirty={...confirming,participants:[{surface_id:'synthetic',ack:null,dirty:true,revision:7}]},f=setup(dirty,success,{dirty:true});let active=dirty;
  f.context.post=async(url,payload)=>{f.requests.push({payload:plain(payload)});if(payload.action==='report')return {exit:active};if(payload.decision==='discard')return pending.promise;return {exit:{...active,phase:'cancelled'}};};
  const discarding=f.context.decideWebExit('discard');await new Promise(setImmediate);assert(!f.get('#session-exit-cancel').disabled);
  await f.context.decideWebExit('cancel');active={...dirty,id:'replacement-request'};await f.context.handleWebExitState(active);
  pending.resolve({exit:{...dirty,phase:'backing-up'}});await discarding;
  assert.equal(f.context.webExitState.id,'replacement-request');assert.equal(f.context.webExitState.phase,'confirming');assert(f.get('#session-exit-dialog').open);assert(!f.get('#session-exit-cancel').disabled);
});
test('pending checkpoint notice reflects actual unfinished input and preserves errors',async()=>{
  const f=setup(),report=(dirty,error='')=>({...confirming,participants:[{surface_id:'synthetic',dirty,recovery_pending:true,recovery_saved:false,recovery_error:error}]});
  f.context.updateWebRecoveryStatus(report(false));
  assert(f.get('#draft-recovery-status').hidden);assert.equal(f.get('#draft-recovery-status').textContent,'');
  f.context.updateWebRecoveryStatus(report(true));
  assert.match(f.get('#draft-recovery-status').textContent,/正在自动保留.*尚未确认保存/);assert(!f.get('#draft-recovery-status').hidden);
  f.context.updateWebRecoveryStatus(report(false,'synthetic checkpoint failure'));
  assert(!f.get('#draft-recovery-status').hidden);assert.equal(f.get('#draft-recovery-status').textContent,'synthetic checkpoint failure');
  assert.equal(f.get('#draft-recovery-status').className,'rule-warning');
});
test('late offline resolution cannot replace a cancelled and restarted exit',async()=>{
  const pending=deferred(),dirty={...confirming,participants:[{surface_id:'synthetic',ack:null,dirty:true,revision:7},{surface_id:'offline-other',label:'offline',online:false,ack:null,dirty:true,revision:3}]},f=setup(dirty,success,{dirty:true});let active=dirty;
  const node=()=>({dataset:{},children:[],listeners:{},append(child){this.children.push(child);},addEventListener(name,fn){this.listeners[name]=fn;},querySelector(){return {textContent:''};}});
  Object.assign(f.context,{document:{createElement:node},escapeHTML:String,fmtTime:String});
  f.context.renderExitParticipants = f.renderExitParticipants;f.context.renderExitParticipants();
  const button=f.get('#session-exit-participants').children[0].children[0];
  f.context.post=async(url,payload)=>{f.requests.push({payload:plain(payload)});if(payload.action==='resolve-offline')return pending.promise;if(payload.action==='report')return {exit:active};return {exit:{...active,phase:'cancelled'}};};
  const resolving=button.listeners.click();await new Promise(setImmediate);assert(button.disabled);assert(!f.get('#session-exit-cancel').disabled);
  await f.context.decideWebExit('cancel');active={...dirty,id:'next-offline-request'};await f.context.handleWebExitState(active);
  pending.resolve({exit:{...dirty,phase:'backing-up'}});await resolving;
  assert.equal(f.context.webExitState.id,'next-offline-request');assert.equal(f.context.webExitState.phase,'confirming');assert(f.get('#session-exit-dialog').open);
});
test('repeated cancelled status does not repeatedly notify',async()=>{
  const f=setup();const cancelled={...confirming,phase:'cancelled'};
  await f.context.handleWebExitState(cancelled);await f.context.handleWebExitState(cancelled);
  assert.equal(f.messages.filter(row=>/已取消退出/.test(row.message)).length,1);
});
function originalListHarness(rows){
  const elements=new Map(),posts=[],messages=[],prompts=[],links=[],downloads=[];let allow=false,fail=false;
  function node(){ const row=fakeElement(); row.click=()=>links.push({href:row.href,download:row.download}); return row; }
  const get=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);};
  const context=createFixture(createPanel, {$:get,token:'synthetic-token',document:{createElement:()=>node()},window:{confirm:text=>{prompts.push(text);return allow;}},
    escapeHTML:String,fmtTime:String,inlineError:(target,text)=>{target.textContent=text;},toast:text=>messages.push(text),setTimeout:fn=>fn(),
    URL:{createObjectURL:blob=>{assert.equal(blob,'byte-exact-blob');return 'blob:synthetic';},revokeObjectURL(){}},
    post:async(url,payload)=>{posts.push(plain(payload));if(payload.action==='draft-list')return {drafts:rows,archived_count:rows.filter(row=>row.state==='archived').length};if(fail)throw new Error('synthetic preservation failure; original retained');return {};},
    fetch:async(url,options)=>{downloads.push({url,...options});return {ok:true,blob:async()=> 'byte-exact-blob'};},loadUnfinishedDraft:id=>messages.push('load:'+id)});
  { context.exitDraftListRequest=0; };

  return {context,get,posts,messages,prompts,links,downloads,confirm:value=>{allow=value;},fail:value=>{fail=value;}};
}
const damagedOriginal={id:'a'.repeat(32)+'.pending',label:'interrupted',state:'active',saved:0,error:'incompatible',raw_preservable:true,bytes:15,path:'synthetic/exit-recovery/a.json.pending',sha256:'b'.repeat(64),state_revision:'b'.repeat(64)};
const archivedOriginal={id:'raw-'+'c'.repeat(32),label:'preserved original',state:'archived',saved:1,raw_original:true,bytes:15,path:'synthetic/exit-recovery-preserved/c.raw',source_name:'a'.repeat(32)+'.json.pending',sha256:'b'.repeat(64),state_revision:'b'.repeat(64)};
test('damaged original has explicit byte-bound confirmation and never a form load',async()=>{
  const h=originalListHarness([damagedOriginal]);await h.context.loadExitDrafts();
  const row=h.get('#session-drafts').children[0],buttons=row.children[0].children;
  assert.equal(buttons.length,1);assert.equal(buttons[0].textContent,'保留原始文件并归档');
  assert(row.innerHTML.includes(damagedOriginal.path));assert(row.innerHTML.includes(damagedOriginal.sha256));assert(row.innerHTML.includes('15 字节'));
  await buttons[0].listeners.click();assert.equal(h.posts.filter(row=>row.action==='draft-preserve-raw').length,0);
  h.confirm(true);await buttons[0].listeners.click();
  assert.deepEqual(h.posts.find(row=>row.action==='draft-preserve-raw'),{action:'draft-preserve-raw',id:damagedOriginal.id,expected_revision:damagedOriginal.state_revision,confirmed:true});
  assert(h.prompts.every(text=>text.includes(damagedOriginal.path)&&text.includes(damagedOriginal.sha256)&&text.includes('15 字节')));
  assert(!h.messages.some(text=>text.startsWith('load:')));assert(h.messages.some(text=>text.includes('独立保留并核验')));
});
test('unreadable original has no action and failed preservation retains truthful error',async()=>{
  const unreadable={...damagedOriginal,raw_preservable:false};delete unreadable.state_revision;
  const denied=originalListHarness([unreadable]);await denied.context.loadExitDrafts();assert.equal(denied.get('#session-drafts').children[0].children.length,0);
  const h=originalListHarness([damagedOriginal]);h.confirm(true);h.fail(true);await h.context.loadExitDrafts();
  await h.get('#session-drafts').children[0].children[0].children[0].listeners.click();
  assert.match(h.get('#draft-error').textContent,/synthetic preservation failure/);assert.equal(h.messages.length,0);
});
test('archived original only offers authenticated byte revision download',async()=>{
  const h=originalListHarness([archivedOriginal]);h.get('#draft-include-archived').checked=true;await h.context.loadExitDrafts();
  const buttons=h.get('#session-drafts').children[0].children[0].children;assert.equal(buttons.length,1);assert.equal(buttons[0].textContent,'获取原始文件');
  await buttons[0].listeners.click();assert.equal(h.downloads.length,1);
  assert.equal(h.downloads[0].headers['X-Companion-Token'],'synthetic-token');
  assert.deepEqual(JSON.parse(h.downloads[0].body),{action:'draft-original-download',id:archivedOriginal.id,expected_revision:archivedOriginal.state_revision});
  assert.equal(h.links[0].download,archivedOriginal.source_name);assert(!h.posts.some(row=>row.action==='draft-state'||row.action==='draft-load'));
  h.context.fetch=async()=>({ok:false,json:async()=>({error:'stored bytes changed'})});await buttons[0].listeners.click();
  assert.match(h.get('#draft-error').textContent,/stored bytes changed/);assert.equal(h.links.length,1);
});
test('valid draft keeps existing load and archive actions',async()=>{
  const h=originalListHarness([{id:'d'.repeat(32),state:'active',saved:1,label:'valid',state_revision:'e'.repeat(64)}]);await h.context.loadExitDrafts();
  const buttons=h.get('#session-drafts').children[0].children[0].children;assert.equal(buttons.length,2);
  await buttons[0].listeners.click();assert(h.messages.includes('load:'+'d'.repeat(32)));
  await buttons[1].listeners.click();assert(h.posts.some(row=>row.action==='draft-state'&&row.state==='archived'));
});
await (async()=>{const results=[];for(const item of cases){try{await item.work();results.push({name:item.name,passed:true});}catch(error){results.push({name:item.name,passed:false,error:error.message});}}console.log(JSON.stringify({passed:results.every(row=>row.passed),cases:results.length,results,scope:'actual extracted functions and actual poll; deterministic transport/DOM, no GUI/service'}));if(results.some(row=>!row.passed))process.exitCode=1;})().catch(error=>{console.error(error);process.exitCode=1;});
