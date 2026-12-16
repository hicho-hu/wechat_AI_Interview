const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const ticket = "synthetic-wechat-registration-ticket-0123456789";
const user = { uid: "10000007", nickname: "同一手机号账号" };
const pending = {
  requires_phone_registration: true,
  registration_ticket: ticket,
  expires_in: 600,
};
const completed = {
  access_token: "synthetic-login-token",
  user,
  expires_in: 3600,
  consents_recorded: true,
};
function setup(handler, extra = {}) {
  const navigations = [];
  const h = harness({
    wx: {
      getPrivacySetting(o) {
        o.success({ needAuthorization: false });
      },
      login(o) {
        o.success({ code: "synthetic-wechat-code" });
      },
      switchTab(o) {
        navigations.push(o.url);
      },
      setNavigationBarTitle() {},
      ...extra,
    },
    request(o) {
      handler(o, (data, statusCode = 200) =>
        o.success({ statusCode, data: { code: "OK", data } }),
      );
    },
  });
  const definition = h.load("pages/login/index.js");
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
  page.onLoad();
  return { h, page, navigations };
}

test("a new WeChat identity stays unauthenticated until phone verification", async () => {
  const { h, page } = setup((o, ok) => ok(pending));
  await page.login();
  assert.equal(h.calls.length, 0);
  page.toggle();
  await page.login();
  assert.equal(page.data.step, "phone");
  assert.equal(h.load("utils/api").session(), null);
  assert.equal(h.load("utils/wechatRegistration").current().ticket, ticket);
  assert.throws(() => h.load("utils/api").saveSession(pending), /验证手机号/);
  assert.equal(h.calls[0].header.Authorization, undefined);
  assert(h.calls[0].header["Idempotency-Key"]);
  page.onUnload();
});

test("phone registration shares the existing UID and clears the pending ticket", async () => {
  const { h, page, navigations } = setup((o, ok) => {
    if (o.url.endsWith("/auth/wechat-login")) ok(pending);
    else if (o.url.endsWith("/auth/wechat-phone-code"))
      ok({ challenge_id: "proof-id", purpose: "LOGIN", resend_after: 60 });
    else if (o.url.endsWith("/auth/wechat-phone-register")) ok(completed);
    else throw new Error("Unexpected authenticated request");
  });
  try {
    page.toggle();
    await page.login();
    page.inputPhone({ detail: { value: "13800138000" } });
    await page.sendCode();
    assert.equal(page.data.existingPhone, true);
    page.inputCode({ detail: { value: "123456" } });
    await page.registerPhone();
    assert.equal(h.load("utils/api").session().user.uid, user.uid);
    assert.equal(h.load("utils/wechatRegistration").current(), null);
    assert.deepEqual(navigations, ["/pages/home/index"]);
    assert(h.calls.every((o) => !o.header.Authorization));
    assert.equal(h.calls[2].data.policy_version, "1.0");
    assert.equal(h.calls[2].data.agreed, true);
  } finally {
    page.onUnload();
  }
});

test("lost SMS and registration responses reuse their original idempotency keys", async () => {
  let sends = 0,
    registrations = 0;
  const { h, page } = setup((o, ok) => {
    if (o.url.endsWith("/auth/wechat-login")) ok(pending);
    else if (o.url.endsWith("/auth/wechat-phone-code")) {
      if (++sends === 1) o.fail({ errMsg: "request:fail timeout" });
      else ok({ challenge_id: "proof-id", purpose: "REGISTER", resend_after: 60 });
    } else if (++registrations === 1) o.fail({ errMsg: "request:fail timeout" });
    else ok(completed);
  });
  try {
    page.toggle();
    await page.login();
    page.inputPhone({ detail: { value: "13800138000" } });
    await page.sendCode();
    await page.sendCode();
    const sms = h.calls.filter((o) => o.url.endsWith("/auth/wechat-phone-code"));
    assert.equal(sms.length, 2);
    assert.equal(sms[0].header["Idempotency-Key"], sms[1].header["Idempotency-Key"]);
    await page.sendCode();
    assert.equal(sends, 2);
    page.inputCode({ detail: { value: "123456" } });
    await page.registerPhone();
    assert.equal(h.load("utils/api").session(), null);
    await page.registerPhone();
    const submitted = h.calls.filter((o) =>
      o.url.endsWith("/auth/wechat-phone-register"),
    );
    assert.equal(
      submitted[0].header["Idempotency-Key"],
      submitted[1].header["Idempotency-Key"],
    );
    assert.equal(h.load("utils/api").session().user.uid, user.uid);
  } finally {
    page.onUnload();
  }
});

test("expired pending tickets and incomplete old sessions cannot authorize requests", () => {
  const { h, page } = setup(() => {
    throw new Error("No request expected");
  });
  h.storage.set("interviewer.wechatPending", {
    ticket,
    expiresAt: Date.now() - 1,
    origin: h.load("utils/api").baseUrl(),
  });
  h.storage.set("interviewer.session", { user, expiresAt: Date.now() + 60000 });
  page.onLoad();
  assert.equal(h.load("utils/api").session(), null);
  assert.equal(h.load("utils/wechatRegistration").current(), null);
  assert.equal(page.data.step, "wechat");
});

test("release cannot bypass phone registration with development login", async () => {
  const { h, page } = setup(
    () => {
      throw new Error("No request expected");
    },
    { getAccountInfoSync: () => ({ miniProgram: { envVersion: "release" } }) },
  );
  page.toggle();
  await page.login({ currentTarget: { dataset: { dev: "true" } } });
  assert.equal(page.data.development, false);
  assert.equal(h.calls.length, 0);
  assert.equal(h.load("utils/api").session(), null);
});

test("legal pages identify the company and provide anonymous privacy feedback", async () => {
  const { h } = setup((o, ok) => ok({ id: "feedback-id" }));
  const legal = h.load("data/legal");
  assert.equal(legal.operator, "杭州超创慧果智能科技有限公司");
  assert.match(JSON.stringify(legal.policies.privacy), /手机号/);
  assert.match(JSON.stringify(legal.policies.privacy), /Web/);
  assert.doesNotMatch(JSON.stringify(legal.policies), /VERSION 1\.0|更新时间/);
  const definition = h.load("pages/settings/index.js");
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(p) {
      Object.assign(this.data, p);
    },
  };
  page.onLoad({ feedback: "privacy" });
  page.onShow();
  page.inputFeedback({ detail: { value: "个人信息处理问题" } });
  await page.sendFeedback();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].data.category, "PRIVACY");
  assert.equal(h.calls[0].header.Authorization, undefined);
  assert.equal(h.calls[0].data.page_path, "/miniprogram/pages/settings/index");
});
