const api = require("../../utils/api.js"),
  { upload } = require("../../utils/upload.js"),
  { authorizeMedia } = require("../../utils/consent.js"),
  { LiveTranscription } = require("../conversation/transport.js"),
  { joinPcm, writeWav } = require("../conversation/voice.js");
const { deadline } = require("../conversation/async.js");

class PracticeVoice {
  constructor(update, append) {
    this.update = update;
    this.append = append;
    this.alive = true;
    this.epoch = 0;
    this.recorder = wx.getRecorderManager();
    this.onStart = () => {
      const c = this.context;
      if (!c || !this.valid(c)) return;
      clearTimeout(this.startTimer);
      if (c.started) return;
      c.started = true;
      this.started = Date.now();
      this.update({ recording: true, voiceBusy: false, recordSeconds: 0 });
      this.clock = setInterval(() => {
        if (this.valid(c)) this.update({ recordSeconds: Math.floor((Date.now() - this.started) / 1000) });
      }, 1000);
    };
    this.onFrame = (r) => {
      const c = this.context;
      if (!c || !this.valid(c) || c.discard || !r.frameBuffer?.byteLength) return;
      if (r.frameBuffer.byteLength % 2) { this.stop(); return; }
      c.bytes += r.frameBuffer.byteLength;
      c.segmentBytes += r.frameBuffer.byteLength;
      c.frames.push(r.frameBuffer);
      c.live?.push(r.frameBuffer);
    };
    this.onStop = (r) => {
      const c = this.context;
      this.remove(r.tempFilePath);
      if (c && this.valid(c) && !c.stopping && !c.discard && c.segmentBytes >= 55 * 32000) {
        c.segmentBytes = 0;
        try { this.startRecorder(); } catch (_) { this.onError(); }
        return;
      }
      clearTimeout(this.startTimer);
      clearInterval(this.clock);
      this.context = null;
      if (!c) return;
      if (c.suspended && !c.discard) {
        this.preserve(c).catch(() => {}).finally(() => c.resolve?.());
      } else if (!c.discard && this.valid(c)) {
        this.update({ recording: false });
        this.pending = c;
        void this.complete(c);
        c.resolve?.();
      } else { this.clear(c); c.resolve?.(); }
    };
    this.onError = () => {
      const c = this.context;
      clearTimeout(this.startTimer);
      clearInterval(this.clock);
      this.context = null;
      if (!c) return;
      c.live?.dispose();
      if (c.suspended) this.preserve(c).catch(() => {}).finally(() => c.resolve?.());
      else if (this.valid(c) && c.bytes > 0 && !c.discard) {
        this.update({ recording: false, voiceNotice: "录音被中断，正在保留并转写已采集的内容。" });
        this.pending = c;
        void this.complete(c);
        c.resolve?.();
      } else {
        if (this.valid(c)) this.update({ recording: false, voiceBusy: false, voiceError: "录音暂不可用，请检查麦克风权限后重试" });
        c.resolve?.();
      }
    };
    this.recorder.onStart(this.onStart);
    this.recorder.onStop(this.onStop);
    this.recorder.onError(this.onError);
    this.recorder.onFrameRecorded(this.onFrame);
  }
  sameOwner(c) { return api.session()?.user.uid === c.uid; }
  valid(c) { return this.alive && this.epoch === c.epoch && this.sameOwner(c); }
  key(c) { return "interviewer.answer.practice.voice." + c.uid + "." + c.sid + "." + c.round; }
  save(c) {
    if (!this.sameOwner(c) || !c.file || c.discard) return;
    wx.setStorageSync(this.key(c), { media: { path: c.file }, duration: c.duration, key: c.asrKey, assetId: c.assetId, ticket: c.ticket });
  }
  restore(sessionId, round) {
    if (this.context || this.pending || this.starting) return;
    const c = { sid: sessionId, round, uid: api.session()?.user.uid, epoch: this.epoch, frames: [], bytes: 0 };
    const stored = wx.getStorageSync(this.key(c));
    if (!stored?.media?.path) { this.update({ voiceRetryable: false }); return; }
    Object.assign(c, { file: stored.media.path, duration: stored.duration, asrKey: stored.key || api.nonce(), assetId: stored.assetId, ticket: stored.ticket, liveFinished: true });
    this.pending = c;
    this.update({ recording: false, voiceBusy: false, voiceRetryable: true, voiceNotice: "上次录音已保留，可继续转写。" });
  }
  async start(sessionId, round) {
    if (this.context || this.pending || this.starting) return;
    const epoch = this.epoch, uid = api.session()?.user.uid;
    this.starting = true;
    this.update({ voiceBusy: true, voiceError: "", voiceCaption: "", voiceNotice: "", voiceRetryable: false });
    try {
      await authorizeMedia("VOICE");
      if (!this.alive || this.epoch !== epoch || api.session()?.user.uid !== uid) return;
      const c = { sid: sessionId, round, uid, epoch, frames: [], bytes: 0, segmentBytes: 0, asrKey: api.nonce() };
      c.done = new Promise(resolve => { c.resolve = resolve; });
      this.context = c;
      c.live = new LiveTranscription(sessionId, String(round), (text) => {
        if (this.valid(c)) this.update({ voiceCaption: text, voiceNotice: "" });
      }, () => {
        if (this.valid(c)) this.update({ voiceNotice: "实时识别连接暂不可用，录音仍在继续，停止后自动补全文字。" });
      }, () => {}, null, {
        path: "/question-practice/sessions/" + encodeURIComponent(sessionId) + "/live-transcription",
        protocol: 1,
      });
      this.startTimer = setTimeout(() => {
        if (this.context === c && !c.started && this.valid(c)) {
          try { this.recorder.stop(); } catch (_) {}
          if (this.context === c) this.onError();
        }
      }, 6000);
      this.startRecorder();
    } catch (error) {
      clearTimeout(this.startTimer);
      if (this.context) { this.context.live?.dispose(); this.context.resolve?.(); this.context = null; }
      if (this.alive && this.epoch === epoch && api.session()?.user.uid === uid)
        this.update({ recording: false, voiceBusy: false, voiceError: error.message });
    } finally { this.starting = false; }
  }
  startRecorder() { this.recorder.start({ duration: 60000, sampleRate: 16000, numberOfChannels: 1, format: "PCM", frameSize: 2 }); }
  stop() {
    const c = this.context;
    if (!c || c.stopping) return;
    c.stopping = true;
    if (this.valid(c)) this.update({ voiceBusy: true });
    try { this.recorder.stop(); } catch (_) { this.onError(); }
  }
  preserve(c) {
    if (c.file) { this.save(c); return Promise.resolve(c.file); }
    if (!c.bytes || c.discard || !this.sameOwner(c)) return Promise.resolve(null);
    if (!c.saving) {
      const path = wx.env.USER_DATA_PATH + "/practice-" + c.asrKey + ".wav";
      c.saving = (async () => {
        await writeWav(path, joinPcm(c.frames));
        if (c.discard || !this.sameOwner(c)) { this.remove(path); return null; }
        c.file = path;
        c.duration = Math.round(c.bytes / 32);
        this.save(c);
        c.frames = [];
        return path;
      })().finally(() => { c.saving = null; });
    }
    return c.saving;
  }
  async complete(c) {
    if (c.processing || !this.valid(c)) return;
    c.processing = true;
    this.update({ voiceBusy: true, voiceError: "", voiceRetryable: false });
    let success = false;
    try {
      if (!c.liveFinished) {
        const result = await c.live?.finish();
        c.liveFinished = true;
        if (!this.valid(c)) return;
        if (result?.text?.trim()) { this.append(result.text, c.round); success = true; return; }
      }
      const path = await this.preserve(c);
      if (!this.valid(c)) return;
      if (!path) throw new Error("未录到有效声音，请检查麦克风后重新录音");
      if (!c.assetId) {
        const ticket = await upload(path, { filename: "answer.wav", content_type: "audio/wav", media_type: "PRACTICE_AUDIO", practice_session_id: c.sid, duration_ms: Math.max(1, c.duration) }, () => {}, {
          ticket: c.ticket,
          onTicket: ticket => { c.ticket = ticket; this.save(c); },
          isCurrent: () => this.valid(c) && !c.discard,
          onRequest: task => { c.uploadTask = task; },
        });
        if (!this.valid(c)) return;
        c.assetId = ticket.asset_id;
        this.save(c);
      }
      const result = await api.post("/question-practice/sessions/" + encodeURIComponent(c.sid) + "/transcriptions", { asset_id: c.assetId, round_no: c.round }, { key: c.asrKey, timeout: 180000 });
      if (this.valid(c)) { this.append(result.text, c.round); success = true; }
    } catch (error) {
      if (this.valid(c)) this.update({ voiceError: error.message, voiceNotice: c.file ? "录音已保留，请点击重试转写。" : "可检查录音后重试。" });
    } finally {
      c.live?.dispose(); c.live = null; c.processing = false; c.uploadTask = null;
      if (success || c.discard || !this.sameOwner(c) || (!c.file && !c.bytes)) this.clear(c);
      if (this.pending === c && (success || !this.valid(c) || (!c.file && !c.bytes))) this.pending = null;
      if (this.valid(c)) this.update({ voiceBusy: false, voiceRetryable: !success && !!(c.file || c.bytes) });
    }
  }
  retry() { if (this.pending && this.valid(this.pending)) return this.complete(this.pending); }
  remove(path) { if (path) wx.getFileSystemManager().unlink({ filePath: path, fail() {} }); }
  clear(c) {
    if (!c) return;
    this.remove(c.file);
    if (this.sameOwner(c)) wx.removeStorageSync(this.key(c));
    c.frames = []; c.file = null;
  }
  cancel() {
    this.epoch++;
    const c = this.context, pending = this.pending;
    if (pending) { pending.discard = true; pending.live?.dispose(); pending.uploadTask?.abort?.(); this.clear(pending); this.pending = null; }
    if (c) { c.discard = true; c.live?.dispose(); this.stop(); }
    clearTimeout(this.startTimer); clearInterval(this.clock);
    this.update({ recording: false, voiceBusy: false, voiceCaption: "", voiceNotice: "", voiceRetryable: false });
  }
  async suspend() {
    const c = this.context || this.pending;
    this.epoch++;
    clearTimeout(this.startTimer); clearInterval(this.clock);
    if (!c || c.discard) return;
    c.suspended = true; c.live?.dispose(); c.uploadTask?.abort?.();
    this.update({ recording: false, voiceBusy: false, voiceCaption: "" });
    if (this.context === c) {
      this.stop();
      await deadline(c.done, 4000, "录音停止超时").catch(() => this.preserve(c));
    } else {
      this.pending = null;
      await this.preserve(c);
    }
  }
  dispose() {
    this.alive = false;
    const cleanup = () => {
      this.recorder.offStart(this.onStart);
      this.recorder.offStop(this.onStop);
      this.recorder.offError(this.onError);
      this.recorder.offFrameRecorded(this.onFrame);
    };
    this.suspend().catch(() => {}).finally(cleanup);
  }
}
module.exports = { PracticeVoice };
