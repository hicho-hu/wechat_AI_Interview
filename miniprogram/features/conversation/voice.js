class VoiceGate {
  constructor(onSpeech, onEnd, options = {}) { this.onSpeech = onSpeech; this.onEnd = onEnd; this.options = options; this.reset(); }
  reset() { this.active = false; this.voiced = 0; this.onset = 0; this.quiet = 0; this.elapsed = 0; this.noise = 0.003; this.limited = false; this.resumePending = false; this.resumeMs = 0; }
  push(buffer) {
    const pcm = new DataView(buffer); const count = Math.floor(pcm.byteLength / 2); if (!count) return;
    let power = 0;
    for (let n = 0; n < count; n++) { const sample = pcm.getInt16(n * 2, true) / 32768; power += sample * sample; }
    const rms = Math.sqrt(power / count), ms = count / 16;
    const voiced = rms > Math.max(0.012, this.noise * 2.8);
    if (voiced) this.options.onVoice?.();
    this.elapsed += ms;
    if (!this.active) {
      if (!voiced) { this.noise = this.noise * 0.96 + Math.min(rms, 0.015) * 0.04; this.onset = 0; }
      else this.onset += ms;
      if (this.onset >= (this.options.onsetMs || 64)) { this.active = true; this.voiced = this.onset; this.onSpeech(); }
    } else if (voiced) {
      if (this.quiet > 0) { this.resumePending = true; this.resumeMs = 0; }
      if (this.resumePending) {
        this.resumeMs += ms;
        if (this.resumeMs >= 160) { this.resumePending = false; this.options.onResume?.(); }
      }
      this.voiced += ms; this.quiet = 0;
    }
    else { this.quiet += ms; this.resumeMs = 0; }
    if (this.active && this.voiced >= 280) {
      if (this.elapsed >= (this.options.maxMs || 170000) && !this.limited) {
        this.limited = true;
        if (this.options.onLimit) this.options.onLimit(); else this.flush();
      } else if (this.quiet >= (this.options.silenceMs || (this.options.onPause ? 400 : 850))) {
        if (this.options.onPause) this.options.onPause(this.quiet); else this.flush();
      }
    }
    if (this.options.onLevel) this.options.onLevel(Math.min(1, rms * 10));
  }
  flush() { if (!this.active || this.voiced < 280) return false; this.active = false; this.onEnd(); return true; }
}
function joinPcm(parts) {
  const result = new Uint8Array(parts.reduce((n, part) => n + part.byteLength, 0));
  let at = 0; for (const part of parts) { result.set(new Uint8Array(part), at); at += part.byteLength; }
  return result;
}
function wav(pcm) {
  if (pcm.byteLength % 2) throw new Error("录音帧格式无效");
  const bytes = new ArrayBuffer(44 + pcm.byteLength), v = new DataView(bytes);
  const text = (offset, value) => { for (let n = 0; n < value.length; n++) v.setUint8(offset + n, value.charCodeAt(n)); };
  text(0, "RIFF"); v.setUint32(4, 36 + pcm.byteLength, true); text(8, "WAVE"); text(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, pcm.byteLength, true); new Uint8Array(bytes, 44).set(pcm);
  return bytes;
}
function writeWav(path, pcm) {
  return new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({ filePath: path, data: wav(pcm), success: () => resolve(path), fail: () => reject(new Error("录音保存失败，请检查手机可用空间")) }));
}
module.exports = { VoiceGate, joinPcm, wav, writeWav };
