const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { harness } = require("./helpers.cjs");
function instance(def) {
  return {
    ...def,
    data: structuredClone(def.data),
    setData(v) {
      Object.assign(this.data, v);
    },
  };
}
const offer = "注册送3次通用面试权益";
const summary = (enabled = true) => ({
  code: "ABCDEFGH23",
  url: "https://ai-ms.me/login?invite=ABCDEFGH23",
  valid_invites: 2,
  current_rule_invites: 2,
  reward_count: 1,
  next_reward_in: 1,
  rules: {
    enabled,
    threshold: 3,
    inviter_rewards: { TEXT: 4, VOICE: 2, VIDEO: 1 },
    invitee_rewards: { TEXT: 0, VOICE: 1, VIDEO: 0 },
  },
  reward_records: [
    {
      id: "reward",
      usage_type: "INVITER_REWARD",
      credit_allocations: { TEXT: 4, VOICE: 2 },
      created_at: "2026-12-27T12:00:00Z",
    },
  ],
  recent: [
    { id: "friend", nickname: "好友", registered_at: "2026-12-27T12:00:00Z" },
  ],
});
const snapshot = {
  title: "一起练习面试",
  token: "public-invite-token",
  path: "/pages/share/index?s=public-invite-token",
  web_url: "https://ai-ms.me/shared/public-invite-token",
};

