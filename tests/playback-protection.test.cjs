const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./helpers.cjs');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function frame(ms,value){const bytes=new ArrayBuffer(ms*32),view=new DataView(bytes);for(let i=0;i<bytes.byteLength;i+=2)view.setInt16(i,value,true);return bytes;}
for(const mode of ['VOICE','VIDEO'])test(mode+' ignores sustained noise throughout question playback, then automatically records only the answer',async()=>{
  const hooks={},players=[],updates=[],submissions=[];
  const native={onStart:f=>hooks.start=f,onStop:f=>hooks.stop=f,onError:f=>hooks.error=f,onFrameRecorded:f=>hooks.frame=f,
    offStart(){},offStop(){},offError(){},offFrameRecorded(){},start(){hooks.start();},stop(){hooks.stop({});}};
  const h=harness({wx:{env:{USER_DATA_PATH:'/synthetic'},getRecorderManager:()=>native,
    createInnerAudioContext(){const handlers={};const audio={handlers,onEnded:f=>handlers.ended=f,onError:f=>handlers.error=f,onPlay:f=>handlers.play=f,onStop:f=>handlers.stop=f,play(){},stop(){audio.stops=(audio.stops||0)+1;},destroy(){}};players.push(audio);return audio;},
    getFileSystemManager:()=>({writeFile:o=>o.success(),unlink(){}})}});h.login();
  h.load('features/conversation/video').VideoCapture=class{start(){return Promise.resolve();}stop(){return Promise.resolve(null);}};
  h.load('utils/upload').upload=async()=>({asset_id:'answer'});
  h.load('features/conversation/transport').streamAnswer=(i,t,body)=>{submissions.push(body);return {promise:Promise.resolve(),abort(){}};};
  const {LiveRoom}=h.load('features/conversation/room'),room=new LiveRoom('interview',{update:value=>updates.push(value),finished(){}});
  room.active=true;room.duplex=true;
  room.row={id:'interview',mode,status:'IN_PROGRESS',conversation_features:{}};
  room.question({id:'one',turn_no:1,question:'请完整介绍你的项目。',question_audio:{download_url:'/question.mp3'}});
  for(let i=0;i<8&&!room.capture?.started;i++)await wait(1);
  const audio=players[0],c=room.capture;
  for(let i=0;i<150;i++)hooks.frame({frameBuffer:frame(64,i%3===0?20000:5000)});
  assert.equal(audio.stops||0,0);assert.equal(room.state,'questioning');assert.equal(c.userSpoken,false);
  assert.equal(c.bytes,0);assert(c.totalBytes>0);assert.equal(submissions.length,0);
  assert.equal(updates.some(value=>value.canCompleteAnswer===true),false);
  audio.handlers.ended();await wait(135);
  for(let i=0;i<10;i++)hooks.frame({frameBuffer:frame(64,5000)});
  assert.equal(room.capture,c);assert.equal(c.userSpoken,true);
  await room.completeAnswer();assert.equal(submissions.length,1);assert.equal(submissions[0].client_duration_ms,640);
  room.row.status='PAUSED';await room.dispose();
});

test('PCM jitter buffering schedules adjacent packets continuously and an interrupted stream has a bounded fallback',async()=>{
  let clock=0,ended=0,failed=0;const scheduled=[];
  const context={get currentTime(){return clock;},resume:async()=>{},close(){},
    createBuffer:(_,size)=>({getChannelData:()=>new Float32Array(size)}),
    createBufferSource:()=>({connect(){},disconnect(){},start:time=>scheduled.push(time),stop(){}})};
  const h=harness({wx:{createWebAudioContext:()=>context,base64ToArrayBuffer:value=>Uint8Array.from(Buffer.from(value,'base64')).buffer}});
  const {PcmPlayer}=h.load('features/conversation/player'),p=new PcmPlayer(()=>ended++,()=>failed++);
  await p.prepare();p.begin();const pcm=Buffer.alloc(4800).toString('base64');p.append(pcm,24000);clock=.15;p.append(pcm,24000);
  assert(Math.abs(scheduled[0]-.24)<.000001);assert(Math.abs(scheduled[1]-.34)<.000001);
  p.finish();clock=p.endAt+.1;p.tick();assert.equal(ended,1);
  p.begin();p.lastAppendAt=Date.now()-4000;p.tick();p.tick();assert.equal(failed,1);p.dispose();
});

function simpleRoom() {
  const hooks={},players=[];
  const native={onStart:f=>hooks.start=f,onStop:f=>hooks.stop=f,onError(){},onFrameRecorded:f=>hooks.frame=f,
    offStart(){},offStop(){},offError(){},offFrameRecorded(){},start(){hooks.start();},stop(){hooks.stop({});}};
  const h=harness({wx:{getRecorderManager:()=>native,createInnerAudioContext(){
    const handlers={},audio={handlers,onEnded:f=>handlers.ended=f,onError:f=>handlers.error=f,onPlay:f=>handlers.play=f,onStop:f=>handlers.stop=f,play(){},stop(){},destroy(){}};
    players.push(audio);return audio;
  }}});h.login();
  const {LiveRoom}=h.load('features/conversation/room'),room=new LiveRoom('recovery',{update(){},finished(){}});
  room.active=true;room.duplex=true;room.confirmed=true;room.turn={id:'previous',turn_no:1};
  room.row={id:'recovery',status:'IN_PROGRESS',mode:'VOICE',conversation_features:{}};
  return {room,hooks,players};
}

test('poll recovery adopts the next turn before playing it, so standby noise cannot cancel the question',async()=>{
  const {room,hooks,players}=simpleRoom();await room.listen(true,true);
  const capture=room.capture;
  room.committed({...room.row,current_question:{id:'next',turn_no:2,status:'WAITING_ANSWER',question:'如何验证结果？',question_audio:{download_url:'/next.mp3'}}});
  assert.equal(room.capture,capture);assert.equal(capture.turnId,'next');assert.equal(capture.awaitingNext,false);
  for(let i=0;i<80;i++)hooks.frame({frameBuffer:frame(64,15000)});
  assert.equal(room.player.mode,'url');assert.equal(capture.userSpoken,false);assert.equal(room.state,'questioning');
  assert.equal(players.length,1);room.row.status='PAUSED';await room.dispose();
});

test('background noise cannot stop the formal closing speech or submit a standby supplement',async()=>{
  const {room,hooks}=simpleRoom();await room.listen(true,true);
  room.state='closing';room.playbackGuard.start();room.player.play('/closing.mp3');
  for(let i=0;i<100;i++)hooks.frame({frameBuffer:frame(64,20000)});
  assert.equal(room.player.mode,'url');assert.equal(room.capture.userSpoken,false);assert.equal(room.capture.bytes,0);
  room.row.status='PAUSED';await room.dispose();
});

test('ending the interview keeps accepted answer frames and the final native stop frame',async()=>{
  const {room,hooks}=simpleRoom();await room.listen(true);
  for(let i=0;i<10;i++)hooks.frame({frameBuffer:frame(64,5000)});
  assert.equal(room.capture.userSpoken,true);
  room.state='closing';
  room.recorder.stop=()=>{hooks.frame({frameBuffer:frame(16,5000)});hooks.stop({});};
  const answer=await room.stopCapture();
  assert.equal(answer.bytes,656*32);assert.equal(answer.frames.length,11);
  room.row.status='PAUSED';await room.dispose();
});
