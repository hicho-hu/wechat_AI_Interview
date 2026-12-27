const api = require("../../utils/api.js"),
  { upload } = require("../../utils/upload.js"),
  { authorizeMedia } = require("../../utils/consent.js");
class PracticeVoice {
  constructor(update, append) {
    this.update = update;
    this.append = append;
    this.alive = true;
    this.epoch = 0;
    this.recorder = wx.getRecorderManager();
    this.onStart = () => {
      if (this.context && this.alive) {
        this.started = Date.now();
        this.update({ recording: true, voiceBusy: false, recordSeconds: 0 });
        this.clock = setInterval(
          () =>
            this.update({
              recordSeconds: Math.floor((Date.now() - this.started) / 1000),
            }),
          1000,
        );
      }
    };
    this.onStop = (r) => {
      clearInterval(this.clock);
      this.update({ recording: false });
      const context = this.context;
      this.context = null;
      if (context && r.tempFilePath && !context.discard)
        this.transcribe(r, context);
      else if (r.tempFilePath) this.remove(r.tempFilePath);
    };
    this.onError = () => {
      clearInterval(this.clock);
      this.context = null;
      this.update({
        recording: false,
        voiceBusy: false,
        voiceError: "录音暂不可用，请检查麦克风权限后重试",
      });
    };
    this.recorder.onStart(this.onStart);
    this.recorder.onStop(this.onStop);
    this.recorder.onError(this.onError);
  }
  valid(c) {
    return (
      this.alive && this.epoch === c.epoch && api.session()?.user.uid === c.uid
    );
  }
  async start(sessionId, round) {
    if (this.context) return;
    this.update({ voiceBusy: true, voiceError: "" });
    const epoch = this.epoch;
    try {
      await authorizeMedia("VOICE");
      if (!this.alive || this.epoch !== epoch) return;
      this.context = {
        sid: sessionId,
        round,
        uid: api.session()?.user.uid,
        epoch,
      };
      this.recorder.start({
        duration: 180000,
        sampleRate: 16000,
        numberOfChannels: 1,
        format: "mp3",
        encodeBitRate: 48000,
      });
    } catch (error) {
      this.update({ voiceBusy: false, voiceError: error.message });
    }
  }
  stop() {
    if (this.context) this.recorder.stop();
  }
  async transcribe(file, c) {
    this.update({ voiceBusy: true });
    try {
      const ticket = await upload(
        file.tempFilePath,
        {
          filename: "answer.mp3",
          content_type: "audio/mpeg",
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
    wx.getFileSystemManager().unlink({ filePath: path, fail() {} });
  }
  cancel() {
    this.epoch++;
    if (this.context) {
      this.context.discard = true;
      this.recorder.stop();
    }
    clearInterval(this.clock);
    this.update({ recording: false, voiceBusy: false });
  }
  dispose() {
    this.cancel();
    this.alive = false;
    this.recorder.offStart(this.onStart);
    this.recorder.offStop(this.onStop);
    this.recorder.offError(this.onError);
  }
}
module.exports = { PracticeVoice };
