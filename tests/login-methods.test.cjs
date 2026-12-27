const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
function instance(def) {
  return {
    ...def,
    data: structuredClone(def.data),
    setData(v) {
      Object.assign(this.data, v);
    },
  };
}
const mode = (p, value) =>
  p.switchMode({ currentTarget: { dataset: { mode: value } } });
function login() {
  const h = harness(),
    api = h.load("utils/api"),
    p = instance(h.load("pages/login/index"));
  p.onLoad();
  p.setData({ accepted: true });
  return { h, api, p };
}
test("WeChat is the default and native login exposes all four ways", () => {
  const { p } = login();
  assert.equal(p.data.loginMode, "WECHAT");
  for (const value of ["PASSWORD", "SMS", "REGISTER", "WECHAT"]) {
    mode(p, value);
    assert.equal(p.data.loginMode, value);
  }
  p.onUnload();
});
test("phone password login uses the existing shared account without requesting SMS", async () => {
  const { h, api, p } = login(),
    calls = [];
  mode(p, "PASSWORD");
  p.inputPhone({ detail: { value: "13800138000" } });
  p.inputPassword({ detail: { value: "PasswordForTest-2026" } });
  api.post = async (url, body, options) => {
    calls.push({ url, body, options });
    return { user: { uid: "10000000" } };
  };
  p.finish = async () => {};
  await p.phoneSubmit();
  assert.equal(calls[0].url, "/auth/phone-password-login");
  assert.equal(calls[0].body.password, "PasswordForTest-2026");
  assert.equal(calls[0].options.auth, false);
  assert(!JSON.stringify([...h.storage.values()]).includes("PasswordForTest"));
  assert.equal(p.data.password, "");
  p.onUnload();
});
for (const value of ["SMS", "REGISTER"])
  test(
    value +
      " verifies the correct phone/purpose and reuses keys on network failures",
    async () => {
      const { api, p } = login(),
        sends = [],
        auth = [];
      mode(p, value);
      p.inputPhone({ detail: { value: "13800138000" } });
      let failSend = true,
        failAuth = true;
      api.post = async (url, body, options) => {
        if (url === "/auth/sms-code") {
          sends.push({ body, options });
          if (failSend) {
            failSend = false;
            throw Object.assign(new Error("network"), {
              code: "NETWORK_ERROR",
            });
          }
          return { challenge_id: "proof", resend_after: 60 };
        }
        auth.push({ url, body, options });
        if (failAuth) {
          failAuth = false;
          throw Object.assign(new Error("network"), { code: "NETWORK_ERROR" });
        }
        return { user: { uid: "10000000" } };
      };
      const results = [];
      p.finish = async (r) => results.push(r);
      await p.sendCode();
      await p.sendCode();
      assert.equal(sends[0].options.key, sends[1].options.key);
      assert.equal(
        sends[1].body.purpose,
        value === "REGISTER" ? "REGISTER" : "LOGIN",
      );
      p.inputCode({ detail: { value: "123456" } });
      await p.phoneSubmit();
      await p.phoneSubmit();
      assert.equal(auth[0].options.key, auth[1].options.key);
      assert.equal(auth[1].body.challenge_id, "proof");
      assert.equal(
        auth[1].url,
        value === "REGISTER" ? "/auth/phone-register" : "/auth/phone-login",
      );
      assert.equal(results.length, 1);
      if (value === "REGISTER") assert.equal(results[0].is_new_user, true);
      p.onUnload();
    },
  );
test("switching purpose or phone invalidates SMS proofs and prevents accidental account creation", async () => {
  const { api, p } = login(),
    calls = [];
  api.post = async (url, body) => {
    calls.push({ url, body });
    return { challenge_id: "proof", resend_after: 60 };
  };
  mode(p, "SMS");
  p.inputPhone({ detail: { value: "13800138000" } });
  await p.sendCode();
  p.inputCode({ detail: { value: "123456" } });
  mode(p, "REGISTER");
  p.inputCode({ detail: { value: "123456" } });
  await p.phoneSubmit();
  assert.equal(calls.length, 1);
  assert.match(p.data.error, /当前方式/);
  p.inputPhone({ detail: { value: "13900139000" } });
  assert.equal(p.phoneProof, null);
  p.onUnload();
});
test("unagreed requests never send codes or authenticate", async () => {
  const { api, p } = login();
  p.setData({ accepted: false });
  mode(p, "REGISTER");
  p.inputPhone({ detail: { value: "13800138000" } });
  let calls = 0;
  api.post = async () => calls++;
  await p.sendCode();
  await p.phoneSubmit();
  assert.equal(calls, 0);
  assert.match(p.data.error, /阅读并同意/);
  p.onUnload();
});
test("a login result arriving after the login page closes cannot replace the active account", async () => {
  const { h, p } = login();
  p.onUnload();
  await p.finish({
    access_token: "late",
    expires_in: 3600,
    user: { uid: "10000009" },
  });
  assert.equal(h.load("utils/api").session(), null);
});
test("native account binding uses wx.login, retries idempotently and updates shared profile", async () => {
  const h = harness(),
    api = h.login(),
    p = instance(h.load("pages/account/index"));
  h.load("utils/permissions").ensurePrivacy = async () => {};
  let codes = 0;
  h.wx.login = (o) => {
    codes++;
    o.success({ code: "native-code" });
  };
  const user = {
    ...api.session().user,
    phone_verified: true,
    login_phone: "13800138000",
    wechat_binding: { bound: false },
  };
  api.request = async () => user;
  const calls = [];
  let failed = false;
  api.post = async (url, body, options) => {
    calls.push({ url, body, options });
    if (!failed) {
      failed = true;
      throw Object.assign(new Error("network"), { code: "NETWORK_ERROR" });
    }
    return { ...user, wechat_binding: { bound: true } };
  };
  p.onLoad({});
  await p.onShow();
  await p.bindWechat();
  await p.bindWechat();
  assert.equal(codes, 1);
  assert.equal(calls[0].options.key, calls[1].options.key);
  assert.equal(calls[0].url, "/users/me/wechat-binding");
  assert.equal(calls[0].body.code, "native-code");
  assert.equal(p.data.wechatBound, true);
  assert.equal(api.session().user.wechat_binding.bound, true);
  p.onUnload();
});
test("native binding cannot overwrite profile after switching the logged-in owner", async () => {
  const h = harness(),
    api = h.login(),
    p = instance(h.load("pages/account/index"));
  h.load("utils/permissions").ensurePrivacy = async () => {};
  h.wx.login = (o) => o.success({ code: "native" });
  api.request = async () => ({ ...api.session().user, phone_verified: true });
  let release;
  api.post = () => new Promise((r) => (release = r));
  p.onLoad({});
  await p.onShow();
  const request = p.bindWechat();
  for (let i = 0; i < 6; i++) await Promise.resolve();
  h.login("10000099");
  release({ uid: "10000000", wechat_binding: { bound: true } });
  await request;
  assert.equal(api.session().user.uid, "10000099");
  assert.notEqual(p.data.wechatBound, true);
  p.onUnload();
});
