// Observe visible-page error state without patching native Page or setData.
const recent = new Map();
const pages = new WeakMap();
function errorText(error) {
  const value = typeof error === "string" ? error : error?.message;
  return typeof value === "string" && value.trim()
    ? value.trim()
    : "操作未完成，请重试";
}
function showError(error) {
  const title = errorText(error),
    now = Date.now();
  if (recent.has(title) && now - recent.get(title) < 3500) return;
  recent.set(title, now);
  if (recent.size > 40)
    for (const [text, time] of recent)
      if (now - time > 3500) recent.delete(text);
  try {
    wx.showToast({ title, icon: "none", duration: 3500, fail() {} });
  } catch (_) {
    /* No logging recursion if the native UI is unavailable. */
  }
}
function flushPageErrors(page) {
  const state = pages.get(page);
  if (!state?.visible) return;
  for (const [key, value] of Object.entries(page.data || {})) {
    if (!(key === "error" || /Error$/.test(key) || key === "permissionIssue"))
      continue;
    const text =
      typeof value === "string"
        ? value.trim()
        : typeof value?.message === "string"
          ? value.message.trim()
          : "";
    if (text && state.seen[key] !== text) {
      state.seen[key] = text;
      showError(text);
    } else if (!text) state.seen[key] = "";
  }
}
function stopErrorMonitor(page) {
  const state = pages.get(page);
  if (!state) return;
  state.visible = false;
  clearTimeout(state.timer);
  state.timer = null;
}
function startErrorMonitor(page) {
  stopErrorMonitor(page);
  const state = pages.get(page) || { seen: {}, timer: null, visible: false };
  state.visible = true;
  pages.set(page, state);
  function tick() {
    if (!state.visible) return;
    flushPageErrors(page);
    state.timer = setTimeout(tick, 200);
    state.timer?.unref?.();
  }
  tick();
}
module.exports = {
  showError,
  startErrorMonitor,
  stopErrorMonitor,
  flushPageErrors,
};
