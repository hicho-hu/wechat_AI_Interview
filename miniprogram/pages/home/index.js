const sharing = require("../../utils/sharing.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const { membershipView } = require("../../utils/membership.js");
Page({
  data: {
    loggedIn: false,
    nickname: "",
    avatarUrl: "",
    initial: "你",
    isVip: false,
    vipExpiry: "",
    membershipLabel: "普通用户",
    total: 0,
    completed: 0,
    credits: 0,
    recent: [],
    loading: false,
    error: "",
  },
  onShow() {
    ui.selectTab(this, 0);
    this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  async load() {
    const current = api.session();
    this.setData({ loggedIn: !!current });
    if (!current) {
      this.setData({
        ...membershipView(null),
        avatarUrl: "",
        initial: "你",
        nickname: "",
        total: 0,
        completed: 0,
        credits: 0,
        recent: [],
        error: "",
        loading: false,
      });
      return;
    }
    this.setData({ loading: true, error: "" });
    try {
      const [user, history] = await Promise.all([
        api.request("/users/me"),
        api.request("/interviews?page_size=100"),
      ]);
      this.setData({
        nickname: user.nickname,
        ...membershipView(user),
        avatarUrl: api.absoluteUrl(user.avatar_url),
        initial: (user.nickname || "你").slice(0, 1),
        total: history.total,
        completed: history.items.filter((i) => i.status === "COMPLETED").length,
        credits: user.remaining_interviews,
        recent: history.items.slice(0, 3).map(ui.interviewView),
      });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ loading: false });
    }
  },
  start(e) {
    if (api.ensureLogin())
      wx.navigateTo({
        url:
          "/pages/setup/index?mode=" +
          (e.currentTarget.dataset.mode || "VOICE"),
      });
  },
  history() {
    wx.switchTab({ url: "/pages/history/index" });
  },
  detail(e) {
    ui.openInterview(this.data.recent[e.currentTarget.dataset.index]);
  },
  login() {
    wx.navigateTo({ url: "/pages/login/index" });
  },
  resumes() {
    if (api.ensureLogin()) wx.navigateTo({ url: "/pages/resumes/index" });
  },
  onShareAppMessage() {
    return {
      title: "面试之前，先认真练一次。天天AI面试",
      path: "/pages/home/index",
    };
  },
  invite() {
    sharing.create("INVITE");
  },
  membership() {
    if (api.ensureLogin()) wx.navigateTo({ url: "/pages/membership/index" });
  },
  copyWeb() {
    require("../../utils/webEntry.js").copyWeb();
  },
  web() {
    require("../../utils/webEntry.js").openWeb();
  },
  library() {
    if (api.ensureLogin()) wx.switchTab({ url: "/pages/library/index" });
  },
});
