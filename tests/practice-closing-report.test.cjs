const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./helpers.cjs');
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function until(check) { for(let i=0;i<80&&!check();i++) await tick(); assert(check()); }
function capture() {
  const events={}, writes=[], removed=[];
  const recorder={onStart:f=>events.start=f,onStop:f=>events.stop=f,onError:f=>events.error=f,onFrameRecorded:f=>events.frame=f,offStart(){},offStop(){},offError(){},offFrameRecorded(){},start(){events.start();},stop(){events.stop({});}};
  const h=harness({wx:{env:{USER_DATA_PATH:'/synthetic'},getRecorderManager:()=>recorder,getFileSystemManager:()=>({writeFile:o=>{writes.push(o);o.success();},unlink:o=>removed.push(o.filePath)})}});
  const api=h.login();h.load('utils/consent').authorizeMedia=async()=>{};
  return {h,api,events,writes,removed};
}
function instance(def){return {...def,data:structuredClone(def.data),setData(value){Object.assign(this.data,value);}};}

test('truth practice keeps failed transcription audio and retries the same media and key',async()=>{
  const t=capture(),calls=[],answers=[],updates=[];let uploads=0,fail=true;
  t.h.load('utils/upload').upload=async()=>{uploads++;return {asset_id:'accepted'};};
  t.api.post=async(path,body,options)=>{calls.push({body,key:options.key});if(fail)throw new Error('synthetic connection failure');return {text:'完整的合成转写'};};
  const {PracticeVoice}=t.h.load('features/practice/voice');const voice=new PracticeVoice(value=>updates.push(value),text=>answers.push(text));
  await voice.start('practice',1);t.events.frame({frameBuffer:new ArrayBuffer(32000)});voice.stop();
  await until(()=>voice.pending?.file&&!voice.pending.processing);
  const key=voice.key(voice.pending),path=voice.pending.file;
  assert.equal(t.h.storage.get(key).media.path,path);assert.equal(t.h.storage.get(key).assetId,'accepted');
  assert(!t.removed.includes(path));assert(updates.some(value=>value.voiceRetryable===true));
  fail=false;await voice.retry();assert.equal(uploads,1);assert.deepEqual(calls[0],calls[1]);assert.deepEqual(answers,['完整的合成转写']);assert(t.removed.includes(path));assert.equal(t.h.storage.get(key),undefined);voice.dispose();
});

test('hiding an active truth practice recording saves PCM without appending before the page returns',async()=>{
  const t=capture(),answers=[];t.h.load('utils/upload').upload=async()=>({asset_id:'asset'});
  t.api.post=async()=>({text:'恢复后转写'});
  const {PracticeVoice}=t.h.load('features/practice/voice');const voice=new PracticeVoice(()=>{},text=>answers.push(text));
  await voice.start('practice',2);t.events.frame({frameBuffer:new ArrayBuffer(32000)});
  await voice.suspend();assert.equal(answers.length,0);assert.equal(t.writes.length,1);
  voice.restore('practice',2);assert(voice.pending?.file);await voice.retry();assert.deepEqual(answers,['恢复后转写']);voice.dispose();
});

test('oversized native practice transcript remains separate until it fits and is not silently truncated',async()=>{
  const t=capture(),p=instance(t.h.load('pages/challenge/index'));p.onLoad({id:'practice',kind:'bank'});p._visible=true;
  p.data.current={round_no:1};p.data.session={id:'practice',status:'IN_PROGRESS',rounds:[p.data.current],voice_enabled:true};
  p.data.text='答'.repeat(99999);p.appendVoice('完整补充',1);
  assert.equal(p.data.text.length,99999);assert.equal(p.data.voiceTranscript,'完整补充');assert.equal(t.h.storage.get(p.key()).transcript,'完整补充');
  p.input({detail:{value:'改过的回答'}});p.appendRetainedVoice();assert.equal(p.data.text,'改过的回答\n完整补充');assert.equal(p.data.voiceTranscript,'');p.onUnload();
});

