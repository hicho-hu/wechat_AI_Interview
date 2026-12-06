const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
const quiet = { warn() {}, log() {}, error() {} };
const privacyGranted = {
  getPrivacySetting: (options) => options.success({ needAuthorization: false }),
};
const ok = (options, data) =>
  options.success({ statusCode: 200, data: { code: "OK", data } });
function make(wx = {}, options = {}) {
  const h = harness({
    console: quiet,
    ...options,
    wx: { ...privacyGranted, ...wx },
  });
  return { h, permissions: h.load("utils/permissions.js") };
}
function page(h, name) {
  const definition = h.load("pages/" + name + "/index.js");
  const instance = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, callback) {
      Object.assign(this.data, patch);
      if (callback) callback();
    },
  };
  for (const [key, fn] of Object.entries(definition))
    if (typeof fn === "function") instance[key] = fn.bind(instance);
  instance.onLoad({});
  return instance;
}

test("media requests only the required scopes and records backend consent after native authorization", async () => {
  for (const [mode, expected] of [
    ["TEXT", []],
    ["VOICE", ["scope.record"]],
    ["VIDEO", ["scope.record", "scope.camera"]],
  ]) {
    const scopes = [];
    const order = [];
    const { h } = make(
      {
        authorize(options) {
          scopes.push(options.scope);
          order.push(options.scope);
          options.success({});
        },
      },
      {
        request(options) {
          order.push(options.method);
          ok(
            options,
            options.method === "GET"
              ? { policy_version: "1.0", items: [] }
              : {},
          );
        },
      },
    );
    h.login();
    await h.load("utils/consent.js").authorizeMedia(mode);
    assert.deepEqual(scopes, expected);
    assert.deepEqual(order.slice(0, expected.length), expected);
    const posts = h.calls.filter((call) => call.method === "POST");
    assert.deepEqual(
      posts.map((call) => call.data.consent_type),
      expected.map((scope) =>
        scope === "scope.camera" ? "CAMERA" : "MICROPHONE",
      ),
    );
    if (mode === "TEXT") assert.equal(h.calls.length, 0);
  }
});

test("existing native authorization skips prompts, but known mini denial requires settings", async () => {
  let prompts = 0;
  const { permissions } = make({
    getSetting: (options) =>
      options.success({
        authSetting: { "scope.record": true, "scope.camera": false },
      }),
    authorize() {
      prompts++;
    },
  });
  await permissions.authorizeScopes("VOICE");
  await assert.rejects(permissions.authorizeScopes("VIDEO"), (error) => {
    assert.equal(error.scope, "scope.camera");
    assert.equal(error.settingsTarget, "mini");
    assert.match(error.message, /摄像头/);
    assert.doesNotMatch(error.message, /麦克风/);
    return true;
  });
  assert.equal(prompts, 0);
});

test("system microphone denial uses system settings before privacy or backend calls", async () => {
  let prompts = 0;
  const { h } = make({
    getAppAuthorizeSetting: () => ({ microphoneAuthorized: "denied" }),
    getPrivacySetting() {
      prompts++;
    },
    authorize() {
      prompts++;
    },
  });
  h.login();
  await assert.rejects(
    h.load("utils/consent.js").authorizeMedia("VIDEO"),
    (error) =>
      error.code === "SYSTEM_PERMISSION_DENIED" &&
      error.scope === "scope.record",
  );
  assert.equal(prompts, 0);
  assert.equal(h.calls.length, 0);
});

test("undeclared native privacy APIs preserve the diagnostic and cannot grant consent or create an interview", async () => {
  const { h } = make({
    authorize: (options) =>
      options.fail({
        errMsg:
          "authorize:fail api scope is not declared in the privacy agreement",
        errno: 112,
      }),
  });
  h.login();
  const setup = page(h, "setup");
  setup.setData({ job: { id: "job" }, mediaAccepted: true, mode: "VOICE" });
  await setup.start();
  assert.equal(setup.data.permissionIssue.code, "PRIVACY_DECLARATION_MISSING");
  assert.equal(setup.data.permissionIssue.settingsTarget, "contract");
  assert.match(setup.data.permissionIssue.detail, /errno=112/);
  assert.match(setup.data.permissionIssue.detail, /not declared/);
  assert.equal(setup.data.busy, false);
  assert.equal(h.calls.length, 0);
  setup.select({
    currentTarget: { dataset: { field: "mode", value: "TEXT" } },
  });
  assert.equal(setup.data.permissionIssue, null);
  setup.onUnload();
});

