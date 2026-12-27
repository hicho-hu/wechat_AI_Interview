const { sharePage } = require("../../utils/sharePage.js");
const { copyText } = require("../../utils/clipboard.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const config = require("../../config/index.js");
const { grant } = require("../../utils/consent.js");
Page(sharePage({
  data: {
    development: config.development,
    baseUrl: api.baseUrl(),
    error: "",
    busy: false,
    consents: [],
    loggedIn: false,
    feedbackCategory: "OTHER",
    feedback: "",
    version: "",
    consentNames: {
      PRIVACY: "隐私政策",
      TERMS: "用户协议",
      AI_PROCESSING: "AI 分析处理",
      MICROPHONE: "录音分析",
      CAMERA: "录像分析",
    },
  },
  onLoad(options) {
    if (options && options.feedback === "privacy")
      this.setData({ feedbackCategory: "PRIVACY" });
  },
  onShow() {
    const loggedIn = !!api.session();
    this.setData({ loggedIn });
    if (loggedIn) this.load();
    else this.setData({ consents: [], error: "" });
  },
  async load() {
    try {
      const data = await api.request("/users/me/consents");
      this.setData({
        version: data.policy_version,
        consents: data.items.filter(
          (i) => !i.revoked_at && i.policy_version === data.policy_version,
        ),
        error: "",
      });
    } catch (e) {
      this.setData({ error: e.message });
    }
  },
  inputUrl(e) {
    this.setData({ baseUrl: e.detail.value });
  },
  async saveUrl() {
    if (!config.development) return;
    const value = this.data.baseUrl.trim().replace(/\/$/, "");
    if (!/^https?:\/\/[a-zA-Z0-9.\-]+(?::\d{1,5})?$/.test(value)) {
      api.showError(new Error("请输入完整服务地址，例如 http://192.168.1.10:8000"));
      return;
    }
    if (value === api.baseUrl()) {
      wx.showToast({ title: "地址未变更", icon: "none" });
      return;
    }
    if (
      !(await ui.confirm(
        "切换开发服务地址？",
        "当前设备将退出登录，并清理本地回答草稿。服务端记录不受影响。",
        "切换服务",
      ))
    )
      return;
    api.clearSession();
    wx.setStorageSync("interviewer.apiBaseUrl", value);
    wx.switchTab({ url: "/pages/profile/index" });
  },
  permission() {
    wx.openSetting({});
  },
  policy(e) {
    wx.navigateTo({
      url: "/pages/policy/index?type=" + e.currentTarget.dataset.type,
    });
  },
  async revoke(e) {
    if (this.data.busy) return;
    const kind = e.currentTarget.dataset.kind;
    if (
      !(await ui.confirm(
        "撤销这项授权？",
        "撤销后对应的分析或录制功能将暂停使用。已有数据可通过删除练习或申请删除全部数据清理。",
        "撤销授权",
      ))
    )
      return;
    this.setData({ busy: true });
    try {
      await api.request("/users/me/consents/" + kind, { method: "DELETE" });
      await this.load();
    } catch (error) {
      api.showError(error);
    } finally {
      this.setData({ busy: false });
    }
  },
  async authorize() {
    if (this.data.busy) return;
    if (
      !(await ui.confirm(
        "同意基本服务授权？",
        "请先阅读本页提供的用户协议、隐私政策与 AI 处理说明。确认后，将同意当前版本的三项基本授权，以继续岗位与面试分析。",
        "同意并继续",
      ))
    )
      return;
    this.setData({ busy: true });
    try {
      await grant(["PRIVACY", "TERMS", "AI_PROCESSING"]);
      await this.load();
    } catch (e) {
      api.showError(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  inputFeedback(e) {
    this.setData({ feedback: e.detail.value });
  },
  async sendFeedback() {
    if (this.data.busy || !this.data.feedback.trim()) return;
    this.setData({ busy: true });
    try {
      const payload = {
        category: this.data.feedbackCategory,
        content: this.data.feedback.trim(),
        page_path: "/miniprogram/pages/settings/index",
      };
      const fingerprint = JSON.stringify(payload);
      if (!this.feedbackAttempt || this.feedbackAttempt.fingerprint !== fingerprint)
        this.feedbackAttempt = { fingerprint, key: "wx-feedback-" + api.nonce() };
      await api.post("/feedback", payload, {
        auth: !!api.session(),
        key: this.feedbackAttempt.key,
      });
      this.feedbackAttempt = null;
      this.setData({ feedback: "" });
      wx.showToast({ title: "反馈已提交", icon: "success" });
    } catch (e) {
      api.showError(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  async exportData() {
    let text = "";
    try {
      const result = await api.request("/users/me/data");
      text = JSON.stringify(result, null, 2);
      await copyText(text);
      this.setData({ copyFallback: "", copyHint: "" });
    } catch (error) {
      if (text) this.setData({ copyFallback: text, copyHint: "复制暂不可用，请长按下方文本复制。" });
      else api.showError(error);
    }
  },
  async erase() {
    if (
      this.data.busy ||
      !(await ui.confirm(
        "申请删除全部个人数据？",
        "系统将异步删除账号的个人数据，包括简历、面试、报告和媒体。此操作无法撤销。申请受理后将退出登录。",
        "申请删除",
      ))
    )
      return;
    this.setData({ busy: true });
    try {
      await api.request("/users/me/data", { method: "DELETE" });
      api.clearSession();
      wx.showModal({
        title: "删除申请已受理",
        content: "后端将在后台执行数据清理。当前设备已退出登录。",
        showCancel: false,
        success: () => wx.switchTab({ url: "/pages/profile/index" }),
      });
    } catch (e) {
      api.showError(e);
    } finally {
      this.setData({ busy: false });
    }
  },
  async logout() {
    if (
      this.data.busy ||
      !(await ui.confirm(
        "退出当前账号？",
        "本地回答草稿将清理，服务端练习记录会保留。",
        "退出登录",
      ))
    )
      return;
    this.setData({ busy: true });
    try {
      await api.post("/auth/logout");
    } catch (_) {
      /* Local sign-out remains available when offline. */
    } finally {
      api.clearSession();
      this.setData({ busy: false });
      wx.switchTab({ url: "/pages/profile/index" });
    }
  },
}));