test("all registered pages support right-corner sharing without leaking private page arguments or screenshots", () => {
  const h = harness(),
    manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../miniprogram/app.json"), "utf8"),
    );
  for (const route of manifest.pages) {
    const p = instance(h.load(route));
    assert.equal(typeof p.onShareAppMessage, "function", route);
    const card = p.onShareAppMessage({ from: "menu" });
    assert(card.title.includes(offer), route);
    assert.match(card.path, /^\/pages\/(home|share)\/index/);
    assert(!/interview|resume|account|test-token/.test(card.path), route);
    assert.equal(card.imageUrl, "/assets/brand/tiantian-ai-interview.png");
  }
});
test("native share menu is enabled while existing lifecycle methods retain their context", () => {
  const calls = [],
    h = harness({ wx: { showShareMenu: (o) => calls.push(o) } }),
    { sharePage } = h.load("utils/sharePage");
  const p = instance(
    sharePage({
      data: {},
      onShow(arg) {
        this.seen = arg;
        return "existing";
      },
    }),
  );
  assert.equal(p.onShow("visible"), "existing");
  assert.equal(p.seen, "visible");
  assert.equal(calls[0].menus[0], "shareAppMessage");
});
test("profile replaces the legacy share/growth actions with the invitation centre", () => {
  const h = harness(),
    p = instance(h.load("pages/profile/index"));
  assert(
    p.data.menus.some((m) => m.page === "invitations" && m.name === "邀请好友"),
  );
  const view = fs.readFileSync(
    path.join(__dirname, "../miniprogram/pages/profile/index.wxml"),
    "utf8",
  );
  assert(!view.includes("分享给好友"));
  assert(!view.includes("我的成长成就"));
});
test("invitation preparation deduplicates concurrent requests and menu sharing carries the owner invite code", async () => {
  const h = harness(),
    api = h.login(),
    sharing = h.load("utils/sharing"),
    calls = [];
  api.request = async (url) => {
    calls.push(url);
    return summary();
  };
  api.post = async (url) => {
    calls.push(url);
    return snapshot;
  };
  const [a, b] = await Promise.all([
    sharing.prepareInvitation(),
    sharing.prepareInvitation(),
  ]);
  assert.equal(a, b);
  assert.deepEqual(calls, ["/invitations/me", "/shares"]);
  const card = sharing.menuCard();
  assert.match(card.path, /s=public-invite-token/);
  assert.match(card.path, /invite=ABCDEFGH23/);
  assert(card.title.startsWith(offer));
});
test("native share promise can wait for referral preparation without including access tokens", async () => {
  const h = harness(),
    api = h.login(),
    sharing = h.load("utils/sharing");
  api.request = async () => summary();
  api.post = async () => snapshot;
  const initial = sharing.menuCard();
  assert(initial.promise);
  const card = await initial.promise;
  assert.match(card.path, /invite=ABCDEFGH23/);
  assert(!card.path.includes("test-token"));
});
test("preparation cannot cache another owner code after logout or account switching", async () => {
  const h = harness(),
    api = h.login(),
    sharing = h.load("utils/sharing");
  let release;
  api.request = () => new Promise((r) => (release = r));
  let posts = 0;
  api.post = async () => {
    posts++;
    return snapshot;
  };
  const pending = sharing.prepareInvitation();
  h.login("10000099");
  release(summary());
  assert.equal(await pending, null);
  assert.equal(posts, 0);
  assert(!sharing.invitationCard().path.includes("ABCDEFGH23"));
});
test("referral is recorded before a delayed visit request and first touch cannot be overwritten", async () => {
  const h = harness(),
    api = h.load("utils/api"),
    sharing = h.load("utils/sharing");
  let release,
    calls = 0;
  api.post = () => {
    calls++;
    return new Promise((r) => (release = r));
  };
  const visiting = sharing.visit("source-token", { invite_code: "ABCDEFGH23" });
  assert.equal(sharing.pending().inviteCode, "ABCDEFGH23");
  assert.equal(
    sharing.visit("source-token", { invite_code: "OTHERNEW23" }),
    visiting,
  );
  assert.equal(calls, 1);
  sharing.rememberEntry({ invite: "OTHERNEW23" });
  assert.equal(sharing.pending().inviteCode, "ABCDEFGH23");
  release({ visit_id: "verified-visit" });
  await visiting;
  assert.equal(sharing.pending().visitId, "verified-visit");
});
test("warm starts preserve invitations even when a tab page is already loaded", () => {
  const h = harness(),
    app = h.load("app"),
    sharing = h.load("utils/sharing");
  app.onShow({ query: { invite: "ABCDEFGH23" } });
  assert.equal(sharing.pending().inviteCode, "ABCDEFGH23");
  app.onShow({ query: { invite: "OTHERNEW23" } });
  assert.equal(sharing.pending().inviteCode, "ABCDEFGH23");
});
for (const channel of ["phone", "wechat"])
  test(
    channel + " registration includes the remembered invitation code",
    async () => {
      const h = harness(),
        api = h.load("utils/api"),
        sharing = h.load("utils/sharing"),
        p = instance(h.load("pages/login/index"));
      sharing.rememberEntry({ invite: "ABCDEFGH23" });
      p.onLoad();
      p.setData({
        accepted: true,
        phone: "13800138000",
        phoneValid: true,
        code: "123456",
      });
      const calls = [];
      api.post = async (url, body) => {
        calls.push({ url, body });
        return { user: { uid: "10000009" } };
      };
      p.finish = async () => {};
      if (channel === "phone") {
        p.setData({ loginMode: "REGISTER" });
        p.phoneProof = {
          phone: "13800138000",
          mode: "REGISTER",
          challengeId: "proof",
        };
        await p.phoneSubmit();
      } else {
        h.load("utils/wechatRegistration").remember({
          registration_ticket: "t".repeat(48),
          expires_in: 300,
        });
        p.smsProof = { phone: "13800138000", challengeId: "proof" };
        await p.registerPhone();
      }
      assert.equal(calls[0].body.invite_code, "ABCDEFGH23");
      p.onUnload();
    },
  );
