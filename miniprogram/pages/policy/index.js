const { sharePage } = require("../../utils/sharePage.js");
const { policies } = require("../../data/legal.js");
Page(sharePage({
  data: { policy: null, type: "privacy" },
  onLoad(options) {
    const type = policies[options.type] ? options.type : "privacy";
    this.setData({ type, policy: policies[type] });
    wx.setNavigationBarTitle({ title: policies[type].title });
  },
  contact() {
    wx.navigateTo({ url: "/pages/settings/index?feedback=privacy" });
  },
  openPrivacy() {
    if (typeof wx.openPrivacyContract === "function")
      wx.openPrivacyContract({
        fail: () =>
          wx.showToast({ title: "请在微信后台配置小程序隐私保护指引", icon: "none" }),
      });
    else wx.showToast({ title: "请更新微信后查看隐私保护指引", icon: "none" });
  },
}));
