const config = require("../config/index.js");
const { normalizeOrigin } = require("../config/origin.js");
const SESSION_KEY = "interviewer.session";
function session() {
  const value = wx.getStorageSync(SESSION_KEY);
  return value &&
    typeof value.token === "string" &&
    value.token &&
    value.user &&
    value.expiresAt > Date.now()
    ? value
    : null;
}
function clearSession() {
  wx.removeStorageSync("interviewer.wechatPending");
  wx.removeStorageSync(SESSION_KEY);
  wx.getStorageInfoSync()
    .keys.filter((k) => /^interviewer\.(draft|key|answer|active)/.test(k))
    .forEach((k) => {
      const draft = wx.getStorageSync(k);
      if (draft && draft.media && draft.media.path)
        wx.getFileSystemManager().unlink({
          filePath: draft.media.path,
          fail() {},
        });
      wx.removeStorageSync(k);
    });
}
function saveSession(result) {
  if (
    !result ||
    !result.access_token ||
    !result.user ||
    !(result.expires_in > 0)
  )
    throw new Error("登录尚未完成，请先验证手机号");
  wx.removeStorageSync("interviewer.wechatPending");
  wx.setStorageSync(SESSION_KEY, {
    token: result.access_token,
    user: result.user,
    expiresAt: Date.now() + result.expires_in * 1000 - 30000,
  });
}
function updateUser(user) {
  const current = session();
  if (!current || String(current.user.uid) !== String(user.uid)) return false;
  wx.setStorageSync(SESSION_KEY, { ...current, user });
  return true;
}
function baseUrl() {
  const override = wx.getStorageSync("interviewer.apiBaseUrl");
  return normalizeOrigin(
    config.development && typeof override === "string" && override
      ? override
      : config.apiBaseUrl,
  );
}
function physicalDevice() {
  try {
    const device = wx.getDeviceInfo
      ? wx.getDeviceInfo()
      : wx.getSystemInfoSync();
    return device.platform === "ios" || device.platform === "android";
  } catch (_) {
    return false;
  }
}
function apiUrl(path) {
  const base = baseUrl();
  if (!base) throw new Error("请先配置后端 HTTPS 服务地址");
  if (!config.development && !/^https:\/\//.test(base))
    throw new Error("体验版和正式版需要 HTTPS 服务地址");
  if (
    config.development &&
    physicalDevice() &&
    /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(
      base,
    )
  )
    throw new Error(
      "真机不能通过 localhost 访问电脑，请在登录页的开发连接设置中填写电脑的局域网地址",
    );
  return base + "/api/v1" + path;
}
function absoluteUrl(url) {
  if (!url) return "";
  if (url.startsWith("/")) return baseUrl() + url;
  // Local object signatures bind the asset and purpose, not the loopback host.
  return url.replace(
    /^http:\/\/(localhost|127\.0\.0\.1):\d+(?=\/api\/v1\/local-objects\/)/,
    baseUrl(),
  );
}
function request(path, options = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = apiUrl(path);
    } catch (e) {
      reject(e);
      return;
    }
    const current = session();
    if (options.auth !== false && !current) {
      reject(
        Object.assign(new Error("请先登录后开始练习"), {
          code: "AUTH_UNAUTHORIZED",
          status: 401,
        }),
      );
      return;
    }
    wx.request({
      url,
      method: options.method || "GET",
      data: options.data,
      timeout: options.timeout || config.requestTimeout,
      header: {
        "Content-Type": "application/json",
        ...(current && options.auth !== false
          ? { Authorization: "Bearer " + current.token }
          : {}),
        ...(options.key ? { "Idempotency-Key": options.key } : {}),
      },
      success(response) {
        const body = response.data || {};
        if (
          response.statusCode >= 200 &&
          response.statusCode < 300 &&
          body.code === "OK"
        ) {
          resolve(body.data);
          return;
        }
        if (response.statusCode === 401 && options.auth !== false)
          clearSession();
        reject(
          Object.assign(
            new Error(
              typeof body.message === "string"
                ? body.message
                : "请求未完成，请稍后重试",
            ),
            {
              code: body.code,
              status: response.statusCode,
              requestId: body.request_id,
            },
          ),
        );
      },
      fail(error) {
        const detail = error.errMsg || "";
        let message = /timeout/.test(detail)
          ? "请求超时，请重试。已提交的回答会保留。"
          : "连接失败，请检查网络和后端服务地址";
        if (/not in domain|合法域名|domain list/i.test(detail)) {
          message =
            "请求域名校验未通过，请在微信小程序后台配置 HTTPS request 合法域名";
        } else if (/ssl|certificate|tls/i.test(detail)) {
          message = "HTTPS 安全连接失败，请检查服务器证书和完整证书链";
        } else if (config.development && !/timeout/.test(detail)) {
          message = /not in domain|合法域名|domain list/i.test(detail)
            ? "请求域名校验未通过，请检查开发调试的域名校验设置或配置 HTTPS 合法域名"
            : "连接失败，无法访问 " +
              baseUrl() +
              "。请确认手机与电脑网络互通，且后端允许局域网访问";
        }
        reject(Object.assign(new Error(message), { code: "NETWORK_ERROR" }));
      },
    });
  });
}
function nonce() {
  return (
    Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12)
  );
}
function actionKey(scope, payload = {}) {
  const owner = session();
  const raw = JSON.stringify(payload);
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++)
    hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619) >>> 0;
  const storage =
    "interviewer.key." +
    (owner ? owner.user.uid : "guest") +
    "." +
    scope +
    "." +
    hash;
  let key = wx.getStorageSync(storage);
  if (!key) {
    key = "wx-" + nonce();
    wx.setStorageSync(storage, key);
  }
  return key;
}
const post = (path, data = {}, options = {}) =>
  request(path, { ...options, method: "POST", data });
function ensureLogin() {
  if (session()) return true;
  wx.navigateTo({ url: "/pages/login/index" });
  return false;
}
function showError(error) {
  wx.showToast({
    title: error.message || "操作未完成，请重试",
    icon: "none",
    duration: 3000,
  });
}
module.exports = {
  request,
  post,
  session,
  saveSession,
  updateUser,
  clearSession,
  ensureLogin,
  showError,
  nonce,
  actionKey,
  baseUrl,
  absoluteUrl,
  apiUrl,
};
