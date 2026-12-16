const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");

test("missing WeChat credentials explain development login without silently changing accounts", async () => {
  const h = harness({
    wx: {
      getPrivacySetting(options) {
        options.success({ needAuthorization: false });
      },
      login(options) {
        options.success({ code: "test-wechat-code" });
      },
    },
    request(options) {
      options.success({
        statusCode: 503,
        data: {
          code: "AUTH_WECHAT_NOT_CONFIGURED",
          message: "尚未配置微信登录",
        },
      });
    },
  });
  const definition = h.load("pages/login/index.js");
  const page = {
    ...definition,
    data: { ...structuredClone(definition.data), accepted: true },
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
  await page.login({ currentTarget: { dataset: {} } });
  assert.equal(page.data.wechatUnavailable, true);
  assert.equal(page.data.loading, false);
  assert.match(page.data.error, /开发体验登录/);
  assert.equal(h.calls.length, 1);
  assert(h.calls[0].url.endsWith("/auth/wechat-login"));
  assert.equal(h.load("utils/api.js").session(), null);
});
