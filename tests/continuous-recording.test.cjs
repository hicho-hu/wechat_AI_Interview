const {test} = require('node:test');
const assert = require('node:assert/strict');
const {harness} = require('./helpers.cjs');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function pcm(ms, value = 5000) {
  const bytes = new ArrayBuffer(ms * 32), view = new DataView(bytes);
  for (let i = 0; i < bytes.byteLength; i += 2) view.setInt16(i, value, true);
  return bytes;
}
function recorder() {
  const events = {}, starts = [];
  const native = {onStart: f => events.start=f, onFrameRecorded: f => events.frame=f,
    onStop: f => events.stop=f, onError: f => events.error=f,
    offStart(){}, offStop(){}, offError(){}, offFrameRecorded(){},
    start(options){starts.push(options);events.start();}, stop(){events.stop({});}};
  return {native, events, starts};
}
function audio() {return {onEnded(){},onError(){},stop(){},destroy(){}};}
function page(def) {return {...def, data: structuredClone(def.data), setData(value){Object.assign(this.data,value);}};}

for (const mode of ['VOICE', 'VIDEO']) test(mode + ' renews native minute recordings without ending the answer', async () => {
  const r=recorder(), uploads=[], answers=[], files=[];
  const h=harness({wx:{env:{USER_DATA_PATH:'/synthetic'},getRecorderManager:()=>r.native,
    createInnerAudioContext:audio, getFileSystemManager:()=>({writeFile:o=>{files.push(o);o.success();},unlink(){}})}});
  const api=h.login();
  h.load('features/conversation/video').VideoCapture=class {start(){return Promise.resolve();}stop(){return Promise.resolve(null);}};
  h.load('utils/upload').upload=async(path, options)=>{uploads.push(options);return {asset_id:'long-audio'};};
  h.load('features/conversation/transport').streamAnswer=(i,t,body)=>{answers.push(body);return {promise:Promise.resolve(),abort(){}};};
  const {LiveRoom}=h.load('features/conversation/room'), room=new LiveRoom('interview',{update(){},finished(){}});
  room.row={id:'interview',mode,status:'IN_PROGRESS',current_question:{id:'one'},conversation_features:{}};
  room.turn={id:'one',turn_no:1};room.active=true;room.confirmed=true;room.audioDone=true;
  api.post=async()=>({...room.row,status:'PAUSED'});
  await room.listen(); const capture=room.capture;
  for(let minute=0;minute<4;minute++) {
    for(let second=0;second<60;second++) r.events.frame({frameBuffer:pcm(1000)});
    r.events.stop({tempFilePath:'/native-piece',duration:60000});
    assert.equal(room.capture,capture);assert.equal(room.active,true);assert.equal(answers.length,0);
  }
  r.events.frame({frameBuffer:pcm(1000)});
  await room.completeAnswer();
  assert.equal(answers.length,1);assert.equal(answers[0].client_duration_ms,241000);
  assert.equal(uploads[0].duration_ms,241000);
  assert.equal(new DataView(files[0].data).getUint32(40,true),241000*32);
  assert.equal(r.starts.slice(0,5).every(options=>options.duration===60000),true);
  room.row.status='PAUSED';await room.dispose();
});

test('manual completion accepts quiet captured speech even when VAD never declares speaking', async () => {
  const r=recorder(), submitted=[];
  const h=harness({wx:{env:{USER_DATA_PATH:'/synthetic'},getRecorderManager:()=>r.native,
    createInnerAudioContext:audio,getFileSystemManager:()=>({writeFile:o=>o.success(),unlink(){}})}});h.login();
  h.load('utils/upload').upload=async()=>({asset_id:'quiet-audio'});
  h.load('features/conversation/transport').streamAnswer=(i,t,b)=>{submitted.push(b);return {promise:Promise.resolve(),abort(){}};};
  const {LiveRoom}=h.load('features/conversation/room'),room=new LiveRoom('interview',{update(){},finished(){}});
  room.row={id:'interview',mode:'VOICE',status:'IN_PROGRESS',current_question:{id:'one'},conversation_features:{}};
  room.turn={id:'one'};room.active=true;room.confirmed=true;room.audioDone=true;
  await room.listen();for(let i=0;i<30;i++)r.events.frame({frameBuffer:pcm(100,100)});
  assert.equal(room.capture.userSpoken,false);assert.equal(room.capture.gate.voiced,0);
  await room.completeAnswer();assert.equal(submitted.length,1);assert.equal(submitted[0].client_duration_ms,3000);
  room.row.status='PAUSED';await room.dispose();
});

