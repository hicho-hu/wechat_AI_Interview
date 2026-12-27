const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");

const avatar = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
    "base64",
  ),
).buffer;
const objectKey = "ai-interview/user/10000000/incoming/avatar-asset.png";
const signature =
  "?x-oss-credential=synthetic%2Fdate&x-oss-security-token=synthetic%2B%2F%3D&x-oss-signature=test";
const origin = "https://ai-ms.me";
const envelope = (options, data) =>
  options.success({ statusCode: 200, data: { code: "OK", data } });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function instance(definition) {
  return {
    ...definition,
    data: structuredClone(definition.data),
    setData(values) {
      Object.assign(this.data, values);
    },
  };
}
function fixture(environment, hooks = {}) {
  let user,
    signed = 0,
    ready = false;
  const h = harness({
    bytes: avatar,
    wx: {
      getAccountInfoSync: () => ({ miniProgram: { envVersion: environment } }),
    },
    request(options) {
      // Model strict trial/release domain checking, rather than accepting any host.
      if (!options.url.startsWith(origin + "/")) {
        options.fail({ errMsg: "request:fail url not in domain list" });
        return;
      }
      const path = options.url.slice(origin.length).split("?")[0];
      if (path === "/api/v1/users/me/avatar") {
        user.avatar_url = "/new-avatar.png";
        envelope(options, user);
      } else if (path === "/api/v1/users/me") {
        if (options.method === "PATCH") user.nickname = options.data.nickname;
        envelope(options, user);
      } else if (path === "/api/v1/media/upload-url")
        envelope(options, {
          asset_id: "avatar-asset",
          method: "OSS_STS",
          object_key: objectKey,
        });
      else if (path.endsWith("/direct-upload-url")) {
        signed++;
        envelope(options, {
          upload_url:
            "https://ai-interview-storage.oss-cn-hangzhou.aliyuncs.com/" +
            objectKey +
            signature +
            "&attempt=" +
            signed,
          method: "PUT",
          headers: { "Content-Type": "image/png" },
        });
      } else if (options.method === "PUT") {
        if (hooks.put) hooks.put(options);
        else options.success({ statusCode: 200 });
      } else if (path.endsWith("/complete")) {
        ready = true;
        if (hooks.complete) hooks.complete(options);
        else envelope(options, { status: "READY" });
      } else if (path === "/api/v1/media/avatar-asset")
        envelope(options, { status: ready ? "READY" : "PENDING_UPLOAD" });
      else throw new Error("Unexpected request path: " + path);
    },
  });
  const api = h.login();
  user = {
    ...api.session().user,
    avatar_url: "/old-avatar.png",
    phone_verified: true,
    login_phone: "13800138000",
  };
  const page = instance(h.load("pages/account/index"));
  page.onLoad({});
  return { h, api, page };
}
for (const environment of ["trial", "release"])
  test(
    environment +
      " avatar saves through the existing site proxy with strict domain checking",
    async () => {
      const { h, api, page } = fixture(environment);
      await page.onShow();
      page.chooseAvatar({ detail: { avatarUrl: "wxfile://synthetic-avatar" } });
      page.input({
        currentTarget: { dataset: { field: "nickname" } },
        detail: { value: "新的昵称" },
      });
      await page.saveProfile();
      assert.equal(page.data.error, "");
      assert.equal(page.data.avatarPath, "");
      assert.equal(page.data.busy, false);
      assert.equal(api.session().user.avatar_url, "/new-avatar.png");
      assert.equal(api.session().user.nickname, "新的昵称");
      const put = h.calls.find((c) => c.method === "PUT");
      assert.equal(
        put.url,
        origin + "/" + objectKey + signature + "&attempt=1",
      );
      assert.equal(put.header.Authorization, undefined);
      assert.equal(put.header["Content-Type"], "image/png");
      assert.equal(put.data.byteLength, avatar.byteLength);
      assert(h.calls.some((c) => c.url.endsWith("/complete")));
      assert(h.calls.some((c) => c.url.endsWith("/users/me/avatar")));
      page.onUnload();
    },
  );
