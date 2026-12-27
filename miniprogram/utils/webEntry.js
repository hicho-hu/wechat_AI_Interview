const WEB_URL = "https://ai-ms.me/";
function openWeb() {
  wx.navigateTo({ url: "/pages/web/index" });
}
async function copyWeb() {
  try {
    await require("./clipboard.js").copyText(WEB_URL);
    wx.showToast({ title: "网址已复制", icon: "success" });
  } catch (_) {
    wx.navigateTo({ url: "/pages/web/index?copy=1" });
  }
}
module.exports = { WEB_URL, openWeb, copyWeb };
