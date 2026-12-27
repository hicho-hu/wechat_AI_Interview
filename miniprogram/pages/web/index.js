const { sharePage } = require("../../utils/sharePage.js");
const { WEB_URL } = require("../../utils/webEntry.js"),
  { copyText } = require("../../utils/clipboard.js");
Page(sharePage({
  data: { url: WEB_URL, failed: false, error: "", copyHint: "" },
  onLoad(options = {}) {
    this.alive = true;
    this.setData({
      url: WEB_URL,
      ...(options.copy === "1"
        ? {
            failed: true,
            error: "复制网址后，可在手机或电脑浏览器中访问。",
            copyHint: "请长按下方网址复制。",
          }
        : {}),
    });
  },
  onUnload() {
    this.alive = false;
  },
  failed() {
    this.setData({
      failed: true,
      error: "暂时无法打开Web页面。你可以重试，或复制网址后在浏览器中访问。",
    });
  },
  retry() {
    this.setData({ failed: false, error: "" });
  },
  async copy() {
    try {
      await copyText(WEB_URL);
      if (this.alive) {
        this.setData({ copyHint: "网址已复制，可在浏览器中打开。" });
        wx.showToast({ title: "网址已复制", icon: "success" });
      }
    } catch (_) {
      if (this.alive)
        this.setData({ copyHint: "暂时无法自动复制，请长按下方网址复制。" });
    }
  },
  home() {
    wx.switchTab({ url: "/pages/home/index" });
  },
}));
