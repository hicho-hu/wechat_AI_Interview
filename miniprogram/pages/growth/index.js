const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const sharing = require("../../utils/sharing.js");
Page(sharePage({
  data: { growth: null, error: "" },
  async onShow() { if (!api.ensureLogin()) return; try { const growth = await api.request("/shares/growth"); this.setData({ growth, error: "" }); } catch (e) { this.setData({ error: e.message }); } },
  share() { sharing.create("ACHIEVEMENT"); },
  invite() { sharing.create("INVITE"); },
  start() { wx.navigateTo({ url: "/pages/setup/index" }); },
}));
