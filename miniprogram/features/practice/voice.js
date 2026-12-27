const api = require("../../utils/api.js"),
  { upload } = require("../../utils/upload.js"),
  { authorizeMedia } = require("../../utils/consent.js"),
  { LiveTranscription } = require("../conversation/transport.js"),
  { joinPcm, writeWav } = require("../conversation/voice.js");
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
      this.started = Date.now();
      this.update({ recording: true, voiceBusy: false, recordSeconds: 0 });
      this.clock = setInterval(() => {
        if (this.valid(c))
          this.update({
            recordSeconds: Math.floor((Date.now() - this.started) / 1000),
          });
      }, 1000);
    };
    this.onFrame = (r) => {
      const c = this.context;
      if (!c || !this.valid(c) || c.discard || !r.frameBuffer?.byteLength)
        return;
      c.bytes += r.frameBuffer.byteLength;
      if (c.bytes > 180 * 32000 || r.frameBuffer.byteLength % 2) {
        this.stop();
        return;
      }
      c.frames.push(r.frameBuffer);
      c.live?.push(r.frameBuffer);
    };
    this.onStop = (r) => {
      clearInterval(this.clock);
      const c = this.context;
      this.context = null;
      if (c && this.valid(c)) this.update({ recording: false });
      if (c && !c.discard && this.valid(c)) {
        this.pending = c;
        void this.complete(r, c);
      } else if (r.tempFilePath) this.remove(r.tempFilePath);
    };
    this.onError = () => {
      const c = this.context;
      clearInterval(this.clock);
      this.context = null;
      c?.live?.dispose();
      if (c && this.valid(c))
        this.update({
          recording: false,
          voiceBusy: false,
          voiceError: "录音暂不可用，请检查麦克风权限后重试",
        });
    };
    this.recorder.onStart(this.onStart);
    this.recorder.onStop(this.onStop);
    this.recorder.onError(this.onError);
    this.recorder.onFrameRecorded(this.onFrame);
  }
  valid(c) {
    return (
      this.alive && this.epoch === c.epoch && api.session()?.user.uid === c.uid
    );
  }
  async start(sessionId, round) {
    if (this.context || this.pending || this.starting) return;
    const epoch = this.epoch,
      uid = api.session()?.user.uid;
    this.starting = true;
    this.update({
      voiceBusy: true,
      voiceError: "",
      voiceCaption: "",
      voiceNotice: "",
    });
    try {
      await authorizeMedia("VOICE");
      if (
        !this.alive ||
        this.epoch !== epoch ||
        api.session()?.user.uid !== uid
      )
        return;
      const c = { sid: sessionId, round, uid, epoch, frames: [], bytes: 0 };
      this.context = c;
      c.live = new LiveTranscription(
        sessionId,
        String(round),
        (text) => {
          if (this.valid(c))
            this.update({
              voiceCaption: text.slice(0, 100000),
              voiceNotice: "",
            });
        },
        () => {
          if (this.valid(c))
            this.update({
              voiceNotice:
                "实时识别连接暂不可用，录音仍在继续，停止后自动补全文字。",
            });
        },
        () => {},
        null,
        {
          path:
            "/question-practice/sessions/" +
            encodeURIComponent(sessionId) +
            "/live-transcription",
          protocol: 1,
        },
      );
      this.recorder.start({
        duration: 180000,
        sampleRate: 16000,
        numberOfChannels: 1,
        format: "PCM",
        frameSize: 2,
      });
    } catch (error) {
      if (this.context) {
        this.context.live?.dispose();
        this.context = null;
      }
      if (this.alive && this.epoch === epoch && api.session()?.user.uid === uid)
        this.update({
          recording: false,
          voiceBusy: false,
          voiceError: error.message,
        });
    } finally {
      this.starting = false;
    }
  }
  stop() {
    if (this.context) this.recorder.stop();
  }
  async complete(file, c) {
    this.update({ voiceBusy: true });
    let fallback;
    try {
      const result = await c.live?.finish();
      if (!this.valid(c)) return;
      if (result?.text?.trim()) {
        this.append(result.text, c.round);
        return;
      }
      if (!c.bytes) throw new Error("未录到有效声音，请检查麦克风后重新录音");
      fallback = wx.env.USER_DATA_PATH + "/practice-" + api.nonce() + ".wav";
      await writeWav(fallback, joinPcm(c.frames));
      if (!this.valid(c)) return;
      await this.transcribe(
        { tempFilePath: fallback, duration: Math.round(c.bytes / 32) },
        c,
      );
    } catch (error) {
      if (this.valid(c)) this.update({ voiceError: error.message });
    } finally {
      c.live?.dispose();
      c.frames = [];
      if (file.tempFilePath) this.remove(file.tempFilePath);
      if (fallback) this.remove(fallback);
      if (this.pending === c) this.pending = null;
      if (this.valid(c)) this.update({ voiceBusy: false });
    }
  }
  async transcribe(file, c) {
    this.update({ voiceBusy: true });
    try {
      const ticket = await upload(
        file.tempFilePath,
        {
          filename: "answer.wav",
          content_type: "audio/wav",
          media_type: "PRACTICE_AUDIO",
          practice_session_id: c.sid,
          duration_ms: Math.max(1, Math.min(180000, Math.round(file.duration))),
        },
        () => {},
      );
      if (!this.valid(c)) return;
      const result = await api.post(
        "/question-practice/sessions/" +
          encodeURIComponent(c.sid) +
          "/transcriptions",
        { asset_id: ticket.asset_id, round_no: c.round },
        { key: api.nonce(), timeout: 30000 },
      );
      if (this.valid(c)) this.append(result.text, c.round);
    } catch (error) {
      if (this.valid(c)) this.update({ voiceError: error.message });
    } finally {
      this.remove(file.tempFilePath);
      if (this.valid(c)) this.update({ voiceBusy: false });
    }
  }
  remove(path) {
    if (path) wx.getFileSystemManager().unlink({ filePath: path, fail() {} });
  }
  cancel() {
    this.epoch++;
    const c = this.context,
      pending = this.pending;
    pending?.live?.dispose();
    if (c) {
      c.discard = true;
      c.live?.dispose();
      this.recorder.stop();
    }
    clearInterval(this.clock);
    this.update({
      recording: false,
      voiceBusy: false,
      voiceCaption: "",
      voiceNotice: "",
    });
  }
  dispose() {
    this.cancel();
    this.alive = false;
    this.recorder.offStart(this.onStart);
    this.recorder.offStop(this.onStop);
    this.recorder.offError(this.onError);
    this.recorder.offFrameRecorded(this.onFrame);
  }
}
module.exports = { PracticeVoice };
