import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import vm from 'node:vm';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parseForecastSeed } from '../web/forecast.js';
import { createPanel } from '../web/app.js';
import { createFixture, FakeNode } from './test_harness/fake_dom.mjs';

// Production DOM handlers plus the real local WASM worker under CLI Node/VM.

const root=path.join(import.meta.dirname,'..'),workerSource=fs.readFileSync(path.join(root,'web/forecast-worker.js'),'utf8');
const python=process.env.FRONTEND_TEST_PYTHON||process.env.ALCHEMY_TEST_PYTHON||(process.platform==='win32'?'python':'python3');
const metadata=spawnSync(python,['-c','import json; from companion.engine import Catalog; from companion.forecast import information; print(json.dumps(information(Catalog())))'],{cwd:root,encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
assert.equal(metadata.status,0,metadata.stderr);const info=JSON.parse(metadata.stdout);
async function realWorker(seed,depth){
  const messages=[],requests=[],self={postMessage:message=>messages.push(message)};
  const context=vm.createContext({self,WebAssembly,TextDecoder,BigInt,Number,JSON,Error,
    fetch:async url=>{requests.push(url);return {ok:true,arrayBuffer:async()=>{const bytes=fs.readFileSync(path.join(root,'web/forecast.wasm'));return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);}};}});
  vm.runInContext(workerSource,context);await self.onmessage({data:{requestId:1,seed,depth}});
  return {message:messages[0],requests,next:async(seed,depth)=>{await self.onmessage({data:{requestId:2,seed,depth}});return messages[1];}};
}
function harness(){
  const nodes=new Map(),writes=[],workers=[],timers=[],details=[],calculations=[];
  function node(tag='div'){ return new FakeNode(tag); }
  const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};get('#forecast-result').hidden=true;
  class Worker{constructor(url){this.url=url;workers.push(this);}postMessage(payload){this.payload=payload;}terminate(){this.terminated=true;}}
  const context=createFixture(createPanel, {hydrateReference(){},setReferencePortrait(){},bindReferencePreview(){},console,JSON,Number,String,Object,Map,Set,BigInt,Date,WebAssembly,Worker,$:get,document:{createElement:node},
    state:{started:1,settings_revision:'r1',active_slot:1,run_id:'run1',revision:1,error:'',data:{},settings:{mode:'save'}},
    fmtTime:String,inlineError:(target,message)=>{target.textContent=message;target.hidden=!message;},
    post:(url,payload)=>new Promise((resolve,reject)=>writes.push({url,payload,resolve,reject})),
    fetch:async url=>{assert.equal(url,'/api/forecast');return {ok:true,json:async()=>info};},
    setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout:()=>{},
    showDetail:(...args)=>details.push(args),setDetailEntry:()=>{},loadNumericalDetail:(...args)=>calculations.push(args)});

  context.panel.forecast.initForecast();
  return {context,get,writes,workers,timers,details,calculations};
}
function input(h,code='AAA-AAA-AAA'){h.get('#forecast-seed').value=code;h.get('#forecast-seed').listeners.input();h.get('#forecast-confirm').checked=true;h.get('#forecast-confirm').listeners.change();}
async function start(h){input(h);await h.context.runForecast();assert.equal(h.workers.at(-1).url,'/forecast-worker.js');}
function allNodes(node){return [node,...node.children.flatMap(allNodes)];}
await (async()=>{
  const receipt=JSON.parse(fs.readFileSync(path.join(root,'third_party/seed_seeker/source.json'),'utf8'));
  const bytes=fs.readFileSync(path.join(root,'web/forecast.wasm'));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),receipt.wasm_sha256);
  const module=await WebAssembly.compile(bytes);assert.equal(WebAssembly.Module.imports(module).length,0);
  const actual=await realWorker('0',24);assert.equal(actual.message.ok,true);assert.equal(actual.requests.join(','),'/forecast.wasm');
  const second=await actual.next('1',2);assert.equal(second.requestId,2);assert.equal(second.result.seed,'1');assert.equal(second.result.maximum_depth,2);assert.deepEqual(actual.requests,['/forecast.wasm']);
  const result=actual.message.result;assert.equal(result.seed_code,'AAA-AAA-AAA');assert.equal(result.items.length,99);
  assert.equal((await realWorker('5429503678977',1)).message.ok,false,'daily identity must not be reduced modulo seed space');
  assert.equal((await realWorker('0',25)).message.ok,false);
  const h=harness();assert.equal(h.writes.length,0);assert.equal(h.workers.length,0);assert(h.get('#forecast-run').disabled);
  for(const [text,seed] of [['AAA-AAA-AAA','0'],['zzzzzzzzz','5429503678975'],['1970-01-01','5429503678976'],['2026-10-11','7221180478976']])assert.equal(parseForecastSeed(text),seed);
  for(const text of ['','-1','123','2026-02-29','1969-12-31','AAAA-AAAAA','ABCDEF-GHI','<script>'])assert.throws(()=>parseForecastSeed(text));
  input(h);assert.equal(h.get('#forecast-run').disabled,false);await h.context.runForecast();
  const worker=h.workers.at(-1);assert.equal(worker.payload.seed,'0');assert.equal(worker.payload.depth,24);worker.onmessage({data:{requestId:worker.payload.requestId,ok:true,result}});
  assert.equal(h.get('#forecast-result').hidden,false);assert.match(h.get('#forecast-title').textContent,/AAA-AAA-AAA.*4.0.2.*1–24/);assert.equal(h.get('#forecast-setup').open,false);assert.equal(h.get('#forecast-status').textContent,'');assert.equal(h.get('#forecast-clear').hidden,false);
  const previousId=worker.payload.requestId;
  await h.context.runForecast();
  assert.equal(h.workers.length,1);assert.notEqual(worker.payload.requestId,previousId);
  worker.onmessage({data:{requestId:previousId,ok:true,result}});
  assert(h.get('#forecast-result').hidden);assert(h.context.forecastBusy);
  worker.onmessage({data:{requestId:worker.payload.requestId,ok:true,result}});
  worker.onerror();
  assert(worker.terminated);assert.equal(h.context.forecastWorker,null);
  assert.equal(h.get('#forecast-result').hidden,false,'an idle worker error retains the completed result');
  const buttons=allNodes(h.get('#forecast-floors')).filter(node=>node.tagName==='BUTTON');assert.equal(buttons.length,99);
  const choiceText=allNodes(h.get('#forecast-floors')).map(node=>node.textContent).join('\n');assert.match(choiceText,/互斥组 \d+ · 选项 \d+/);assert(!choiceText.includes('不能同时取得'));assert.match(choiceText,/隐藏/);assert(!choiceText.includes('无该引擎记录的互斥组'));assert.equal(allNodes(h.get('#forecast-floors')).filter(node=>!node.children.length && node.textContent.includes('未记录互斥')).length,result.items.filter(item=>item.access.type==='independent').length);
  buttons[0].listeners.click();const calculation=h.calculations[0];assert.equal(calculation[2],'assumed');assert.equal(calculation[3].capturedContext,true);assert.equal(calculation[3].ignoreDrafts,true);assert.equal(calculation[3].sourceStamp,null);assert.match(calculation[3].seedReference,/AAA-AAA-AAA.*第 1 层/);assert.equal(calculation[1].strength,undefined);assert.match(calculation[3].fieldOrigins.level,/独立新局参考/);assert.match(calculation[3].seedConditions,/未持有/);assert(calculation[3].seedAccess.startsWith(h.context.forecastSources[result.items[0].source]));assert.equal(h.details[0][3],'');
  const queriedName=info.items.find(item=>item.id===result.items[0].id).name;h.get('#forecast-query').value=queriedName;h.get('#forecast-query').listeners.input();const filtered=allNodes(h.get('#forecast-floors')).filter(node=>node.tagName==='BUTTON');assert(filtered.length>0&&filtered.every(node=>node.textContent.includes(queriedName)));
  // Use the shipped worker and the production API's Chinese effect names.
  for(const [seed,depth,from,effects] of [['1234567',4,1,[['Corrosion','腐蚀',1],['Anti-Entropy','反熵',1]]],['1234',24,5,[['Chilling','寒霜',3]]]]){
    const generated=(await realWorker(seed,depth)).message.result,localized=harness();input(localized,generated.seed_code);localized.get('#forecast-depth').value=String(depth);await localized.context.runForecast();localized.workers.at(-1).onmessage({data:{requestId:localized.workers.at(-1).payload.requestId,ok:true,result:generated}});localized.get('#forecast-from').value=String(from);
    for(const [english,chinese,count] of effects)for(const query of [chinese,english,english.toLowerCase()]){
      localized.get('#forecast-query').value=query;localized.get('#forecast-query').listeners.input();const matches=allNodes(localized.get('#forecast-floors')).filter(node=>node.tagName==='BUTTON');
      assert.equal(matches.length,count,`${generated.seed_code}: ${query}`);assert(matches.every(node=>node.textContent.includes(chinese)),`localized labels for ${english}`);
    }
  }
  assert.match(h.context.forecastEffect({kind:'Weapon',effect:'Explosive'}),/易爆/);assert.match(h.context.forecastEffect({kind:'Armor',effect:'Repulsion'}),/反斥/);
  h.get('#forecast-query').value='';h.get('#forecast-kind').value='Artifact';h.get('#forecast-kind').listeners.change();const artifacts=allNodes(h.get('#forecast-floors')).filter(node=>node.tagName==='BUTTON');assert(artifacts.length);artifacts[0].listeners.click();assert.equal(h.calculations.at(-1)[2],'unknown');assert.equal(h.calculations.at(-1)[1].level,undefined);
  assert.match(h.context.forecastAccess({type:'scenarios',group:8,mask:'5'}),/可走路径 1、3/);
  assert.equal(h.context.forecastAccess({type:'scenarios',group:8,mask:'5'},true),'取得路径组 8 · 可走路径 1、3');
  assert.equal(h.context.forecastAccess({type:'choice',group:0,option:1},true),'互斥组 0 · 选项 2');
  assert.match(h.context.forecastAccess({type:'choice',group:0,option:1}),/不能同时取得/);
  await start(h);const stale=h.workers.at(-1);h.get('#forecast-confirm').checked=false;h.get('#forecast-confirm').listeners.change();assert(stale.terminated);stale.onmessage({data:{requestId:stale.payload.requestId,ok:true,result}});assert(h.get('#forecast-result').hidden);
  input(h,'  AAA-AAA-AAA  ');await h.context.runForecast();const hiddenWorker=h.workers.at(-1);h.get('#forecast-panel').open=true;
  h.get('#forecast-hide').listeners.click();assert.equal(h.get('#forecast-panel').open,false);assert.equal(h.get('#forecast-seed').value,'  AAA-AAA-AAA  ');assert.equal(h.get('#forecast-confirm').checked,true);assert(!hiddenWorker.terminated);
  hiddenWorker.onmessage({data:{requestId:hiddenWorker.payload.requestId,ok:true,result}});assert.equal(h.get('#forecast-result').hidden,false);h.get('#forecast-panel').open=true;assert.equal(h.get('#forecast-run').disabled,false);
  const retained=h.get('#forecast-floors').children;h.get('#forecast-hide').listeners.click();h.get('#forecast-panel').open=true;assert.equal(h.get('#forecast-floors').children,retained);assert.equal(h.get('#forecast-kind').value,'Artifact');assert.equal(h.get('#forecast-confirm').checked,true);
  h.get('#forecast-clear').listeners.click();assert(h.get('#forecast-result').hidden);assert.equal(h.get('#forecast-setup').open,true);assert.equal(h.get('#forecast-confirm').checked,false);assert(h.get('#forecast-clear').hidden);
  await start(h);const clearedWorker=h.workers.at(-1);h.get('#forecast-clear').listeners.click();assert(clearedWorker.terminated);clearedWorker.onmessage({data:{requestId:clearedWorker.payload.requestId,ok:true,result}});assert(h.get('#forecast-result').hidden);
  await start(h);const edited=h.workers.at(-1);h.get('#forecast-seed').value='ZZZ-ZZZ-ZZZ';h.get('#forecast-seed').listeners.input();edited.onmessage({data:{requestId:edited.payload.requestId,ok:true,result}});assert(h.get('#forecast-result').hidden);assert(h.get('#forecast-run').disabled);
  const handoff=h.context.readForecastSeed();const request=h.writes.at(-1);assert.equal(request.url,'/api/forecast');assert.equal(request.payload.reveal,true);
  request.resolve({seed:'0',seed_code:'AAA-AAA-AAA',source:{slot:1,version:920,version_name:'4.0.1',depth:4,modified:100},note:'不能作为本局未来确定结果'});await handoff;assert.equal(h.get('#forecast-confirm').checked,false);assert.equal(h.get('#forecast-from').value,'5');assert.match(h.get('#forecast-origin').textContent,/4.0.1/);
  h.get('#forecast-confirm').checked=true;h.get('#forecast-confirm').listeners.change();await h.context.runForecast();const slotWorker=h.workers.at(-1);h.context.state.active_slot=2;h.context.refreshForecastContext();assert(!slotWorker.terminated);slotWorker.onmessage({data:{requestId:slotWorker.payload.requestId,ok:true,result}});assert(h.get('#forecast-result').hidden);assert(h.get('#forecast-run').disabled);
  await start(h);assert.equal(h.workers.at(-1),slotWorker);h.timers.at(-1)();assert(h.workers.at(-1).terminated);assert.match(h.get('#forecast-error').textContent,/15秒/);
  await start(h);const failedWorker=h.workers.at(-1);failedWorker.onerror();assert(failedWorker.terminated);assert.equal(h.context.forecastWorker,null);assert(h.get('#forecast-result').hidden);assert.match(h.get('#forecast-error').textContent,/加载或运行失败/);
  await start(h);const retry=h.workers.at(-1);assert.notEqual(retry,failedWorker);
  retry.postMessage=()=>{throw new Error('worker send failed');};
  retry.onmessage({data:{requestId:retry.payload.requestId,ok:true,result}});
  await h.context.runForecast();assert(retry.terminated);assert.equal(h.context.forecastWorker,null);
  assert.match(h.get('#forecast-error').textContent,/worker send failed/);
  await start(h);const fresh=h.workers.at(-1);assert.notEqual(fresh,retry);
  fresh.onmessage({data:{requestId:fresh.payload.requestId,ok:true,result:{...result,seed:'1'}}});assert(h.get('#forecast-result').hidden);assert.match(h.get('#forecast-error').textContent,/校验失败/);
  console.log('PASS: shipped WASM checksum and real worker computation, exact seed/daily identities, opt-in UI, names/filters/numerics, acquisition constraints, cancellation, stale replies, slot changes, timeout and errors; CLI/VM only');
})().catch(error=>{console.error(error);process.exitCode=1;});
