const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  { harness } = require("./helpers.cjs");
function instance(def) {
  const p = {
    ...def,
    data: structuredClone(def.data),
    setData(values) {
      for (const [key, value] of Object.entries(values)) {
        const keys = key.replace(/\[(\d+)\]/g, ".$1").split(".");
        let target = this.data;
        for (const item of keys.slice(0, -1)) target = target[item];
        target[keys.at(-1)] = value;
      }
    },
  };
  return p;
}
const event = (field, value) => ({
  currentTarget: { dataset: { field } },
  detail: { value },
});
const tick = () => new Promise((r) => setTimeout(r, 0));

test("only a genuinely new registered account enters WeChat profile onboarding", async () => {
  const nav = [],
    h = harness({
      wx: {
        redirectTo: (o) => nav.push(o.url),
        switchTab: (o) => nav.push(o.url),
      },
    });
  const api = h.load("utils/api");
  h.load("utils/sharing").claim = async () => {};
  const page = instance(h.load("pages/login/index")),
    result = {
      access_token: "new-token",
      expires_in: 3600,
      user: { uid: "10000009", nickname: "新用户" },
      consents_recorded: true,
      is_new_user: true,
    };
  await page.finish(result);
  assert.equal(nav[0], "/pages/account/index?onboarding=1");
  assert.equal(api.session().user.uid, "10000009");
  nav.length = 0;
  await page.finish({
    ...result,
    is_new_user: false,
    user: { uid: "10000009", nickname: "自己设置的昵称" },
  });
  assert.equal(nav[0], "/pages/home/index");
  assert.equal(api.session().user.nickname, "自己设置的昵称");
});

test("avatar upload and nickname edit persist through shared Web account endpoints", async () => {
  const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]).buffer,
    h = harness({ bytes });
  const api = h.login(),
    calls = [],
    metadata = [];
  let user = {
    ...api.session().user,
    avatar_url: "/old.jpg",
    phone_verified: true,
    login_phone: "13800138000",
  };
  api.request = async (url, options) => {
    calls.push([url, options]);
    if (url === "/users/me/avatar") {
      user.avatar_url = "/new.jpg";
      return user;
    }
    if (options?.method === "PATCH") {
      user.nickname = options.data.nickname;
      return user;
    }
    return user;
  };
  h.load("utils/upload").upload = async (file, body) => {
    metadata.push(body);
    return { asset_id: "avatar-asset" };
  };
  const p = instance(h.load("pages/account/index"));
  p.onLoad({});
  await p.onShow();
  p.chooseAvatar({ detail: { avatarUrl: "wxfile://avatar" } });
  p.input(event("nickname", "微信新昵称"));
  await p.saveProfile();
  assert.equal(metadata[0].media_type, "AVATAR");
  assert(
    calls.some(
      ([url, o]) =>
        url === "/users/me/avatar" && o.data.asset_id === "avatar-asset",
    ),
  );
  assert.equal(api.session().user.nickname, "微信新昵称");
  assert.equal(api.session().user.avatar_url, "/new.jpg");
  p.onUnload();
});

test("phone changes require original and target verification and rotate the login token", async () => {
  const h = harness(),
    api = h.login(),
    calls = [];
  let user = {
    ...api.session().user,
    phone_verified: true,
    login_phone: "13800138000",
  };
  api.request = async () => user;
  api.post = async (url, body, o) => {
    calls.push({ url, body, key: o.key });
    if (url.endsWith("sms-code"))
      return { challenge_id: body.phone_role + "-proof", resend_after: 60 };
    return {
      access_token: "rotated-token",
      expires_in: 3600,
      user: { ...user, login_phone: body.phone },
    };
  };
  const p = instance(h.load("pages/account/index"));
  p.onLoad({});
  await p.onShow();
  p.phoneOpen();
  p.input(event("phone", "13900139000"));
  p.input(event("code", "123456"));
  await p.savePhone();
  assert.equal(calls.length, 0);
  await p.sendCode({ currentTarget: { dataset: { role: "CURRENT" } } });
  await p.sendCode({ currentTarget: { dataset: { role: "TARGET" } } });
  p.input(event("oldCode", "234567"));
  await p.savePhone();
  const saved = calls.find((c) => c.url.endsWith("phone-change"));
  assert.equal(saved.body.current_challenge_id, "CURRENT-proof");
  assert.equal(saved.body.challenge_id, "TARGET-proof");
  assert.equal(saved.body.current_code, "234567");
  assert.equal(api.session().token, "rotated-token");
  p.onUnload();
});

