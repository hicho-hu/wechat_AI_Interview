const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const order = { id: "synthetic-order", status: "PENDING", product_code: "SINGLE" };
function setup(options = {}) {
  const calls = [];
  let queries = 0, logins = 0, invoked = 0;
  const api = {
    actionKey: (scope) => scope,
    async post(url, body, details) {
      calls.push({ url, body, details });
      if (url.endsWith("/wechat-pay/query")) {
        queries++;
        if (options.queryError) throw new Error("查询暂不可用");
        return { ...order, status: options.pending || queries < (options.paidAfter || 1) ? "PENDING" : "PAID" };
      }
      if (url.endsWith("/wechat-pay")) {
        if (options.startError) throw new Error("身份与当前微信账号不匹配");
        return { status: "PENDING", payment_parameters: { timeStamp: "1", nonceStr: "n", package: "prepay_id=synthetic", signType: "RSA", paySign: "synthetic-signature" } };
      }
      if (url.endsWith("/dev-pay")) return { ...order, status: "PAID" };
      throw new Error("Unexpected request");
    },
  };
  const wx = {
    login(result) { logins++; result.success({ code: "one-time-code-" + logins }); },
    requestPayment(result) {
      invoked++;
      assert.equal(result.signType, "RSA");
      if (options.cancel) result.fail({ errMsg: "requestPayment:fail cancel" });
      else result.success({ errMsg: "requestPayment:ok" });
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../miniprogram/utils/payments.js"), "utf8"), {
    module, wx, require: (name) => name === "./api.js" ? api : { development: options.development === true },
    setTimeout: (callback) => { queueMicrotask(callback); return 0; },
  });
  return { payments: module.exports, calls, stats: () => ({ queries, logins, invoked }) };
}
test("release can use native WeChat payment and waits for server confirmation", async () => {
  const h = setup({ paidAfter: 2 });
  const result = await h.payments.pay(order, true, false);
  assert.equal(result.status, "PAID");
  assert.deepEqual(h.stats(), { queries: 2, logins: 1, invoked: 1 });
  assert.equal(h.calls[0].body.method, "JSAPI");
  assert.equal(h.calls[0].body.code, "one-time-code-1");
  assert(!("amount" in h.calls[0].body));
});
test("client payment success cannot grant or display a paid order while the server is pending", async () => {
  const h = setup({ pending: true });
  await assert.rejects(h.payments.pay(order, true, false), /支付结果确认中/);
  assert.equal(h.stats().queries, 8);
});
test("cancel preserves the pending order and still checks for a possible paid race", async () => {
  const h = setup({ cancel: true, pending: true });
  await assert.rejects(h.payments.pay(order, true, false), /已取消支付/);
  assert.equal(h.stats().queries, 1);
  assert.equal(order.status, "PENDING");
  const raced = setup({ cancel: true });
  assert.equal((await raced.payments.pay(order, true, false)).status, "PAID");
});
test("identity rejection cannot invoke wx.requestPayment", async () => {
  const h = setup({ startError: true });
  await assert.rejects(h.payments.pay(order, true, false), /身份/);
  assert.equal(h.stats().invoked, 0);
});
test("a lost confirmation response does not create a new order or claim success", async () => {
  const h = setup({ queryError: true });
  await assert.rejects(h.payments.pay(order, true, false), /支付结果确认中/);
  assert(h.calls.every((call) => call.url.includes(order.id)));
});
test("release refuses mock payment and paid retries do not invoke WeChat again", async () => {
  const h = setup();
  await assert.rejects(h.payments.pay(order, false, true), /暂未开放/);
  assert.equal((await h.payments.pay({ ...order, status: "PAID" }, true, false)).status, "PAID");
  assert.equal(h.calls.length, 0);
});
test("development mock remains explicit and uses the existing mock endpoint", async () => {
  const h = setup({ development: true });
  assert.equal((await h.payments.pay(order, false, true)).status, "PAID");
  assert(h.calls[0].url.endsWith("/dev-pay"));
  assert.equal(h.stats().invoked, 0);
});

const { harness } = require("./helpers.cjs");
for (const [testPayment, expected] of [[true, "0.01"], [false, "9.90"]]) {
  test("purchase confirmation follows backend price policy: " + expected, async () => {
    let content = "";
    const h = harness({
      wx: { showModal(options) { content = options.content; options.success({ confirm: false }); } },
      request(options) {
        const data = options.url.endsWith("/billing/products") ? {
          items: [{ code: "SINGLE", name: "联调套餐", amount_minor: 990, currency: "CNY", credits: 1, can_purchase: true }],
          wechat_payment_methods: ["JSAPI"], wechat_test_payment: testPayment, mock_payment_enabled: false,
        } : { remaining_interviews: 3 };
        options.success({ statusCode: 200, data: { code: "OK", data } });
      },
    });
    h.login();
    const definition = h.load("pages/membership/index.js");
    const page = { ...definition, data: structuredClone(definition.data),
      setData(update) { Object.assign(this.data, update); } };
    await page.load();
    await page.purchase();
    assert(content.includes(expected));
    assert.equal(page.data.wechatTest, testPayment);
    assert(!h.calls.some(call => call.url && call.url.endsWith("/wechat-pay")));
  });
}
