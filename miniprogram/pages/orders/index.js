const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const payments = require("../../utils/payments.js");
const ui = require("../../utils/ui.js");
const config = require("../../config/index.js");
Page(sharePage({
  data: {
    items: [],
    loading: true,
    error: "",
    busy: false,
    page: 0,
    hasMore: false,
    development: config.development,
    mockEnabled: false,
    wechatEnabled: false,
    wechatTest: false,
  },
  onShow() {
    if (api.ensureLogin()) this.load();
  },
  async onPullDownRefresh() {
    await this.load();
    wx.stopPullDownRefresh();
  },
  onReachBottom() {
    if (this.data.hasMore) this.load(false);
  },
  async load(reset = true) {
    if (this._loading) return;
    this._loading = true;
    try {
      const page = reset ? 1 : this.data.page + 1;
      const [data, products] = await Promise.all([
        api.request("/billing/orders?page=" + page + "&page_size=20"),
        api.request("/billing/products"),
      ]);
      const names = Object.fromEntries(
        products.items.map((p) => [p.code, p.name]),
      );
      const rows = data.items.map((r) => ({
        ...r,
        name: names[r.product_code] || r.product_code,
        price: (r.amount_minor / 100).toFixed(2),
        label:
          {
            CREATED: "待支付",
            PENDING: "待支付",
            PAID: "已支付",
            REFUNDED: "已退款",
            CANCELLED: "已取消",
          }[r.status] || r.status,
        dateLabel: ui.dateText(r.paid_at || r.refunded_at),
      }));
      const items = reset ? rows : this.data.items.concat(rows);
      this.setData({
        items,
        page,
        hasMore: items.length < data.total,
        mockEnabled: products.mock_payment_enabled,
        wechatEnabled: (products.wechat_payment_methods || []).includes("JSAPI"),
        wechatTest: products.wechat_test_payment === true,
        error: "",
      });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this._loading = false;
      this.setData({ loading: false });
    }
  },
  refresh() {
    this.load();
  },
  async queryPayment(e) {
    const row = this.data.items[e.currentTarget.dataset.index];
    if (this.data.busy) return;
    this.setData({ busy: true });
    try { const result = await payments.query(row.id); wx.showToast({ title: result.status === "PAID" ? "支付已确认" : "暂未确认付款", icon: "none" }); await this.load(); }
    catch (error) { api.showError(error); }
    finally { this.setData({ busy: false }); }
  },
  async closePayment(e) {
    const row = this.data.items[e.currentTarget.dataset.index];
    if (this.data.busy || !(await ui.confirm("关闭此订单？", "将先核对微信支付结果；已付款订单不会被关闭。", "关闭订单"))) return;
    this.setData({ busy: true });
    try { await payments.close(row.id); await this.load(); }
    catch (error) { api.showError(error); }
    finally { this.setData({ busy: false }); }
  },
  async action(e) {
    if (this.data.busy)
      return;
    const row = this.data.items[e.currentTarget.dataset.index];
    const refund = row.status === "PAID";
    if (!refund && this.data.wechatEnabled) {
      this.setData({ busy: true });
      try { await payments.pay(row, true, false); wx.showToast({ title: "支付成功", icon: "success" }); }
      catch (error) { api.showError(error); }
      finally { this.setData({ busy: false }); await this.load(); }
      return;
    }
    if (!this.data.development || !this.data.mockEnabled || row.payment_channel === "WECHAT") return;
    if (
      !(await ui.confirm(
        refund ? "申请模拟退款？" : "模拟支付订单？",
        refund
          ? "退还测试订单并收回剩余权益。已使用或预占的权益可能导致退款被拒绝，具体以服务端结果为准。"
          : "此操作仅发放测试权益，不产生真实扣款。",
        refund ? "模拟退款" : "模拟支付",
      ))
    )
      return;
    this.setData({ busy: true });
    try {
      await api.post(
        "/billing/orders/" + row.id + (refund ? "/refund" : "/dev-pay"),
        {},
        { key: api.actionKey((refund ? "refund-" : "pay-") + row.id) },
      );
      await this.load();
      wx.showToast({
        title: refund ? "模拟退款成功" : "模拟支付成功",
        icon: "success",
      });
    } catch (error) {
      api.showError(error);
    } finally {
      this.setData({ busy: false });
    }
  },
}));
