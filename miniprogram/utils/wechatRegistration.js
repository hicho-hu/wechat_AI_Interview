const api = require("./api.js");
const KEY = "interviewer.wechatPending";
function current() {
  const value = wx.getStorageSync(KEY);
  if (
    value &&
    typeof value.ticket === "string" &&
    value.ticket.length >= 32 &&
    value.expiresAt > Date.now() &&
    value.origin === api.baseUrl()
  )
    return value;
  wx.removeStorageSync(KEY);
  return null;
}
function remember(result) {
  const value = {
    ticket: result.registration_ticket,
    expiresAt: Date.now() + result.expires_in * 1000,
    origin: api.baseUrl(),
  };
  wx.setStorageSync(KEY, value);
  return value;
}
function clear() {
  wx.removeStorageSync(KEY);
}
module.exports = { current, remember, clear };
