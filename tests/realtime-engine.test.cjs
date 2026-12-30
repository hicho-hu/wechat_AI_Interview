const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const pcm = (ms, value = 0) => { const buffer = new ArrayBuffer(ms * 32), v = new DataView(buffer); for (let i = 0; i < buffer.byteLength; i += 2) v.setInt16(i, value, true); return buffer; };

test("a long acoustic pause does not submit without a semantic decision", () => {
  const h = harness(), {VoiceGate} = h.load("features/conversation/voice");
  let ended = 0, pauses = 0;
  const gate = new VoiceGate(() => {}, () => ended++, {onPause: () => pauses++});
  for (let i = 0; i < 10; i++) gate.push(pcm(64, 5000));
  for (let i = 0; i < 120; i++) gate.push(pcm(64));
  assert(pauses > 0); assert.equal(ended, 0); assert.equal(gate.active, true);
});

test("an unfinished thought remains open and all later clauses form one answer", async () => {
  const h = harness(), {AnswerBoundary} = h.load("features/conversation/boundary");
  let ended = 0, calls = 0;
  const manager = new AnswerBoundary(async body => ({revision: body.revision, available: true, complete: (++calls, body.transcript.includes("第三是可靠性")), wait_ms: 1200}), () => ended++);
  manager.caption("主要有三个原因，第二是……"); manager.pause(5000); await tick();
  assert.equal(ended, 0); manager.pause(15000); assert.equal(calls, 1);
  manager.resume(); manager.caption("主要有三个原因，第二是成本，第三是可靠性，以上就是我的方案。");
  manager.pause(1300); await tick(); assert.equal(ended, 1); manager.pause(20000); assert.equal(ended, 1);
});

test("continuing speech invalidates late judgments and old proactive predictions", async () => {
  const h = harness(), {AnswerBoundary} = h.load("features/conversation/boundary");
  let resolve, ended = 0;
  const manager = new AnswerBoundary(body => new Promise(done => {resolve = () => done({revision: body.revision, available: true, complete: true, wait_ms: 800});}), () => ended++);
  manager.caption("我负责后端模块。"); manager.pause(1000); await tick();
  manager.activity(); manager.resume(); resolve(); await tick();
  manager.prediction("我负责后端模块。", {available:true, complete:true, wait_ms:800}); manager.pause(5000);
  assert.equal(ended, 0);
  manager.caption("我负责后端模块，并且通过优化索引降低了查询耗时。"); manager.pause(1200); await tick(); resolve(); await tick(); assert.equal(ended, 1);
});

test("ASR final is a sentence marker and needs an independent semantic verdict", () => {
  const h = harness(), {AnswerBoundary} = h.load("features/conversation/boundary");
  let ended = 0;
  const manager = new AnswerBoundary(async () => null, () => ended++);
  manager.caption("我已经说明了方案。", false);
  manager.prediction("我已经说明了方案。", {available:true, complete:true, wait_ms:800}); manager.pause(500);
  assert.equal(ended, 0);
  manager.pause(2000);
  assert.equal(ended, 1);
  manager.caption("我已经说明了方案。", true); assert.equal(ended, 1);
});

test("continue thinking preserves the floor even when an old prediction says complete", async () => {
  const h = harness(), {AnswerBoundary} = h.load("features/conversation/boundary");
  let ended = 0;
  const manager = new AnswerBoundary(async body => ({revision:body.revision, available:true, complete:true, wait_ms:400}), () => ended++);
  manager.caption("我的项目背景是这样。"); manager.hold(); manager.pause(20000); await tick(); assert.equal(ended, 0);
  manager.resume(); manager.caption("我回答完了。"); manager.pause(500); await tick(); assert.equal(ended, 1);
});

