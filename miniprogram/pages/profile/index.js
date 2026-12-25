const sharing = require("../../utils/sharing.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const { membershipView } = require("../../utils/membership.js");
Page({
  data: {
    loggedIn: false,
    user: null,
    avatarUrl: "",
    initial: "你",
    isVip: false, vipExpiry: "", membershipLabel: "普通用户",
    error: "",
    expiry: "",
    balances: [],
    menus: [
      {
        icon: "file",
        name: "我的简历",
        page: "resumes",
        hint: "把问题练到经历里",
      },
      {
        icon: "crown",
        name: "训练权益",
        page: "membership",
        hint: "按需选择练习计划",
      },
      { icon: "receipt", name: "我的订单", page: "orders", hint: "" },
      { icon: "settings", name: "设置与隐私", page: "settings", hint: "" },
    ],
  },
  onShow() {
    ui.selectTab(this, 2);
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  async load() {
    const loggedIn = !!api.session();
    this.setData({ loggedIn, error: "" });
    if (!loggedIn) {
      this.setData({ user: null, avatarUrl: "", balances: [], ...membershipView(null) });
      return;
    }
    try {
      const user = await api.request("/users/me");
      const credits = user.interview_credits || {};
      this.setData({
        user,
        ...membershipView(user),
        avatarUrl: api.absoluteUrl(user.avatar_url),
        initial: user.nickname.slice(0, 1),
        expiry: ui.dateText(user.membership?.expires_at),
        balances: [
          { name: "文字面试", icon: "message", value: credits.TEXT || 0 },
          { name: "语音面试", icon: "mic", value: credits.VOICE || 0 },
          { name: "视频面试", icon: "video", value: credits.VIDEO || 0 },
        ],
      });
    } catch (e) {
      this.setData({ error: e.message });
    }
  },
  login() {
    wx.navigateTo({ url: "/pages/login/index" });
  },
  open(e) {
    if (e.currentTarget.dataset.page === "settings" || api.ensureLogin())
      wx.navigateTo({
        url: "/pages/" + e.currentTarget.dataset.page + "/index",
      });
  },
  async editNickname() {
    const result = await new Promise((resolve) =>
      wx.showModal({
        title: "修改昵称",
        editable: true,
        content: this.data.user.nickname,
        placeholderText: "输入新的昵称",
        confirmColor: "#42643c",
        success: resolve,
        fail: () => resolve({ confirm: false }),
      }),
    );
    if (!result.confirm || !result.content.trim()) return;
    if (result.content.trim().length > 80) {
      api.showError(new Error("昵称最多 80 个字"));
      return;
    }
    try {
      await api.request("/users/me", {
        method: "PATCH",
        data: { nickname: result.content.trim() },
      });
      await this.load();
    } catch (e) {
      api.showError(e);
    }
  },
  history() {
    wx.switchTab({ url: "/pages/history/index" });
  },
  shareFriend() { sharing.create("INVITE"); },
  growth() { if (api.ensureLogin()) wx.navigateTo({ url: "/pages/growth/index" }); },
});