test("binding SMS retries keep their idempotency key and cannot reuse a proof for another phone", async () => {
  const h = harness(),
    api = h.login(),
    keys = [];
  api.request = async () => ({ ...api.session().user, phone_verified: false });
  let count = 0;
  api.post = async (url, body, o) => {
    keys.push(o.key);
    if (++count === 1)
      throw Object.assign(new Error("network"), { code: "NETWORK_ERROR" });
    return { challenge_id: "proof", resend_after: 60 };
  };
  const p = instance(h.load("pages/account/index"));
  p.onLoad({});
  await p.onShow();
  p.phoneOpen();
  p.input(event("phone", "13800138000"));
  await p.sendCode({ currentTarget: { dataset: {} } });
  await p.sendCode({ currentTarget: { dataset: {} } });
  assert.equal(keys[0], keys[1]);
  p.input(event("phone", "13900139000"));
  p.input(event("code", "123456"));
  await p.savePhone();
  assert.equal(keys.length, 2);
  p.onUnload();
});

test("an old profile response cannot replace the newly signed-in account", async () => {
  const h = harness(),
    api = h.login(),
    user = { ...api.session().user, nickname: "旧账号" };
  h.login("10000001");
  assert.equal(api.updateUser(user), false);
  assert.notEqual(api.session().user.nickname, "旧账号");
});

test("the library is a real bottom tab and historical navigation keeps its tab indices", () => {
  const root = path.resolve(__dirname, "../miniprogram"),
    app = JSON.parse(fs.readFileSync(path.join(root, "app.json")));
  assert.equal(app.tabBar.list[1].pagePath, "pages/library/index");
  assert.equal(app.tabBar.list.length, 4);
  const h = harness(),
    tabs = h.load("custom-tab-bar/index");
  assert.equal(tabs.data.items[1].path, "/pages/library/index");
  assert.equal(tabs.data.items[3].path, "/pages/profile/index");
});

test("company changes cannot display late questions from the previous filter", async () => {
  const h = harness(),
    api = h.login();
  let left;
  api.request = (url) =>
    url.includes("/left/")
      ? new Promise((resolve) => (left = resolve))
      : Promise.resolve({
          items: [{ id: "right", question_text: "新公司题目" }],
          total: 1,
        });
  const p = instance(h.load("pages/library/index"));
  p.onLoad();
  p.data.position = "BACKEND";
  p.data.company = { id: "left" };
  const waiting = p.loadQuestions(p.revision, 1);
  p.revision++;
  p.data.company = { id: "right" };
  await p.loadQuestions(p.revision, 1);
  left({ items: [{ id: "left" }], total: 1 });
  await waiting;
  assert.equal(p.data.questions[0].id, "right");
  p.onUnload();
});

