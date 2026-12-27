const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const { membershipView } = require("../../utils/membership.js");
Page(
  sharePage({
    data: {
      loggedIn: false,
      user: null,
      avatarUrl: "",
      initial: "你",
      isVip: false,
      vipExpiry: "",
      membershipLabel: "普通用户",
      error: "",
      expiry: "",
      balances: [],
      menus: [
        {
          icon: "crown",
          name: "训练权益",
          page: "membership",
          hint: "按需选择练习计划",
        },
        {
          icon: "file",
          name: "我的简历",
          page: "resumes",
          hint: "把问题练到经历里",
        },
        {
          icon: "user",
          name: "个人资料与账号",
          page: "account",
          hint: "编辑头像、昵称与绑定手机号",
        },
        { icon: "receipt", name: "我的订单", page: "orders", hint: "" },
        {
          icon: "spark",
          name: "邀请好友",
          page: "invitations",
          hint: "好友注册送3次，邀请奖励按活动规则到账",
        },
        {
          icon: "home",
          name: "前往完整版",
          page: "web",
          hint: "打开 ai-ms.me，账号与权益互通",
        },
        { icon: "settings", name: "设置与隐私", page: "settings", hint: "" },
      ],
    },
    onShow() {
      ui.selectTab(this, 3);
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
        this.setData({
          user: null,
          avatarUrl: "",
          balances: [],
          ...membershipView(null),
        });
        return;
      }
      try {
        const user = await api.request("/users/me");
        api.updateUser(user);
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
      if (
        ["web", "settings"].includes(e.currentTarget.dataset.page) ||
        api.ensureLogin()
      )
        wx.navigateTo({
          url: "/pages/" + e.currentTarget.dataset.page + "/index",
        });
    },
    editProfile() {
      if (api.ensureLogin()) wx.navigateTo({ url: "/pages/account/index" });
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
  }),
);