function nativeRecording() {
  const hooks = {}, recorder = {onStart:f=>hooks.start=f,onStop:f=>hooks.stop=f,onFrameRecorded:f=>hooks.frame=f,onError:f=>hooks.error=f,offStart(){},offStop(){},offFrameRecorded(){},offError(){},start(){recorder.starts++;hooks.start();},stop(){hooks.stop({});},starts:0};
  return {hooks, recorder};
}

test("video startup failure keeps the microphone and automatic question transition alive", async () => {
  const {hooks, recorder} = nativeRecording(), submissions = [], updates = [];
  const h = harness({wx:{env:{USER_DATA_PATH:"/synthetic"}, getRecorderManager:()=>recorder, createInnerAudioContext:()=>({onEnded(){},onError(){},stop(){},destroy(){}}), getFileSystemManager:()=>({writeFile:o=>o.success(),unlink(){}})}});
  h.login();
  h.load("features/conversation/video").VideoCapture = class {start(){return Promise.reject(new Error("synthetic video failure"));}stop(){return Promise.resolve(null);}};
  h.load("utils/upload").upload = async()=>({asset_id:"accepted-audio"});
  h.load("utils/api").post = async(path,body)=>path.endsWith("answer-boundary")?{revision:body.revision, available:true, complete:true, wait_ms:800}:{};
  h.load("features/conversation/transport").streamAnswer=(iid,tid,body)=>{submissions.push(body);return{promise:Promise.resolve(),abort(){}};};
  const {LiveRoom}=h.load("features/conversation/room"), room=new LiveRoom("live", {update:v=>updates.push(v),finished(){}});
  room.row={id:"live",mode:"VIDEO",status:"IN_PROGRESS",current_question:{id:"one"},conversation_features:{semantic_turn_completion:true}};room.turn={id:"one",turn_no:1};room.active=true;room.confirmed=true;
  await room.listen(); for(let i=0;i<10;i++)hooks.frame({frameBuffer:pcm(64,5000)}); await tick();
  assert.equal(room.active,true); assert(updates.some(v=>v.videoWarning));
  room.capture.boundary.caption("我通过增加索引降低了接口响应时间。");
  for(let i=0;i<20;i++)hooks.frame({frameBuffer:pcm(64)}); await tick();await tick();
  assert.equal(submissions.length,1);assert.equal(submissions[0].asset_id,"accepted-audio");
  room.row.status="PAUSED";await room.dispose();
});

test("an unresolved video export does not block recording a supplement during AI thinking", async () => {
  const {hooks,recorder}=nativeRecording();let onEvent;const updates=[];
  const h=harness({wx:{env:{USER_DATA_PATH:"/synthetic"},getRecorderManager:()=>recorder,createInnerAudioContext:()=>({onEnded(){},onError(){},stop(){},destroy(){}}),getFileSystemManager:()=>({writeFile:o=>o.success(),unlink(){}})}});h.login();
  h.load("features/conversation/video").VideoCapture=class{start(){return Promise.resolve();}stop(){return new Promise(()=>{});}};
  h.load("utils/upload").upload=async()=>({asset_id:"audio"});
  h.load("features/conversation/transport").streamAnswer=(i,t,b,k,callback)=>{onEvent=callback;return{promise:Promise.resolve(),abort(){}};};
  const {LiveRoom}=h.load("features/conversation/room"),room=new LiveRoom("live",{update:v=>updates.push(v),finished(){}});
  room.row={id:"live",mode:"VIDEO",status:"IN_PROGRESS",current_question:{id:"one",turn_no:1},conversation_features:{semantic_turn_completion:true}};room.turn={id:"one",turn_no:1,question:"原来的问题"};room.active=true;room.confirmed=true;
  await room.listen();for(let i=0;i<10;i++)hooks.frame({frameBuffer:pcm(64,5000)});
  await room.endSpeech();assert(recorder.starts>=2);assert(room.capture?.awaitingNext);
  for(let i=0;i<8;i++)hooks.frame({frameBuffer:pcm(64,5000)});
  onEvent({type:"question",turn_id:"two",turn_no:2,text:"尚未听到的新问题"});
  assert.equal(room.capture.turnId,"two");assert.equal(room.capture.supplementFor,"one");assert.equal(room.bargedTurn,"two");
  assert(updates.some(v=>v.question?.turn_type==="SUPPLEMENT"));
  room.row.status="PAUSED";await room.dispose();
});