test('practice recording renews minute clips and transcribes the whole answer once after stop', async () => {
  const r=recorder(), uploads=[], answers=[];
  const h=harness({wx:{env:{USER_DATA_PATH:'/synthetic'},getRecorderManager:()=>r.native,
    getFileSystemManager:()=>({writeFile:o=>o.success(),unlink(){}})}});
  const api=h.login();h.load('utils/consent').authorizeMedia=async()=>{};
  h.load('features/conversation/transport').LiveTranscription=class {push(){}finish(){return Promise.resolve(null);}dispose(){}};
  h.load('utils/upload').upload=async(path,body)=>{uploads.push(body);return {asset_id:'full-practice-audio'};};
  api.post=async()=>({text:'长回答的全部转写。'});
  const {PracticeVoice}=h.load('features/practice/voice'),voice=new PracticeVoice(()=>{},text=>answers.push(text));
  await voice.start('practice',1);const original=voice.context;
  for(let minute=0;minute<4;minute++) {
    for(let second=0;second<60;second++)r.events.frame({frameBuffer:pcm(1000)});
    r.events.stop({tempFilePath:'/minute',duration:60000});
    assert.equal(voice.context,original);assert.equal(answers.length,0);
  }
  r.events.frame({frameBuffer:pcm(1000)});voice.stop();
  for(let i=0;i<5;i++)await tick();
  assert.equal(uploads.length,1);assert.equal(uploads[0].duration_ms,241000);
  assert.deepEqual(answers,['长回答的全部转写。']);voice.dispose();
});

test('video encoder rotation retains every clip and releases encoders without ending capture', async () => {
  const encoders=[], errors=[];
  const gl=new Proxy({}, {get:(_,key)=>key==='getShaderParameter'||key==='getProgramParameter'?()=>true:key==='getExtension'?()=>null:()=>({})});
  const camera={onCameraFrame:callback=>({start({success}){callback({width:2,height:2,data:new ArrayBuffer(16)});success();},stop(){}})};
  const h=harness({wx:{createOffscreenCanvas:()=>({getContext:()=>gl}),createMediaRecorder:()=>{
    const events={},id=encoders.length;
    const native={on:(name,fn)=>events[name]=fn,start:()=>Promise.resolve(),requestFrame:fn=>fn(),
      stop(){events.stop({tempFilePath:'/segment-'+id+'.mp4',duration:60000,fileSize:100});return Promise.resolve();},
      destroy(){native.destroyed=true;return Promise.resolve();}};
    encoders.push(native);return native;
  }}});
  const {VideoCapture}=h.load('features/conversation/video'),capture=new VideoCapture(camera,error=>errors.push(error));
  await capture.start();await capture.rotate();assert.equal(encoders.length,2);
  const video=await capture.stop();assert.equal(video.segments.length,2);assert(video.segmented);
  assert.notEqual(video.segments[0].path,video.segments[1].path);
  assert(encoders.every(native=>native.destroyed));assert.equal(errors.length,0);
});

