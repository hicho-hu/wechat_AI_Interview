const {test}=require("node:test");
const assert=require("node:assert/strict");
const {harness}=require("./helpers.cjs");
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,limit=1000){for(let n=0;n<limit/10;n++){if(check())return;await sleep(10);}assert(check(),"state did not advance");}
function pcm(ms,value=5000){const data=new ArrayBuffer(ms*32),view=new DataView(data);for(let n=0;n<data.byteLength;n+=2)view.setInt16(n,value,true);return data;}
function setup(options={}){
  const events={},writes=[],players=[],requests=[];
  const native={onStart:f=>events.start=f,onStop:f=>events.stop=f,onFrameRecorded:f=>events.frame=f,onError:f=>events.error=f,
    offStart(){},offStop(){},offFrameRecorded(){},offError(){},start(){native.starts++;setTimeout(()=>events.start(),0);},stop(){setTimeout(()=>events.stop({}),0);},starts:0};
  let row={id:"lifecycle",mode:options.mode||"VOICE",status:"PAUSED",config:{duration_minutes:15},current_question:{id:"one",turn_no:1,status:"WAITING_ANSWER",question:"请介绍方案",question_audio:{id:"sound",download_url:"https://synthetic.invalid/one.mp3"}},conversation_features:{streaming_answers:true,semantic_turn_completion:true,native_video_mux:true,live_transcription:false}};
  const h=harness({request:o=>{requests.push(o);if(o.url.endsWith("/resume"))row={...row,status:"IN_PROGRESS"};if(o.url.endsWith("/pause"))row={...row,status:"PAUSED"};if(o.url.endsWith("/finish"))row={...row,status:"FINISHING",current_question:null};o.success({statusCode:200,data:{code:"OK",data:structuredClone(row)}});},wx:{env:{USER_DATA_PATH:"/synthetic"},getRecorderManager:()=>native,showModal:o=>o.success({confirm:true}),createInnerAudioContext(){const a={onEnded:f=>a.ended=f,onError(){},onStop(){},onPlay(){},play(){},stop(){},destroy(){}};players.push(a);return a;},getFileSystemManager:()=>({writeFile:o=>{writes.push(o);o.success();},unlink(){}}),...options.wx}});
  h.login();h.load("utils/consent").authorizeMedia=options.authorize||(()=>Promise.resolve());
  h.load("features/conversation/audio").audioOptions=async()=>({duplex:false,options:{}});
  h.load("features/conversation/video").VideoCapture=class{static supported(){return true;}start(){return Promise.resolve();}stop(){return Promise.resolve(null);}};
  const definition=h.load("pages/conversation/index.js"),page={...definition,data:structuredClone(definition.data),setData(v){Object.assign(this.data,v);if(v.cameraEnabled&&options.cameraAutoReady)setTimeout(()=>this.cameraReady(),0);}};
  page.onLoad({id:row.id});page._visible=true;page.setData({loading:false,phase:"paused",interview:row});page._room.apply(row);page.syncUi();
  return{h,page,room:page._room,native,events,writes,requests,players,row:()=>row,async close(){page._room.active=false;page._room.row.status="PAUSED";await page._room.dispose();page.onUnload();}};
}

test("continue thinking opens a missing microphone and preserves the new answer",async()=>{
  const f=setup();f.room.active=true;f.room.confirmed=true;f.room.turn=f.row().current_question;f.room.audioDone=true;f.room.state="thinking";
  try{
    await f.page.continueThinking();
    assert.equal(f.room.capture?.started,true,"continue must wait until native recording starts");
    for(let n=0;n<10;n++)f.events.frame({frameBuffer:pcm(64)});
    assert.equal(f.room.capture.userSpoken,true);
    await f.page.pause();
    assert.equal(f.writes.length,1);assert(f.writes[0].data.byteLength>44+16000);
  }finally{await f.close();}
});

for(const mode of ["VOICE","VIDEO"])test(mode+" resumes even if the old WebAudio resume promise never settles",async()=>{
  const f=setup({mode,cameraAutoReady:true,wx:{createWebAudioContext:()=>({resume:()=>new Promise(()=>{}),close(){}}),createCameraContext:()=>({})}});
  try{
    await Promise.race([f.page.start(),sleep(2200).then(()=>{throw new Error("audio connection never left its loading mask");})]);
    assert.equal(f.page.data.busy,false);assert.equal(f.page.data.loadingMask,false);assert.equal(f.room.active,true);
    f.players.at(-1).ended();await until(()=>f.room.capture?.started);assert.equal(f.page.data.phase,"listening");
  }finally{await f.close();}
});

test("finish during pending authorization cancels startup and reaches the backend",async()=>{
  let allow;const f=setup({authorize:()=>new Promise(resolve=>{allow=resolve;})});
  const starting=f.page.start();
  try{
    await f.page.finish();
    assert(f.requests.some(r=>r.url.endsWith("/finish")),"the finish action cannot be silently ignored while busy");
    assert.equal(f.row().status,"FINISHING");
    allow();await starting;
    assert.equal(f.native.starts,0,"cancelled authorization must not start recording later");
    assert.equal(f.page.data.loadingMask,false);
  }finally{allow?.();await starting;await f.close();}
});