test("native encoders serialize across rounds, without racing a previous export", async () => {
  const recorders=[];
  const gl=new Proxy({}, {get:(_,name)=>name==="getShaderParameter"||name==="getProgramParameter"?()=>true:name==="getExtension"?()=>null:()=>({})});
  const camera={onCameraFrame:callback=>({start({success}){callback({width:2,height:2,data:new ArrayBuffer(16)});success();},stop(){}})};
  const h=harness({wx:{createOffscreenCanvas:()=>({getContext:()=>gl}),createMediaRecorder:()=>{const events={};const recorder={on:(name,callback)=>events[name]=callback,start:()=>Promise.resolve(),requestFrame:callback=>callback(),stop:()=>new Promise(resolve=>{recorder.finish=()=>{events.stop({tempFilePath:"/synthetic/video.mp4",duration:1000,fileSize:100});resolve();};}),destroy:()=>Promise.resolve()};recorders.push(recorder);return recorder;}}});
  const {VideoCapture}=h.load("features/conversation/video"), a=new VideoCapture(camera,()=>{}), b=new VideoCapture(camera,()=>{});
  await a.start();const next=b.start();await tick();assert.equal(recorders.length,1);
  const firstStop=a.stop();await tick();recorders[0].finish();await firstStop;await next;assert.equal(recorders.length,2);
  const secondStop=b.stop();await tick();recorders[1].finish();await secondStop;
});

test("a failed semantic request retries automatically without a submit button", async () => {
  const h=harness(), {AnswerBoundary}=h.load("features/conversation/boundary");let calls=0,ended=0;
  const manager=new AnswerBoundary(async body=>{if(++calls===1)throw new Error("synthetic timeout");return {revision:body.revision,available:true,complete:true,wait_ms:1200};},()=>ended++);
  manager.caption("优化后响应时间从两秒降低到两百毫秒。");manager.pause(1200);await tick();assert.equal(ended,0);
  manager.pause(2000);await tick();assert.equal(calls,1);manager.pause(3000);await tick();assert.equal(ended,1);
});

test("the first resumed voice frame invalidates a delayed judgment", async () => {
  const h=harness(), {AnswerBoundary}=h.load("features/conversation/boundary");let finish,ended=0;
  const manager=new AnswerBoundary(body=>new Promise(resolve=>{finish=()=>resolve({revision:body.revision,available:true,complete:true,wait_ms:800});}),()=>ended++);
  manager.caption("我采用了缓存方案。");manager.pause(1500);await tick();manager.activity();finish();await tick();manager.pause(5000);assert.equal(ended,0);
});

test("recovery cannot commit a snapshot after the candidate resumes speaking", () => {
  const h=harness(), {AnswerBoundary}=h.load("features/conversation/boundary");let ended=0;
  const manager=new AnswerBoundary(async()=>null,()=>ended++);manager.caption("我用索引降低了查询耗时。");manager.invalidateTranscript();manager.pause(3000);
  const old=manager.checkpoint();manager.activity();assert.equal(manager.recover(old,{transcript:"我用索引降低了查询耗时。",available:true,complete:true,wait_ms:800}),false);
  manager.pause(3000);const revision=manager.checkpoint();assert.equal(manager.recover(revision,{revision,transcript:"我用索引降低了查询耗时。",available:true,complete:true,wait_ms:800}),true);assert.equal(ended,1);
});

