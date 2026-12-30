const api = require("../../utils/api.js");
const { deadline } = require("./async.js");
class PcmPlayer {
  constructor(onEnded, onError, onStarted = () => {}) {
    this.onStarted = onStarted;
    this.onEnded = onEnded; this.onError = onError; this.nodes = new Set(); this.epoch = 0;
    this.audio = null;
  }
  async prepare() {
    if (!this.context && typeof wx.createWebAudioContext === "function") {
      try { this.context = wx.createWebAudioContext(); } catch (_) { this.context = null; }
    }
    const context = this.context;
    if (context?.resume) {
      try { await deadline(context.resume(), 1000, "实时音频恢复超时"); }
      catch (_) {
        if (this.context === context) this.context = null;
        try { const closing = context.close?.(); closing?.catch?.(() => {}); } catch (_) {}
      }
    }
  }
  resume() {
    if (!this.context?.resume) return;
    const epoch = this.epoch;
    try { const value = this.context.resume(); if (value?.catch) value.catch(() => { if (epoch === this.epoch) this.fail("实时语音通道暂不可用，正在切换播放方式"); }); }
    catch (_) { this.fail("实时语音通道暂不可用，正在切换播放方式"); }
  }
  begin() {
    this.stop(); this.mode = "pcm"; this.ended = false; this.done = false; this.endAt = 0; this.fallbackFrames = false; this.started = false;
    this.lastClock = 0; this.lastAdvance = Date.now(); this.startedAt = Date.now(); this.lastAppendAt = Date.now(); this.resume(); this.watch();
  }
  watch() { if (!this.watchTimer) this.watchTimer = setInterval(() => this.tick(), 150); }
  tick() {
    if (!this.mode || this.done) return;
    const now = Date.now(), clock = this.mode === "pcm" ? this.context?.currentTime : this.audio?.currentTime;
    if (Number.isFinite(clock) && clock > this.lastClock + 0.01) { this.lastClock = clock; this.lastAdvance = now; }
    if (this.mode === "pcm") {
      if (this.ended && Number.isFinite(clock) && clock >= this.endAt + 0.08) { this.complete(); return; }
      if (!this.ended && !this.nodes.size && now - this.lastAppendAt > 3500) { this.fail("语音分片暂时中断，正在恢复完整播报"); return; }
      if (this.nodes.size && now - this.lastAdvance > 2200) this.fail("语音通道切换超时，正在恢复播放");
    } else {
      const duration = this.audio?.duration;
      if (duration > 0 && Number.isFinite(clock) && clock >= duration - 0.03) { this.complete(); return; }
      if (now - this.lastAdvance > 10000 || now - this.startedAt > 150000) this.fail("语音加载较慢，可阅读问题后直接作答");
    }
  }
  append(base64, sampleRate) {
    if (sampleRate !== 24000) throw new Error("语音分片采样率无效");
    if (this.mode !== "pcm") this.begin();
    const bytes = wx.base64ToArrayBuffer(base64);
    if (!bytes.byteLength || bytes.byteLength % 2 || bytes.byteLength > 1024 * 1024) throw new Error("语音分片格式无效");
    if (!this.context) { this.fallbackFrames = true; return; }
    const buffer = this.context.createBuffer(1, bytes.byteLength / 2, sampleRate), target = buffer.getChannelData(0), input = new DataView(bytes);
    for (let i = 0; i < target.length; i++) target[i] = input.getInt16(i * 2, true) / 32768;
    const source = this.context.createBufferSource(); source.buffer = buffer; source.connect(this.context.destination);
    const first = !this.endAt;
    const starved = !first && this.endAt < this.context.currentTime + 0.01;
    const when = Math.max(this.context.currentTime + (first ? 0.24 : starved ? 0.12 : 0.005), this.endAt || 0);
    this.lastAppendAt = Date.now();
    this.endAt = when + target.length / sampleRate; this.nodes.add(source);
    const epoch = this.epoch;
    source.onended = () => { this.nodes.delete(source); try { source.disconnect(); } catch (_) {} if (epoch === this.epoch && this.ended && !this.nodes.size) this.complete(); };
    source.start(when); this.watch();
    if (first) this.startedTimer = setTimeout(() => { if (epoch === this.epoch && this.mode === "pcm" && !this.started) { this.started = true; this.onStarted(); } }, Math.max(0, (when - this.context.currentTime) * 1000));
  }
  finish() {
    this.ended = true;
    if (!this.context && this.fallbackFrames) { this.fail("将使用完整题目语音继续播放"); return false; }
    if (!this.nodes.size) this.complete();
    return true;
  }
  complete() { if (this.done) return; this.done = true; this.mode = ""; clearInterval(this.watchTimer); this.watchTimer = null; this.onEnded(); }
  fail(message) { if (!this.mode || this.done) return; this.lastFailure = this.mode; this.stop(); this.onError(new Error(message)); }
  play(url, local = false) {
    this.stop(); this.mode = "url"; this.done = false; this.started = false; this.lastClock = 0; this.lastAdvance = Date.now(); this.startedAt = Date.now();
    // Native stop/error callbacks can arrive after another question starts.
    // Give each URL an independent context and guard every callback by epoch.
    const epoch = this.epoch;
    try {
      const audio = wx.createInnerAudioContext(); this.audio = audio;
      const current = () => this.audio === audio && this.epoch === epoch && this.mode === "url" && !this.done;
      audio.obeyMuteSwitch = false;
      audio.onEnded(() => { if (current()) this.complete(); });
      audio.onError(() => { if (current()) this.fail("题目语音播放失败，您可阅读问题后继续作答"); });
      if (audio.onStop) audio.onStop(() => { if (current()) this.fail("语音通道被中断，正在恢复收音"); });
      if (audio.onPlay) audio.onPlay(() => { if (current() && !this.started) { this.started = true; this.onStarted(); } });
      audio.src = local ? url : api.absoluteUrl(url); audio.play(); this.watch();
    } catch (_) { this.fail("题目语音暂不可用，您可阅读问题后继续作答"); }
  }
  stop() {
    this.epoch++; this.ended = false; this.mode = ""; this.done = true; clearTimeout(this.startedTimer); clearInterval(this.watchTimer); this.watchTimer = null;
    const audio = this.audio; this.audio = null;
    if (audio) { try { audio.stop(); } catch (_) {} try { audio.destroy(); } catch (_) {} }
    for (const source of this.nodes) { try { source.stop(); source.disconnect(); } catch (_) {} }
    this.nodes.clear(); this.fallbackFrames = false;
  }
  dispose() { this.stop(); if (this.context?.close) { const result = this.context.close(); if (result?.catch) result.catch(() => {}); } }
}
module.exports = { PcmPlayer };