test("interrupted avatar upload retains the chosen file and retries the same asset with a fresh signature", async () => {
  let puts = 0;
  const { h, page } = fixture("trial", {
    put(options) {
      if (++puts === 1) options.fail({ errMsg: "request:fail timeout" });
      else options.success({ statusCode: 200 });
    },
  });
  await page.onShow();
  page.chooseAvatar({ detail: { avatarUrl: "wxfile://synthetic-avatar" } });
  await page.saveProfile();
  assert.match(page.data.error, /超时/);
  assert.equal(page.data.avatarPath, "wxfile://synthetic-avatar");
  assert(!h.calls.some((c) => c.url.endsWith("/users/me/avatar")));
  await page.saveProfile();
  assert.equal(page.data.error, "");
  assert.equal(puts, 2);
  assert.equal(
    h.calls.filter((c) => c.url.endsWith("/media/upload-url")).length,
    1,
  );
  assert.equal(
    h.calls.filter((c) => c.url.endsWith("/direct-upload-url")).length,
    2,
  );
  assert.equal(h.calls.filter((c) => c.url.endsWith("/complete")).length, 1);
  page.onUnload();
});
test("retry recovers an accepted avatar when the completion response was lost", async () => {
  const { h, page } = fixture("trial", {
    complete(options) {
      options.fail({ errMsg: "request:fail timeout" });
    },
  });
  await page.onShow();
  page.chooseAvatar({ detail: { avatarUrl: "wxfile://synthetic-avatar" } });
  await page.saveProfile();
  assert(page.data.error);
  await page.saveProfile();
  assert.equal(page.data.error, "");
  assert.equal(h.calls.filter((c) => c.method === "PUT").length, 1);
  assert.equal(h.calls.filter((c) => c.url.endsWith("/complete")).length, 1);
  assert.equal(
    h.calls.filter((c) => c.url.endsWith("/users/me/avatar")).length,
    1,
  );
  page.onUnload();
});
test("closing the account page while uploading cannot complete or apply a late avatar", async () => {
  let pending;
  const { h, page } = fixture("trial", {
    put(options) {
      pending = options;
    },
  });
  await page.onShow();
  page.chooseAvatar({ detail: { avatarUrl: "wxfile://synthetic-avatar" } });
  const saving = page.saveProfile();
  await tick();
  assert(pending);
  page.onUnload();
  pending.success({ statusCode: 200 });
  await saving;
  assert(
    !h.calls.some(
      (c) => c.url.endsWith("/complete") || c.url.endsWith("/users/me/avatar"),
    ),
  );
  assert(!h.toasts.includes("资料已保存"));
});
test("a changed login cannot confirm an upload created by a different account", async () => {
  let pending;
  const { h, page } = fixture("trial", {
    put(options) {
      pending = options;
    },
  });
  await page.onShow();
  page.chooseAvatar({ detail: { avatarUrl: "wxfile://synthetic-avatar" } });
  const saving = page.saveProfile();
  await tick();
  assert(pending);
  h.login("10000099");
  pending.success({ statusCode: 200 });
  await saving;
  assert(
    !h.calls.some(
      (c) => c.url.endsWith("/complete") || c.url.endsWith("/users/me/avatar"),
    ),
  );
  page.onUnload();
});
test("production proxy rejects a different bucket, accepted path or mismatched asset without exposing signed URLs", () => {
  const h = harness({
    wx: {
      getAccountInfoSync: () => ({ miniProgram: { envVersion: "trial" } }),
    },
  });
  h.login();
  const { uploadUrl, uploadFailure } = h.load("utils/uploadUrl");
  const ticket = {
    asset_id: "avatar-asset",
    object_key: objectKey,
    method: "OSS_STS",
  };
  for (const url of [
    "https://another-bucket.oss-cn-hangzhou.aliyuncs.com/" +
      objectKey +
      signature,
    "https://ai-interview-storage.oss-cn-hangzhou.aliyuncs.com/" +
      objectKey.replace("/incoming/", "/accepted/") +
      signature,
    "https://ai-interview-storage.oss-cn-hangzhou.aliyuncs.com/" +
      objectKey.replace("avatar-asset", "other-asset") +
      signature,
  ]) {
    assert.throws(
      () => uploadUrl({ upload_url: url }, ticket),
      (error) =>
        error.code === "UPLOAD_PROXY_INVALID" &&
        !error.message.includes("x-oss-"),
    );
  }
  for (const [detail, code] of [
    ["url not in domain list", "UPLOAD_DOMAIN_DENIED"],
    ["SSL handshake failed", "UPLOAD_TLS_FAILED"],
    ["timeout", "UPLOAD_TIMEOUT"],
    ["interrupted", "UPLOAD_INTERRUPTED"],
    ["abort", "UPLOAD_ABORTED"],
  ]) {
    const error = uploadFailure({ errMsg: detail + signature });
    assert.equal(error.code, code);
    assert(!error.message.includes("x-oss-"));
  }
});