test("early finish immediately stops playback and exposes closing while an answer completes",async()=>{
  let completed;const f=setup();
  f.room.active=true;f.room.row.status="IN_PROGRESS";f.room.working=true;f.room.workCompletion=new Promise(resolve=>{completed=()=>{f.room.working=false;resolve();};});
  f.room.state="processing";f.room.player.play("https://synthetic.invalid/old.mp3");
  const finishing=f.room.finish();
  try{
    assert.equal(f.room.state,"closing");assert.equal(f.room.player.mode,"");
    completed();await finishing;
    assert.equal(f.row().status,"FINISHING");
  }finally{completed();await finishing;await f.close();}
});

test("SSE completion settles the submission without a native HTTP success callback",async()=>{
  let chunk;const h=harness({wx:{request:()=>({onHeadersReceived(){},onChunkReceived:f=>chunk=f,abort(){}})}});h.login();
  const stream=h.load("features/conversation/transport").streamAnswer("i","t",{text:"synthetic"},"key",()=>{});
  const bytes=Buffer.from('data: {"type":"complete"}\n\n');chunk({data:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  await Promise.race([stream.promise,sleep(100).then(()=>{throw new Error("completed SSE stayed pending");})]);
});

test("aborting a native request settles even when the SDK never sends fail",async()=>{
  const h=harness({wx:{request:()=>({onHeadersReceived(){},onChunkReceived(){},abort(){}})}});h.login();
  const stream=h.load("features/conversation/transport").streamAnswer("i","t",{},"key",()=>{});
  stream.abort();await assert.rejects(stream.promise,/暂停/);
});

test("finishing cancels a microphone start that is still waiting for the speaker tail",async()=>{
  const f=setup();f.room.active=true;f.room.confirmed=true;f.room.turn=f.row().current_question;
  const opening=f.room.listen();
  try{await f.room.finish();await opening;assert.equal(f.native.starts,0);assert.equal(f.row().status,"FINISHING");}
  finally{await f.close();}
});

test("early finish confirms an accepted background answer before requesting the report",async()=>{
  const f=setup(),api=f.h.load("utils/api");let ready=false;
  const request=api.request,post=api.post;
  f.room.active=true;f.room.row={...f.room.row,current_question:{...f.room.row.current_question,status:"ANALYZING"}};
  api.request=async(path,options)=>{if(!ready&&path.endsWith("/lifecycle")){ready=true;return{...f.row(),current_question:{...f.row().current_question,id:"two",turn_no:2}};}return request(path,options);};
  api.post=async(path,...args)=>{if(path.endsWith("/finish"))assert.equal(ready,true);return post(path,...args);};
  try{await f.room.finish();assert.equal(f.row().status,"FINISHING");}
  finally{await f.close();}
});


test("pausing during a pending resume waits for the server transition and pauses it", async()=>{
  const f=setup(),api=f.h.load("utils/api"),post=api.post;let release;
  api.post=async(path,...args)=>{
    if(path.endsWith("/resume")) await new Promise(resolve=>{release=resolve;});
    return post(path,...args);
  };
  const beginning=f.page.start();
  try {
    await until(()=>!!release);
    const pausing=f.page.pause();
    release();await Promise.all([beginning,pausing]);
    assert.equal(f.row().status,"PAUSED");assert.equal(f.room.active,false);assert.equal(f.native.starts,0);
  } finally {release?.();await beginning;await f.close();}
});

test("an unexpected recorder stop preserves quiet speech and serializes pause before resume",async()=>{
  const f=setup();f.room.active=true;f.room.confirmed=true;f.room.turn=f.row().current_question;f.room.row.status="IN_PROGRESS";f.room.audioDone=true;
  try {
    await f.room.listen();await until(()=>f.room.capture?.started);
    for(let n=0;n<10;n++)f.events.frame({frameBuffer:pcm(64,100)});
    assert.equal(f.room.capture.userSpoken,false);
    f.events.stop({});await f.room.pausing;
    assert.equal(f.room.active,false);assert.equal(f.row().status,"PAUSED");assert.equal(f.writes.length,1);
    assert(f.h.storage.get(f.room.key("one"))?.media?.path);
  } finally {await f.close();}
});

test("a completed supplement recorded before the next question is assigned to that next turn",async()=>{
  const f=setup(),room=f.room;room.active=true;room.confirmed=true;room.working=false;
  const draft={turnId:"one",awaitingNext:true,pendingCommit:true,awaitingAfterNo:1,media:{path:"/synthetic/supplement.wav"},key:"supplement-key"};
  f.h.wx.setStorageSync(room.key("one")+".supplement",draft);
  room.deferredAnswer={turnId:"one",awaitingNext:true,awaitingAfterNo:1,promise:Promise.resolve(draft)};
  room.row={...f.row(),status:"IN_PROGRESS",current_question:{id:"two",turn_no:2,status:"WAITING_ANSWER"}};
  let sent;room.submit=async value=>{sent={...value};};
  try {
    await room.flushDeferred();assert.equal(sent.turnId,"two");assert.equal(sent.awaitingNext,false);
    assert.equal(f.h.storage.get(room.key("one")+".supplement"),undefined);
    assert.equal(f.h.storage.get(room.key("two")).key,"supplement-key");
  } finally {await f.close();}
});


test("a lost resume response does not leave an invisible server-side interview running",async()=>{
  const f=setup(),api=f.h.load("utils/api"),post=api.post;
  api.post=async(path,...args)=>{
    const result=await post(path,...args);
    if(path.endsWith("/resume")) throw new Error("synthetic lost response");
    return result;
  };
  try {
    await f.page.start();
    assert.equal(f.row().status,"PAUSED");assert.equal(f.room.active,false);assert.equal(f.native.starts,0);
    assert(f.requests.some(r=>r.url.endsWith("/pause")));
  } finally {await f.close();}
});
