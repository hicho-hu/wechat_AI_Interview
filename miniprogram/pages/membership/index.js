const api = require("../../utils/api.js");
const ui = require("../../utils/ui.js");
const config = require("../../config/index.js");
function productView(p) {
  const c = p.interview_credits || {};
  const benefits = [];
  for (const mode of ["TEXT", "VOICE", "VIDEO"])
    if (c[mode]) benefits.push(ui.modes[mode] + " " + c[mode] + " 次");
  if (!benefits.length && p.credits)
    benefits.push("通用面试 " + p.credits + " 次");
  if (p.vip_days) benefits.push("VIP " + p.vip_days + " 天");
  return { ...p, price: (p.amount_minor / 100).toFixed(2), benefits };
}
Page({
  data: {
    loading: true,
    error: "",
    busy: false,
    items: [],
    selected: "",
    mockEnabled: false,
    development: config.development,
    balance: 0,
  },
  onShow() {
    if (api.ensureLogin()) this.load();
  },
  async load() {
    try {
      const [data, entitlements] = await Promise.all([
        api.request("/billing/products"),
        api.request("/billing/entitlements"),
      ]);
      this.setData({
        items: data.items.map(productView),
        mockEnabled: data.mock_payment_enabled,
        balance: entitlements.remaining_interviews,
        selected: this.data.selected || (data.items[0] && data.items[0].code),
        error: "",
      });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ loading: false });
    }
  },
  select(e) {
    if (!this.data.busy)
      this.setData({ selected: e.currentTarget.dataset.code });
  },
  async purchase() {
    if (this.data.busy || !this.data.development || !this.data.mockEnabled)
      return;
    const p = this.data.items.find((i) => i.code === this.data.selected);
    if (!p) return;
    if (
      !(await ui.confirm(
        "模拟购买确认",
        `将创建“${p.name}”测试订单并发放对应权益，不会产生真实扣款。`,
        "模拟购买",
      ))
    )
      return;
    this.setData({ busy: true, error: "" });
    try {
      let order = this._pendingOrder;
      if (!order || order.product_code !== p.code) {
        if (!this._purchaseId || this._purchaseCode !== p.code) {
          this._purchaseId = api.nonce();
          this._purchaseCode = p.code;
        }
        order = await api.post(
          "/billing/orders",
          { product_code: p.code },
          {
            key: api.actionKey("purchase-" + this._purchaseId, {
              product_code: p.code,
            }),
          },
        );
        this._pendingOrder = order;
      }
      await api.post(
        "/billing/orders/" + order.id + "/dev-pay",
        {},
        { key: api.actionKey("pay-" + order.id) },
      );
      this._pendingOrder = null;
      this._purchaseId = null;
      wx.showToast({ title: "模拟购买成功", icon: "success" });
      await this.load();
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  orders() {
    wx.navigateTo({ url: "/pages/orders/index" });
  },
});
