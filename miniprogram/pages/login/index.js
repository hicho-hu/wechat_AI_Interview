const api = require("../../utils/api.js");
const consent = require("../../utils/consent.js");
const config = require("../../config/index.js");
Page({
  data: {
    accepted: false,
    loading: false,
    nickname: "",
    development: config.enableDevLogin,
    error: "",
    wechatUnavailable: false,
  },
  onLoad() {
    if (api.session()) wx.navigateBack();
  },
  input(e) {
    this.setData({ nickname: e.detail.value });
  },
  toggle() {
    this.setData({ accepted: !this.data.accepted });
  },
  policy(e) {
    wx.navigateTo({
      url: "/pages/policy/index?type=" + e.currentTarget.dataset.type,
    });
  },
  connection() {
    wx.navigateTo({ url: "/pages/settings/index" });
  },
  async login(e) {
    if (this.data.loading) return;
    if (!this.data.accepted) {
      api.showError(
        new Error("请先阅读并同意服务协议、隐私说明和 AI 处理说明"),
      );
      return;
    }
    this.setData({ loading: true, error: "" });
    let authenticated = false;
    try {
      const dev = e.currentTarget.dataset.dev === "true";
      if (dev && !config.enableDevLogin)
        throw new Error("当前环境不允许开发体验登录");
      let result;
      const nickname = this.data.nickname.trim() || "认真练习的你";
      if (dev) {
        let identity = wx.getStorageSync("interviewer.device");
        if (!identity) {
          identity = "wechat-mini-" + api.nonce();
          wx.setStorageSync("interviewer.device", identity);
        }
        result = await api.post(
          "/auth/dev-login",
          { identity, nickname },
          { auth: false },
        );
      } else {
        const credentials = await new Promise((resolve, reject) =>
          wx.login({
            success: resolve,
            fail: () => reject(new Error("微信登录失败，请重试")),
          }),
        );
        if (!credentials.code) throw new Error("未取得微信登录凭证");
        result = await api.post(
          "/auth/wechat-login",
          { code: credentials.code, nickname },
          { auth: false },
        );
      }
      api.saveSession(result);
      authenticated = true;
      await consent.grant(["PRIVACY", "TERMS", "AI_PROCESSING"]);
      wx.showToast({ title: "登录成功", icon: "success" });
      if (getCurrentPages().length > 1) wx.navigateBack();
      else wx.switchTab({ url: "/pages/home/index" });
    } catch (error) {
      if (authenticated) api.clearSession();
      const wechatUnavailable = error.code === "AUTH_WECHAT_NOT_CONFIGURED";
      this.setData({
        wechatUnavailable,
        error: wechatUnavailable
          ? this.data.development
            ? "当前后端尚未配置微信登录。开发调试请使用下方的“开发体验登录”，即可继续体验面试、简历和报告。"
            : "微信登录暂未配置完成，请稍后重试。"
          : error.message,
      });
    } finally {
      this.setData({ loading: false });
    }
  },
});