test('resumed unaccepted answers retry exactly once with the saved body and key', async () => {
  const h=harness();const api=h.login();let invoke;
  h.load('features/conversation/transport').streamAnswer=(...args)=>invoke(...args);
  const {LiveRoom}=h.load('features/conversation/room');
  const row={id:'interview',mode:'VOICE',status:'IN_PROGRESS',current_question:{id:'one',status:'WAITING_ANSWER'}};
  const room=Object.create(LiveRoom.prototype), calls=[];
  Object.assign(room,{id:'interview',owner:api.session().user.uid,alive:true,active:true,epoch:1,row,
    hooks:{update(){}},listen:async()=>{}, committed(value){this.row=value;this.pending=null;},save(){}});
  const draft={turnId:'one',assetId:'accepted-media',durationMs:1000,key:'stable-key',body:{asset_id:'accepted-media',client_duration_ms:1000}};
  room.pending=draft;api.request=async()=>row;
  invoke=(i,t,body,key,callback)=>{
    calls.push({body,key});if(calls.length===1)return {promise:Promise.reject(new Error('network')),abort(){}};
    callback({type:'complete',interview:{...row,current_question:{id:'two',status:'WAITING_ANSWER'}}});
    return {promise:Promise.resolve(),abort(){}};
  };
  await room.submit(draft);
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  assert.equal(room.pending,null);assert.equal(room.active,true);
});

test('a delayed recovery response from before pause cannot pause or overwrite the resumed interview', async () => {
  const h=harness();const api=h.login();const {LiveRoom}=h.load('features/conversation/room');
  const room=Object.create(LiveRoom.prototype);let resolve, pauses=0;
  Object.assign(room,{id:'interview',active:true,epoch:1,valid:()=>true,pending:{turnId:'one'},pause:async()=>pauses++,phase(){throw new Error('stale recovery');}});
  api.request=()=>new Promise(done=>resolve=done);
  const recovery=room.recover();room.epoch=3;room.row={current_question:{id:'two'}};
  resolve({status:'IN_PROGRESS',current_question:{id:'one',status:'WAITING_ANSWER'}});
  await recovery;assert.equal(pauses,0);assert.equal(room.row.current_question.id,'two');
});

test('segmented video jobs retain all clips and mux offsets against the same complete audio', async () => {
  const h=harness({wx:{env:{USER_DATA_PATH:'/synthetic'},getFileSystemManager:()=>({copyFile:o=>o.success(),unlink(){}})}});h.login();
  const uploads=[];h.load('utils/upload').upload=async(path,body,progress,options)=>{uploads.push({body,complete:options.complete});return {};};
  const queue=h.load('features/conversation/videoQueue');queue.setActive(true);
  await queue.enqueue('interview','one',null,{path:'/one',segments:[
    {path:'/one',offsetMs:0,durationMs:60000},{path:'/two',offsetMs:60000,durationMs:60000},
    {path:'/three',offsetMs:120000,durationMs:1000}]},121000);
  queue.attach('interview','one','full-audio');assert.equal(queue.pending(),3);assert.equal(uploads.length,0);
  queue.setActive(false);await queue.drain();
  assert.equal(uploads.length,3);assert.equal(queue.pending(),0);
  assert.deepEqual(uploads.map(job=>job.complete.audio_offset_ms),[0,60000,120000]);
  assert(uploads.every(job=>job.complete.audio_asset_id==='full-audio'));
});

test('back and both edge swipe directions confirm using valid native button labels; cancelling keeps the page', async () => {
  let confirm=false,dialogs=0,paused=0,navigated=0;
  const r=recorder(),h=harness({wx:{getRecorderManager:()=>r.native,createInnerAudioContext:audio,
    showModal(options){assert(Array.from(options.confirmText).length<=4);dialogs++;options.success({confirm});},
    switchTab(){navigated++;}}});h.login();
  const p=page(h.load('pages/conversation/index'));p.onLoad({id:'interview'});p._visible=true;p.data.interview={status:'IN_PROGRESS'};
  p._room.pause=async()=>paused++;
  p.leaveTouchStart({touches:[{clientX:1,clientY:200}]});p.leaveTouchEnd({changedTouches:[{clientX:120,clientY:205}]});
  await p._leavePrompt;assert.equal(dialogs,1);assert.equal(paused,0);assert.equal(navigated,0);
  confirm=true;p.leaveTouchStart({touches:[{clientX:374,clientY:200}]});p.leaveTouchEnd({changedTouches:[{clientX:250,clientY:200}]});
  await p._leavePrompt;assert.equal(dialogs,2);assert.equal(paused,1);assert.equal(navigated,1);
});

