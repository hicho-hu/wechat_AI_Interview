const { AI_CONTENT_NOTICE } = require("../data/aiDisclosure.js");
const api = require("./api.js");
const sharing = require("./sharing.js");
const { ensurePrivacy, nativeFailure } = require("./permissions.js");
function loadImage(canvas, src) { return new Promise((resolve, reject) => { const image = canvas.createImage(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("海报图片加载失败，请重试")); image.src = src; }); }
function lines(ctx, text, x, y, maxWidth, lineHeight, limit = 5) {
  let line = "", count = 0;
  for (const character of text || "") {
    if (ctx.measureText(line + character).width > maxWidth) { ctx.fillText(line, x, y); y += lineHeight; line = ""; if (++count >= limit - 1) { ctx.fillText("…", x, y); return y + lineHeight; } }
    line += character;
  }
  if (line) ctx.fillText(line, x, y);
  return y + lineHeight;
}
async function poster(page, snapshot) {
  const owner = api.session(); if (!owner) throw new Error("请先登录");
  const codePath = await new Promise((resolve, reject) => wx.downloadFile({ url: api.apiUrl("/shares/" + encodeURIComponent(snapshot.token) + "/code"), header: { Authorization: "Bearer " + owner.token }, success: r => r.statusCode === 200 ? resolve(r.tempFilePath) : reject(new Error("小程序码暂不可用，请确认分享页面已发布及微信服务器白名单配置")), fail: () => reject(new Error("小程序码下载失败，请检查网络")) }));
  const canvas = await new Promise((resolve, reject) => page.createSelectorQuery().select("#share-poster").fields({ node: true, size: true }).exec(result => result[0]?.node ? resolve(result[0].node) : reject(new Error("当前微信不支持海报绘制，请更新微信"))));
  canvas.width = 750; canvas.height = 1100;
  const ctx = canvas.getContext("2d"), [logo, code] = await Promise.all([loadImage(canvas, "/assets/brand/tiantian-ai-interview.png"), loadImage(canvas, codePath)]);
  ctx.fillStyle = "#f2f5eb"; ctx.fillRect(0,0,750,1100); ctx.fillStyle = "#ffffff"; ctx.fillRect(30,30,690,1040);
  ctx.drawImage(logo,65,65,84,84); ctx.fillStyle = "#204b39"; ctx.font = "bold 34px sans-serif"; ctx.fillText("天天AI面试",170,119);
  ctx.fillStyle="#fff0cc";ctx.fillRect(65,160,620,46);ctx.fillStyle="#70450d";ctx.font="bold 25px sans-serif";ctx.fillText(AI_CONTENT_NOTICE,82,192);
  ctx.fillStyle="#204b39";ctx.font = "bold 40px sans-serif"; let y = lines(ctx,sharing.headline(snapshot.title, snapshot.scene),65,260,620,58,3);
  if (snapshot.nickname) { ctx.font="26px sans-serif"; y=lines(ctx,snapshot.nickname,65,y+16,620,38,1); }
  if (snapshot.score != null) { ctx.font="bold 96px sans-serif"; ctx.fillText(String(snapshot.score),65,y+94); ctx.font="26px sans-serif";ctx.fillText("/ 100 训练评分",230,y+90);y+=150; }
  ctx.font="28px sans-serif"; y=lines(ctx,snapshot.question || (snapshot.growth ? `完成 ${snapshot.growth.interviews} 场面试，回答 ${snapshot.growth.answers} 道题，连续练习 ${snapshot.growth.streak} 天。` : sharing.description(snapshot)),65,y+18,620,43,Math.max(1,Math.min(5,Math.floor((730-y-18)/43))));
  ctx.font="24px sans-serif";
  for (const dimension of (snapshot.dimensions || []).slice(0,6)) { if(y>725)break;ctx.fillText(dimension.name + "  " + (dimension.score == null ? "信息不足" : dimension.score),65,y);y+=34; }
  ctx.drawImage(code,65,805,180,180);ctx.font="27px sans-serif";ctx.fillText("长按扫码，先练一场",275,872);ctx.font="21px sans-serif";ctx.fillStyle="#788675";ctx.fillText(sharing.WELCOME_OFFER,275,914);
  if (snapshot.mock) ctx.fillText("模拟 AI 体验，不代表真实评分",65,770);
  ctx.font="18px sans-serif";ctx.fillText("训练评分仅供参考，不代表录用概率",65,1025);
  const result = await new Promise((resolve,reject)=>wx.canvasToTempFilePath({canvas,destWidth:750,destHeight:1100,fileType:"png",success:resolve,fail:()=>reject(new Error("海报导出失败"))},page));
  return result.tempFilePath;
}
async function savePoster(filePath) {
  if (!filePath) return;
  await ensurePrivacy("保存图片到相册");
  await new Promise((resolve,reject)=>wx.saveImageToPhotosAlbum({filePath,success:resolve,fail:error=>reject(nativeFailure(error,{apiName:"saveImageToPhotosAlbum",purpose:"相册写入"}))}));
}
module.exports = { poster, savePoster };
