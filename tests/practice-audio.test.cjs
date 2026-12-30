const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const tick = () => new Promise((r) => setTimeout(r, 0));
function playback() {
  const contexts = [],
    downloads = [],
    removed = [],
    updates = [];
  const h = harness({
    wx: {
      getFileSystemManager: () => ({ unlink: (o) => removed.push(o.filePath) }),
      setInnerAudioOption() {},
      downloadFile(o) {
        downloads.push(o);
        o.success({
          statusCode: 200,
          tempFilePath: "/temp-" + downloads.length + ".mp3",
        });
        return { abort() {} };
      },
      createInnerAudioContext() {
        const a = {
          onPlay(f) {
            this.started = f;
          },
          onEnded(f) {
            this.ended = f;
          },
          onError(f) {
            this.error = f;
          },
          play() {
            this.started();
          },
          stop() {},
          destroy() {
            this.destroyed = true;
          },
        };
        contexts.push(a);
        return a;
      },
    },
  });
  const api = h.login();
  api.post = async (path) => ({ playback_url: "/api/v1" + path + "/content" });
  const { PracticeQuestionAudio } = h.load("features/practice/questionAudio");
  const p = new PracticeQuestionAudio("practice", (v) => updates.push(v));
  return { h, api, p, contexts, downloads, removed, updates };
}
test("practice audio downloads through authenticated API and plays local file", async () => {
  const t = playback();
  await t.p.toggle(1);
  assert.match(
    t.downloads[0].url,
    /\/api\/v1\/question-practice\/sessions\/practice\/rounds\/1\/audio\/content$/,
  );
  assert.equal(t.downloads[0].header.Authorization, "Bearer test-token");
  assert.equal(t.contexts[0].src, "/temp-1.mp3");
  assert.equal(t.updates.at(-1).playing, 1);
  t.contexts[0].ended();
  assert(t.removed.includes("/temp-1.mp3"));
  assert.equal(t.updates.at(-1).playing, 0);
});
test("playback retries a native decoder error once and ignores old callbacks", async () => {
  const t = playback();
  await t.p.toggle(1);
  const old = t.contexts[0];
  old.error();
  await tick();
  assert.equal(t.contexts.length, 2);
  assert.equal(t.updates.at(-1).playing, 1);
  old.error();
  old.ended();
  assert.equal(t.updates.at(-1).playing, 1);
  t.contexts[1].error();
  await tick();
  assert.match(t.updates.at(-1).error, /播放失败/);
  assert.equal(t.contexts.length, 2);
});
test("hiding while audio downloads deletes late files without starting playback", async () => {
  const t = playback();
  let download;
  t.h.wx.downloadFile = (o) => {
    download = o;
    return { abort() {} };
  };
  const pending = t.p.toggle(1);
  await tick();
  t.p.stop();
  download.success({ statusCode: 200, tempFilePath: "/late.mp3" });
  await pending;
  assert.equal(t.contexts.length, 0);
  assert(t.removed.includes("/late.mp3"));
});
test("owner changes and untrusted playback URLs cannot leak bearer credentials", async () => {
  const t = playback();
  t.api.post = async () => ({
    playback_url: "https://untrusted.invalid/file.mp3",
  });
  await t.p.toggle(1);
  assert.equal(t.downloads.length, 0);
  assert.match(t.updates.at(-1).error, /地址无效/);
  let resolve;
  t.api.post = () =>
    new Promise((r) => {
      resolve = r;
    });
  const pending = t.p.toggle(1);
  t.h.login("10000099");
  resolve({
    playback_url:
      "/api/v1/question-practice/sessions/practice/rounds/1/audio/content",
  });
  await pending;
  assert.equal(t.downloads.length, 0);
  t.p.destroy();
});
function speech() {
  const hooks = {},
    sockets = [],
    updates = [],
    answers = [];
  const h = harness({
    wx: {
      env: { USER_DATA_PATH: "/tmp" },
      getRecorderManager: () => ({
        onStart: (f) => (hooks.start = f),
        onStop: (f) => (hooks.stop = f),
        onError: (f) => (hooks.error = f),
        onFrameRecorded: (f) => (hooks.frame = f),
        offStart() {},
        offStop() {},
        offError() {},
        offFrameRecorded() {},
        start: (o) => {
          hooks.options = o;
          hooks.start();
        },
        stop: () => hooks.stop({ tempFilePath: "/pcm", duration: 1000 }),
      }),
      connectSocket(o) {
        const s = {
          url: o.url,
          sent: [],
          onOpen(f) {
            this.open = f;
          },
          onMessage(f) {
            this.message = f;
          },
          onClose(f) {
            this.closed = f;
          },
          onError(f) {
            this.error = f;
          },
          send({ data }) {
            this.sent.push(data);
            if (typeof data === "string" && JSON.parse(data).type === "finish")
              setTimeout(
                () =>
                  this.message({
                    data: JSON.stringify({
                      type: "complete",
                      transcript_id: "proof",
                      text: "完整的实时回答。",
                    }),
                  }),
                0,
              );
          },
          close() {},
        };
        sockets.push(s);
        return s;
      },
    },
  });
  const api = h.login();
  h.load("utils/consent").authorizeMedia = async () => {};
  const { PracticeVoice } = h.load("features/practice/voice");
  const voice = new PracticeVoice(
    (v) => updates.push(v),
    (text, round) => answers.push({ text, round }),
  );
  return { h, api, voice, hooks, sockets, updates, answers };
}
test("practice speech streams PCM and displays captions before recording ends", async () => {
  const t = speech();
  await t.voice.start("practice", 2);
  const s = t.sockets[0];
  assert.match(
    s.url,
    /\/question-practice\/sessions\/practice\/live-transcription$/,
  );
  s.open();
  assert.equal(JSON.parse(s.sent[0]).turn_id, "2");
  assert.equal(JSON.parse(s.sent[0]).protocol, 1);
  s.message({ data: JSON.stringify({ type: "ready" }) });
  assert.equal(t.hooks.options.format, "PCM");
  t.hooks.frame({ frameBuffer: new ArrayBuffer(3200) });
  assert.equal(s.sent[1].byteLength, 3200);
  s.message({
    data: JSON.stringify({ type: "caption", text: "我负责设计", final: false }),
  });
  assert.equal(t.updates.at(-1).voiceCaption, "我负责设计");
  assert.equal(t.answers.length, 0);
  t.voice.stop();
  await tick();
  await tick();
  assert.equal(t.answers[0].text, "完整的实时回答。");
  assert.equal(t.answers[0].round, 2);
  assert.equal(t.h.calls.length, 0); // Final live text avoids a second ASR/upload.
  t.voice.dispose();
});
test("cancelled recordings ignore late captions and never append an answer", async () => {
  const t = speech();
  await t.voice.start("practice", 1);
  const s = t.sockets[0];
  s.open();
  s.message({ data: JSON.stringify({ type: "ready" }) });
  t.voice.cancel();
  s.message({ data: JSON.stringify({ type: "caption", text: "过期文字" }) });
  assert.equal(t.answers.length, 0);
  assert.equal(t.updates.at(-1).voiceCaption, "");
  t.voice.dispose();
});
test("network failure keeps recording active and explains final recognition fallback", async () => {
  const t = speech();
  await t.voice.start("practice", 1);
  t.sockets[0].error();
  assert.match(t.updates.at(-1).voiceNotice, /录音仍在继续/);
  assert(t.voice.context);
  t.voice.cancel();
  t.voice.dispose();
});


test("practice closing requests and plays the separate authenticated speech endpoint", async()=>{
  const t=playback();await t.p.toggle("closing");
  assert.match(t.downloads[0].url,/\/question-practice\/sessions\/practice\/closing-audio\/content$/);
  assert.equal(t.updates.at(-1).playing,"closing");t.contexts[0].ended();assert.equal(t.updates.at(-1).playing,0);
});