test('24-hour notices include paused time and old completed interviews are not mislabelled', () => {
  const h=harness(),{interviewLifetime}=h.load('utils/lifecycle');
  const row={started_at:'2026-12-27 12:00:00.123456+00:00',status:'PAUSED'};
  assert.equal(interviewLifetime(row,Date.parse('2026-12-28T11:59:00Z')).lifetimeExpired,false);
  assert.equal(interviewLifetime(row,Date.parse('2026-12-28T12:01:00Z')).lifetimeExpired,true);
  assert.equal(interviewLifetime({...row,status:'COMPLETED'},Date.parse('2026-12-29T00:00:00Z')).lifetimeExpired,false);
});

test('long-answer completion checks the recent tail without truncating the stored transcript', async () => {
  const h=harness(),{AnswerBoundary}=h.load('features/conversation/boundary');let body,ended=0;
  const manager=new AnswerBoundary(async value=>(body=value,{revision:value.revision,available:true,complete:true,wait_ms:1200}),()=>ended++);
  const text='项目背景与实施过程。'.repeat(1000)+'最终通过压测验证，延迟降低了百分之四十。';
  manager.caption(text,true);manager.pause(1500);await tick();
  assert.equal(body.transcript.length,6000);assert(body.transcript.endsWith('百分之四十。'));
  assert.equal(manager.text,text);assert.equal(ended,1);
});

for (const mode of ['VOICE', 'VIDEO']) test(mode + ' file-answer fallback automatically keeps every minute and submits all assets in order', async () => {
  const r=recorder(),camera={starts:0,startRecord(options){camera.options=options;camera.starts++;options.success();},stopRecord(options){options.success({tempVideoPath:'/last'});}};
  const submitted=[], uploads=[];
  const h=harness({wx:{getRecorderManager:()=>r.native,createInnerAudioContext:audio,createCameraContext:()=>camera,
    getVideoInfo(options){options.success({duration:options.src==='/last'?1:60});},
    getFileSystemManager:()=>({saveFile:options=>options.success({savedFilePath:options.tempFilePath}),unlink(){}})}});
  const api=h.login();h.load('utils/consent').authorizeMedia=async()=>{};
  h.load('utils/upload').upload=async(path,body)=>{uploads.push(body);return {asset_id:'asset-'+uploads.length};};
  api.post=async(path,body)=>{submitted.push(body);return {task_id:'answer-task'};};
  const p=page(h.load('pages/session/index'));p.onLoad({id:'interview'});p._visible=true;
  p._draftKey='draft';p.data.interview={status:'IN_PROGRESS'};p.data.question={id:'one',status:'WAITING_ANSWER'};
  p.data.inputMode=mode;p.data.cameraReady=true;p.refresh=async()=>{};
  await p.record();
  for(let minute=0;minute<4;minute++) {
    if(mode==='VIDEO'){p._segmentAt=Date.now()-60000;camera.options.timeoutCallback({tempVideoPath:'/clip-'+minute});}
    else r.events.stop({tempFilePath:'/clip-'+minute,duration:60000});
    await p._segmentSave;assert.equal(p.data.recording,true);
  }
  if(mode==='VOICE')r.native.stop=()=>r.events.stop({tempFilePath:'/last',duration:1000});
  p.stopRecording();await p._segmentSave;
  assert.equal(p.data.media.duration,241000);assert.equal(p.data.media.segments.length,5);
  await p.submit();
  assert.equal(uploads.length,5);assert.equal(submitted[0].client_duration_ms,241000);
  assert.equal(JSON.stringify(submitted[0].asset_ids),JSON.stringify(['asset-1','asset-2','asset-3','asset-4','asset-5']));
  p.onUnload();
});