test("invitation centre displays server-provided thresholds, rewards, and disabled campaign state", async () => {
  const h = harness(),
    api = h.login();
  let current = summary();
  api.request = async () => current;
  api.post = async () => snapshot;
  const p = instance(h.load("pages/invitations/index"));
  p.onLoad();
  await p.onShow();
  assert.equal(p.data.invitation.rules.threshold, 3);
  assert.match(p.data.inviterReward, /文字面试 4 次/);
  assert.match(p.data.inviteeReward, /语音面试 1 次/);
  assert.equal(p.data.rewardRows.length, 1);
  assert.equal(p.data.recentRows[0].nickname, "好友");
  h.load("utils/clipboard").copyText = async () => {
    throw new Error("privacy denied");
  };
  await p.copy();
  assert(p.data.copyFallback.includes(offer));
  assert(p.data.copyFallback.includes(current.url));
  current = summary(false);
  await p.load();
  assert.equal(p.data.enabled, false);
  assert.equal(p.data.rewardRows.length, 1);
  p.onUnload();
});
test("gift claim is present in every copied, timeline and native title without duplication", () => {
  const h = harness(),
    sharing = h.load("utils/sharing");
  assert(sharing.timeline({ title: "公开报告" }).title.includes(offer));
  assert(sharing.copyContent(snapshot).includes(offer));
  assert(sharing.copyContent(snapshot).includes("本服务内容由AI生成"));
  assert.equal(sharing.title(sharing.title("分享")).split(offer).length, 2);
});

test("successful registration consumes its invitation so the next account cannot inherit the previous inviter", async () => {
  const h = harness(),
    sharing = h.load("utils/sharing");
  sharing.rememberEntry({ invite: "ABCDEFGH23" });
  h.login();
  await sharing.completeAttribution();
  assert.equal(sharing.pending(), null);
  sharing.rememberEntry({ invite: "ABCDEFGH23" });
  assert.equal(sharing.pending(), null);
  h.load("utils/api").clearSession();
  sharing.rememberEntry({ invite: "OTHERNEW23" });
  assert.equal(sharing.pending().inviteCode, "OTHERNEW23");
});

test("invitation centre clears another accounts code and reward records before fetching the new owner", async () => {
  const h = harness(),
    api = h.login();
  api.request = async () => summary();
  api.post = async () => snapshot;
  const p = instance(h.load("pages/invitations/index"));
  p.onLoad();
  await p.onShow();
  assert(p.data.invitation);
  h.login("10000099");
  let release;
  api.request = () => new Promise((r) => (release = r));
  const loading = p.load();
  assert.equal(p.data.invitation, null);
  assert.equal(p.data.rewardRows.length, 0);
  p.onUnload();
  release(summary());
  await loading;
  assert.equal(p.data.invitation, null);
});
test("posters always draw the signup offer and long shared content cannot collide with the QR code", async () => {
  const texts = [],
    ctx = {
      measureText: (t) => ({ width: t.length * 28 }),
      fillText: (text, x, y) => texts.push({ text, x, y }),
      fillRect() {},
      drawImage(_image, _x, y) {
        if (y === 805) assert(texts.every((t) => t.y < 805));
      },
    };
  const canvas = {
    getContext: () => ctx,
    createImage() {
      return {
        set src(v) {
          this.onload();
        },
      };
    },
  };
  const h = harness({
    wx: {
      downloadFile: (o) =>
        o.success({ statusCode: 200, tempFilePath: "/synthetic-code.png" }),
      canvasToTempFilePath: (o) =>
        o.success({ tempFilePath: "/synthetic-poster.png" }),
    },
  });
  h.login();
  const page = {
    createSelectorQuery: () => ({
      select() {
        return this;
      },
      fields() {
        return this;
      },
      exec(cb) {
        cb([{ node: canvas }]);
      },
    }),
  };
  const result = await h
    .load("utils/sharePoster")
    .poster(page, {
      ...snapshot,
      title: "分享面试题".repeat(20),
      nickname: "用户",
      score: 80,
      question: "通过分析边界和测试验证结果。".repeat(80),
      dimensions: [{ name: "表达结构", score: 80 }],
    });
  assert.equal(result, "/synthetic-poster.png");
  assert(texts.some((t) => t.text === offer));
  assert(texts.some((t) => t.text === "本服务内容由AI生成"));
});
