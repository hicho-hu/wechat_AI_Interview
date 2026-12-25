const api = require("../../utils/api.js");
class PcmPlayer {
  constructor(onEnded, onError, onStarted = () => {}) {
    this.onStarted = onStarted;
    this.onEnded = onEnded; this.onError = onError; this.nodes = new Set(); this.epoch = 0;
    this.audio = wx.createInnerAudioContext(); this.audio.obeyMuteSwitch = false;
    this.audio.onEnded(() => { if (this.mode === "url") this.complete(); });
    this.audio.onError(() => { if (this.mode === "url") this.fail("语音播放中断，已保留文字问题"); });
    if (this.audio.onStop) this.audio.onStop(() => { if (this.mode === "url") this.fail("语音通道被中断，正在恢复"); });
    if (this.audio.onCanplay) this.audio.onCanplay(() => { if (this.mode === "url") this.audio.play(); });
    if (this.audio.onPlay) this.audio.onPlay(() => { if (this.mode === "url" && !this.started) { this.started = true; this.onStarted(); } });
  }
  async prepare() {
    if (!this.context && typeof wx.createWebAudioContext === "function") {
      try { this.context = wx.createWebAudioContext(); } catch (_) { this.context = null; }
    }
    if (this.context?.resume) { try { await this.context.resume(); } catch (_) { this.context = null; } }
  }
  resume() {
    if (!this.context?.resume) return;
    const epoch = this.epoch;
    try { const value = this.context.resume(); if (value?.catch) value.catch(() => { if (epoch === this.epoch) this.fail("实时语音通道暂不可用，正在切换播放方式"); }); }
    catch (_) { this.fail("实时语音通道暂不可用，正在切换播放方式"); }
  }
  begin() {
    this.stop(); this.mode = "pcm"; this.ended = false; this.done = false; this.endAt = 0; this.fallbackFrames = false; this.started = false;
    this.lastClock = 0; this.lastAdvance = Date.now(); this.startedAt = Date.now(); this.resume();
  }
  watch() { if (!this.watchTimer) this.watchTimer = setInterval(() => this.tick(), 150); }
  tick() {
    if (!this.mode || this.done) return;
    const now = Date.now(), clock = this.mode === "pcm" ? this.context?.currentTime : this.audio.currentTime;
    if (Number.isFinite(clock) && clock > this.lastClock + 0.01) { this.lastClock = clock; this.lastAdvance = now; }
    if (this.mode === "pcm") {
      if (this.ended && Number.isFinite(clock) && clock >= this.endAt + 0.08) { this.complete(); return; }
      if (this.nodes.size && now - this.lastAdvance > 2200) this.fail("语音通道切换超时，正在恢复播放");
    } else {
      const duration = this.audio.duration;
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
    const when = Math.max(this.context.currentTime + (first ? 0.12 : 0.005), this.endAt || 0);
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
  play(url) {
    this.stop(); this.mode = "url"; this.done = false; this.started = false; this.lastClock = 0; this.lastAdvance = Date.now(); this.startedAt = Date.now();
    this.audio.src = api.absoluteUrl(url); this.audio.play(); this.watch();
  }
  stop() {
    this.epoch++; this.ended = false; this.mode = ""; this.done = true; clearTimeout(this.startedTimer); clearInterval(this.watchTimer); this.watchTimer = null; this.audio.stop();
    for (const source of this.nodes) { try { source.stop(); source.disconnect(); } catch (_) {} }
    this.nodes.clear(); this.fallbackFrames = false;
  }
  dispose() { this.stop(); this.audio.destroy(); if (this.context?.close) { const result = this.context.close(); if (result?.catch) result.catch(() => {}); } }
}
module.exports = { PcmPlayer };