test("video camera rejection never records partial backend microphone consent", async () => {
  const { h } = make({
    authorize: (options) =>
      options.scope === "scope.record"
        ? options.success({})
        : options.fail({ errMsg: "authorize:fail auth deny" }),
  });
  h.login();
  await assert.rejects(
    h.load("utils/consent.js").authorizeMedia("VIDEO"),
    (error) =>
      error.scope === "scope.camera" && error.settingsTarget === "mini",
  );
  assert.equal(h.calls.length, 0);
});

test("unaccepted privacy needs privacy authorization, while an accepted guide is not re-prompted", async () => {
  let prompts = 0;
  const { permissions } = make({
    getPrivacySetting: (options) =>
      options.success({ needAuthorization: true }),
    requirePrivacyAuthorize(options) {
      prompts++;
      options.fail({
        errMsg:
          "requirePrivacyAuthorize:fail privacy permission is not authorized",
      });
    },
  });
  await assert.rejects(
    permissions.ensurePrivacy("录音"),
    (error) => error.settingsTarget === "privacy",
  );
  assert.equal(prompts, 1);
  const accepted = make({
    requirePrivacyAuthorize() {
      throw new Error("unexpected prompt");
    },
  });
  await accepted.permissions.ensurePrivacy();
});

test("settings entry matches the failure and does not clear an unchanged denial", async () => {
  const entries = [];
  let microphoneAuthorized = "denied";
  let miniAllowed = false;
  const { permissions } = make({
    getAppAuthorizeSetting: () => ({ microphoneAuthorized }),
    openAppAuthorizeSetting(options) {
      entries.push("system");
      options.success({});
    },
    openSetting(options) {
      entries.push("mini");
      options.success({ authSetting: { "scope.camera": miniAllowed } });
    },
    openPrivacyContract(options) {
      entries.push("contract");
      options.success({});
    },
  });
  const system = { settingsTarget: "system", scope: "scope.record" };
  const mini = { settingsTarget: "mini", scope: "scope.camera" };
  assert.equal(await permissions.openPermissionSettings(system), false);
  microphoneAuthorized = "authorized";
  assert.equal(await permissions.openPermissionSettings(system), true);
  assert.equal(await permissions.openPermissionSettings(mini), false);
  miniAllowed = true;
  assert.equal(await permissions.openPermissionSettings(mini), true);
  assert.equal(
    await permissions.openPermissionSettings({ settingsTarget: "contract" }),
    false,
  );
  assert.deepEqual(entries, ["system", "system", "mini", "mini", "contract"]);
});

test("unknown failures are not falsely labelled as permission denial and release hides diagnostics", () => {
  const { permissions } = make();
  assert.equal(
    permissions.nativeFailure(
      { errMsg: "start:fail device busy" },
      { scope: "scope.record" },
    ).settingsTarget,
    "",
  );
  assert.equal(permissions.nativeFailure(null).code, "NATIVE_API_FAILED");
  assert.equal(
    permissions.nativeFailure(
      { errMsg: "start:fail system permission denied" },
      { scope: "scope.record" },
    ).settingsTarget,
    "system",
  );
  const release = make({
    getAccountInfoSync: () => ({ miniProgram: { envVersion: "release" } }),
  });
  const issue = release.permissions.issue(
    release.permissions.nativeFailure(
      {
        errMsg:
          "chooseMessageFile:fail api scope is not declared in the privacy agreement",
        errno: 112,
      },
      { apiName: "chooseMessageFile", purpose: "聊天文件选择" },
    ),
  );
  assert.equal(issue.detail, "");
  assert.doesNotMatch(issue.message, /微信公众平台/);
});

test("resume chooser treats user cancellation and empty selection as no operation", async () => {
  for (const reply of [
    (options) => options.fail({ errMsg: "chooseMessageFile:fail cancel" }),
    (options) => options.success({ tempFiles: [] }),
  ]) {
    const { permissions } = make({ chooseMessageFile: reply });
    assert.equal(await permissions.chooseResumeFile(), null);
  }
});

