const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
function setup(native) {
  const order = [];
  const h = harness({ console: { warn() {} }, wx: {
    getPrivacySetting(options) { order.push("privacy"); options.success({ needAuthorization: false }); },
    setClipboardData(options) { order.push("write"); return native(options); },
  } });
  return { copy: h.load("utils/clipboard").copyText, order };
}
test("copy checks privacy before writing and consumes callback completion", async () => {
  const { copy, order } = setup(options => { assert.equal(options.data, "合成复盘"); options.success({}); });
  await copy("合成复盘");
  assert.deepEqual(order, ["privacy", "write"]);
});
test("undeclared clipboard scope rejects as an actionable privacy error", async () => {
  const { copy } = setup(options => options.fail({ errMsg: "setClipboardData:fail api scope is not declared in the privacy agreement", errno: 112 }));
  await assert.rejects(copy("合成文本"), error => error.code === "PRIVACY_DECLARATION_MISSING" && error.settingsTarget === "contract");
});
test("promise-only SDK clipboard rejections are consumed", async () => {
  const { copy } = setup(() => Promise.reject({ errMsg: "setClipboardData:fail privacy permission is not authorized" }));
  await assert.rejects(copy("合成文本"), error => error.isNativePermissionError);
});
