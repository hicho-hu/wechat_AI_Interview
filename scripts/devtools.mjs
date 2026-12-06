// Uses the WeChat DevTools local automation protocol; no npm runtime is shipped.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
const cliPath =
  process.env.WECHAT_CLI ||
  "/Applications/wechatwebdevtools.app/Contents/MacOS/cli";
execFileSync(
  cliPath,
  [
    "auto",
    "--project",
    process.cwd(),
    "--auto-port",
    "9420",
    "--trust-project",
  ],
  { stdio: "inherit", timeout: 60000 },
);
const socket = new WebSocket("ws://127.0.0.1:9420");
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener(
    "error",
    () => reject(new Error("无法连接微信开发者工具自动化端口 9420")),
    { once: true },
  );
});
const callbacks = new Map();
const errors = [];
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.method === "App.exceptionThrown") errors.push(message.params);
  const callback = callbacks.get(message.id);
  if (!callback) return;
  callbacks.delete(message.id);
  clearTimeout(callback.timer);
  if (message.error) callback.reject(new Error(JSON.stringify(message.error)));
  else callback.resolve(message.result);
});
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      callbacks.delete(id);
      reject(new Error("DevTools timeout: " + method));
    }, 30000);
    callbacks.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function route(method, url) {
  await send("App.callWxMethod", { method, args: [{ url }] });
  for (let i = 0; i < 30; i++) {
    const page = await send("App.getCurrentPage");
    if (page.path === url.slice(1).split("?")[0]) return page;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Route did not open: " + url);
}
async function screenshot(name) {
  const { data } = await send("App.captureScreenshot");
  await writeFile("artifacts/devtools/" + name + ".png", data, "base64");
}
await mkdir("artifacts/devtools", { recursive: true });
try {
  await send("App.enableLog");
  for (const [name, method, selector] of [
    ["home", "reLaunch", ".hero-button"],
    ["history", "switchTab", ".filters"],
    ["profile", "switchTab", ".membership-banner"],
    ["login", "navigateTo", ".agreement"],
  ]) {
    const page = await route(method, "/pages/" + name + "/index");
    await new Promise((r) => setTimeout(r, 700));
    assert(await send("Page.getElement", { pageId: page.pageId, selector }));
    await screenshot(name);
    if (name === "login") {
      await send("Page.callMethod", {
        pageId: page.pageId,
        method: "login",
        args: [{ currentTarget: { dataset: {} } }],
      });
      const { data } = await send("Page.getData", { pageId: page.pageId });
      assert.equal(data.loading, false);
      assert.equal(data.accepted, false);
    }
  }
  const page = await route("navigateTo", "/pages/policy/index?type=ai");
  const { data } = await send("Page.getData", { pageId: page.pageId });
  assert.equal(data.policy.title, "AI 处理说明");
  await screenshot("policy");
  assert.deepEqual(errors, []);
  await writeFile(
    "artifacts/devtools/result.json",
    JSON.stringify(
      {
        passed: true,
        at: new Date().toISOString(),
        pages: ["home", "history", "profile", "login", "policy"],
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "WeChat simulator smoke passed. Screenshots: artifacts/devtools/",
  );
} finally {
  for (const cb of callbacks.values()) clearTimeout(cb.timer);
  socket.close();
}
