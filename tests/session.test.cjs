const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
function setup(request, wx = {}) {
  const audio = {
    obeyMuteSwitch: false,
    onEnded() {},
    onError() {},
    stop() {},
    destroy() {},
    play() {},
  };
  const recorder = {
    onStart() {},
    onStop() {},
    onError() {},
    offStart() {},
    offStop() {},
    offError() {},
    stop() {},
  };
  const h = harness({
    request,
    console: { log() {}, warn() {}, error() {} },
    wx: {
      createInnerAudioContext: () => audio,
      getRecorderManager: () => recorder,
      ...wx,
    },
  });
  h.login();
  const definition = h.load("pages/session/index");
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
  for (const [name, fn] of Object.entries(definition))
    if (typeof fn === "function") page[name] = fn.bind(page);
  page.onLoad({ id: "interview" });
  page._visible = true;
  return { h, page };
}
const row = (turn = "turn-1", status = "IN_PROGRESS") => ({
  id: "interview",
  status,
  job_title: "Python 工程师",
  mode: "TEXT",
  elapsed_seconds: 10,
  config: { duration_minutes: 15 },
  current_question: {
    id: turn,
    status: "WAITING_ANSWER",
    question: "介绍你的项目",
  },
});
const ok = (options, data) =>
  options.success({ statusCode: 200, data: { code: "OK", data } });

test("an interrupted answer retries with its original key, while keeping the draft", async () => {
  let failed = true;
  const { h, page } = setup((options) => {
    if (options.url.endsWith("/submit")) {
      if (failed) options.fail({ errMsg: "request:fail timeout" });
      else ok(options, { task_id: "task" });
    } else if (options.url.endsWith("/turns")) ok(options, { items: [] });
    else ok(options, row());
  });
  page.apply(row());
  page.input({ detail: { value: "我负责 API 的事务与缓存设计。" } });
  await page.submit();
  assert.match(page.data.error, /超时/);
  assert(h.storage.get("interviewer.answer.interview.turn-1").text);
  failed = false;
  await page.submit();
  const submits = h.calls.filter((c) => c.url && c.url.endsWith("/submit"));
  assert.equal(submits.length, 2);
  assert.equal(
    submits[0].header["Idempotency-Key"],
    submits[1].header["Idempotency-Key"],
  );
  page.onUnload();
});

test("server recovery restores the current draft, and advancing removes its saved media", () => {
  const { h, page } = setup((options) => ok(options, { items: [] }));
  h.storage.set("interviewer.answer.interview.turn-1", {
    text: "尚未提交的回答",
    media: { path: "/saved/answer.mp3", turnId: "turn-1" },
    inputMode: "TEXT",
  });
  page.apply(row());
  assert.equal(page.data.text, "尚未提交的回答");
  assert.equal(page.data.media.path, "/saved/answer.mp3");
  page.apply(row("turn-2"));
  assert.equal(page.data.text, "");
  assert.equal(page.data.media, null);
  assert.equal(h.storage.has("interviewer.answer.interview.turn-1"), false);
  assert.deepEqual(h.removedFiles, ["/saved/answer.mp3"]);
  page.onUnload();
});

test("pausing preserves the answer and stops local elapsed time", () => {
  const { h, page } = setup((options) => ok(options, { items: [] }));
  page.apply(row());
  page.input({ detail: { value: "保留这个草稿" } });
  page.apply(row("turn-1", "PAUSED"));
  page._syncedAt = Date.now() - 60000;
  page.tick();
  assert.equal(page.data.elapsed, "00:10");
  assert.equal(page.data.text, "保留这个草稿");
  assert(h.storage.get("interviewer.answer.interview.turn-1").text);
  page.onUnload();
});

test("native media diagnostics persist through polling and text fallback clears the permission issue", () => {
  const { page } = setup((options) => ok(options, { items: [] }));
  const voice = { ...row(), mode: "VOICE" };
  page.apply(voice);
  page._onRecordError({ errMsg: "start:fail auth deny", errno: 103 });
  assert.equal(page.data.permissionIssue.scope, "scope.record");
  assert.match(page.data.permissionIssue.detail, /errno=103/);
  page.apply(voice);
  assert.equal(page.data.permissionIssue.settingsTarget, "mini");
  page.setInputMode();
  assert.equal(page.data.inputMode, "TEXT");
  assert.equal(page.data.permissionIssue, null);
  page.onUnload();
});

test("video start identifies microphone native failures instead of always blaming the camera", async () => {
  const { page } = setup(
    (options) =>
      ok(options, {
        policy_version: "1.0",
        items: [
          { consent_type: "MICROPHONE", policy_version: "1.0" },
          { consent_type: "CAMERA", policy_version: "1.0" },
        ],
      }),
    {
      getPrivacySetting: (options) =>
        options.success({ needAuthorization: false }),
      getSetting: (options) =>
        options.success({
          authSetting: { "scope.record": true, "scope.camera": true },
        }),
      createCameraContext: () => ({
        startRecord: (options) =>
          options.fail({
            errMsg: "startRecord:fail not allowed to use microphone.",
          }),
      }),
    },
  );
  page.apply({ ...row(), mode: "VIDEO" });
  page.cameraReady();
  await page.record();
  assert.equal(page.data.permissionIssue.scope, "scope.record");
  assert.equal(page.data.recording, false);
  assert.equal(page._startingRecord, false);
  page.onUnload();
});

test("leaving the session while authorization is pending prevents a late recording start", async () => {
  let authorize;
  let recordings = 0;
  const { page } = setup(
    (options) =>
      ok(options, {
        policy_version: "1.0",
        items: [{ consent_type: "MICROPHONE", policy_version: "1.0" }],
      }),
    {
      getPrivacySetting: (options) =>
        options.success({ needAuthorization: false }),
      authorize(options) {
        authorize = options;
      },
    },
  );
  page._recorder.start = () => {
    recordings++;
  };
  page.apply({ ...row(), mode: "VOICE" });
  const pending = page.record();
  await new Promise((resolve) => setImmediate(resolve));
  page.setInputMode();
  assert.equal(page.data.inputMode, "VOICE");
  page._visible = false;
  authorize.success({});
  await pending;
  assert.equal(recordings, 0);
  assert.equal(page._startingRecord, false);
  page.onUnload();
});
