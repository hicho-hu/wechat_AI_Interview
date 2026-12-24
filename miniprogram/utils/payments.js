const api = require("./api.js");
const config = require("../config/index.js");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function query(orderId) {
  return api.post("/billing/orders/" + orderId + "/wechat-pay/query", {});
}
async function pay(order, wechatEnabled, mockEnabled) {
  if (order.status === "PAID") return order;
  if (order.status !== "PENDING") throw new Error("订单已关闭或退款，请重新选择套餐。");
  if (!wechatEnabled) {
    if (!config.development || !mockEnabled) throw new Error("微信支付暂未开放，请稍后再试。");
    return api.post("/billing/orders/" + order.id + "/dev-pay", {}, { key: api.actionKey("pay-" + order.id) });
  }
  const code = await new Promise((resolve, reject) => wx.login({
    success: (result) => result.code ? resolve(result.code) : reject(new Error("微信授权失败，请重试。")),
    fail: () => reject(new Error("微信授权失败，请重试。")),
  }));
  const started = await api.post("/billing/orders/" + order.id + "/wechat-pay", { method: "JSAPI", code },
    { key: api.actionKey("wechat-pay-" + order.id, { method: "JSAPI" }) });
  if (started.status === "PAID" && started.order) return started.order;
  let clientError = null;
  try {
    if (!started.payment_parameters) throw new Error("未取得微信支付参数，请重试原订单。");
    await new Promise((resolve, reject) => wx.requestPayment({ ...started.payment_parameters,
      success: resolve, fail: (failure) => reject(new Error((failure.errMsg || "").includes("cancel")
        ? "已取消支付，可在我的订单中继续支付。" : "支付未完成，请查询原订单结果后重试。")),
    }));
  } catch (failure) { clientError = failure; }
  for (let attempt = 0; attempt < (clientError ? 1 : 8); attempt++) {
    try {
      const confirmed = await query(order.id);
      if (confirmed.status === "PAID") return confirmed;
      if (confirmed.status !== "PENDING") throw new Error("订单已关闭，请重新下单。");
    } catch (failure) { if (attempt === 7 && !clientError) break; }
    if (!clientError) await wait(Math.min(600 + attempt * 300, 1800));
  }
  throw clientError || new Error("支付结果确认中，请勿重复付款，可在我的订单中查询。");
}
async function close(orderId) {
  return api.post("/billing/orders/" + orderId + "/wechat-pay/close", {},
    { key: api.actionKey("wechat-close-" + orderId) });
}
module.exports = { pay, query, close };
