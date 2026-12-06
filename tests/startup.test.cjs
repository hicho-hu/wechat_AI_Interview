const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { harness } = require("./helpers.cjs");

test("WeChat module loading does not silently resolve a directory to index.js", () => {
  const h = harness();
  assert.throws(() => h.load("config"), /Missing module:.*config\.js/);
  assert.equal(typeof h.load("config/index.js").apiBaseUrl, "string");
});

test("app, all pages and the custom tab bar register with file-only module resolution", () => {
  const h = harness();
  const app = h.load("app.js");
  assert.equal(h.definitions.apps.length, 1);
  app.onLaunch.call(app);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, "../miniprogram/app.json")),
  );
  for (const page of manifest.pages) h.load(page + ".js");
  assert.equal(h.definitions.pages.length, manifest.pages.length);
  h.load("custom-tab-bar/index.js");
  assert.equal(h.definitions.components.length, 1);
  assert.equal(
    manifest.permission && manifest.permission["scope.record"],
    undefined,
  );
  assert.equal(
    manifest.permission && manifest.permission["scope.camera"],
    undefined,
  );
});

test("the guest homepage initializes and remains usable without a reachable backend", async () => {
  const h = harness({
    request: (options) => options.fail({ errMsg: "request:fail" }),
  });
  const definition = h.load("pages/home/index.js");
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
  await page.load();
  assert.equal(page.data.loggedIn, false);
  assert.equal(page.data.loading, false);
  assert.equal(page.data.error, "");
  assert.equal(h.calls.length, 0);
  assert.equal(typeof page.start, "function");
});

test("backend failure leaves the signed-in homepage registered and exposes an error", async () => {
  const h = harness({
    request: (options) => options.fail({ errMsg: "request:fail" }),
  });
  h.login();
  const definition = h.load("pages/home/index.js");
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
  await page.load();
  assert.equal(page.data.loading, false);
  assert.match(page.data.error, /连接失败/);
  assert.equal(h.definitions.pages.length, 1);
});
