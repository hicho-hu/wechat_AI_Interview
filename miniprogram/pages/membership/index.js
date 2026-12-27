const { sharePage } = require("../../utils/sharePage.js");
const api = require("../../utils/api.js");
const payments = require("../../utils/payments.js");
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
Page(sharePage({
  data: {
    loading: true,
    error: "",
    busy: false,
    items: [],
    selected: "",
    selectedCanPurchase: true,
    mockEnabled: false,
    wechatEnabled: false,
    wechatTest: false,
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
      const items = data.items.map(productView);
      const selected = items.find((item) => item.code === this.data.selected) || items.find((item) => item.can_purchase !== false) || items[0];
      this.setData({
        items,
        mockEnabled: data.mock_payment_enabled,
        wechatEnabled: (data.wechat_payment_methods || []).includes("JSAPI"),
        wechatTest: data.wechat_test_payment === true,
        balance: entitlements.remaining_interviews,
        selected: selected ? selected.code : "",
        selectedCanPurchase: !!selected && selected.can_purchase !== false,
        error: "",
      });
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ loading: false });
    }
  },
  select(e) {
    if (!this.data.busy) {
      const selected = this.data.items.find((item) => item.code === e.currentTarget.dataset.code);
      this.setData({ selected: e.currentTarget.dataset.code, selectedCanPurchase: !!selected && selected.can_purchase !== false });
    }
  },
  async purchase() {
    if (this.data.busy || !(this.data.wechatEnabled || (this.data.development && this.data.mockEnabled)))
      return;
    const p = this.data.items.find((i) => i.code === this.data.selected);
    if (!p || p.can_purchase === false) return;
    if (
      !(await ui.confirm(
        this.data.wechatEnabled ? "确认购买" : "模拟购买确认",
        this.data.wechatEnabled ? `购买“${p.name}”，${this.data.wechatTest ? "开发联调实付 ¥0.01" : "金额 ¥" + p.price}。微信支付确认后发放权益，不自动续费。` : `将创建“${p.name}”测试订单并发放对应权益，不会产生真实扣款。`,
        this.data.wechatEnabled ? "微信支付" : "模拟购买",
      ))
    )
      return;
    this.setData({ busy: true, error: "" });
    try {
      let order = this._pendingOrder;
      if (order && order.product_code === p.code) {
        order = await api.request("/billing/orders/" + order.id);
        if (order.status === "CANCELLED" || order.status === "REFUNDED") {
          order = null; this._pendingOrder = null; this._purchaseId = null;
        }
      }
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
      const paid = await payments.pay(order, this.data.wechatEnabled, this.data.mockEnabled);
      if (paid.status !== "PAID") throw new Error("支付结果确认中，请到我的订单查询。");
      this._pendingOrder = null;
      this._purchaseId = null;
      wx.showToast({ title: this.data.wechatEnabled ? "购买成功" : "模拟购买成功", icon: "success" });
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
}));
