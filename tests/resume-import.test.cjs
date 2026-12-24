const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
function page(h, name) {
  const definition = h.load("pages/" + name + "/index.js");
  return { ...definition, data: structuredClone(definition.data), setData(value) { Object.assign(this.data, value); } };
}
test("local resume upload requires login before opening the web page", () => {
  const h = harness();
  page(h, "resumes").chooseLocal();
  assert.deepEqual(h.calls, [{ navigation: "/pages/login/index" }]);
});
test("local resume entry opens a dedicated import page without sharing credentials", async () => {
  const h = harness({ request: options => options.success({ statusCode: 200, data: { capability: "resume-upload-v1" } }) });
  h.login("10000042");
  page(h, "resumes").chooseLocal();
  assert.deepEqual(h.calls, [{ navigation: "/pages/resume-import/index" }]);
  const importer = page(h, "resume-import");
  await importer.onShow();
  const url = new URL(importer.data.src);
  assert.equal(url.pathname, "/resume-upload");
  assert.deepEqual([...url.searchParams], [["expected_uid", "10000042"]]);
  assert(!importer.data.src.includes("test-token"));
});
test("published resume import uses the production website despite a local API override", async () => {
  for (const environment of ["trial", "release"]) {
    const h = harness({ request: options => options.success({ statusCode: 200, data: { capability: "resume-upload-v1" } }), wx: { getAccountInfoSync: () => ({ miniProgram: { envVersion: environment } }) } });
    h.login("10000042");
    h.storage.set("interviewer.apiBaseUrl", "http://localhost:8000");
    const importer = page(h, "resume-import");
    await importer.onShow();
    assert.equal(importer.data.src, "https://ai-ms.me/resume-upload?expected_uid=10000042");
    importer.loadFailed();
    assert(importer.data.error);
    await importer.retry();
    assert.equal(importer.data.error, "");
  }
});

test("older deployed website is detected before opening web-view", async () => {
  const h = harness({ request: options => options.success({ statusCode: 200, data: "<html>older app</html>" }) });
  h.login();
  const importer = page(h, "resume-import");
  await importer.onShow();
  assert.equal(importer.data.ready, false);
  assert.match(importer.data.error, /尚未更新/);
  assert.equal(h.calls[0].header.Authorization, undefined);
});
test("clipboard denial is handled by the local upload page without rejecting the tap handler", async () => {
  const h = harness({ wx: {
    getPrivacySetting: options => options.success({ needAuthorization: false }),
    setClipboardData: options => options.fail({ errMsg: "setClipboardData:fail api scope is not declared in the privacy agreement", errno: 112 }),
  }, console: { warn() {} } });
  const importer = page(h, "resume-import");
  importer.setData({ src: "https://ai-ms.me/resume-upload?expected_uid=10000042" });
  await importer.copyUrl();
  assert.match(importer.data.copyHint, /长按/);
});