test("masked questions open the VIP guide and never call the start endpoint", async () => {
  const h = harness(),
    api = h.login();
  const p = instance(h.load("pages/library/index"));
  p.onLoad();
  p.data.questions = [{ id: "locked", masked: true }];
  let opened = 0;
  p.openVip = async () => opened++;
  let started = 0;
  api.post = async () => started++;
  await p.answer({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(opened, 1);
  assert.equal(started, 0);
  p.onUnload();
});

test("answering an old practice creates a new idempotent session with restart", async () => {
  const nav = [],
    h = harness({ wx: { navigateTo: (o) => nav.push(o.url) } }),
    api = h.login(),
    calls = [];
  api.post = async (url, body, o) => {
    calls.push({ url, body, key: o.key });
    return { id: "new-session" };
  };
  const p = instance(h.load("pages/library/index"));
  p.onLoad();
  p.data.history = [
    {
      id: "old-session",
      question_id: "question",
      company_id: "company",
      position_code: "BACKEND",
    },
  ];
  await p.answer({ currentTarget: { dataset: { index: 0, history: "yes" } } });
  assert.equal(calls[0].body.restart, true);
  assert.equal(calls[0].body.question_id, "question");
  assert(nav[0].includes("new-session"));
  p.onUnload();
});

test("practice voice appends editable text and never automatically submits the answer", async () => {
  const h = harness(),
    api = h.login(),
    hooks = {},
    updates = [],
    texts = [];
  const recorder = {
    onStart: (f) => (hooks.start = f),
    onStop: (f) => (hooks.stop = f),
    onError: (f) => (hooks.error = f),
    offStart() {},
    offStop() {},
    offError() {},
    onFrameRecorded: (f) => (hooks.frame = f),
    offFrameRecorded() {},
    start() {
      hooks.start();
      hooks.frame({frameBuffer: new ArrayBuffer(3200)});
    },
    stop() {
      hooks.stop({ tempFilePath: "/synthetic.mp3", duration: 1000 });
    },
  };
  h.wx.getRecorderManager = () => recorder;
  h.wx.env = {USER_DATA_PATH: "/synthetic"};
  h.wx.getFileSystemManager = () => ({writeFile: (o) => o.success(), unlink() {}});
  h.load("utils/consent").authorizeMedia = async () => {};
  h.load("utils/upload").upload = async (_, body) => {
    assert.equal(body.practice_session_id, "session");
    return { asset_id: "voice" };
  };
  const calls = [];
  api.post = async (url, body) => {
    calls.push({ url, body });
    return { text: "语音识别内容" };
  };
  const { PracticeVoice } = h.load("features/practice/voice"),
    voice = new PracticeVoice(
      (v) => updates.push(v),
      (t, r) => texts.push([t, r]),
    );
  await voice.start("session", 2);
  voice.stop();
  await tick();
  await tick();
  assert.equal(texts[0][0], "语音识别内容");
  assert.equal(texts[0][1], 2);
  assert(calls[0].url.endsWith("/transcriptions"));
  assert(!calls.some((c) => c.url.endsWith("/answers")));
  voice.dispose();
});

test("native profile uses chooseAvatar and nickname inputs without deprecated profile APIs", () => {
  const root = path.resolve(__dirname, "../miniprogram"),
    xml = fs.readFileSync(path.join(root, "pages/account/index.wxml"), "utf8");
  assert(xml.includes('open-type="chooseAvatar"'));
  assert(xml.includes('type="nickname"'));
  for (const file of ["pages/account/index.js", "pages/login/index.js"])
    assert(
      !fs
        .readFileSync(path.join(root, file), "utf8")
        .includes("wx.getUserProfile"),
    );
});

test("Web entry is available to guests and never includes login tokens or untrusted URLs", () => {
  const nav = [],
    h = harness({ wx: { navigateTo: (o) => nav.push(o.url) } }),
    helper = h.load("utils/webEntry");
  helper.openWeb();
  assert.equal(helper.WEB_URL, "https://ai-ms.me/");
  assert.equal(nav[0], "/pages/web/index");
  const p = instance(h.load("pages/web/index"));
  p.onLoad({ url: "https://example.invalid/?token=secret" });
  assert.equal(p.data.url, "https://ai-ms.me/");
  assert(!p.data.url.includes("token"));
  p.failed();
  assert.equal(p.data.failed, true);
  p.retry();
  assert.equal(p.data.failed, false);
});

test("Web entry clipboard failure leaves a selectable URL instead of a native privacy exception", async () => {
  const h = harness();
  h.load("utils/clipboard").copyText = async () => {
    throw new Error("privacy not declared");
  };
  const p = instance(h.load("pages/web/index"));
  p.onLoad();
  await p.copy();
  assert.match(p.data.copyHint, /长按/);
  assert.equal(p.data.url, "https://ai-ms.me/");
  p.onUnload();
});

test("five-star experience feedback links the practice flow and optional comment to a stable request", async () => {
  const h = harness(),
    api = h.login(),
    calls = [];
  api.request = async () => ({ feedback: null });
  let first = true;
  api.post = async (url, body, options) => {
    calls.push({ url, body, key: options.key });
    if (first) {
      first = false;
      throw new Error("lost response");
    }
    return {};
  };
  const def = h.load("components/experience-feedback/index"),
    p = instance({ ...def.methods, data: def.data });
  p.properties = {
    ready: true,
    practiceSessionId: "practice-flow",
    interviewId: "",
  };
  p.alive = true;
  await p.check();
  assert.equal(p.data.open, true);
  await p.submit();
  assert.equal(calls.length, 0);
  for (let index = 0; index < 5; index++)
    p.rate({ currentTarget: { dataset: { index, score: (index % 5) + 1 } } });
  p.input({ detail: { value: "建议改进语音识别" } });
  await p.submit();
  await p.submit();
  assert.equal(calls[0].body.practice_session_id, "practice-flow");
  assert.equal(calls[0].body.comment, "建议改进语音识别");
  assert.equal(calls[0].key, calls[1].key);
  assert.equal(p.data.open, false);
});

test("hiding a practice recording prevents a late transcript from altering the draft", async () => {
  const h = harness(),
    api = h.login(),
    hooks = {},
    texts = [];
  const recorder = {
    onStart: (f) => (hooks.start = f),
    onStop: (f) => (hooks.stop = f),
    onError() {},
    offStart() {},
    offStop() {},
    offError() {},
    onFrameRecorded: (f) => (hooks.frame = f),
    offFrameRecorded() {},
    start() {
      hooks.start();
      hooks.frame({frameBuffer: new ArrayBuffer(3200)});
    },
    stop() {
      hooks.stop({ tempFilePath: "/synthetic.mp3", duration: 1000 });
    },
  };
  h.wx.getRecorderManager = () => recorder;
  h.wx.env = {USER_DATA_PATH: "/synthetic"};
  h.wx.getFileSystemManager = () => ({writeFile: (o) => o.success(), unlink() {}});
  h.load("utils/consent").authorizeMedia = async () => {};
  let release;
  h.load("utils/upload").upload = () =>
    new Promise((r) => (release = () => r({ asset_id: "voice" })));
  api.post = async () => ({ text: "不应追加的旧回答" });
  const { PracticeVoice } = h.load("features/practice/voice"),
    voice = new PracticeVoice(
      () => {},
      (t) => texts.push(t),
    );
  await voice.start("session", 1);
  voice.stop();
  await tick();
  voice.cancel();
  release();
  await tick();
  assert.equal(texts.length, 0);
  voice.dispose();
});
