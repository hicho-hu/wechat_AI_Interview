const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");

for (const environment of ["trial", "release"]) {
  test(environment + " uses one production API prefix and ignores saved development addresses", async () => {
    const h = harness({wx: {getAccountInfoSync: () => ({miniProgram: {envVersion: environment}})}});
    const servers = h.load("config/server.js");
    assert.equal(servers[environment], "https://ai-ms.me");
    assert.equal(servers.web[environment], "https://ai-ms.me");
    // A future mistaken paste must not restore /api/api/v1.
    servers[environment] = "https://ai-ms.me/api/";
    servers.web[environment] = "https://ai-ms.me/api/v1/";
    h.storage.set("interviewer.apiBaseUrl", "http://192.168.0.190:8000");
    const api = h.load("utils/api");
    await api.request("/auth/methods", {auth: false});
    assert.equal(h.calls[0].url, "https://ai-ms.me/api/v1/auth/methods");
    assert.equal(h.load("config/index.js").webBaseUrl, "https://ai-ms.me");
    assert.equal(h.load("config/index.js").enableDevLogin, false);
  });
}

test("development overrides also normalize pasted API paths", () => {
  const h = harness(), api = h.load("utils/api");
  h.storage.set("interviewer.apiBaseUrl", " http://192.168.0.190:8000/api/v1/ ");
  assert.equal(api.apiUrl("/auth/methods"), "http://192.168.0.190:8000/api/v1/auth/methods");
});

test("authenticated requests carry the token and stable idempotency key; login stays anonymous", async () => {
  const h = harness();
  const api = h.login();
  const key = api.actionKey("answer-turn-1", { text: "面试回答" });
  assert.equal(api.actionKey("answer-turn-1", { text: "面试回答" }), key);
  assert.notEqual(
    api.actionKey("answer-turn-1", { text: "修改后的回答" }),
    key,
  );
  await api.post("/interviews/i/turns/t/submit", { text: "面试回答" }, { key });
  assert.equal(h.calls[0].header.Authorization, "Bearer test-token");
  assert.equal(h.calls[0].header["Idempotency-Key"], key);
  await api.post("/auth/wechat-login", { code: "code" }, { auth: false });
  assert.equal(h.calls[1].header.Authorization, undefined);
  h.login("10000001");
  assert.notEqual(api.actionKey("answer-turn-1", { text: "面试回答" }), key);
});

test("missing or expired authentication does not send a request", async () => {
  const h = harness();
  const api = h.load("utils/api");
  await assert.rejects(api.request("/users/me"), { status: 401 });
  assert.equal(h.calls.length, 0);
  h.storage.set("interviewer.session", {
    expiresAt: Date.now() - 1,
    token: "old-token",
  });
  await assert.rejects(api.request("/users/me"), { status: 401 });
  assert.equal(h.calls.length, 0);
});

test("401 clears user drafts and saved recordings; network failure preserves them", async () => {
  let unauthorized = false;
  const h = harness({
    request: (options) =>
      unauthorized
        ? options.success({
            statusCode: 401,
            data: { code: "AUTH_UNAUTHORIZED", message: "登录已过期" },
          })
        : options.fail({ errMsg: "request:fail timeout" }),
  });
  const api = h.login();
  h.storage.set("interviewer.answer.i.t", {
    media: { path: "/saved/recording.mp3" },
  });
  await assert.rejects(api.request("/users/me"), { code: "NETWORK_ERROR" });
  assert(api.session());
  assert(h.storage.has("interviewer.answer.i.t"));
  unauthorized = true;
  await assert.rejects(api.request("/users/me"), { status: 401 });
  assert.equal(api.session(), null);
  assert.equal(h.storage.has("interviewer.answer.i.t"), false);
  assert.deepEqual(h.removedFiles, ["/saved/recording.mp3"]);
});

test("release builds reject HTTP and cannot enable development login", async () => {
  const h = harness({
    wx: {
      getAccountInfoSync: () => ({ miniProgram: { envVersion: "release" } }),
    },
  });
  const config = h.load("config/index.js");
  assert.equal(config.enableDevLogin, false);
  config.apiBaseUrl = "http://localhost:8000";
  const api = h.login();
  await assert.rejects(api.request("/users/me"), /HTTPS/);
  assert.equal(h.calls.length, 0);
});

test("only signed local object URLs replace a loopback origin; cloud signatures remain intact", () => {
  const h = harness();
  const api = h.load("utils/api");
  h.storage.set("interviewer.apiBaseUrl", "http://192.168.1.2:8000");
  assert.equal(
    api.absoluteUrl("http://localhost:8000/api/v1/local-objects/a?signature=x"),
    "http://192.168.1.2:8000/api/v1/local-objects/a?signature=x",
  );
  assert.equal(
    api.absoluteUrl(
      "https://bucket.oss-cn-hangzhou.aliyuncs.com/a?signature=x",
    ),
    "https://bucket.oss-cn-hangzhou.aliyuncs.com/a?signature=x",
  );
  assert.equal(
    api.absoluteUrl("http://localhost:8000/other"),
    "http://localhost:8000/other",
  );
});

test("a physical phone rejects a stored loopback API override before sending credentials", async () => {
  const h = harness({ wx: { getDeviceInfo: () => ({ platform: "ios" }) } });
  const api = h.login();
  h.storage.set("interviewer.apiBaseUrl", "http://localhost:8000");
  await assert.rejects(api.request("/users/me"), /真机不能通过 localhost/);
  assert.equal(h.calls.length, 0);
});

test("domain validation errors give a useful development connection message", async () => {
  const h = harness({
    request: (options) =>
      options.fail({ errMsg: "request:fail url not in domain list" }),
  });
  const api = h.login();
  await assert.rejects(api.request("/users/me"), /域名校验未通过/);
});