test('report video playback keeps the turn identity and automatically plays every clip in time order', async () => {
  const h=harness({wx:{createInnerAudioContext:()=>({...audio(),play(){}})}}),api=h.login();
  api.request=async path=>path.startsWith('/media?')?{items:[{id:'second',media_type:'VIDEO',status:'READY',audio_offset_ms:60000},{id:'first',media_type:'VIDEO',status:'READY',audio_offset_ms:0}],total:2}:
    {id:path.split('/').at(-1),media_type:'VIDEO',download_url:'/api/v1/clip/'+path.split('/').at(-1)};
  const p=page(h.load('pages/report/index'));p.onLoad({id:'interview'});
  p.data.interview={mode:'VIDEO'};p.data.reviews=[{turn_id:'one',turn:{answer_media:{id:'original-audio'}}}];
  await p.replay({currentTarget:{dataset:{index:0}}});
  assert.equal(p.data.playingTurn,'one');assert.equal(p.data.playing,'first');assert(p.data.videoUrl.endsWith('/first'));
  await p.nextVideo();assert.equal(p.data.playing,'second');assert(p.data.videoUrl.endsWith('/second'));
  await p.nextVideo();assert.equal(p.data.playingTurn,'');p.onUnload();
});


test('video report can switch directly from a partial video to the complete audio, and stale events are ignored', async () => {
  const players=[];
  const h=harness({wx:{createInnerAudioContext:()=>{const a={onEnded:f=>a.ended=f,onError:f=>a.error=f,play(){},stop(){},destroy(){}};players.push(a);return a;}}}),api=h.login();
  api.request=async path=>path.startsWith('/media?')?{items:[{id:'clip',media_type:'VIDEO',status:'READY'}],total:1}:{id:path.split('/').at(-1),media_type:path.endsWith('/clip')?'VIDEO':'AUDIO',download_url:'/synthetic'};
  const p=page(h.load('pages/report/index'));p.onLoad({id:'interview'});p.data.interview={mode:'VIDEO'};
  p.data.reviews=[{turn_id:'one',turn:{answer_media:{id:'audio',media_type:'AUDIO'}}}];
  await p.replay({currentTarget:{dataset:{index:0}}});assert.equal(p.data.playing,'clip');
  await p.replay({currentTarget:{dataset:{index:0,audioOnly:true}}});assert.equal(p.data.playing,'audio');assert.equal(p.data.videoUrl,'');
  await p.nextVideo({currentTarget:{dataset:{asset:'clip'}}});assert.equal(p.data.playing,'audio');
  players[0].error();assert.equal(p.data.playingTurn,'');
  await p.replay({currentTarget:{dataset:{index:0,audioOnly:true}}});assert.equal(p.data.playing,'audio');
  players[0].ended();assert.equal(p.data.playing,'audio');p.onUnload();
});


test('a video supplement staged before its next turn survives pause and attaches only to the new answer', async () => {
  const h=harness({wx:{env:{USER_DATA_PATH:'/synthetic'},getFileSystemManager:()=>({copyFile:o=>o.success(),unlink(){}})}});h.login();
  const uploads=[];h.load('utils/upload').upload=async(path,body,progress,options)=>{uploads.push({body,complete:options.complete});return {};};
  const queue=h.load('features/conversation/videoQueue');queue.setActive(true);
  queue.attach('interview','old','old-audio');
  await queue.enqueue('interview','old',null,{path:'/supplement',segmented:true,segments:[{path:'/supplement',offsetMs:200,durationMs:800}]},1000,'supplement-key');
  queue.setActive(false);await queue.drain();assert.equal(uploads.length,0);
  queue.setActive(true);queue.resolveDraft('interview','supplement-key','next');queue.attach('interview','next','supplement-audio');
  assert.equal(queue.pending('interview'),1);
  queue.setActive(false);await queue.drain();assert.equal(uploads.length,1);
  assert.equal(uploads[0].body.turn_id,'next');assert.equal(uploads[0].complete.audio_asset_id,'supplement-audio');
});
