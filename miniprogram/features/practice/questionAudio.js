const api = require("../../utils/api.js");

// Download through the authenticated API, then play a native temporary file.
// Each playback owns its callbacks and files; stale callbacks cannot stop a new one.
class PracticeQuestionAudio {
  constructor(sessionId, update) {
    this.sessionId = sessionId;
    this.update = update;
    this.epoch = 0;
  }
  current(c) {
    return this.context === c && api.session()?.user.uid === c.uid;
  }
  async toggle(round) {
    if (this.context?.round === round) {
      this.stop();
      return;
    }
    this.stop();
    const owner = api.session();
    if (!owner) return;
    const c = { round, uid: owner.user.uid, epoch: this.epoch, retry: 0 };
    this.context = c;
    await this.load(c);
  }
  async load(c) {
    if (!this.current(c)) return;
    this.update({ audioLoading: c.round, playing: 0, error: "" });
    try {
      const path = "/question-practice/sessions/" + encodeURIComponent(this.sessionId) +
        (c.round === "closing" ? "/closing-audio" : "/rounds/" + c.round + "/audio");
      const media = await api.post(path, {}, { timeout: 60000 });
      if (!this.current(c)) return;
      const expected = "/api/v1" + path + "/content";
      if (media.playback_url && media.playback_url !== expected)
        throw new Error("题目语音地址无效，请重试");
      const url = media.playback_url || media.download_url;
      if (!url) throw new Error("本题语音尚未准备好，请稍后重试");
      const file = await new Promise((resolve, reject) => {
        c.download = wx.downloadFile({
          url: api.absoluteUrl(url),
          timeout: 15000,
          // Tokens are only sent to our owner-checked API, never to OSS URLs.
          header: media.playback_url
            ? { Authorization: "Bearer " + api.session().token }
            : {},
          success: (r) => {
            if (r.statusCode === 200 && r.tempFilePath) resolve(r.tempFilePath);
            else {
              this.remove(r.tempFilePath);
              reject(
                new Error(
                  r.statusCode === 401
                    ? "登录已失效，请重新登录后播放"
                    : "题目语音下载失败，请点击重试",
                ),
              );
            }
          },
          fail: (r) =>
            reject(
              new Error(
                /domain|域名/i.test(r.errMsg || "")
                  ? "语音下载域名未配置，请更新服务与小程序后重试"
                  : "语音下载失败，请检查网络后重试",
              ),
            ),
        });
      });
      if (!this.current(c)) {
        this.remove(file);
        return;
      }
      c.file = file;
      if (wx.setInnerAudioOption)
        wx.setInnerAudioOption({
          obeyMuteSwitch: false,
          speakerOn: true,
          mixWithOther: true,
          fail() {},
        });
      const audio = wx.createInnerAudioContext();
      c.audio = audio;
      const active = () => this.current(c) && c.audio === audio;
      audio.obeyMuteSwitch = false;
      audio.onPlay(() => {
        if (active()) {
          clearTimeout(c.timer);
          this.update({ audioLoading: 0, playing: c.round });
          clearInterval(c.watch);
          c.lastTime = 0; c.lastAdvance = Date.now();
          c.watch = setInterval(() => {
            if (!active()) return;
            const current = audio.currentTime, duration = audio.duration;
            if (Number.isFinite(current) && current > c.lastTime + 0.01) { c.lastTime = current; c.lastAdvance = Date.now(); }
            if (duration > 0 && Number.isFinite(current) && current >= duration - 0.03) this.stop();
            else if (Date.now() - c.lastAdvance > 10000) this.failed(c);
          }, 250);
        }
      });
      audio.onEnded(() => {
        if (active()) this.stop();
      });
      audio.onError(() => {
        if (active()) this.failed(c);
      });
      c.timer = setTimeout(() => {
        if (active()) this.failed(c);
      }, 10000);
      audio.src = file;
      audio.play();
    } catch (error) {
      if (this.current(c)) {
        this.stop();
        this.update({ error: error.message });
      }
    }
  }
  failed(c) {
    this.release(c);
    if (c.retry++ < 1 && this.current(c)) void this.load(c);
    else if (this.current(c)) {
      this.stop();
      this.update({ error: (c.round === "closing" ? "结束语" : "题目") + "音频播放失败，请检查设备音量后重试" });
    }
  }
  remove(file) {
    if (file) wx.getFileSystemManager().unlink({ filePath: file, fail() {} });
  }
  release(c) {
    clearTimeout(c.timer); clearInterval(c.watch);
    const audio = c.audio;
    c.audio = null;
    if (audio) {
      try {
        audio.stop();
      } catch (_) {}
      try {
        audio.destroy();
      } catch (_) {}
    }
    this.remove(c.file);
    c.file = null;
  }
  stop() {
    this.epoch++;
    const c = this.context;
    this.context = null;
    if (c) {
      c.download?.abort?.();
      this.release(c);
    }
    this.update({ playing: 0, audioLoading: 0 });
  }
  destroy() {
    this.stop();
  }
}
module.exports = { PracticeQuestionAudio };