for(const mode of ['VOICE','VIDEO']) test(mode+' official closing downloads through the owner API and redirects only after playback',async()=>{
  const handlers={},players=[],downloads=[],finished=[],updates=[];
  const recorder={onStart:f=>handlers.start=f,onStop:f=>handlers.stop=f,onError:f=>handlers.error=f,onFrameRecorded:f=>handlers.frame=f,offStart(){},offStop(){},offError(){},offFrameRecorded(){},stop(){handlers.stop({});}};
  const h=harness({wx:{getRecorderManager:()=>recorder,getFileSystemManager:()=>({unlink(){}}),downloadFile(o){downloads.push(o);o.success({statusCode:200,tempFilePath:'/synthetic-closing.wav'});return {abort(){}};},createInnerAudioContext(){const a={onPlay:f=>a.started=f,onEnded:f=>a.ended=f,onError:f=>a.error=f,onStop(){},play(){a.started?.();},stop(){},destroy(){}};players.push(a);return a;}}});
  h.login();const {LiveRoom}=h.load('features/conversation/room');const room=new LiveRoom('closing',{update:v=>updates.push(v),finished:r=>finished.push(r)});
  room.active=true;room.row={id:'closing',mode,status:'IN_PROGRESS',config:{language:'zh-CN'}};
  room.committed({...room.row,status:'COMPLETED',closing_message:'感谢您参加本次模拟面试，祝您求职顺利。',closing_audio:{playback_url:'/api/v1/interviews/closing/closing-audio/content',download_url:'https://synthetic.invalid/closing.wav'}});
  await until(()=>players.length===1);assert.equal(players[0].src,'/synthetic-closing.wav');assert.equal(downloads[0].header.Authorization,'Bearer test-token');
  assert(updates.some(v=>v.closing?.includes('祝您求职顺利')));assert.equal(finished.length,0);
  players[0].ended();await new Promise(resolve=>setTimeout(resolve,1300));assert.equal(finished.length,1);await room.dispose();
});

test('report preserves the same decimal scores and original report snapshot as Web, including an unanswered review',async()=>{
  const h=harness(),api=h.login();
  const names=['岗位相关性','结构逻辑','专业深度','案例证据','问题解决','表达清晰度'];
  const row={id:'report',mode:'VOICE',status:'COMPLETED',job_title:'fixture job',config:{language:'zh-CN'},closing_message:'感谢参与',elapsed_seconds:120};
  const report={id:'report-version',version:2,overall_score:82.4,dimensions:names.map((name,index)=>({name,score:index===2?null:82.4,feedback:'合成反馈',evidence:index===2?[]:['快照回答']})),reviews:[{turn_id:'first',summary:'合成摘要',evidence:['快照回答'],strengths:[],weaknesses:[],suggestions:[],reference_approach:'合成思路'}],original_turns:[{turn_id:'first',question:'快照问题',answer:'快照回答'},{turn_id:'second',question:'未作答问题',answer:null}],strengths:[],gaps:[],recommendations:[],practice_questions:[],is_mock:false};
  api.request=async(path)=>path.endsWith('/report/report')?{status:'COMPLETED',report}:path.endsWith('/turns')?{items:[{id:'first',question:'后来的问题',transcript:'后来的文字',answer_media:{id:'audio'}}]}:path.includes('?')?{items:[]}:row;
  const p=instance(h.load('pages/report/index'));p.onLoad({id:'report'});p._visible=true;await p.load();
  assert.equal(p.data.report.scoreLabel,82.4);assert.equal(p.data.report.dimensions[0].scoreLabel,82.4);assert.equal(p.data.report.dimensions[2].scoreLabel,'无法判断');
  assert.deepEqual(Array.from(p.data.report.dimensions,d=>d.name),names);assert.equal(p.data.reviews.length,2);assert.equal(p.data.reviews[0].turn.transcript,'快照回答');assert.equal(p.data.reviews[0].turn.question,'快照问题');assert.equal(p.data.reviews[0].turn.answer_media.id,'audio');assert.equal(p.data.reviews[1].hasReview,false);assert.equal(p.data.interview.answered,1);p.onUnload();
});

test('text interview displays the official closing before the report opens',async()=>{
  const redirects=[];const h=harness({wx:{showModal:o=>o.success({confirm:true}),redirectTo:o=>redirects.push(o.url),getRecorderManager:()=>({onStart(){},onStop(){},onError(){},offStart(){},offStop(){},offError(){},stop(){}}),createInnerAudioContext:()=>({onEnded(){},onError(){},stop(){},destroy(){}})}});
  const api=h.login();api.post=async()=>({report_status:'FINISHING',closing_message:'官方结束语：感谢参与，祝您求职顺利。'});
  const p=instance(h.load('pages/session/index'));p.onLoad({id:'text-interview'});p._visible=true;p.data.interview={id:'text-interview',mode:'TEXT',status:'IN_PROGRESS',config:{language:'zh-CN'}};
  await p.finish();assert.equal(redirects.length,0);assert.match(p.data.closingMessage,/祝您求职顺利/);assert.equal(p.data.interview.status,'FINISHING');p.viewReport();assert.equal(redirects.length,1);p.onUnload();
});
