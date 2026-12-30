const { AI_CONTENT_NOTICE } = require("../data/aiDisclosure.js");
const api = require("./api.js");
const pendingKey = "interviewer.share.entry";
const WELCOME_OFFER = "注册送3次通用面试权益";
const IMAGE = "/assets/brand/tiantian-ai-interview.png";
let prepared = null,
  preparing = null;
const entryRequests = new Map();
const visits = new Map();
const context = () => ({ uid: api.session()?.user.uid, origin: api.baseUrl() });
const same = (value) =>
  value &&
  value.uid === api.session()?.user.uid &&
  value.origin === api.baseUrl();
const inviteCode = (value) =>
  typeof value === "string" && /^[A-Za-z0-9]{6,24}$/.test(value)
    ? value.toUpperCase()
    : "";
const shareToken = (value) =>
  typeof value === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(value)
    ? value
    : "";
function visitorId() {
  let value = wx.getStorageSync("interviewer.share.visitor");
  if (!value) {
    value = api.nonce() + "-" + api.nonce();
    wx.setStorageSync("interviewer.share.visitor", value);
  }
  return value;
}
function pending() {
  const value = wx.getStorageSync(pendingKey);
  if (
    value &&
    value.expires > Date.now() &&
    (!value.origin || value.origin === api.baseUrl())
  )
    return value;
  if (value) wx.removeStorageSync(pendingKey);
  return null;
}
function rememberEntry(options = {}) {
  const code = inviteCode(options.invite);
  if (code && !api.session() && !pending())
    wx.setStorageSync(pendingKey, {
      inviteCode: code,
      token: shareToken(options.s) || undefined,
      expires: Date.now() + 7 * 86400000,
      origin: api.baseUrl(),
    });
}
function visit(token, snapshot) {
  let value = pending();
  if (!value && !api.session()) {
    value = {
      token,
      inviteCode: inviteCode(snapshot.invite_code),
      expires: Date.now() + 7 * 86400000,
      origin: api.baseUrl(),
    };
    wx.setStorageSync(pendingKey, value);
  }
  const origin = api.baseUrl(),
    key = origin + ":" + token;
  if (visits.has(key)) return visits.get(key);
  const work = (async () => {
    const result = await api.post(
      "/shares/" + encodeURIComponent(token) + "/visits",
      { visitor_id: visitorId() },
      { auth: false },
    );
    value = pending();
    if (origin === api.baseUrl() && value?.token === token)
      wx.setStorageSync(pendingKey, { ...value, visitId: result.visit_id });
    if (api.session()) {
      if (pending()?.token === token) await claim();
      else if (!pending())
        await api.post("/shares/" + encodeURIComponent(token) + "/claim", {
          visit_id: result.visit_id,
          visitor_id: visitorId(),
        });
    }
    return result;
  })();
  visits.set(key, work);
  work
    .finally(() => {
      if (visits.get(key) === work) visits.delete(key);
    })
    .catch(() => {});
  return work;
}

