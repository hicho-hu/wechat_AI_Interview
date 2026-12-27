const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
Page(sharePage({
  data: {
    loggedIn: false,
    items: [],
    total: 0,
    page: 0,
    loading: false,
    error: "",
    filter: "",
    filters: [
      { value: "", label: "全部练习" },
      { value: "COMPLETED", label: "已完成" },
      { value: "PAUSED", label: "已暂停" },
      { value: "IN_PROGRESS", label: "进行中" },
    ],
    hasMore: false,
  },
  onShow() {
    ui.selectTab(this, 2);
    this.load(true);
  },
  async onPullDownRefresh() {
    await this.load(true);
    wx.stopPullDownRefresh();
  },
  onReachBottom() {
    if (this.data.hasMore) this.load(false);
  },
  async load(reset = true) {
    const loggedIn = !!api.session();
    this.setData({ loggedIn });
    if (!loggedIn) {
      this.setData({ items: [], total: 0, page: 0, error: "" });
      return;
    }
    if (this.data.loading) return;
    const page = reset ? 1 : this.data.page + 1;
    this.setData({ loading: true, error: "" });
    try {
      const data = await api.request(
        "/interviews?page=" +
          page +
          "&page_size=20" +
          (this.data.filter ? "&status=" + this.data.filter : ""),
      );
      const items = (reset ? [] : this.data.items).concat(
        data.items.map(ui.interviewView),
      );
      this.setData({
        items,
        total: data.total,
        page,
        hasMore: items.length < data.total,
      });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ loading: false });
    }
  },
  refresh() {
    this.load(true);
  },
  select(e) {
    if (this.data.loading) return;
    this.setData({ filter: e.currentTarget.dataset.value });
    this.load(true);
  },
  open(e) {
    ui.openInterview(this.data.items[e.currentTarget.dataset.index]);
  },
  async remove(e) {
    const item = this.data.items[e.currentTarget.dataset.index];
    if (
      !(await ui.confirm(
        "删除这次练习？",
        "该练习的报告、回答和媒体将不可再访问。此操作无法撤销。",
        "删除练习",
      ))
    )
      return;
    try {
      await api.request("/interviews/" + item.id, { method: "DELETE" });
      await this.load(true);
    } catch (error) {
      api.showError(error);
    }
  },
  login() {
    wx.navigateTo({ url: "/pages/login/index" });
  },
  start() {
    if (api.ensureLogin()) wx.navigateTo({ url: "/pages/setup/index" });
  },
}));
