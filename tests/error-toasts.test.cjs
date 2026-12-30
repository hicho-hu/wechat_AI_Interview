const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const wait = () => new Promise((resolve) => setTimeout(resolve, 240));
function page(definition) {
  return {
    ...definition,
    data: structuredClone(definition.data),
    setData(values) {
      Object.assign(this.data, values);
    },
  };
}
test("visible page validation errors produce toasts without replacing native setData", async () => {
  const h = harness(),
    { sharePage } = h.load("utils/sharePage");
  const p = page(
    sharePage({
      data: { error: "" },
      save() {
        this.setData({ error: "请填写正确的手机号" });
      },
    }),
  );
  const native = p.setData;
  p.onLoad({});
  p.save();
  await wait();
  assert.deepEqual(h.toasts, ["请填写正确的手机号"]);
  assert.equal(p.setData, native);
  p.onUnload();
});
test("API helpers and page observers deduplicate the same error, while loading messages remain quiet", async () => {
  const h = harness(),
    api = h.load("utils/api"),
    { sharePage } = h.load("utils/sharePage");
  const p = page(
    sharePage({ data: { error: "", notice: "正在加载", loading: true } }),
  );
  p.onLoad({});
  api.showError(new Error("上传未完成，请重试"));
  api.showError(new Error("上传未完成，请重试"));
  p.setData({
    error: "上传未完成，请重试",
    permissionIssue: { message: "上传未完成，请重试" },
  });
  await wait();
  assert.deepEqual(h.toasts, ["上传未完成，请重试"]);
  p.onUnload();
});
test("hidden and unloaded pages do not show late network errors", async () => {
  const h = harness(),
    { sharePage } = h.load("utils/sharePage");
  const p = page(sharePage({ data: { error: "" } }));
  p.onLoad({});
  p.onHide();
  p.setData({ error: "连接失败" });
  await wait();
  assert.equal(h.toasts.length, 0);
  p.onShow();
  assert.deepEqual(h.toasts, ["连接失败"]);
  p.onUnload();
  p.setData({ error: "不应再提醒的旧错误" });
  await wait();
  assert.equal(h.toasts.length, 1);
});
test("asynchronous permission and voice errors use the same toast entry point", async () => {
  const h = harness(),
    { sharePage } = h.load("utils/sharePage");
  const p = page(
    sharePage({ data: { error: "", voiceError: "", permissionIssue: null } }),
  );
  p.onLoad({});
  p.setData({ permissionIssue: { message: "请打开麦克风权限" } });
  await wait();
  assert(h.toasts.includes("请打开麦克风权限"));
  p.setData({ voiceError: "语音识别失败，请重试" });
  await wait();
  assert(h.toasts.includes("语音识别失败，请重试"));
  p.onUnload();
});
test("runtime error notifications never expose raw SDK stacks and cannot recurse through toast callbacks", () => {
  const h = harness();
  const app = h.load("app");
  h.wx.showToast = (options) => {
    h.toasts.push(options.title);
    app.onError("raw private diagnostic");
  };
  app.onError("secret-token");
  app.onUnhandledRejection({ reason: "signed-url=private" });
  assert.equal(h.toasts.length, 1);
  assert(!h.toasts[0].includes("secret"));
  assert(!h.toasts[0].includes("private"));
});