function enter(options = {}) {
  rememberEntry(options);
  let scene = "";
  try {
    scene = options.scene ? decodeURIComponent(options.scene) : "";
  } catch (_) {}
  const token =
    shareToken(options.s) || (scene.length >= 16 ? shareToken(scene) : "");
  if (!token) return Promise.resolve();
  const key = api.baseUrl() + ":" + token;
  if (!entryRequests.has(key)) {
    const request = api
      .request("/shares/" + encodeURIComponent(token), { auth: false })
      .then((snapshot) => visit(token, snapshot))
      .finally(() => entryRequests.delete(key));
    entryRequests.set(key, request);
  }
  return entryRequests.get(key);
}
async function claim() {
  const value = pending();
  if (!value?.token || !value.visitId || !api.session()) return;
  await api.post("/shares/" + encodeURIComponent(value.token) + "/claim", {
    visit_id: value.visitId,
    visitor_id: visitorId(),
  });
}
async function completeAttribution() {
  const value = pending(),
    owner = context();
  if (!value || !owner.uid) return;
  // A completed registration must not leave its inviter attached to the next
  // person using the same device. Preserve only the in-flight analytics receipt.
  wx.removeStorageSync(pendingKey);
  if (!value.token) return;
  const result = value.visitId
    ? { visit_id: value.visitId }
    : await visits.get(owner.origin + ":" + value.token);
  if (same(owner) && result?.visit_id)
    await api.post("/shares/" + encodeURIComponent(value.token) + "/claim", {
      visit_id: result.visit_id,
      visitor_id: visitorId(),
    });
}
function create(scene = "INVITE", values = {}) {
  if (!api.ensureLogin()) return;
  const query = Object.entries({ scene, ...values })
    .filter(([, v]) => v)
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
    .join("&");
  wx.navigateTo({ url: "/pages/share-create/index?" + query });
}
// Local fallbacks also cover anonymous shares and cached links from older servers.
const SHARE_COPY = {
  INVITE: [
    "面试怕被追问？先和AI练一场",
    "简历上的经历，面试时怎么讲清楚？围绕目标岗位和经历，练回答、接追问，答完再看复盘建议。",
  ],
  REPORT: [
    "我的AI面试复盘来了，你也来练一场？",
    "哪些回答讲清楚了，哪些还值得展开？我刚完成了一场AI模拟面试，也邀请你来练练自己的表达。",
  ],
  CHALLENGE: [
    "这道面试题，你能接住几轮追问？",
    "别只在心里想答案。说清思路，接住AI的追问，答完查看复盘建议。换作是你，会怎么答？",
  ],
  BANK: [
    "大厂面试题，先来实战答一遍",
    "看过答案，不如亲自答一遍。从这道题开始，练思路、练表达，再看看AI会怎么追问。",
  ],
  ACHIEVEMENT: [
    "面试表达靠练习，一起来打卡？",
    "把脑海里的思路，练成能说清楚的回答。这是我的面试练习记录，邀请你一起积累进步。",
  ],
  HELP: [
    "这道面试题，帮我看看怎么答更清楚？",
    "同一道题，也许你有不同的思路。来看看题目，给我一点建议，也可以自己试着答一遍。",
  ],
};
function title(value, scene) {
  value = SHARE_COPY[scene]?.[0] || value || SHARE_COPY.INVITE[0];
  return value.includes(WELCOME_OFFER) ? value : WELCOME_OFFER + "｜" + value;
}
function headline(value, scene) {
  return title(value, scene)
    .replace(WELCOME_OFFER, "")
    .replace(/^[｜|\s]+/, "");
}
function description(snapshot) {
  return (
    snapshot?.description ||
    SHARE_COPY[snapshot?.scene]?.[1] ||
    SHARE_COPY.INVITE[1]
  );
}
function currentPrepared() {
  return same(prepared) ? prepared : null;
}
function publicPath(path) {
  const value = String(path || ""),
    route = value.split("?")[0];
  if (!["/pages/home/index", "/pages/share/index"].includes(route))
    return "/pages/home/index";
  const values = {};
  for (const pair of (value.split("?")[1] || "").split("&")) {
    try {
      const at = pair.indexOf("=");
      if (at > 0)
        values[decodeURIComponent(pair.slice(0, at))] = decodeURIComponent(
          pair.slice(at + 1),
        );
    } catch (_) {}
  }
  const params = [];
  if (route === "/pages/share/index" && !shareToken(values.s))
    return "/pages/home/index";
  if (shareToken(values.s)) params.push("s=" + encodeURIComponent(values.s));
  if (inviteCode(values.invite))
    params.push("invite=" + inviteCode(values.invite));
  return route + (params.length ? "?" + params.join("&") : "");
}
function card(snapshot) {
  const current = currentPrepared(),
    code = inviteCode(current?.summary?.code);
  let path = publicPath(
    snapshot?.path ||
      (snapshot?.token
        ? "/pages/share/index?s=" + encodeURIComponent(snapshot.token)
        : "/pages/home/index"),
  );
  if (code) {
    path = path
      .replace(/([?&])invite=[^&]*&?/, (_, lead) => (lead === "?" ? "?" : ""))
      .replace(/[?&]$/, "");
    path += (path.includes("?") ? "&" : "?") + "invite=" + code;
  }
  return {
    title: title(snapshot?.title, snapshot?.scene),
    path,
    imageUrl: IMAGE,
  };
}
function invitationCard() {
  return card(currentPrepared()?.snapshot);
}
function prepareInvitation(options = {}) {
  const owner = context();
  if (!owner.uid) return Promise.resolve(null);
  if (options.summary && same(owner) && inviteCode(options.summary.code))
    prepared = {
      ...(currentPrepared() || {}),
      ...owner,
      summary: options.summary,
    };
  const cached = currentPrepared();
  if (!options.refresh && cached?.snapshot && cached.until > Date.now())
    return Promise.resolve(cached);
  if (preparing && same(preparing)) return preparing.promise;
  const work = (async () => {
    const summary = options.summary || (await api.request("/invitations/me"));
    if (!same(owner)) return null;
    if (!inviteCode(summary.code))
      throw new Error("邀请信息暂不可用，请稍后重试");
    prepared = { ...owner, summary };
    const body = { scene: "INVITE" };
    const snapshot = await api.post("/shares", body, {
      key: api.actionKey(
        "menu-invite-" + owner.uid + "-" + Math.floor(Date.now() / 86400000),
        body,
      ),
    });
    if (!same(owner)) return null;
    if (!shareToken(snapshot.token))
      throw new Error("邀请分享尚未准备好，请重试");
    prepared = { ...owner, summary, snapshot, until: Date.now() + 5 * 60000 };
    return prepared;
  })();
  const flight = { ...owner, promise: work };
  preparing = flight;
  work
    .finally(() => {
      if (preparing === flight) preparing = null;
    })
    .catch(() => {});
  return work;
}
function menuCard(original) {
  const base = original ? card(original) : invitationCard();
  if (!api.session() || currentPrepared()?.snapshot) return base;
  const owner = context();
  // The native share sheet accepts a three-second promise; keep a bounded
  // fallback so a network outage never disables sharing the mini program.
  let timer;
  const promise = Promise.race([
    prepareInvitation()
      .then(() =>
        same(owner)
          ? original
            ? card(original)
            : invitationCard()
          : { title: title(), path: "/pages/home/index", imageUrl: IMAGE },
      )
      .catch(() =>
        same(owner)
          ? base
          : { title: title(), path: "/pages/home/index", imageUrl: IMAGE },
      ),
    new Promise((resolve) => {
      timer = setTimeout(
        () =>
          resolve(
            same(owner)
              ? original
                ? card(original)
                : invitationCard()
              : { title: title(), path: "/pages/home/index", imageUrl: IMAGE },
          ),
        2400,
      );
    }),
  ]).finally(() => clearTimeout(timer));
  return { ...base, promise };
}
function timeline(value = {}, scene) {
  const content = card({
    title: value.title,
    scene,
    path: "/pages/share/index?" + (value.query || ""),
  });
  return {
    ...value,
    title: content.title,
    query: content.path.split("?")[1] || "",
    imageUrl: IMAGE,
  };
}
function showMenu(timelineEnabled = false) {
  if (typeof wx.showShareMenu !== "function") return;
  try {
    wx.showShareMenu({
      withShareTicket: true,
      menus: timelineEnabled
        ? ["shareAppMessage", "shareTimeline"]
        : ["shareAppMessage"],
      fail() {},
    });
  } catch (_) {}
}
function copyContent(snapshot) {
  return [
    title(snapshot?.title, snapshot?.scene),
    snapshot?.question || "",
    description(snapshot),
    snapshot?.score == null ? "" : "训练评分：" + snapshot.score,
    "点开链接，先练一场：",
    snapshot?.web_url || "https://ai-ms.me/",
    AI_CONTENT_NOTICE + " · AI提问与复盘仅供练习参考",
    "天天AI面试 · 让下一场面试，多一份准备",
  ]
    .filter(Boolean)
    .join("\n");
}
module.exports = {
  WELCOME_OFFER,
  visitorId,
  pending,
  rememberEntry,
  enter,
  visit,
  claim,
  completeAttribution,
  create,
  title,
  headline,
  description,
  card,
  invitationCard,
  prepareInvitation,
  menuCard,
  timeline,
  showMenu,
  copyContent,
};
