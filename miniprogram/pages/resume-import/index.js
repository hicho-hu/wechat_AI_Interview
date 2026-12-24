const api = require("../../utils/api.js");
const config = require("../../config/index.js");
const { copyText } = require("../../utils/clipboard.js");
Page({
  data: { src: "", error: "", checking: false, ready: false, nativeDetail: "", copyHint: "", development: config.development },
  onShow() {
    this._closed = false;
    if (!api.ensureLogin()) return;
    const src = config.webBaseUrl + "/resume-upload?expected_uid=" + encodeURIComponent(api.session().user.uid);
    if (src === this.data.src) return;
    this.setData({ src });
    return this.checkWebsite();
  },
  onUnload() {
    this._closed = true;
    if (this._probe && typeof this._probe.abort === "function") this._probe.abort();
  },
  async checkWebsite() {
    if (this._checking) return;
    this._checking = true;
    this.setData({ checking: true, ready: false, error: "", nativeDetail: "" });
    try {
      const response = await new Promise((resolve, reject) => {
        this._probe = wx.request({
          url: config.webBaseUrl + "/resume-upload-capability.json",
          method: "GET", timeout: 8000, header: { Accept: "application/json" },
          success: resolve,
          fail: error => reject(Object.assign(new Error("上传网页暂时无法连接，请检查网络，或使用微信聊天文件上传。"), { nativeDetail: String(error.errMsg || "") })),
        });
      });
      if (this._closed) return;
      if (response.statusCode !== 200 || !response.data || response.data.capability !== "resume-upload-v1")
        throw new Error("上传网页尚未更新，请先使用微信聊天文件上传，或稍后重试。");
      this.setData({ ready: true });
    } catch (error) {
      if (!this._closed) this.setData({ error: error.message, nativeDetail: config.development ? String(error.nativeDetail || "").slice(0, 300) : "" });
    } finally {
      this._checking = false;
      this._probe = null;
      if (!this._closed) this.setData({ checking: false });
    }
  },
  loadFailed(event) {
    const detail = event && event.detail || {};
    const raw = String(detail.errMsg || detail.message || detail.errCode || "").slice(0, 300);
    this.setData({
      ready: false,
      error: "网页可以连接，但微信未能打开。可长按下方链接到浏览器上传，或使用微信聊天文件。",
      nativeDetail: config.development ? raw.replace(/expected_uid=[^&\s]+/g, "expected_uid=***") : "",
    });
  },
  retry() { return this.checkWebsite(); },
  back() { wx.navigateBack({ delta: 1 }); },
  async copyUrl() {
    if (!this.data.src) return;
    try { await copyText(this.data.src); this.setData({ copyHint: "" }); }
    catch (_) { this.setData({ copyHint: "自动复制暂不可用，请长按下方链接复制。" }); }
  },
});
