const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");

function recorder() {
  return {onStart(){},onFrameRecorded(){},onStop(){},onError(){},offStart(){},offFrameRecorded(){},offStop(){},offError(){}};
}
function nativeAudio() {
  const handlers = {};
  return {handlers, onEnded:f=>handlers.ended=f, onError:f=>handlers.error=f, onStop:f=>handlers.stop=f,
    onPlay:f=>handlers.play=f, stop(){}, destroy(){}, play(){this.plays=(this.plays||0)+1;}};
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for(let n=0;n<80;n++){if(check())return;await sleep(10);}
  assert(check(),"interview did not advance");
}
function pcm(ms,value=0) {
  const buffer=new ArrayBuffer(ms*32),view=new DataView(buffer);
  for(let n=0;n<buffer.byteLength;n+=2)view.setInt16(n,value,true);
  return buffer;
}

for(const mode of ["VOICE","VIDEO"]) {
  test(mode+" page submits after a long thought and plays the next question",async()=>{
    const frames={},players=[],submissions=[];
    const native={onStart:f=>frames.start=f,onStop:f=>frames.stop=f,onFrameRecorded:f=>frames.frame=f,onError:f=>frames.error=f,
      offStart(){},offStop(){},offFrameRecorded(){},offError(){},
      stops:0,start(){setTimeout(()=>frames.start(),0);},stop(){this.stops++;setTimeout(()=>frames.stop({}),0);}};
    const h=harness({wx:{env:{USER_DATA_PATH:"/synthetic"},getRecorderManager:()=>native,
      createInnerAudioContext(){const a=nativeAudio();players.push(a);return a;},
      getFileSystemManager:()=>({writeFile:o=>o.success(),unlink(){}})}});
    const api=h.login();
    api.post=async(path,body)=>path.endsWith("answer-boundary")?{revision:body.revision,available:true,complete:true,wait_ms:800}:{};
    h.load("utils/upload").upload=async()=>({asset_id:"synthetic-answer"});
    const transport=h.load("features/conversation/transport");
    transport.LiveTranscription=class {
      constructor(i,t,onCaption){Promise.resolve().then(()=>onCaption("我通过监控验证了优化效果，我回答完了。",true));}
      push(){}speechStarted(){}requestBoundary(){}dispose(){}
      finish(){return Promise.resolve(null);}
    };
    h.load("features/conversation/video").VideoCapture=class {start(){return Promise.resolve();}stop(){return Promise.resolve(null);}};
    let deliver;
    transport.streamAnswer=(i,t,body,key,onEvent)=>{
      submissions.push({t,body,key});
      return{promise:new Promise(resolve=>{deliver=row=>{
        onEvent({type:"question",turn_id:row.current_question.id,turn_no:2,text:row.current_question.question});
        onEvent({type:"complete",interview:row});resolve();
      };}),abort(){}};
    };
    const definition=h.load("pages/conversation/index.js");
    const page={...definition,data:structuredClone(definition.data),setData(value){Object.assign(this.data,value);}};
    page.onLoad({id:"page-flow"});page._visible=true;page.setData({loading:false});
    const room=page._room;
    const first={id:"one",turn_no:1,status:"WAITING_ANSWER",question:"请说明你的方案",question_audio:{id:"a1",download_url:"https://synthetic.invalid/one.mp3"}};
    const row={id:"page-flow",status:"IN_PROGRESS",mode,config:{duration_minutes:15},current_question:first,conversation_features:{live_transcription:true,semantic_turn_completion:true}};
    room.active=true;room.duplex=false;room.apply(row);room.question(first);
    try {
      const firstPlayer=players.at(-1);firstPlayer.handlers.play();firstPlayer.handlers.ended();
      await until(()=>room.capture?.started);
      const silence=pcm(64);
      for(let n=0;n<550;n++)frames.frame({frameBuffer:silence});
      assert.equal(native.stops,0,"normal thinking must not restart the microphone after 25 seconds");
      assert(room.capture.bytes<=16000+silence.byteLength,"silent pre-roll must remain bounded");
      room.idleSince=Date.now()-31000;page.tick();
      assert.equal(page.data.idleActions,true);
      for(let n=0;n<10;n++)frames.frame({frameBuffer:pcm(64,5000)});
      await sleep(0);
      for(let n=0;n<22;n++)frames.frame({frameBuffer:pcm(64)});
      await until(()=>submissions.length===1);
      await until(()=>room.capture?.started);
      assert.equal(page.data.phase,"processing","standby recording must not replace processing feedback");
      assert.equal(submissions[0].t,"one");assert.equal(submissions[0].body.asset_id,"synthetic-answer");
      const second={id:"two",turn_no:2,status:"WAITING_ANSWER",question:"如何验证结果？",question_audio:{id:"a2",download_url:"https://synthetic.invalid/two.mp3"}};
      deliver({...row,current_question:second});
      await until(()=>players.length===2);
      firstPlayer.handlers.stop();firstPlayer.handlers.error();
      assert.equal(room.player.mode,"url");assert.equal(page.data.phase,"questioning");
      players.at(-1).handlers.play();players.at(-1).handlers.ended();
      await until(()=>room.capture?.started&&room.capture.turnId==="two");
      assert.equal(page.data.phase,"listening");
      assert.equal(submissions.length,1);
    } finally {room.active=false;room.row.status="PAUSED";await room.dispose();page.onUnload();}
  });
}

