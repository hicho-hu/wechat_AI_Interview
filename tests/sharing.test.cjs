const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./helpers.cjs");
function page(h, name) { const p = h.load("pages/" + name + "/index.js"); return { ...p, data: structuredClone(p.data), setData(v) { Object.assign(this.data,v); } }; }

test("share preview defaults to hiding score, nickname and dimensions, and cards never contain private IDs", async () => {
  const requests = [], h = harness({ request: options => { requests.push(options); const data = { title: "公开报告", token: "public-token", path: "/pages/share/index?s=public-token" }; options.success({ statusCode: 200, data: { code: "OK", data } }); } });
  h.login(); const p = page(h,"share-create"); p.onLoad({ scene:"REPORT",interview:"owner-private-id" }); await p.onShow();
  assert.equal(requests[0].data.show_score,false); assert.equal(requests[0].data.show_nickname,false); assert.equal(requests[0].data.show_dimensions,false);
  const card = p.onShareAppMessage(); assert(!card.path.includes("owner-private-id")); assert(!card.path.includes("test-token")); assert.equal(card.path,"/pages/share/index?s=public-token");
  p.option({currentTarget:{dataset:{field:"showScore"}},detail:{value:true}}); assert.equal(p.data.snapshot,null); await p.prepare(); assert.equal(requests.filter(r=>r.url.endsWith("/shares") && r.method==="POST")[1].data.show_score,true);
});
test("share first-touch attribution does not overwrite the earlier seven-day entry and does not authenticate anonymous visits", async () => {
  const calls=[], h=harness({request:options=>{calls.push(options);options.success({statusCode:200,data:{code:"OK",data:{visit_id:"visit-id"}}});}});
  const sharing=h.load("utils/sharing"); await sharing.visit("first",{invite_code:"INVITEFIRST"});await sharing.visit("second",{invite_code:"INVITESECOND"});
  assert.equal(sharing.pending().token,"first");assert.equal(calls[0].header.Authorization,undefined);assert(sharing.visitorId().length>=24);
  h.login();await sharing.claim();assert(calls.at(-1).url.includes("/shares/first/claim"));assert.equal(calls.at(-1).header.Authorization,"Bearer test-token");
});
test("public help submissions remain anonymous even after the visitor logs in", async () => {
  const calls=[],h=harness({request:options=>{calls.push(options);options.success({statusCode:200,data:{code:"OK",data:{submitted:true}}});}});h.login();
  const p=page(h,"share");p.onLoad({s:"public-token"});p.setData({advice:"建议先介绍背景，再解释技术方案。"});await p.sendAdvice();
  assert.equal(calls[0].header.Authorization,undefined);assert.equal(p.data.advice,"");assert.match(p.data.notice,/仅分享人/);
});
test("cancelled clipboard calls provide selectable sharing text without an unhandled rejection", async () => {
  const h=harness({wx:{getPrivacySetting:options=>options.success({needAuthorization:false}),setClipboardData:options=>options.fail({errMsg:"not declared"})},console:{warn(){}}});
  const p=page(h,"share-create");p.setData({snapshot:{title:"天天AI面试",web_url:"https://ai-ms.me/shared/public"}});await p.copy();assert.match(p.data.copyFallback,/ai-ms.me/);
});
