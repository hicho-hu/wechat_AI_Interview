const permissions = require("./permissions.js");
async function copyText(text) {
  await permissions.ensurePrivacy("剪贴板写入");
  if (typeof wx.setClipboardData !== "function") throw new Error("当前环境不支持复制，请长按文本复制。");
  return new Promise((resolve, reject) => {
    let settled = false;
    const success = () => { if (!settled) { settled = true; resolve(); } };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(permissions.nativeFailure(error, { apiName: "setClipboardData", purpose: "剪贴板写入" }));
    };
    try {
      const result = wx.setClipboardData({ data: String(text), success, fail });
      if (result && typeof result.then === "function") result.then(success, fail);
    } catch (error) { fail(error); }
  });
}
module.exports = { copyText };