test("real page and room stay responsive after thirty seconds of thinking", async () => {
  const h = harness({wx:{getRecorderManager:recorder,createInnerAudioContext:nativeAudio}});
  h.login();
  const definition = h.load("pages/conversation/index.js");
  let renders = 0;
  const page = {...definition, data:structuredClone(definition.data),setData(value){renders++;Object.assign(this.data,value);}};
  page.onLoad({id:"long-thinking"}); page._visible=true;
  const room=page._room;
  room.row={id:"long-thinking",mode:"VOICE",status:"IN_PROGRESS",config:{duration_minutes:15}};
  room.synced=Date.now();room.active=true;room.audioDone=true;room.state="thinking";room.idleSince=Date.now()-31000;
  page.setData({loading:false,phase:"thinking",interview:room.row});
  try {
    assert.doesNotThrow(()=>page.tick());
    assert.equal(page.data.idleActions,true);
    const before=renders;
    for(let n=0;n<60;n++)page.tick();
    assert(renders-before<=2,"unchanged idle state must not repeatedly cross the view bridge");
    assert.equal(room.active,true);
  } finally {room.active=false;room.row.status="PAUSED";page.onUnload();}
});

test("a delayed stop event from an old native player cannot cancel the new question", () => {
  const players=[];
  const h=harness({wx:{createInnerAudioContext(){const a=nativeAudio();players.push(a);return a;}}});
  const {PcmPlayer}=h.load("features/conversation/player.js");
  let failures=0,ended=0;
  const player=new PcmPlayer(()=>ended++,()=>failures++);
  player.play("https://synthetic.invalid/first.mp3");
  const first=players.at(-1),oldStop=first.handlers.stop,oldError=first.handlers.error,oldEnd=first.handlers.ended;
  player.play("https://synthetic.invalid/next.mp3");
  try {
    oldStop?.();oldError?.({errCode:10001});oldEnd?.();
    assert.equal(failures,0);assert.equal(ended,0);assert.equal(player.mode,"url");
    assert.notEqual(players.at(-1),first,"each question needs isolated native callbacks");
    players.at(-1).handlers.play();
    assert.equal(player.started,true);
    players.at(-1).handlers.ended();assert.equal(ended,1);
  } finally {player.dispose();}
});

test("a recorder that interrupts playback falls back once and resumes automatic listening",async()=>{
  const frames={},players=[];
  let room;
  const native={onStart:f=>frames.start=f,onStop:f=>frames.stop=f,onFrameRecorded:f=>frames.frame=f,onError(){},
    offStart(){},offStop(){},offFrameRecorded(){},offError(){},
    start(){setTimeout(()=>{frames.start();if(room.player.mode==="url")players.at(-1).handlers.stop();},0);},
    stop(){setTimeout(()=>frames.stop({}),0);}};
  const h=harness({wx:{getRecorderManager:()=>native,createInnerAudioContext(){const a=nativeAudio();players.push(a);return a;}}});
  h.login();const {LiveRoom}=h.load("features/conversation/room");
  room=new LiveRoom("audio-route",{update(){},finished(){}});
  const question={id:"one",question:"请说明你的方案",question_audio:{download_url:"https://synthetic.invalid/one.mp3"}};
  room.active=true;room.duplex=true;room.row={status:"IN_PROGRESS",mode:"VOICE",conversation_features:{}};
  room.question(question);
  try {
    await until(()=>players.length===2);
    assert.equal(room.duplex,false);assert.equal(room.capture,null);assert.equal(room.player.mode,"url");
    players.at(-1).handlers.play();players.at(-1).handlers.ended();
    await until(()=>room.capture?.started);
    assert.equal(room.state,"listening");assert.equal(players.length,2);
  } finally {room.active=false;room.row.status="PAUSED";await room.dispose();}
});
