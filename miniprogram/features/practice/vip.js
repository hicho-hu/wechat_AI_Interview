const api = require("../../utils/api.js"),
  payments = require("../../utils/payments.js"),
  ui = require("../../utils/ui.js"),
  config = require("../../config/index.js");
async function load() {
  const result = await api.request("/billing/products");
  return {
    ...result,
    items: result.items
      .filter((p) => p.vip_days > 0)
      .map((p) => ({ ...p, price: (p.amount_minor / 100).toFixed(2) })),
  };
}
async function purchase(state, product, settings) {
  if (product.can_purchase === false)
    throw new Error(product.ineligibility_reason || "暂不符合购买条件");
  const wechat = (settings.wechat_payment_methods || []).includes("JSAPI"),
    mock = config.development && settings.mock_payment_enabled;
  if (!wechat && !mock) throw new Error("微信支付暂未开放，请稍后再试");
  if (
    !(await ui.confirm(
      "确认购买VIP",
      `购买“${product.name}”，${settings.wechat_test_payment ? "开发联调实付 ¥0.01" : "金额 ¥" + product.price}。不自动续费。`,
      wechat ? "微信支付" : "模拟购买",
    ))
  )
    return false;
  const uid = api.session()?.user.uid;
  state.orders = state.orders || {};
  let attempt = state.orders[product.code];
  if (!attempt || attempt.owner !== uid)
    attempt = state.orders[product.code] = { owner: uid, key: api.nonce() };
  if (!attempt.order)
    attempt.order = await api.post(
      "/billing/orders",
      { product_code: product.code },
      { key: attempt.key },
    );
  if (api.session()?.user.uid !== uid)
    throw new Error("账号已切换，请重新购买");
  const paid = await payments.pay(attempt.order, wechat, mock);
  if (paid.status !== "PAID") throw new Error("支付结果确认中，请查看我的订单");
  delete state.orders[product.code];
  return true;
}
module.exports = { load, purchase };
