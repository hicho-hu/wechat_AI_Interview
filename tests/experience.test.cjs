const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
function audio() { const handlers={}; return {handlers,onEnded:f=>handlers.ended=f,onError:f=>handlers.error=f,onStop:f=>handlers.stop=f,play(){},stop(){if(handlers.stop)handlers.stop();},destroy(){}}; }
function recording(hooks={}) { const handlers={}; return {handlers,onStart:f=>handlers.start=f,onStop:f=>handlers.stop=f,onFrameRecorded:f=>handlers.frame=f,onError:f=>handlers.error=f,offStart(){},offStop(){},offFrameRecorded(){},offError(){},start(options){hooks.options=options;handlers.start();},stop(){handlers.stop({});}}; }
function page(h) { const p=h.load("pages/conversation/index.js");return {...p,data:structuredClone(p.data),setData(value){Object.assign(this.data,value);}}; }
function pcm(ms,value){const b=new ArrayBuffer(ms*32),v=new DataView(b);for(let n=0;n<b.byteLength;n+=2)v.setInt16(n,value,true);return b;}

test("PCM playback advances without an onended callback and stalls have a bounded recovery",async()=>{
  let clock=0,resumes=0,ended=0,errors=0;
  const context={get currentTime(){return clock;},resume:()=>{resumes++;return Promise.resolve();},createBuffer:(_,size)=>({getChannelData:()=>new Float32Array(size)}),createBufferSource:()=>({connect(){},disconnect(){},start(){},stop(){}}),close(){}};
  const h=harness({wx:{createInnerAudioContext:()=>audio(),createWebAudioContext:()=>context,base64ToArrayBuffer:value=>Uint8Array.from(Buffer.from(value,"base64")).buffer}});
  const {PcmPlayer}=h.load("features/conversation/player"),p=new PcmPlayer(()=>ended++,()=>errors++);
  await p.prepare();p.begin();p.append(Buffer.alloc(4800).toString("base64"),24000);p.finish();clock=p.endAt+.2;p.tick();p.tick();
  assert.equal(ended,1);assert(resumes>=2);
  p.begin();p.append(Buffer.alloc(4800).toString("base64"),24000);p.lastClock=clock;p.lastAdvance=Date.now()-3000;p.tick();
  assert.equal(errors,1);assert.equal(p.mode,"");p.dispose();
});
test("an interrupted full question does not falsely fire a playback-complete callback",()=>{
  const a=audio(),h=harness({wx:{createInnerAudioContext:()=>a}});const {PcmPlayer}=h.load("features/conversation/player");let ended=0,failed=0;
  const p=new PcmPlayer(()=>ended++,()=>failed++);p.play("/question.wav");a.handlers.error();assert.equal(ended,0);assert.equal(failed,1);p.dispose();
});
test("explicit early answering stops a protected provisional question and submits only after commit",async()=>{
  const native=recording(),calls=[],h=harness({wx:{env:{USER_DATA_PATH:"/synthetic"},getRecorderManager:()=>native,createInnerAudioContext:()=>audio(),getFileSystemManager:()=>({writeFile:options=>options.success(),unlink(){}})}});h.login();
  h.load("utils/upload").upload=async()=>({asset_id:"accepted-audio"});
  h.load("features/conversation/transport").streamAnswer=(iid,tid,body,key)=>{calls.push({iid,tid,body,key});return{promise:Promise.resolve(),abort(){}};};
  const {LiveRoom}=h.load("features/conversation/room"),room=new LiveRoom("live",{update(){},finished(){}});
  const q={id:"provisional-turn",question:"请说明你的方案",status:"WAITING_ANSWER"};
  room.row={id:"live",status:"IN_PROGRESS",mode:"VOICE",current_question:{id:"previous-turn"},conversation_features:{live_transcription:false,semantic_turn_completion:true}};room.turn=q;room.confirmed=false;room.active=true;room.duplex=true;room.audioDone=false;
  h.load("utils/api").post=async(_,body)=>({revision:body.revision,available:true,complete:true,wait_ms:1200});
  native.stop=()=>setTimeout(()=>native.handlers.stop({}),40);
  room.player.play("/question.wav");room.playbackGuard.start();await room.listen(true);
  for(let n=0;n<6;n++)native.handlers.frame({frameBuffer:pcm(64,5000)});
  assert.equal(room.player.mode,"url");room.state="questioning";room.interruptQuestion();
  for(let n=0;n<6;n++)native.handlers.frame({frameBuffer:pcm(64,5000)});
  assert.equal(room.bargedTurn,q.id);assert.equal(room.player.mode,"");
  room.capture.boundary.caption("我采用版本号控制并发写入，冲突时重试，从而避免覆盖新数据。");
  for(let n=0;n<30;n++)native.handlers.frame({frameBuffer:pcm(64,0)});
  await wait(20);assert.equal(calls.length,0);assert(room.capture);
  room.committed({...room.row,current_question:q});native.handlers.frame({frameBuffer:pcm(64,0)});await wait(80);
  assert.equal(calls.length,1);assert.equal(calls[0].tid,q.id);assert.equal(calls[0].body.asset_id,"accepted-audio");
  room.row.status="PAUSED";await room.dispose();
});
test("newer WeChat enables voice-chat echo cancellation; legacy environments keep an explicit fallback",async()=>{
  const h=harness({wx:{getAppBaseInfo:()=>({SDKVersion:"3.17.3"}),getDeviceInfo:()=>({platform:"ios"})}});
  const value=await h.load("features/conversation/audio").audioOptions();assert.equal(value.duplex,true);assert.equal(value.options.audioMode,"voiceChat");
  const old=harness();assert.equal((await old.load("features/conversation/audio").audioOptions()).duplex,false);
});
test("the page back button confirms even at the root, and cancellation keeps the interview open",async()=>{
  let confirm=false,paused=0,navigated=0,dialogs=0;
  const h=harness({wx:{getRecorderManager:()=>recording(),createInnerAudioContext:()=>audio(),showModal:options=>{dialogs++;options.success({confirm});},switchTab:()=>navigated++}});h.login();
  const p=page(h);p.onLoad({id:"interview"});p._visible=true;p.data.interview={status:"IN_PROGRESS"};p._room.pause=async()=>paused++;
  await p.back();assert.equal(dialogs,1);assert.equal(navigated,0);assert.equal(paused,0);
  confirm=true;await p.back();assert.equal(dialogs,2);assert.equal(paused,1);assert.equal(navigated,1);
});
test("initial preparation blocks navigation while next-question generation permits spoken supplements",()=>{
  const h=harness({wx:{getRecorderManager:()=>recording(),createInnerAudioContext:()=>audio()}});h.login();const p=page(h);p.onLoad({id:"interview"});p._visible=true;
  p.setData({loading:false,phase:"preparing",interview:{status:"PREPARING"}});p.syncUi();assert.equal(p.data.loadingMask,true);assert.match(p.data.loadingText,/首问/);
  p._room.active=true;p.setData({phase:"questioning"});p.syncUi();assert.equal(p.data.loadingMask,false);
  p.setData({phase:"processing"});p.syncUi();assert.equal(p.data.loadingMask,false);assert.match(p.data.loadingText,/下一问/);
  p.setData({error:"网络连接中断"});p.syncUi();assert.equal(p.data.loadingMask,false);
});