test("resume chooser preserves missing privacy declaration and unsupported environment failures", async () => {
  const { permissions } = make({
    chooseMessageFile: (options) =>
      options.fail({
        errMsg:
          "chooseMessageFile:fail api scope is not declared in the privacy agreement",
        errno: 112,
      }),
  });
  await assert.rejects(
    permissions.chooseResumeFile(),
    (error) =>
      error.code === "PRIVACY_DECLARATION_MISSING" &&
      error.nativeDetail.includes("errno=112") &&
      error.scope === "",
  );
  await assert.rejects(
    make().permissions.chooseResumeFile(),
    (error) => error.code === "NATIVE_UNSUPPORTED",
  );
});

test("resume chooser validates actual returned file metadata and normalizes native file paths", async () => {
  const choose = (file) =>
    make({
      chooseMessageFile: (options) => options.success({ tempFiles: [file] }),
    }).permissions.chooseResumeFile();
  const selected = await choose({
    name: "个人简历.PDF",
    tempFilePath: "/tmp/resume.pdf",
    size: 1024,
  });
  assert.equal(selected.path, "/tmp/resume.pdf");
  assert.equal(selected.extension, "pdf");
  assert.equal(
    (await choose({ name: "简历.DOCX", path: "/tmp/resume.docx", size: 1024 }))
      .extension,
    "docx",
  );
  await assert.rejects(choose({ name: "简历.pdf" }), /完整文件信息/);
  await assert.rejects(
    choose({ name: "简历.jpg", path: "/tmp/f", size: 20 }),
    /PDF 或 DOCX/,
  );
  await assert.rejects(
    choose({ name: "简历.pdf", path: "/tmp/f", size: 0 }),
    /文件为空/,
  );
  await assert.rejects(
    choose({ name: "简历.pdf", path: "/tmp/f", size: 10 * 1024 * 1024 + 1 }),
    /10MB/,
  );
});

test("resume controller prevents duplicate chooser calls and keeps errors across list refreshes", async () => {
  let chooser;
  let prompts = 0;
  const { h } = make(
    {
      chooseMessageFile(options) {
        prompts++;
        chooser = options;
      },
    },
    { request: (options) => ok(options, { items: [], total: 0 }) },
  );
  h.login();
  const resumes = page(h, "resumes");
  const pending = resumes.choose();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resumes.data.selecting, true);
  await resumes.choose();
  assert.equal(prompts, 1);
  chooser.fail({
    errMsg:
      "chooseMessageFile:fail api scope is not declared in the privacy agreement",
    errno: 112,
  });
  await pending;
  assert.equal(resumes.data.selecting, false);
  assert.equal(
    resumes.data.permissionIssue.code,
    "PRIVACY_DECLARATION_MISSING",
  );
  await resumes.load();
  assert.equal(
    resumes.data.permissionIssue.code,
    "PRIVACY_DECLARATION_MISSING",
  );
  resumes.setData({ actionError: "简历最大支持 10MB", permissionIssue: null });
  await resumes.load();
  assert.equal(resumes.data.actionError, "简历最大支持 10MB");
  assert(h.calls.every((call) => call.method === "GET"));
  resumes.onUnload();
});

test("selected resume reaches the existing signed upload and completion flow", async () => {
  const { h } = make(
    {
      chooseMessageFile: (options) =>
        options.success({
          tempFiles: [{ name: "简历.PDF", path: "/tmp/resume.pdf", size: 16 }],
        }),
    },
    {
      request(options) {
        if (options.url.endsWith("/resumes/upload-url"))
          ok(options, {
            asset_id: "file",
            method: "PUT",
            upload_url: "https://bucket.invalid/file",
            headers: { "Content-Type": "application/pdf" },
          });
        else if (options.method === "PUT") options.success({ statusCode: 200 });
        else if (options.method === "GET") ok(options, { items: [], total: 0 });
        else ok(options, {});
      },
    },
  );
  h.login();
  const resumes = page(h, "resumes");
  await resumes.choose();
  assert.equal(resumes.data.permissionIssue, null);
  assert.equal(resumes.data.actionError, "");
  assert.match(resumes.data.message, /简历已上传/);
  assert.equal(resumes.data.uploading, false);
  assert(h.calls.some((call) => call.url.endsWith("/media/file/complete")));
  resumes.onUnload();
});