for (const mode of ["VOICE", "VIDEO"]) test(mode+" automatically recovers a missing transcript while keeping the recorder running", async () => {
  const {hooks,recorder}=nativeRecording(),updates=[],submissions=[];
  const h=harness({wx:{env:{USER_DATA_PATH:"/synthetic"},getRecorderManager:()=>recorder,createInnerAudioContext:()=>({onEnded(){},onError(){},stop(){},destroy(){}}),getFileSystemManager:()=>({writeFile:o=>o.success(),unlink(){}})}});h.login();
  h.load("features/conversation/video").VideoCapture=class{start(){return Promise.resolve();}stop(){return Promise.resolve(null);}};
  h.load("utils/upload").upload=async()=>({asset_id:"snapshot"});
  h.load("utils/api").post=async(path,body)=>path.endsWith("answer-boundary")?{revision:body.revision,transcript:"我通过联合索引把响应时间降低到两百毫秒。",available:true,complete:true,wait_ms:1200}:{};
  h.load("features/conversation/transport").streamAnswer=(i,t,body)=>{submissions.push(body);return{promise:Promise.resolve(),abort(){}};};
  const {LiveRoom}=h.load("features/conversation/room"),room=new LiveRoom("live",{update:v=>updates.push(v),finished(){}});
  room.row={id:"live",mode,status:"IN_PROGRESS",current_question:{id:"one"},conversation_features:{live_transcription:false,semantic_turn_completion:true}};room.turn={id:"one",turn_no:1};room.active=true;room.confirmed=true;
  await room.listen();for(let i=0;i<10;i++)hooks.frame({frameBuffer:pcm(64,5000)});
  for(let i=0;i<42;i++)hooks.frame({frameBuffer:pcm(64)});await tick();await tick();
  assert.equal(submissions.length,1);assert(updates.some(v=>v.caption?.includes("联合索引")));assert(recorder.starts>=1);
  room.row.status="PAUSED";await room.dispose();
});

test("a provisional negative verdict is rechecked after a longer silence and completes once", async () => {
  const h=harness(), {AnswerBoundary}=h.load("features/conversation/boundary");let calls=0,ended=0;
  const manager=new AnswerBoundary(async body=>({revision:body.revision,available:true,complete:++calls>1,wait_ms:1200}),()=>ended++);
  manager.caption("通过索引优化，接口延迟降低到了两百毫秒。");manager.pause(1400);await tick();assert.equal(ended,0);
  manager.pause(3000);await tick();assert.equal(calls,1);
  manager.pause(8000);await tick();assert.equal(ended,1);manager.pause(20000);assert.equal(ended,1);
});

test("manual answer completion bypasses semantic waiting and ignores repeated taps", async () => {
  const h=harness();h.login();const {LiveRoom}=h.load("features/conversation/room");
  const room=Object.create(LiveRoom.prototype);room.owner="10000000";room.valid=()=>true;
  room.active=true;room.confirmed=true;room.turn={id:"one"};let disposed=0,submitted=0;
  room.capture={turnId:"one",userSpoken:true,gate:{voiced:500},boundary:{dispose(){disposed++;}}};
  room.endSpeech=async()=>{submitted++;room.capture.stopping=true;};
  await room.completeAnswer();await room.completeAnswer();assert.equal(submitted,1);assert.equal(disposed,1);
  room.capture={userSpoken:false,gate:{voiced:0}};await assert.rejects(room.completeAnswer(),/暂未收到录音/);
});


test("manual completion also queues recorded supplements while the previous response is still committing", async () => {
  const h=harness();h.login();const {LiveRoom}=h.load("features/conversation/room");
  const room=Object.create(LiveRoom.prototype);room.active=true;room.valid=()=>true;room.confirmed=false;room.working=true;
  let ended=0;room.capture={userSpoken:true,gate:{voiced:500},boundary:{dispose(){}}};room.endSpeech=async()=>{ended++;};
  await room.completeAnswer();assert.equal(ended,1);
});
