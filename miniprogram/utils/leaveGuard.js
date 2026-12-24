let owner = null;
function leaveGuard() {
  const token = {};
  return { set(enabled) {
    if (enabled) {
      if (owner === token) return;
      owner = token;
      if (typeof wx.enableAlertBeforeUnload === "function") {
        const result = wx.enableAlertBeforeUnload({ message: "面试尚未结束。离开后将暂停面试，已完成的回答会保留。确认离开？", fail() {} });
        if (result?.catch) result.catch(() => {});
      }
    } else if (owner === token) {
      owner = null;
      if (typeof wx.disableAlertBeforeUnload === "function") {
        const result = wx.disableAlertBeforeUnload({ fail() {} });
        if (result?.catch) result.catch(() => {});
      }
    }
  } };
}
module.exports = { leaveGuard };
