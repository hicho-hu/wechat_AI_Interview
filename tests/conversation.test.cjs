const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function pcm(ms, value) { const buffer = new ArrayBuffer(ms * 32), view = new DataView(buffer); for (let at = 0; at < buffer.byteLength; at += 2) view.setInt16(at, value, true); return buffer; }
test("SSE preserves fragmented Chinese and emoji, and never mixes two event frames", () => {
  const h = harness(), { EventParser } = h.load("features/conversation/transport");
  const output = [], parser = new EventParser(event => output.push(event));
  const bytes = Buffer.from('data: {"type":"question","text":"如何优化接口？🎯"}\r\n\r\ndata: {"type":"complete"}\n\n');
  for (const byte of bytes) parser.push(Uint8Array.of(byte).buffer);
  parser.push(new ArrayBuffer(0), true);
  assert.equal(output[0].text, "如何优化接口？🎯"); assert.equal(output.length, 2); assert.equal(parser.complete, true);
  assert.throws(() => new EventParser(() => {}).push(Uint8Array.of(0xf0).buffer, true), /中断/);
});
test("voice gate submits after a spoken answer and silence, never for ambient silence", () => {
  const h = harness(), { VoiceGate, wav, joinPcm } = h.load("features/conversation/voice");
  let starts = 0, ends = 0; const gate = new VoiceGate(() => starts++, () => ends++);
  for (let n = 0; n < 30; n++) gate.push(pcm(64, 0));
  assert.equal(ends, 0);
  for (let n = 0; n < 8; n++) gate.push(pcm(64, 4500));
  for (let n = 0; n < 14; n++) gate.push(pcm(64, 0));
  assert.equal(starts, 1); assert.equal(ends, 1);
  const parts = [pcm(64, 4500), pcm(64, 0)], data = joinPcm(parts), bytes = wav(data);
  assert.equal(new DataView(bytes).getUint32(24, true), 16000);
  assert.equal(Buffer.from(bytes).subarray(44).compare(Buffer.concat(parts.map(value => Buffer.from(value)))), 0);
});
test("live ASR authenticates in its first message, bounds offline frames, and closes on logout", async () => {
  const handlers = {}, sent = []; let url, closed = 0;
  const h = harness({ wx: { connectSocket: options => { url = options.url; return { onOpen: f => handlers.open = f, onMessage: f => handlers.message = f, onError() {}, onClose() {}, send: value => sent.push(value.data), close() { closed++; } }; } } });
  const api = h.login(); const { LiveTranscription } = h.load("features/conversation/transport");
  const live = new LiveTranscription("interview", "turn", () => {});
  handlers.open(); assert(!url.includes("test-token")); assert(!url.includes("?")); assert.equal(JSON.parse(sent[0]).token, "test-token");
  live.push(pcm(11000, 0)); assert.equal(await live.result, null); assert.equal(closed, 1);
  const next = new LiveTranscription("interview", "turn", () => {}); api.clearSession(); next.push(pcm(64, 1)); handlers.open();
  assert.equal(await next.result, null);
});
test("leaving an active interview uses a native confirmation and stale pages cannot disable the current guard", () => {
  const calls = [], h = harness({ wx: { enableAlertBeforeUnload: options => calls.push(options.message), disableAlertBeforeUnload: () => calls.push("disabled") } });
  const { leaveGuard } = h.load("utils/leaveGuard"), a = leaveGuard(), b = leaveGuard();
  a.set(true); a.set(true); assert.equal(calls.length, 1); assert.match(calls[0], /暂停面试/);
  b.set(true); a.set(false); assert.equal(calls.length, 2); b.set(false); assert.equal(calls[2], "disabled");
});
test("continuous voice automatically saves canonical audio and submits once without any per-turn button", async () => {
  const handlers = {}, submissions = [], writes = [], metadata = [];
  const recorder = { onStart: f => handlers.start = f, onStop: f => handlers.stop = f, onFrameRecorded: f => handlers.frame = f, onError() {}, offStart() {}, offStop() {}, offFrameRecorded() {}, offError() {}, start() { handlers.start(); }, stop() { handlers.stop({}); } };
  const h = harness({ wx: { env: { USER_DATA_PATH: "/synthetic" }, getRecorderManager: () => recorder, createInnerAudioContext: () => ({ onEnded() {}, onError() {}, stop() {}, destroy() {} }), getFileSystemManager: () => ({ writeFile: options => { writes.push(options.data); options.success(); }, unlink() {} }) } });
  h.login(); h.load("utils/upload").upload = async (_, value) => { metadata.push(value); return { asset_id: "audio-1" }; };
  h.load("features/conversation/transport").streamAnswer = (iid, tid, body, key) => { submissions.push({ iid, tid, body, key }); return { promise: Promise.resolve(), abort() {} }; };
  const { LiveRoom } = h.load("features/conversation/room"), room = new LiveRoom("session", { update() {}, finished() {} });
  room.row = { mode: "VOICE", status: "IN_PROGRESS", conversation_features: { live_transcription: false, semantic_turn_completion: true } }; room.turn = { id: "turn-1" }; room.active = true; room.confirmed = true;
  h.load("utils/api").post = async (_, body) => ({revision:body.revision, available:true, complete:true, wait_ms:3000});
  await room.listen();
  room.capture.boundary.caption("我通过增加联合索引，将接口响应时间降低至两百毫秒。");
  const frames = [...Array.from({ length: 8 }, () => pcm(64, 4500)), ...Array.from({ length: 48 }, () => pcm(64, 0))];
  for (const frame of frames) handlers.frame({ frameBuffer: frame });
  await sleep(30);
  assert.equal(submissions.length, 1); assert.equal(submissions[0].body.asset_id, "audio-1"); assert(submissions[0].key);
  assert.equal(metadata[0].media_type, "AUDIO"); assert.equal(metadata[0].duration_ms, 3584);
  assert.equal(Buffer.from(writes[0]).subarray(44).compare(Buffer.concat(frames.map(f => Buffer.from(f)))), 0);
  room.row.status = "PAUSED"; await room.dispose();
});

test("a paused interview can finish with one idempotent request and no recording button", async () => {
  const calls=[];
  const recorder={onStart(){},onStop(){},onFrameRecorded(){},onError(){},offStart(){},offStop(){},offFrameRecorded(){},offError(){}};
  const h=harness({request:options=>{calls.push(options);options.success({statusCode:200,data:{code:"OK",data:options.method==="GET"?{id:"paused",status:"FINISHING",current_question:null,closing_message:"感谢参加本次面试"}:{}}});},wx:{getRecorderManager:()=>recorder,createInnerAudioContext:()=>({onEnded(){},onError(){},stop(){},destroy(){}})}});
  h.login();const {LiveRoom}=h.load("features/conversation/room");const room=new LiveRoom("paused",{update(){},finished(){}});
  room.row={id:"paused",status:"PAUSED",mode:"VOICE",current_question:{id:"turn"}};await room.finish();
  const finish=calls.filter(call=>call.url.endsWith("/finish"));assert.equal(finish.length,1);assert.equal(finish[0].data.reason,"USER");assert(finish[0].header["Idempotency-Key"]);assert.equal(room.row.status,"FINISHING");await room.dispose();
});
