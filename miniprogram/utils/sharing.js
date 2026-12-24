const api = require("./api.js");
const pendingKey = "interviewer.share.entry";
function visitorId() {
  let value = wx.getStorageSync("interviewer.share.visitor");
  if (!value) { value = api.nonce() + "-" + api.nonce(); wx.setStorageSync("interviewer.share.visitor", value); }
  return value;
}
function pending() { const value = wx.getStorageSync(pendingKey); return value && value.expires > Date.now() ? value : null; }
async function visit(token, snapshot) {
  const result = await api.post("/shares/" + encodeURIComponent(token) + "/visits", { visitor_id: visitorId() }, { auth: false });
  if (!pending()) wx.setStorageSync(pendingKey, { token, visitId: result.visit_id, inviteCode: snapshot.invite_code, expires: Date.now() + 7 * 86400000 });
  if (api.session()) await claim();
}
async function claim() {
  const value = pending(); if (!value || !api.session()) return;
  await api.post("/shares/" + encodeURIComponent(value.token) + "/claim", { visit_id: value.visitId, visitor_id: visitorId() });
}
function create(scene = "INVITE", values = {}) {
  if (!api.ensureLogin()) return;
  const query = Object.entries({ scene, ...values }).filter(([, v]) => v).map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
  wx.navigateTo({ url: "/pages/share-create/index?" + query });
}
function card(snapshot) {
  return { title: snapshot?.title || "面试之前，先认真练一次 · 天天AI面试", path: snapshot?.path || "/pages/home/index", imageUrl: "/assets/brand/tiantian-ai-interview.png" };
}
module.exports = { visitorId, pending, visit, claim, create, card };
